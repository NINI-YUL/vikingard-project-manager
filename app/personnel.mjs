import {positions} from './position-catalog.mjs';
import {transaction} from './database.mjs';
import {Denied,requireRole,requireCurrentRole} from './security.mjs';
import {managementResultsFromClient} from './management.mjs';
import {concurrency,terminal,dayOf} from './management-engine.mjs';

const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const validDue=item=>typeof item.due?.overdue==='boolean'&&(item.due.overdue||typeof item.due?.dueSoon==='boolean');
const validPlan=item=>{const start=dayOf(item.plannedStartAt),end=dayOf(item.plannedDueAt);return Boolean(start&&end&&start<=end);};

// Counts and rows share one assigned-task set. Unknown evidence never becomes zero.
export function personnelSummary(person,mappings,contexts) {
  const selectedMappings=mappings.filter(m=>m.person_id===person.id);
  const identityValid=person.active&&person.identity_enabled&&person.confirmed;
  const mapped=selectedMappings.filter(m=>m.enabled);
  const mappingStatus=!person.active||!person.identity_enabled?'disabled':!person.confirmed||!mapped.length?'pending':'confirmed';
  const related=[];
  for(const context of contexts) {
    const executors=new Set(mapped.filter(m=>m.source_project_id===context.version.source_project_id).map(m=>m.executor_source_id));
    for(const item of context.management?.items??[])if(item.kind==='professional'&&executors.has(item.executorSourceId)) {
      const parent=context.management.items.find(root=>root.sourceTaskId===item.parentSourceTaskId);
      related.push({...item,versionId:context.version.id,versionName:context.version.display_name,uniqueIdPrefix:context.version.unique_id_prefix,requirementId:parent?.id??null,requirementTitle:parent?.title??null});
    }
  }
  const items=related.filter(item=>!terminal(item.semantic));
  const errors=contexts.filter(c=>c.error||c.version.last_status!=='succeeded').map(c=>({versionId:c.version.id,message:c.error??'来源同步尚未成功，当前指标未知'}));
  const uncertain=items.some(item=>!item.semantic||item.sourcePresence!=='current');
  const reliable=Boolean(identityValid&&mapped.length&&!errors.length);
  const metrics={inHand:reliable&&!uncertain?items.length:null,concurrency:null,overdue:null,dueSoon:null};
  const dateKnown=reliable&&!uncertain&&items.every(item=>validPlan(item)&&validDue(item));
  if(dateKnown) {
    metrics.overdue=items.filter(item=>item.due.overdue===true).length;
    metrics.dueSoon=items.filter(item=>!item.due.overdue&&item.due.dueSoon===true).length;
  }
  if(reliable&&!uncertain&&items.every(validPlan)) {
    const threshold=contexts[0]?.management?.concurrency?.threshold;
    if(Number.isInteger(threshold)) {
      const raw=[];
      for(const item of items) {
        raw.push({id:item.id,managed_version_id:item.versionId,source_task_id:item.sourceTaskId,parent_source_task_id:item.parentSourceTaskId,type_name:'子需求',function_name:item.functionName,source_presence:item.sourcePresence,executor_source_id:person.id,planned_start_at:item.plannedStartAt,planned_due_at:item.plannedDueAt});
        raw.push({id:item.requirementId,managed_version_id:item.versionId,source_task_id:item.parentSourceTaskId,type_name:'需求',source_presence:'current'});
      }
      try{metrics.concurrency=concurrency(raw,threshold,contexts[0]?.management?.calendar??{}).attention[0]?.count??0;}catch{}
    } else if(!items.length)metrics.concurrency=0;
  }
  return {id:person.id,name:person.display_name||'姓名待确认',position:person.position??null,mappingStatus,metrics,requirementCount:reliable&&!uncertain?new Set(items.map(item=>item.versionId+':'+item.requirementId)).size:null,items:identityValid?items:[],errors,notice:!reliable?'身份映射待确认、已停用或来源读取不完整，指标不填零':uncertain?'存在来源或状态未知的工作单，相关指标未知':items.some(item=>!validPlan(item)||!validDue(item))?'存在计划时间或到期判断缺失，相关指标未知':null};
}

async function context(client,corpId,versionId,now,includeManagement=true) {
  const people=(await client.query('SELECT p.id,p.display_name,p.position,p.active,i.enabled AS identity_enabled,i.confirmed FROM people p JOIN identity_mappings i ON i.person_id=p.id WHERE i.corp_id=$1 ORDER BY p.display_name,p.id',[corpId])).rows;
  const versions=(await client.query("SELECT v.id,v.source_project_id,v.display_name,s.last_status,b.unique_id_prefix FROM managed_versions v JOIN source_projects p ON p.id=v.source_project_id JOIN source_sync_states s ON s.managed_version_id=v.id LEFT JOIN source_bindings b ON b.source_project_id=v.source_project_id WHERE v.lifecycle='enrolled' AND NOT v.resume_pending AND p.corp_id=$1 ORDER BY v.enrolled_at,v.id",[corpId])).rows.filter(v=>!versionId||v.id===versionId);
  if(versionId&&!versions.length)throw new Denied(404,'所选活跃版本不存在');
  const mappings=(await client.query('SELECT e.person_id,e.source_project_id,e.executor_source_id,e.enabled,e.confirmed_at FROM executor_identity_mappings e JOIN identity_mappings i ON i.person_id=e.person_id WHERE i.corp_id=$1',[corpId])).rows;
  // Personnel never renders actual stages; its task drawer reads complete facts on demand.
  const contexts=[];
  for(const version of includeManagement?versions:[]) {
    await client.query('SAVEPOINT personnel_version');
    try{contexts.push({version,management:await managementResultsFromClient(client,version.id,now,{includeActualTime:false})});await client.query('RELEASE SAVEPOINT personnel_version');}
    catch{await client.query('ROLLBACK TO SAVEPOINT personnel_version');await client.query('RELEASE SAVEPOINT personnel_version');contexts.push({version,error:'版本管理事实读取失败，请重试'});}
  }
  return {people,versions,mappings,contexts};
}

async function changesFor(client,person,mappings,versions) {
  const versionIds=versions.map(v=>v.id),relatedMappings=mappings.filter(m=>m.person_id===person.id),events=[];
  const owns=(projectId,executor)=>relatedMappings.some(m=>m.source_project_id===projectId&&m.executor_source_id===executor);
  const add=(id,at,text,kind,object={})=>{if(at&&Number.isFinite(new Date(at).getTime()))events.push({id,at,text,kind,uniqueIdPrefix:versions.find(v=>v.id===object.versionId)?.unique_id_prefix??null,...object});};
  const observations=(await client.query('SELECT o.id,o.observed_at,o.facts,w.id AS item_id,w.source_task_id,w.visible_key,w.title,v.id AS version_id,v.source_project_id,v.display_name AS version_name FROM source_observations o JOIN work_items w ON w.id=o.work_item_id JOIN managed_versions v ON v.id=w.managed_version_id WHERE v.id=ANY($1::uuid[]) ORDER BY o.observed_at,o.id',[versionIds])).rows;
  const previous=new Map();
  for(const row of observations) {
    const before=previous.get(row.item_id),after=row.facts;previous.set(row.item_id,after);
    if(!owns(row.source_project_id,after.executor_source_id)&&!owns(row.source_project_id,before?.executor_source_id))continue;
    const object={workItemId:row.item_id,sourceTaskId:row.source_task_id,versionId:row.version_id,taskNumber:row.visible_key,title:after.title??row.title};
    const changed=before&&['title','raw_status','planned_start_at','planned_due_at','executor_source_id','source_presence'].filter(key=>JSON.stringify(before[key]??null)!==JSON.stringify(after[key]??null));
    if(!before)add(row.id,row.observed_at,'首次观察到本人关联工作单：'+object.title,'observation',object);
    else if(changed.length)add(row.id,row.observed_at,(changed.some(key=>key==='planned_start_at'||key==='planned_due_at')?'计划时间调整：':'工作单调整：')+object.title,'observation',object);
  }
  const feedback=(await client.query('SELECT h.id,h.submitted_at,h.progress_percent,w.id AS item_id,w.source_task_id,w.visible_key,w.title,w.managed_version_id FROM valid_feedback_history h JOIN work_items w ON w.id=h.work_item_id WHERE h.submitter_id=$1 AND w.managed_version_id=ANY($2::uuid[])',[person.id,versionIds])).rows;
  for(const row of feedback)add(row.id,row.submitted_at,'收到有效进度反馈：'+row.progress_percent+'% · '+row.title,'feedback',{workItemId:row.item_id,sourceTaskId:row.source_task_id,versionId:row.managed_version_id,title:row.title,taskNumber:row.visible_key});
  const audit=(await client.query("SELECT id,occurred_at,action,after_value FROM audit_events WHERE subject_id=$1 AND action IN ('identity.change','identity.create','access.bootstrap','personnel.position.change')",[person.id])).rows;
  for(const row of audit)add('identity:'+row.id,row.occurred_at,row.action==='personnel.position.change'?'岗位归属调整：'+(row.after_value?.position||'岗位待配置'):'人员身份映射配置已更新',row.action==='personnel.position.change'?'position':'identity');
  for(const m of relatedMappings.filter(m=>versions.some(v=>v.source_project_id===m.source_project_id)))add('mapping:'+m.source_project_id,m.confirmed_at,'执行者身份映射已确认','identity');
  const attempts=(await client.query('SELECT a.id,a.attempted_at,a.result,w.visible_key,w.title,w.managed_version_id,w.source_task_id FROM notification_attempts a JOIN notification_jobs n ON n.id=a.job_id JOIN work_items w ON w.id=n.work_item_id WHERE n.recipient_person_id=$1 AND w.managed_version_id=ANY($2::uuid[])',[person.id,versionIds])).rows;
  for(const row of attempts)add(row.id,row.attempted_at,'消息投递'+({sent:'已发送',failed:'失败',unknown:'结果未知'}[row.result]??'状态未知')+' · '+row.title,'delivery',{versionId:row.managed_version_id,sourceTaskId:row.source_task_id,taskNumber:row.visible_key,title:row.title});
  return events.sort((a,b)=>new Date(b.at)-new Date(a.at)||String(b.id).localeCompare(String(a.id)));
}

// Read-only snapshot; no permission lists, union IDs, message writes or external reads.
export async function readPersonnel(pool,actor,{corpId,versionId=null,personId=null,history=false,offset=0},now=new Date()) {
  requireRole(actor,'viewer');
  if((versionId&&!uuid(versionId))||(personId&&!uuid(personId))||!Number.isSafeInteger(offset)||offset<0||offset>100000)throw new Denied(400,'人员查询参数不合法');
  return transaction(pool,async client=>{
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await requireCurrentRole(client,actor.id,'viewer',false);
    const data=await context(client,corpId,versionId,now,!history);
    if(!personId) {
      const people=data.people.map(person=>personnelSummary(person,data.mappings,data.contexts)).filter(summary=>summary.items.length>0).map(({items,...summary})=>summary);
      if(!people.length&&data.contexts.some(c=>c.error||c.version.last_status!=='succeeded'))throw new Denied(503,'来源读取不完整，暂无法确认有工单人员，请重试');
      return {people,calculatedAt:now};
    }
    const person=data.people.find(p=>p.id===personId);
    if(!person)throw new Denied(404,'配置库中没有该人员');
    let changes=[],changesError=null;
    await client.query('SAVEPOINT personnel_history');
    try{changes=await changesFor(client,person,data.mappings,data.versions);await client.query('RELEASE SAVEPOINT personnel_history');}
    catch{await client.query('ROLLBACK TO SAVEPOINT personnel_history');await client.query('RELEASE SAVEPOINT personnel_history');changesError='人员变化记录读取失败，请重试';}
    if(history)return {person:{id:person.id,name:person.display_name},items:changes.slice(offset,offset+50),nextOffset:offset+50<changes.length?offset+50:null,error:changesError};
    const summary=personnelSummary(person,data.mappings,data.contexts);
    const lastAttempt=(await client.query('SELECT a.result,a.attempted_at FROM notification_attempts a JOIN notification_jobs n ON n.id=a.job_id JOIN work_items w ON w.id=n.work_item_id WHERE n.recipient_person_id=$1 AND w.managed_version_id=ANY($2::uuid[]) ORDER BY a.attempted_at DESC,a.id DESC LIMIT 1',[person.id,data.versions.map(v=>v.id)])).rows[0];
    const deliveryStatus=summary.mappingStatus!=='confirmed'?'unavailable':lastAttempt?.result??'none';
    return {...summary,deliveryStatus,changes:changes.slice(0,5),changesError,calculatedAt:now};
  });
}

// Profile metadata has no effect on authorization, feedback validity or login sessions.
export async function setPersonnelPosition(pool,actor,personId,input,corpId) {
  requireRole(actor,'owner');
  if(!uuid(personId)||!input||Object.keys(input).some(k=>!['position','reason'].includes(k))||typeof input.position!=='string'||input.position.length>50||/[\x00-\x1f\x7f]/.test(input.position)||(input.reason!==undefined&&(typeof input.reason!=='string'||input.reason.length>500||/[\x00-\x1f\x7f]/.test(input.reason))))throw new Denied(400,'岗位或原因字段不合法；岗位最多50个字符');
  const position=input.position.trim()||null;
  if(position!==null&&!positions.includes(position))throw new Denied(400,'请选择有效的岗位选项');
  return transaction(pool,async client=>{
    await requireCurrentRole(client,actor.id,'owner');
    const person=(await client.query('SELECT p.id,p.position FROM people p JOIN identity_mappings i ON i.person_id=p.id WHERE p.id=$1 AND i.corp_id=$2 FOR UPDATE OF p',[personId,corpId])).rows[0];
    if(!person)throw new Denied(404,'当前企业没有该人员');
    if(person.position===position)return {id:personId,position};
    await client.query('UPDATE people SET position=$2 WHERE id=$1',[personId,position]);
    await client.query("INSERT INTO audit_events(actor_id,subject_id,action,before_value,after_value,reason) VALUES($1,$2,'personnel.position.change',$3,$4,$5)",[actor.id,personId,{position:person.position},{position},input.reason?.trim()||'调整岗位归属']);
    return {id:personId,position};
  });
}
