import {randomUUID} from 'node:crypto';
import {digest,transaction} from './database.mjs';
import {Denied,requireRole,requireCurrentRole} from './security.mjs';
import {managementResultsFromClient} from './management.mjs';
import {actualStages,roundKey,datePair,orderedPair,actualValue,correctTiming} from './actual-time-engine.mjs';

import {invalidSpan,supplementHours} from './work-supplements.mjs';
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const fail=message=>{throw new Denied(400,message);};
async function view(client,versionId,itemId){
  if(!uuid(versionId)||!uuid(itemId))fail('版本或工单标识不合法');
  const result=await managementResultsFromClient(client,versionId);
  const item=result.items.find(i=>i.id===itemId);
  if(!item)throw new Denied(404,'工单不在当前版本');
  const supplements=(await client.query(`SELECT s.*,p.display_name AS operator FROM work_supplements s JOIN people p ON p.id=s.confirmed_by WHERE s.work_item_id=$1 ORDER BY s.confirmed_at DESC,s.id`,[itemId])).rows;
  const records=(await client.query('SELECT * FROM actual_time_corrections WHERE work_item_id=$1 ORDER BY created_at,id',[itemId])).rows;
  const snapshot=digest(JSON.stringify({sourceSnapshotAt:result.sourceSnapshotAt,sourceRevision:result.sourceRevision,sourceSyncStatus:result.sourceSyncStatus,revision:result.revision,status:item.rawStatus,semantic:item.semantic,presence:item.sourcePresence,rounds:actualStages.map(stage=>(item.sourceTiming[stage].rounds??[]).map(r=>({anchors:r.anchors,start:r.start,end:r.end}))),records,supplements}));
  const history=(await client.query("SELECT a.before_value,a.after_value,a.reason,a.occurred_at,p.display_name AS actor FROM audit_events a LEFT JOIN people p ON p.id=a.actor_id WHERE a.action='actual_time.save' AND a.after_value->>'itemId'=$1 ORDER BY a.id DESC",[itemId])).rows;
  return {snapshot,item,history,records,supplements,calendar:result.calendar,now:result.calculatedAt};
}
export async function readActualTime(pool,actor,versionId,itemId){
  requireRole(actor,'viewer');
  return transaction(pool,async client=>{await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');const {records,calendar,now,...data}=await view(client,versionId,itemId);
    for(const row of data.supplements){
      if(row.revoked_at)continue;
      const round=data.item.timing[row.stage].rounds.find(r=>r.key===row.round_key);
      row.problem=invalidSpan(round,row,now);
    }
    return data;});
}
const changeKeys=['stage','roundKey','correctionId','rebind','fields','resolution'];
function prepareChange(data,input){
  if(!input||Array.isArray(input)||typeof input!=='object'||Object.keys(input).some(k=>!changeKeys.includes(k))||!actualStages.includes(input.stage))fail('修正对象或字段不合法');
  if(input.resolution&&!['keep','restore'].includes(input.resolution))fail('核对操作不合法');
  if(input.rebind!==undefined&&typeof input.rebind!=='boolean')fail('轮次核对标记不合法');
  if(!input.fields||Array.isArray(input.fields)||typeof input.fields!=='object'||Object.keys(input.fields).some(k=>!['start','end'].includes(k)))fail('时间字段不合法');
  for(const field of Object.values(input.fields))if(!field||typeof field!=='object'||Object.keys(field).some(k=>!['mode','value'].includes(k))||!['inherit','date','unknown'].includes(field.mode)||(field.mode==='date'&&!actualValue(field.value)))fail('实际日期时间或处理方式不合法');
  const {item}=data,previous=input.correctionId?data.records.find(c=>c.id===input.correctionId&&c.active):null;
  if(input.correctionId&&(!previous||previous.stage!==input.stage))fail('修正记录已失效，请重新读取');
  if(input.resolution&&!previous)fail('请先选择有效修正记录');
  const current=item.timingCorrections.find(c=>c.id===previous?.id);
  if(current?.pending&&!input.rebind&&input.resolution!=='restore')fail('来源轮次待核对，请明确重新关联或恢复来源');
  const sourceRounds=item.sourceTiming[input.stage].rounds??[];
  const round=sourceRounds.find(r=>roundKey(r)===input.roundKey)??(sourceRounds.length===0&&input.roundKey==='empty'?{anchors:[],start:null,end:null}:null);
  if(input.resolution!=='restore'){
    if(!round)fail('目标轮次不存在，请重新读取');
    if(item.sourcePresence!=='current')fail('来源当前不可用，请先核对来源');
    if(previous&&!input.rebind&&current?.key!==roundKey(round))fail('修正不能自动切换轮次，请明确重新关联');
  }
  const source=datePair(round),fields=structuredClone(previous?.fields??{});
  for(const field of ['start','end']){
    const change=input.fields[field];
    if(change?.mode==='inherit'||input.resolution==='restore')delete fields[field];
    else if(change){
      const value=change.mode==='date'?actualValue(change.value):null;
      const same=fields[field]?.mode===change.mode&&(change.mode!=='date'||fields[field]?.value===value);
      fields[field]={mode:change.mode,...(change.mode==='date'?{value}:{}),source:same?fields[field].source:source[field]};
    }
    if(fields[field]&&(input.resolution==='keep'||input.rebind))fields[field].source=source[field];
  }
  if(!previous&&!Object.keys(fields).length)fail('没有需要保存的修正');
  const effective={...source};for(const field of ['start','end'])if(fields[field])effective[field]=fields[field].mode==='date'?fields[field].value:null;
  if(!orderedPair(effective))fail('实际结束时间不能早于实际开始时间，请核对两端时间');
  const startAnchor=input.resolution==='restore'?previous.start_anchor:round.start?round.anchors?.[0]??null:null;
  const endAnchor=input.resolution==='restore'?previous.end_anchor:round.end?round.anchors?.at(-1)??null:null;
  const anchors=input.resolution==='restore'?previous.anchors:round.anchors??[],id=previous?.id??randomUUID();
  return {input,previous,current,source,effective,record:{id,stage:input.stage,anchors,start_anchor:startAnchor,end_anchor:endAnchor,fields,last_valid:effective,active:Object.keys(fields).length>0}};
}
export async function saveActualTime(pool,actor,versionId,itemId,input){
  requireRole(actor,'admin');
  if(!input||Array.isArray(input)||typeof input!=='object'||Object.keys(input).some(k=>!['snapshot','changes','reason','evidence','confirmed',...changeKeys].includes(k))||input.confirmed!==true)fail('请核对修正对象并确认保存');
  if(typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>2000)fail('请填写修改原因（不超过 2000 字）');
  if(input.evidence!==undefined&&(typeof input.evidence!=='string'||input.evidence.length>2000))fail('依据格式不合法');
  if(input.changes!==undefined&&changeKeys.some(k=>Object.hasOwn(input,k)))fail('批量与单轮参数不能混用');
  const changes=input.changes??[Object.fromEntries(changeKeys.filter(k=>Object.hasOwn(input,k)).map(k=>[k,input[k]]))];
  if(!Array.isArray(changes)||!changes.length||changes.length>100)fail('每次保存须包含 1–100 个轮次');
  return transaction(pool,async client=>{
    if(!uuid(versionId)||!uuid(itemId))fail('版本或工单标识不合法');
    const locked=(await client.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS locked',['version:'+versionId])).rows[0].locked;
    if(!locked)throw new Denied(409,'该版本正在同步或保存，请稍后重新读取');
    await requireCurrentRole(client,actor.id,'admin');
    await client.query('SELECT revision FROM management_state WHERE id=1 FOR UPDATE');
    const data=await view(client,versionId,itemId),{item}=data;
    if(input.snapshot!==data.snapshot)throw new Denied(409,'来源或修正记录已变化，请重新读取并核对后保存');
    if(item.kind==='requirement')fail('核心需求汇总时间随子单计算，请修改具体工单');
    const plans=changes.map(change=>prepareChange(data,change));
    if(new Set(plans.map(p=>p.record.id)).size!==plans.length)fail('同一轮次或修正记录不能重复提交');
    const changedIds=new Set(plans.map(p=>p.record.id));
    const finalRecords=[...data.records.filter(c=>c.active&&!changedIds.has(c.id)),...plans.map(p=>p.record).filter(c=>c.active)];
    const final=correctTiming(item.sourceTiming,finalRecords);
    if(plans.some(p=>p.record.active&&final.corrections.find(c=>c.id===p.record.id)?.pending))fail('目标轮次已有人工修正或对应关系不确定，请核对后保存');
    const batchId=randomUUID();
    for(const plan of plans){
      const {record:r,previous,current,source,effective,input:change}=plan;
      if(previous)await client.query('UPDATE actual_time_corrections SET anchors=$2,fields=$3,last_valid=$4,active=$5,revision=revision+1,updated_by=$6,updated_at=clock_timestamp(),start_anchor=$7,end_anchor=$8 WHERE id=$1',[r.id,JSON.stringify(r.anchors),JSON.stringify(r.fields),effective,r.active,actor.id,r.start_anchor,r.end_anchor]);
      else await client.query('INSERT INTO actual_time_corrections(id,managed_version_id,work_item_id,stage,anchors,fields,last_valid,updated_by,start_anchor,end_anchor) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[r.id,versionId,itemId,r.stage,JSON.stringify(r.anchors),JSON.stringify(r.fields),effective,actor.id,r.start_anchor,r.end_anchor]);
      await client.query('INSERT INTO audit_events(actor_id,action,before_value,after_value,reason) VALUES($1,$2,$3,$4,$5)',[actor.id,'actual_time.save',previous?{fields:previous.fields,anchors:previous.anchors,effective:current?.effective??previous.last_valid,source:current?.source??null}:null,{id:r.id,batchId,versionId,itemId,stage:r.stage,anchors:r.anchors,startAnchor:r.start_anchor,endAnchor:r.end_anchor,fields:r.fields,effective,source,active:r.active,rebind:Boolean(change.rebind),resolution:change.resolution??null,...(input.evidence?.trim()?{evidence:input.evidence.trim()}:{})},input.reason.trim()]);
    }
    return {saved:true,id:plans[0].record.id,ids:plans.map(p=>p.record.id),count:plans.length};
  });
}

export async function changeSupplement(pool,actor,versionId,itemId,input){
  requireRole(actor,'admin');
  const {action,stage,roundKey:key,id,reason,evidence,snapshot,confirmed,previewToken}=input??{};
  if(!['add','replace','revoke'].includes(action)||!actualStages.includes(stage)||typeof key!=='string'
    ||(action==='add'?id!=null:!uuid(id)))fail('补录对象不合法');
  if([reason,evidence].some(v=>typeof v!=='string'||!v.trim()||v.length>2000))fail('请填写原因和依据，各不超过 2000 字');
  if(!uuid(versionId)||!uuid(itemId))fail('版本或工单标识不合法');
  return transaction(pool,async client=>{
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['version:'+versionId]);
    await requireCurrentRole(client,actor.id,'admin');
    await client.query('SELECT revision FROM management_state WHERE id=1 FOR UPDATE');
    const data=await view(client,versionId,itemId);
    if(snapshot!==data.snapshot)throw new Denied(409,'来源、日历或补录已变化，请重新打开后核对');
    const {item,calendar,now,supplements,records}=data;
    if(item.kind==='requirement')fail('请在具体工单补录');
    const active=supplements.filter(s=>!s.revoked_at);
    const old=active.find(s=>s.id===id&&s.stage===stage&&s.round_key===key);
    if(action!=='add'&&!old)fail('原补录已失效');
    const before=item.timing[stage],find=span=>span.rounds.find(r=>r.key===key);
    const round=find(before),next=active.filter(s=>s!==old);
    let row=null;
    if(action!=='revoke'){
      const dates=[input.start,input.end].map(actualValue);
      if(dates.some(d=>!d||d.length<=10))fail('请填写完整的起止日期和时间');
      row={stage,round_key:key,starts_at:dates[0],ends_at:dates[1]};
      if(item.sourcePresence!=='current'||!item.semantic||item.timingCorrections.some(c=>c.stage===stage&&c.pending))fail('请先核对工单来源和轮次');
      const problem=invalidSpan(round,row,now);
      if(problem)fail(problem);
      next.push(row);
    }
    const after=correctTiming(item.sourceTiming,records.filter(r=>r.active),{calendar,now,supplements:next}).timing[stage];
    const delta=(find(after)?.supplementHours??0)-(round?.supplementHours??0);
    if(action==='add'&&delta<=0)fail('该时段已计入日历或已有补录，没有新增有效时间');
    if(row&&!supplementHours(round,[row],calendar,now))fail('该时段没有可补录的日历外时间');
    const preview={deltaMinutes:Math.round(delta*60),roundDays:find(after)?.workingDays??null,totalDays:after.workingDays,
      previousDays:before.workingDays,source:round?.source??null};
    const token=digest(JSON.stringify({snapshot,actor:actor.id,versionId,itemId,action,id,key,stage,row,reason,evidence,preview}));
    if(confirmed!==true)return {...preview,previewToken:token};
    if(previewToken!==token)throw new Denied(409,'预览已失效，请重新预览');
    if(old)await client.query('UPDATE work_supplements SET revoked_at=clock_timestamp(),revoked_by=$2 WHERE id=$1',[id,actor.id]);
    const saved=row?(await client.query(`INSERT INTO work_supplements
      (id,managed_version_id,work_item_id,stage,round_key,starts_at,ends_at,reason,evidence,confirmed_by,replaces)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [randomUUID(),versionId,itemId,stage,key,row.starts_at,row.ends_at,reason.trim(),evidence.trim(),actor.id,id??null])).rows[0]:null;
    await client.query('INSERT INTO audit_events(actor_id,action,before_value,after_value,reason) VALUES($1,$2,$3,$4,$5)',
      [actor.id,'work_supplement.'+action,old??null,{versionId,itemId,stage,key,id:id??null,saved,preview,evidence:evidence.trim()},reason.trim()]);
    return {saved:true,id:saved?.id??id};
  });
}

export async function refreshActualTimeCorrections(client,versionId,itemId=null){
  if(!(await client.query('SELECT 1 FROM actual_time_corrections WHERE managed_version_id=$1 AND active AND ($2::uuid IS NULL OR work_item_id=$2) LIMIT 1',[versionId,itemId])).rowCount)return;
  const result=await managementResultsFromClient(client,versionId);
  for(const item of result.items.filter(i=>!itemId||i.id===itemId))for(const correction of item.timingCorrections)if(!correction.pending&&!correction.conflicts.includes('range')){
    await client.query('UPDATE actual_time_corrections SET last_valid=$2 WHERE id=$1 AND last_valid IS DISTINCT FROM $2::jsonb',[correction.id,correction.effective]);
  }
}
