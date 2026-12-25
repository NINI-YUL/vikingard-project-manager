import {frozenHistoryProofs,loadFrozenStatusEvents} from './history-evidence.mjs';
import {managementResultsFromClient} from './management.mjs';
import {validateSnapshot} from './version-source.mjs';
import {randomUUID} from 'node:crypto';
import {transaction,digest} from './database.mjs';
import {Denied,requireCurrentRole} from './security.mjs';
import {validDay,standardWorkIntervals,effectiveRules} from './management-engine.mjs';
const fail=(message,status=400)=>{throw new Denied(status,message);};
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const text=value=>typeof value==='string'&&value.trim()&&value.length<=2000&&!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value);
const terminal=new Set(['delivered','non_delivery']);
export function validateClosure(input,preview){
 if(!input||typeof input!=='object'||Array.isArray(input))fail('操作格式不合法');
 if(Object.keys(input).some(k=>!['action','reason','confirmed','token','restoreToken','actualDate','archive','legacy','risks','anomalies','critical','riskDisposition','legacyDisposition','ownerId','reviewSummary'].includes(k)))fail('操作字段不受支持');
 if(!['release','terminate','stop','remove','resume','archive'].includes(input.action))fail('操作不受支持');
 if(!text(input.reason)||input.confirmed!==true)fail('请填写原因或确认依据，并完成负责人确认');
 if(input.action==='release'){
  if(!validDay(input.actualDate))fail('请填写真实的实际上线日期');
  if(typeof input.archive!=='boolean')fail('请选择是否留档');
  if(!preview.trustworthy)fail('尚无可信的当前工单清单，请先完成来源同步',409);
  for(const [name,items] of [['legacy',preview.legacy],['risks',preview.risks],['anomalies',preview.anomalies],['critical',preview.critical]]){
   const entries=input[name];
   if(!Array.isArray(entries)||entries.length!==items.length||entries.some(e=>!e||typeof e!=='object'||typeof e.id!=='string')||new Set(entries.map(e=>e.id)).size!==items.length)fail('逐项处理清单不完整，请重新核对');
   const allowed=name==='critical'?['id','verified','evidence']:['id','owner','plan','impact'];if(entries.some(entry=>Object.keys(entry).some(key=>!allowed.includes(key))))fail('逐项处理字段不受支持');
   for(const item of items){const entry=entries.find(e=>e.id===item.id);if(!entry)fail('处理清单已变化，请重新核对',409);
    if(name==='critical'){if(entry.verified!==true||!text(entry.evidence))fail('关键事实异常须逐项核实并填写依据');}
    else if(!text(entry.owner)||!text(entry.plan)||(name==='anomalies'&&!text(entry.impact)))fail('请逐项填写后续负责人、处理方式及指标影响');
   }
  }
 }
 if(input.action==='terminate'&&(!['已处理','明确保留记录'].includes(input.riskDisposition)||!['已处理','明确保留待后续处理'].includes(input.legacyDisposition)))fail('请确认风险异常与遗留事项处理');
 if(input.action==='resume'&&(!text(input.reviewSummary)||!uuid(input.ownerId)))fail('请核对当前负责人及恢复范围');
 if(input.action==='archive'&&typeof input.archive!=='boolean')fail('请选择是否留档');
}
async function inspect(client,id){
 if(!uuid(id))fail('版本标识不合法');
 const version=(await client.query(`SELECT v.*,s.last_status,s.last_success_at,s.cursor,b.unique_id_prefix,p.display_name AS project_name,p.teambition_project_id,b.verified_at,p.corp_id FROM managed_versions v JOIN source_projects p ON p.id=v.source_project_id LEFT JOIN source_sync_states s ON s.managed_version_id=v.id LEFT JOIN source_bindings b ON b.source_project_id=v.source_project_id WHERE v.id=$1`,[id])).rows[0];
 if(!version)fail('版本不存在',404);
 const items=(await client.query(`SELECT w.*,m.semantic,m.recovery FROM work_items w LEFT JOIN status_mappings m ON m.source_project_id=$2 AND m.status_id=w.source_status_id WHERE w.managed_version_id=$1 ORDER BY w.id`,[id,version.source_project_id])).rows;
 const relevant=items.filter(w=>w.source_presence!=='out_of_scope'&&w.manual_deletion?.state!=='confirmed');
 const management=version.lifecycle==='enrolled'&&!version.resume_pending?await managementResultsFromClient(client,id,new Date(),{includeActualTime:false}):null;
 const risks=(await client.query(`SELECT w.id,w.title,w.visible_key,w.source_task_id,h.id AS feedback_history_id,h.submitted_at FROM current_feedback c JOIN valid_feedback_history h ON h.id=c.history_id JOIN work_items w ON w.id=c.work_item_id WHERE w.managed_version_id=$1 AND c.state='valid' ORDER BY w.id`,[id])).rows.filter(w=>relevant.some(i=>i.id===w.id&&!terminal.has(i.semantic))&&['high','watch'].includes(management?.items.find(i=>i.id===w.id)?.risk?.level)).map(w=>({...w,key:w.visible_key,sourceTaskId:w.source_task_id,riskLevel:management.items.find(i=>i.id===w.id).risk.level}));
 const used=(await client.query(`SELECT EXISTS(SELECT 1 FROM tb_sync_jobs WHERE managed_version_id=$1) OR EXISTS(SELECT 1 FROM source_sync_runs WHERE managed_version_id=$1) OR EXISTS(SELECT 1 FROM work_items WHERE managed_version_id=$1) OR EXISTS(SELECT 1 FROM feedback_records f JOIN work_items w ON w.id=f.work_item_id WHERE w.managed_version_id=$1) OR EXISTS(SELECT 1 FROM notification_jobs n JOIN work_items w ON w.id=n.work_item_id WHERE w.managed_version_id=$1) AS used`,[id])).rows[0].used;
 const critical=relevant.filter(w=>w.source_presence!=='current'||w.availability!=='available'||w.structure_issues.length||!w.semantic||w.recovery!=='verified').map(w=>({id:w.id,title:w.title,key:w.visible_key,sourceTaskId:w.source_task_id,problem:w.source_presence!=='current'?'来源当前不可读':!w.semantic||w.recovery!=='verified'?'状态映射未确认':'结构或字段不完整'}));
 const anomalies=relevant.filter(w=>w.history_status!=='visible_read').map(w=>({id:w.id,title:w.title,key:w.visible_key,problem:'来源历史不完整，相关历史历时不可计算'}));
 const rules=(await client.query("SELECT * FROM management_rules WHERE scope='system' OR (scope='version' AND scope_key=$1::text) OR (scope='requirement' AND scope_key IN (SELECT id::text FROM work_items WHERE managed_version_id=$1::uuid)) ORDER BY scope,scope_key",[id])).rows;
 const calendar=(await client.query("SELECT to_char(day,'YYYY-MM-DD') AS day,working,intervals FROM calendar_days ORDER BY day")).rows;
 const legacy=relevant.filter(w=>!terminal.has(w.semantic)).map(w=>({id:w.id,title:w.title,key:w.visible_key,sourceTaskId:w.source_task_id,executorId:w.executor_source_id}));
 const openIssues=(await client.query("SELECT id,snapshot,evidence_hash FROM anomaly_issues WHERE $1::uuid=ANY(version_ids) AND status='open' ORDER BY id",[id])).rows;
 for(const issue of openIssues){if(issue.snapshot.section==='task'&&issue.snapshot.works?.some(w=>critical.some(c=>c.id===w.id)))continue;anomalies.push({id:'anomaly-'+issue.id,title:issue.snapshot.object,problem:issue.snapshot.impact});}
 const closure=(await client.query('SELECT outcome,archive_selected,closed_at FROM version_closures WHERE managed_version_id=$1',[id])).rows[0]??null;
 const managementRevision=(await client.query('SELECT revision FROM management_state WHERE id=1')).rows[0].revision;
 const correctionState=(await client.query('SELECT id,active FROM actual_time_corrections WHERE managed_version_id=$1 ORDER BY id',[id])).rows;
 const supplements=(await client.query('SELECT * FROM work_supplements WHERE managed_version_id=$1 AND revoked_at IS NULL ORDER BY id',[id])).rows;
 const evidence={supplements,version,items,rules,calendar,openIssues,risks,closure,managementRevision,correctionState};
 return {version,closure,hasManagementData:used,trustworthy:version.last_status==='succeeded'&&!!version.last_success_at,legacy,risks,critical,anomalies,rules,resolvedRules:effectiveRules(rules.filter(r=>r.scope!=='requirement')),token:digest(JSON.stringify(evidence)),evidence};
}
export async function lifecyclePreview(pool,actor,id){return transaction(pool,async client=>{await requireCurrentRole(client,actor.id,'admin');const {evidence,...result}=await inspect(client,id);return result;});}
export async function enrollmentPreview(pool,actor,input,source){
 if(!/^[a-f0-9]{24}$/.test(input.projectId??'')||!/^[a-f0-9]{24}$/.test(input.versionId??''))fail('请核对来源项目与版本');
 await transaction(pool,client=>requireCurrentRole(client,actor.id,'admin'));
 let snapshot,version,items;try{version=await(source.getSelectableVersion?source.getSelectableVersion(input.projectId,input.versionId):source.getVersion(input.projectId,input.versionId));snapshot=await source.read({corpId:version.corpId,projectId:input.projectId,sourceVersionId:input.versionId,includeActivities:false});items=validateSnapshot(snapshot);}catch{fail('当前 Teambition 快照读取失败，请重试；尚未纳入版本',409);}
 return transaction(pool,async client=>{
  await requireCurrentRole(client,actor.id,'admin');
  const mappings=(await client.query('SELECT m.status_id,m.recovery FROM status_mappings m JOIN source_projects p ON p.id=m.source_project_id WHERE p.teambition_project_id=$1',[input.projectId])).rows;
  const issues=items.flatMap(item=>{const reasons=[...item.structureIssues];if(!mappings.some(m=>m.status_id===item.sourceStatusId&&m.recovery==='verified'))reasons.push('状态语义待配置或验证');if(item.typeName==='子需求'&&(!item.plannedStartAt||!item.plannedDueAt))reasons.push('计划时间待补齐');return reasons.length?[{id:item.sourceTaskId,title:item.title,issues:reasons}]:[];});
  const rules=(await client.query("SELECT scope,values FROM management_rules WHERE scope='system' OR (scope='version' AND scope_key IN (SELECT v.id::text FROM managed_versions v JOIN source_projects p ON p.id=v.source_project_id WHERE p.teambition_project_id=$1 AND v.source_version_id=$2)) ORDER BY scope",[input.projectId,input.versionId])).rows;
  return {resolvedRules:effectiveRules(rules),versionName:version.versionName,projectName:version.projectName,itemCount:items.length,coreRequirementCount:items.filter(i=>i.typeName==='需求').length,issues,readAt:new Date().toISOString()};
 });
}
export async function prepareResume(pool,actor,id,readSource){
 const old=await lifecyclePreview(pool,actor,id);if(old.version.lifecycle!=='stopped')fail('只能从停止纳入记录恢复',409);
 const knownTaskIds=(await pool.query('SELECT source_task_id FROM work_items WHERE managed_version_id=$1',[id])).rows.map(w=>w.source_task_id);
 let snapshot;try{snapshot=await readSource({knownTaskIds,corpId:old.version.corp_id,projectId:old.version.teambition_project_id,sourceVersionId:old.version.source_version_id,includeActivities:false});validateSnapshot(snapshot);}catch{fail('当前 Teambition 快照读取失败，请重试；版本仍保持停止纳入',409);}
 return transaction(pool,async client=>{await requireCurrentRole(client,actor.id,'admin');const current=await inspect(client,id);if(current.token!==old.token)fail('读取期间版本已变化，请重新核对',409);
  const restoreToken=randomUUID();await client.query('INSERT INTO version_restore_previews(token,managed_version_id,actor_id,snapshot,context_token) VALUES($1,$2,$3,$4,$5)',[restoreToken,id,actor.id,snapshot,current.token]);
  const {evidence,...preview}=current;return {...preview,restoreToken,currentSnapshot:{count:snapshot.items.length,issues:validateSnapshot(snapshot).filter(i=>i.structureIssues.length).map(i=>({id:i.sourceTaskId,title:i.title,issues:i.structureIssues})),readAt:new Date().toISOString()}};
 });
}
export async function lifecycleRecords(pool,actor,{corpId=null,search='',releaseFrom='',releaseTo='',page=1,pageSize=20}={}){
 if(typeof search!=='string'||search.length>200||typeof releaseFrom!=='string'||typeof releaseTo!=='string'||releaseFrom&&!validDay(releaseFrom)||releaseTo&&!validDay(releaseTo)||releaseFrom&&releaseTo&&releaseFrom>releaseTo)fail('请核对搜索内容及实际上线日期范围');
 page=typeof page==='string'&&/^[1-9]\d*$/.test(page)?Number(page):page;pageSize=typeof pageSize==='string'&&/^[1-9]\d*$/.test(pageSize)?Number(pageSize):pageSize;
 if(!Number.isSafeInteger(page)||page<1||page>1000000||![20,50].includes(pageSize))fail('分页参数不合法；每页仅支持20或50条');
 return transaction(pool,async client=>{
  await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await requireCurrentRole(client,actor.id,'viewer',false);
  const values=[corpId,search.trim(),releaseFrom||null,releaseTo||null];
  const scope=`FROM version_closures c JOIN managed_versions v ON v.id=c.managed_version_id JOIN source_projects p ON p.id=v.source_project_id WHERE ($1::text IS NULL OR p.corp_id=$1) AND ($2::text='' OR strpos(lower(v.display_name),lower($2))>0 OR strpos(lower(p.display_name),lower($2))>0) AND ($3::date IS NULL OR c.actual_release_day >= $3::date) AND ($4::date IS NULL OR c.actual_release_day <= $4::date)`;
  const total=(await client.query('SELECT count(*)::int AS total '+scope,values)).rows[0].total,totalPages=Math.max(1,Math.ceil(total/pageSize));page=Math.min(page,totalPages);
  const closures=(await client.query(`SELECT c.managed_version_id,c.outcome,to_char(c.actual_release_day,'YYYY-MM-DD') AS actual_release_day,c.archive_selected,c.closed_at,c.closed_by,jsonb_build_object('legacy',c.evidence->'legacy','risks',c.evidence->'risks','anomalies',c.evidence->'anomalies','critical',c.evidence->'critical','reason',c.evidence->'reason','cutoff',c.evidence->'cutoff','riskDisposition',c.evidence->'riskDisposition','legacyDisposition',c.evidence->'legacyDisposition') AS evidence,v.display_name,p.display_name AS project_name `+scope+' ORDER BY c.closed_at DESC,c.managed_version_id DESC LIMIT $5 OFFSET $6',[...values,pageSize,(page-1)*pageSize])).rows;
  const events=(await client.query(`SELECT e.id,e.managed_version_id,e.action,e.actor_id,e.occurred_at,e.reason,e.before_state,e.after_state,e.details-'reviewedSnapshot' AS details,v.display_name FROM version_lifecycle_events e JOIN managed_versions v ON v.id=e.managed_version_id JOIN source_projects p ON p.id=v.source_project_id WHERE e.action IN ('stop','resume') AND ($1::text IS NULL OR p.corp_id=$1) ORDER BY e.occurred_at DESC`,[corpId])).rows;
  return {closures,events,pagination:{page,pageSize,total,totalPages}};
 });
}
export async function changeLifecycle(pool,actor,id,input){return transaction(pool,async client=>{
 await requireCurrentRole(client,actor.id,'admin');
 if(!uuid(id))fail('版本标识不合法');
 // Share the source sync lock; reject busy work instead of allowing a late snapshot to overwrite closure.
 if(!(await client.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS locked',['version:'+id])).rows[0].locked)fail('版本正在同步，请完成后重试',409);
 await client.query('SELECT id FROM managed_versions WHERE id=$1 FOR UPDATE',[id]);
 // Feedback imports use this global lock, so closure and imports cannot commit out of order.
 await client.query('SELECT revision FROM management_state WHERE id=1 FOR SHARE');
 await client.query('SELECT pg_advisory_xact_lock(184112,6)');
 const preview=await inspect(client,id),v=preview.version,action=input.action;
 validateClosure(input,preview);
 if(input.token!==preview.token)fail('版本或配置已变化，请重新核对后提交',409);
 if(action==='resume'?v.lifecycle!=='stopped':action==='archive'?v.lifecycle!=='ended':v.lifecycle!=='enrolled'||v.resume_pending)fail('版本当前状态不允许此操作',409);
 if(action==='remove'&&preview.hasManagementData)fail('已有同步、反馈或通知数据，不能移除；请停止纳入',409);
 if(action==='stop'&&!preview.hasManagementData)fail('尚无管理数据，请使用移除',409);
 const after=action==='resume'?'enrolled':action==='stop'?'stopped':action==='remove'?'removed':'ended';
 let details={reason:input.reason,confirmed:true,trackingStart:v.sync_start_at,snapshotAt:v.last_success_at,ownerId:v.owner_id};
 if(action==='release'||action==='terminate'){
  if(action==='release'&&!(await client.query('SELECT 1 FROM people p JOIN identity_mappings i ON i.person_id=p.id WHERE p.id=$1 AND p.active AND i.enabled AND i.confirmed AND i.corp_id=$2',[v.owner_id,v.corp_id])).rowCount)fail('版本负责人身份待确认');
  const calendarDays=new Map(preview.evidence.calendar.map(day=>[day.day,day]));
  const changes=action==='release'?(await client.query("SELECT before_value FROM audit_events WHERE action='management.calendar.saved' AND occurred_at>$1 ORDER BY occurred_at DESC,id DESC",[input.actualDate+'T23:59:59.999+08:00'])).rows:[];
  for(const change of changes){const old=change.before_value;if(!old?.day)fail('无法还原上线时工作日历，请先核对配置记录',409);if(old.working===null)calendarDays.delete(old.day);else calendarDays.set(old.day,old);}
  const baselines=(await client.query('SELECT b.* FROM plan_baselines b JOIN work_items w ON w.id=b.work_item_id WHERE w.managed_version_id=$1',[id])).rows;
  const mappings=(await client.query('SELECT * FROM status_mappings WHERE source_project_id=$1',[v.source_project_id])).rows;
  const exemptions=(await client.query('SELECT e.* FROM function_exemptions e JOIN work_items w ON w.id=e.requirement_id WHERE w.managed_version_id=$1',[id])).rows;
  const actualCorrections=(await client.query('SELECT * FROM actual_time_corrections WHERE managed_version_id=$1',[id])).rows;
  const statusEvents=await loadFrozenStatusEvents(client,v.source_project_id,preview.evidence.items,new Date().toISOString());
  const historyCoverage=(await client.query("SELECT i.work_item_id,i.status,i.updated_at AS completed_at,j.status AS job_status,j.current_status,j.requested_at AS read_started_at,(i.expected_stamp=COALESCE(w.source_updated_at::text,'')||':'||COALESCE(w.source_status_id,'')||':'||w.source_presence) AS matches FROM tb_sync_items i JOIN tb_sync_jobs j ON j.id=i.job_id JOIN work_items w ON w.id=i.work_item_id WHERE j.id=(SELECT id FROM tb_sync_jobs WHERE managed_version_id=$1 ORDER BY requested_at DESC,id DESC LIMIT 1)",[id])).rows;
  const historyProofs=frozenHistoryProofs(preview.evidence.items,new Date().toISOString()).map(proof=>{const read=historyCoverage.find(row=>row.work_item_id===proof.work_item_id);return {...proof,valid:proof.valid&&(!historyCoverage.length||Boolean(read?.status==='completed'&&read.current_status==='completed'&&read.matches&&read.job_status!=='cancelled'))};});
  const lifecycleChanges=(await client.query('SELECT id,action,reason,occurred_at,before_state,after_state FROM version_lifecycle_events WHERE managed_version_id=$1 ORDER BY occurred_at,id',[id])).rows;
  const correctionHistory=(await client.query("SELECT before_value,after_value,reason,occurred_at FROM audit_events WHERE action='actual_time.save' AND after_value->>'itemId' IN (SELECT id::text FROM work_items WHERE managed_version_id=$1) ORDER BY occurred_at,id",[id])).rows;
  const binding=(await client.query('SELECT status_names FROM source_bindings WHERE source_project_id=$1',[v.source_project_id])).rows[0];
  details={...input,historySchema:2,cutoff:action==='release'?input.actualDate+'T23:59:59.999+08:00':null,calendar:{days:[...calendarDays.values()],standardIntervals:standardWorkIntervals,capturedAt:new Date().toISOString(),historicalStatus:'按已记录配置变更还原'},snapshot:{...preview.evidence,baselines,mappings,exemptions,actualCorrections,statusEvents,historyProofs,historyCoverage,lifecycleChanges,correctionHistory,statusNames:binding?.status_names??{}}};
  delete details.token;delete details.restoreToken;
  if(action==='release')for(const name of ['legacy','risks','critical','anomalies'])details[name]=input[name].map(entry=>({...entry,title:preview[name].find(item=>item.id===entry.id).title}));
  await client.query('INSERT INTO version_closures(managed_version_id,outcome,actual_release_day,archive_selected,closed_by,evidence) VALUES($1,$2,$3,$4,$5,$6)',[id,action,action==='release'?input.actualDate:null,action==='release'&&input.archive,actor.id,details]);
 }else if(action==='resume'){
  const reviewed=(await client.query("SELECT snapshot FROM version_restore_previews WHERE token=$1 AND managed_version_id=$2 AND actor_id=$3 AND context_token=$4 AND created_at>clock_timestamp()-interval '15 minutes'",[input.restoreToken??'',id,actor.id,preview.token])).rows[0];
  if(!reviewed)fail('请先读取当前 TB 快照并复核，或预览已过期',409);
  const owner=(await client.query(`SELECT 1 FROM people p JOIN identity_mappings i ON i.person_id=p.id WHERE p.id=$1 AND p.active AND i.enabled AND i.confirmed AND i.corp_id=$2`,[input.ownerId,v.corp_id])).rowCount;
  if(!owner)fail('负责人身份未确认');
  details={...details,reviewedSnapshot:reviewed.snapshot,reviewSummary:input.reviewSummary,ownerId:input.ownerId,interruptionStart:v.stopped_at,interruptionEnd:new Date().toISOString()};
  await client.query('UPDATE managed_versions SET owner_id=$2,sync_start_at=clock_timestamp(),resume_pending=true WHERE id=$1',[id,input.ownerId]);
  await client.query("INSERT INTO tracking_periods(id,managed_version_id,started_at,reason) VALUES($1,$2,clock_timestamp(),$3)",[randomUUID(),id,input.reason]);
  await client.query("UPDATE source_sync_states SET last_status='never',next_due_at=clock_timestamp() WHERE managed_version_id=$1",[id]);
 }else if(action==='archive'){
  if(!(await client.query("UPDATE version_closures SET archive_selected=$2 WHERE managed_version_id=$1 AND outcome='release' AND archive_selected IS DISTINCT FROM $2 RETURNING managed_version_id",[id,input.archive])).rowCount)fail('留档选择未变化，或版本不允许调整',409);
  details={...details,previousArchive:preview.closure?.archive_selected,archive:input.archive};
 }
 if(!['resume','archive'].includes(action)){
  await client.query('UPDATE tracking_periods SET ended_at=clock_timestamp() WHERE managed_version_id=$1 AND ended_at IS NULL',[id]);
  await client.query("UPDATE notification_jobs SET status='cancelled',cancelled_at=clock_timestamp(),cancel_reason='版本退出日常管理' WHERE work_item_id IN (SELECT id FROM work_items WHERE managed_version_id=$1) AND status='planned'",[id]);
 }
 await client.query('UPDATE managed_versions SET lifecycle=$2,stopped_at=CASE WHEN $2=\'stopped\' THEN clock_timestamp() ELSE stopped_at END,stop_reason=CASE WHEN $2=\'stopped\' THEN $3 ELSE stop_reason END WHERE id=$1',[id,after,input.reason]);
 if(['release','terminate','stop','remove'].includes(action))await client.query("UPDATE tb_sync_jobs SET status='cancelled',error_detail='版本已退出日常同步范围',finished_at=clock_timestamp(),updated_at=clock_timestamp() WHERE managed_version_id=$1 AND status IN ('queued','current','history')",[id]);
 await client.query('INSERT INTO version_lifecycle_events(id,managed_version_id,action,actor_id,reason,before_state,after_state,details) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[randomUUID(),id,action,actor.id,input.reason,v.lifecycle,after,details]);
 await client.query('INSERT INTO audit_events(actor_id,action,before_value,after_value,reason) VALUES($1,$2,$3,$4,$5)',[actor.id,'version.'+action,{versionId:id,lifecycle:v.lifecycle},{versionId:id,lifecycle:after},input.reason]);
 return {saved:true,versionId:id,lifecycle:after,resumePending:action==='resume'};
 });}
