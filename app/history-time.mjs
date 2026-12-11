import {attachLegacyHistory} from './history-evidence.mjs';
import {transaction,digest} from './database.mjs';
import {Denied,requireRole,requireCurrentRole} from './security.mjs';
import {actualValue,orderedPair} from './actual-time-engine.mjs';
import {dayOf} from './management-engine.mjs';
import {historyVersion,historyOverview,attachHistoryCorrections} from './history.mjs';

const fail=message=>{throw new Denied(400,message);};
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
async function state(client,actor,corpId,versionId,lock=false){
  await requireCurrentRole(client,actor.id,'admin',false);
  if(!uuid(versionId))fail('版本标识不合法');
  const closure=(await client.query(`SELECT c.*,to_char(c.actual_release_day,'YYYY-MM-DD') AS actual_release_day FROM version_closures c JOIN managed_versions v ON v.id=c.managed_version_id JOIN source_projects p ON p.id=v.source_project_id WHERE c.managed_version_id=$1 AND p.corp_id=$2 AND v.lifecycle='ended' AND c.outcome='release' ${lock?'FOR UPDATE OF c':''}`,[versionId,corpId])).rows[0];
  if(!closure)throw new Denied(404,'已上线结束版本不存在或无权查看');
  await attachLegacyHistory(client,[closure]);
  await attachHistoryCorrections(client,[closure]);
  const version=historyVersion(closure),token=digest(JSON.stringify({closure,corrections:closure.historyCorrections}));
  return {closure,version,token};
}
const impact=(version,closure)=>({archived:version.archived,versionPeriod:version.period,requirementOnTime:historyOverview([closure]).metrics.requirements,requirements:version.requirements.map(r=>({id:r.id,title:r.title,period:r.period,development:r.development,test:r.test,acceptance:r.acceptance,plannedDueAt:r.plannedDueAt,comparison:r.comparison,actualEnd:r.actualEnd,completed:r.completed}))});
export function prepareHistoricalTime(data,input){
  if(!input||Array.isArray(input)||Object.keys(input).some(k=>!['itemId','fields','plannedFields','reason','evidence','token','confirmed','previewToken'].includes(k)))fail('历史修正字段不合法');
  if(input.token!==data.token)throw new Denied(409,'历史记录已变化，请重新读取');
  for(const key of ['reason','evidence'])if(typeof input[key]!=='string'||!input[key].trim()||input[key].length>2000)fail('请填写修正原因与核实依据（各不超过2000字）');
  const item=data.version.items.find(i=>i.id===input.itemId);
  if(!item||item.kind==='requirement')fail('请选择该版本内的具体工单，需求汇总时间由子单计算');
  function normalize(fields,planned=false){
    const label=planned?'计划':'实际';
    if(!fields||typeof fields!=='object'||Array.isArray(fields)||Object.keys(fields).length!==2||!fields.start||!fields.end)fail('请完整指定'+label+'开始和结束的处理方式');
    const normalized={};
    for(const key of ['start','end']){
      const field=fields[key];
      if(!field||typeof field!=='object'||Array.isArray(field)||Object.keys(field).some(k=>!['mode','value'].includes(k))||!['inherit','unknown','date'].includes(field.mode))fail(label+'时间处理方式不合法');
      normalized[key]={mode:field.mode};
      if(field.mode==='date'){
        const value=actualValue(field.value);
        if(!value)fail(label+'时间必须是有效日期');
        if(!planned&&dayOf(value)>data.version.release)fail('实际时间必须有效且不能晚于实际上线日期；截点后的事实不得回写历史');
        normalized[key].value=value;
      }else if(field.value!==undefined)fail('恢复来源或标记未知时不得携带日期');
    }
    return normalized;
  }
  const normalized=normalize(input.fields),plannedFields=input.plannedFields===undefined?undefined:normalize(input.plannedFields,true);
  const after={versionId:data.version.id,itemId:item.id,fields:normalized,...(plannedFields?{plannedFields}:{}),evidence:input.evidence.trim()};
  const row={after_value:after,reason:input.reason.trim(),occurred_at:new Date().toISOString()};
  const proposedClosure={...data.closure,historyCorrections:[...data.closure.historyCorrections,row]},proposed=historyVersion(proposedClosure);
  const updated=proposed.items.find(i=>i.id===item.id);
  if(!orderedPair({start:updated.actualStart,end:updated.actualEnd}))fail('实际开始不能晚于实际结束');
  if(plannedFields&&!orderedPair({start:updated.plannedStartAt,end:updated.plannedDueAt}))fail('计划开始不能晚于计划结束');
  after.effective={start:updated.actualStart,end:updated.actualEnd};
  if(plannedFields)after.effectivePlan={start:updated.plannedStartAt,end:updated.plannedDueAt};
  return {previewToken:digest(JSON.stringify({token:data.token,after,reason:row.reason})),after,row,before:item,updated,impact:{before:impact(data.version,data.closure),after:impact(proposed,proposedClosure)}};
}
export async function historicalTime(pool,actor,{corpId,versionId,input=null,save=false}){
  requireRole(actor,'admin');
  return transaction(pool,async client=>{
    if(!save)await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    if(save){await requireCurrentRole(client,actor.id,'admin');await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['history-time:'+versionId]);}
    const data=await state(client,actor,corpId,versionId,save);
    if(!input){
      const events=(await client.query("SELECT a.source_task_id,a.source_activity_id,a.raw_source,a.fetched_at FROM source_activities a JOIN managed_versions v ON v.source_project_id=a.source_project_id WHERE v.id=$1 AND a.source_task_id=ANY($2::text[]) AND a.action='update.taskflowstatus' ORDER BY a.occurred_at,a.fetched_at",[versionId,data.version.items.map(i=>i.sourceTaskId)])).rows;
      const statusNames=data.closure.evidence?.snapshot?.statusNames??{};
      const statusEvents=events.flatMap(row=>{try{const raw=row.raw_source,content=typeof raw.content==='string'?JSON.parse(raw.content):raw.content;return [{sourceTaskId:row.source_task_id,id:row.source_activity_id,at:raw.createTime,from:content.oldTfsId,to:content.tfsId,fromName:statusNames[content.oldTfsId]??null,toName:statusNames[content.tfsId]??null,fetchedAt:row.fetched_at}];}catch{return [];}});
      const requirementNames=new Map(data.version.requirements.flatMap(r=>r.items.map(i=>[i.id,r.title])));
      return {statusEvents,token:data.token,version:{id:data.version.id,name:data.version.name,release:data.version.release},items:data.version.items.filter(i=>i.kind!=='requirement').map(i=>({...i,requirementTitle:requirementNames.get(i.id)??null})),changes:data.closure.historyCorrections};
    }
    const plan=prepareHistoricalTime(data,input);
    if(save){
      if(input.confirmed!==true||input.previewToken!==plan.previewToken)fail('请预览影响并确认保存历史修正');
      await client.query("INSERT INTO audit_events(actor_id,action,before_value,after_value,reason) VALUES($1,$2,$3,$4,$5)",[actor.id,plan.after.plannedFields?'history.time.corrected':'history.actual_time.corrected',{plannedStartAt:plan.before.plannedStartAt,plannedDueAt:plan.before.plannedDueAt,planCorrection:plan.before.planCorrection,actualStart:plan.before.actualStart,actualEnd:plan.before.actualEnd,historyCorrection:plan.before.historyCorrection},plan.after,plan.row.reason]);
    }
    return {saved:save,token:data.token,previewToken:plan.previewToken,item:plan.updated,impact:plan.impact,notice:'仅修正所选工单的历史计划与实际日期；计划可晚于上线日，实际日期不可晚于上线日。不证明其上线时状态，不修改原始结束快照或当前工单。'};
  });
}
