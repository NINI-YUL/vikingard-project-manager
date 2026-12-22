import {createHash} from 'node:crypto';
import {transaction} from './database.mjs';
import {Denied,requireCurrentRole} from './security.mjs';
import {managementResultsFromClient} from './management.mjs';
import {terminal} from './management-engine.mjs';

const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const actionNames={'collection.decision':'自动采集处理','notification.scheduled.request':'登记自动问卷','notification.scheduled.result':'自动问卷结果','notification.scheduled.reconcile':'核对自动问卷','personnel.position.change':'修改岗位归属','identity.change':'修改人员身份','identity.create':'新增人员身份','access.change':'修改访问权限','access.bootstrap':'初始化访问名单','session.login':'登录校验通过','actual_time.save':'保存实际时间修正','work_item.deletion.confirmed':'人工确认删除','work_item.deletion.restored':'恢复工单跟踪','management.mapping.saved':'保存状态映射','management.mapping.verification':'验证状态映射恢复','management.calendar.saved':'保存工作日历','management.rule.saved':'保存规则','management.rules.saved':'保存规则','version.sync.failed':'同步失败','version.sync.succeeded':'同步成功','version.enroll':'纳入版本','version.owner.confirm':'确认版本负责人','feedback.read':'获取最新反馈','feedback.review.approved':'确认风险说明','feedback.executor.confirmed':'确认执行者映射','feedback.source.confirmed':'确认反馈来源','notification.manual.request':'手动推送反馈问卷','notification.manual.result':'记录真实发送结果','notification.manual.reconcile':'核对通知中转记录','notification.manual.verified':'人工核对平台发送结果','notification.plan':'更新通知计划','person.position.changed':'修改岗位归属','identity.changed':'修改人员身份','access.changed':'修改访问权限'};
const number=id=>'EX-'+String(id).padStart(6,'0');
const ref=(version,item)=>({id:item.id,projectId:version.source_project_id,versionId:version.id,versionName:version.display_name,sourceTaskId:item.sourceTaskId,number:item.key&&version.unique_id_prefix?version.unique_id_prefix+'-'+item.key:'编号待确认',title:item.title,manualDeletion:item.manualDeletion??null,sourcePresence:item.sourcePresence});
const taskKey=work=>work.projectId+':'+work.sourceTaskId;

// One issue can affect several tasks; counts never sum per-issue task counts.
export function anomalyCandidates(contexts,mappings,feedback,notifications) {
 const result=new Map();
 const add=(key,issue,works=[])=>{
  const old=result.get(key);
  if(old){if(!old.impact.includes(issue.impact))old.impact+='；'+issue.impact;for(const work of works)if(!old.works.some(w=>w.id===work.id))old.works.push(work);old.versionIds=[...new Set([...old.versionIds,...issue.versionIds])];if(old.versionIds.length>1)old.versionName='多个版本（'+old.versionIds.length+'个）';return;}
  result.set(key,{key,section:'task',owner:'系统管理员',unknownAffected:false,works:[...works],...issue});
 };
 for(const {version,management,error,rawItems=[],statuses=[]} of contexts) {
  if(error)continue;
  const base={projectId:version.source_project_id,versionIds:[version.id],versionName:version.display_name};
  if(version.last_status==='failed')add('sync:'+version.id,{...base,kind:'同步失败',object:version.display_name,impact:'本次同步失败，保留上次成功数据；当前范围可能不完整',unknownAffected:true,guide:'核对同步记录后，可使用顶部“获取最新TB”重新读取。',sourceCode:version.last_error_code||'SOURCE_READ_FAILED'},(management.items||[]).map(item=>ref(version,item)));
  for(const item of management.items||[]) {
   const raw=rawItems.find(row=>row.id===item.id),work=ref(version,item),status=statuses.find(s=>s.source_project_id===version.source_project_id&&s.status_id===raw?.source_status_id);
   if(!status?.semantic||status.recovery!=='verified')add('status:'+version.source_project_id+':'+(raw?.source_status_id||'missing'),{...base,kind:'状态映射与恢复',object:item.rawStatus||'来源状态未知',impact:'完成、计时、风险或通知判断待恢复验证',configSection:'status',guide:'在状态语义中补齐并保存映射，重新同步后使用已有验证入口。仅保存不代表恢复。',recovery:status?.recovery||'unmapped'},[work]);
   if(item.kind==='professional'&&item.sourcePresence==='current'&&!terminal(item.semantic)) {
    const mapping=mappings.find(m=>m.source_project_id===version.source_project_id&&m.executor_source_id===item.executorSourceId);
    if(!mapping?.enabled||!mapping.active||!mapping.identity_enabled||!mapping.confirmed||mapping.corp_id!==version.corp_id)add('identity:'+version.source_project_id+':'+(item.executorSourceId||item.id),{...base,kind:'人员映射待确认',object:item.executorName||'执行者身份待确认',impact:'相关工单的反馈资格和通知对象无法确认',configSection:'people',guide:'核实TB执行者与配置人员的真实关联。姓名、邮箱相似不能替代身份确认。',personId:mapping?.person_id||null},[work]);
   }
   for(const text of item.issues||[]) {
    if(text.includes('状态未映射'))continue;
    const kind=text.includes('职能')?'职能缺失':text.includes('计划时间缺失')?'必要计划时间缺失':text.includes('来源')||text.includes('删除')?'来源与恢复':text.includes('计划')||text.includes('日期')?'计划时间异常':'工单结构异常';
    const code=kind==='来源与恢复'?'source':kind==='职能缺失'?'function':kind==='必要计划时间缺失'?'missing-plan':kind==='计划时间异常'?'invalid-plan':'structure';
    add(code+':'+item.id,{...base,kind,object:item.title,impact:text,owner:code==='source'?'系统管理员':'需求负责人',guide:code==='source'?'核对来源权限、归档或删除事实；沿用已有人工确认删除和恢复入口。':'在TB中核实并补充对应数据，再同步校验。允许为空的字段不要求补齐。'},[work]);
   }
  }
 }
 for(const context of contexts)for(const row of context.conflicts||[]) {
  const item=context.management?.items.find(work=>work.id===row.work_item_id);
  if(!item||item.kind!=='professional'||terminal(item.semantic))continue;
  add('feedback-current:'+item.id,{section:'feedback',projectId:context.version.source_project_id,versionIds:[context.version.id],versionName:context.version.display_name,kind:'反馈数据冲突',object:item.title,impact:(row.reasons||[]).join('；')||'同刻反馈存在冲突，保留上次可确认的值',owner:'系统管理员',guide:'请执行者提交创建时间更晚且正确的反馈。同刻冲突不能人工放行，保留上次仍有效的确定值。',observedAt:row.checked_at},[ref(context.version,item)]);
 }
 for(const row of feedback) {
  if(row.superseded||((row.verdict==='valid'||row.approved)&&row.source_present))continue;
  const context=contexts.find(c=>c.version.id===row.version_id),item=context?.management?.items.find(w=>w.id===row.work_item_id);
  if(row.work_item_id&&(!item||terminal(item.semantic)||(item.kind!=='professional'&&row.previously_accepted)))continue;
  const works=item?[ref(context.version,item)]:[];
  add('feedback:'+row.record_id,{section:'feedback',projectId:row.source_project_id,versionIds:row.version_id?[row.version_id]:[],versionName:context?.version.display_name||'版本待确认',kind:!row.source_present?'反馈来源待核对':!row.work_item_id?'工单归属待确认':!row.verdict?'反馈待校验':row.verdict==='review'?'反馈待人工复核':'反馈校验失败',object:item?.title||'反馈记录归属待确认',impact:!row.source_present?'原始反馈来源当前缺失，需核对读取权限或记录状态':(row.reasons||[]).join('；')||'最新反馈尚未通过校验',owner:'系统管理员',unknownAffected:!row.work_item_id,guide:!row.work_item_id?'核对表单中的TB工单id，确认唯一关联后重新读取反馈。':row.verdict==='review'?'沿用已有反馈复核流程；普通有效反馈无需逐条审批。':'按校验原因核对来源数据和身份，再重新校验。保留原始反馈，不覆盖已有有效值。',validationId:row.validation_id,verdict:row.verdict,sourceRecordId:row.source_record_id,feedbackRecord:row.feedback_record||null,submittedTaskNumber:row.submitted_task_number||null,submittedTaskTitle:row.submitted_task_title||null,submittedAt:row.created_time!=null&&Number.isFinite(Number(row.created_time))?new Date(Number(row.created_time)).toISOString():null,progressPercent:row.progress_percent,observedAt:row.checked_at},works);
 }
 for(const row of notifications) {
  if(!row.attempt_id||row.status==='cancelled'||row.status==='sent'||!['failed','unknown'].includes(row.result))continue;
  const context=contexts.find(c=>c.version.id===row.version_id),item=context?.management?.items.find(w=>w.id===row.work_item_id);
  if(!item||item.kind!=='professional'||terminal(item.semantic))continue;
  add('notification:'+row.id,{section:'notification',projectId:row.source_project_id,versionIds:[row.version_id],versionName:context.version.display_name,kind:row.result==='unknown'?'投递结果待核对':'投递失败',object:item.title,impact:row.result==='unknown'?'发送结果未确认，不能判断执行者是否收到，也不能自动重发':'最近一次记录的投递结果为失败',owner:'系统管理员',guide:'核对已有投递记录和渠道回执。本页不发送通知，不自动重发。',jobId:row.id,attemptId:row.attempt_id,observedAt:row.attempted_at,result:row.result},[ref(context.version,item)]);
 }
 return [...result.values()].map(issue=>({...issue,versionIds:issue.versionIds.sort(),works:issue.works.sort((a,b)=>a.id.localeCompare(b.id))}));
}

async function readEvidence(client,corpId) {
 const versions=(await client.query("SELECT v.*,p.corp_id,s.last_status,s.last_error_code,b.unique_id_prefix FROM managed_versions v JOIN source_projects p ON p.id=v.source_project_id LEFT JOIN source_sync_states s ON s.managed_version_id=v.id LEFT JOIN source_bindings b ON b.source_project_id=p.id WHERE p.corp_id=$1 AND v.lifecycle='enrolled' AND NOT v.resume_pending ORDER BY v.id",[corpId])).rows;
 const contexts=[];
 for(const version of versions) {
  await client.query('SAVEPOINT anomaly_version');
  try {
   const management=await managementResultsFromClient(client,version.id,new Date(),{includeActualTime:false});
   contexts.push({version,management,...(!management.sourceSnapshotAt?{error:'该版本尚无成功同步快照，请先获取最新TB；当前异常数量未知'}:{})});
  } catch {await client.query('ROLLBACK TO SAVEPOINT anomaly_version');contexts.push({version,error:'当前版本计算事实读取失败，异常状态暂不变更'});}
  await client.query('RELEASE SAVEPOINT anomaly_version');
 }
 const ids=versions.map(v=>v.id),projects=[...new Set(versions.map(v=>v.source_project_id))];
 const rawItems=(await client.query('SELECT id,managed_version_id,source_status_id FROM work_items WHERE managed_version_id=ANY($1::uuid[])',[ids])).rows;
 const statuses=(await client.query('SELECT source_project_id,status_id,semantic,recovery FROM status_mappings WHERE source_project_id=ANY($1::uuid[])',[projects])).rows;
 const conflicts=(await client.query("SELECT c.work_item_id,c.reasons,c.checked_at,w.managed_version_id FROM current_feedback c JOIN work_items w ON w.id=c.work_item_id WHERE w.managed_version_id=ANY($1::uuid[]) AND c.state='review'",[ids])).rows;
 for(const context of contexts){context.conflicts=conflicts.filter(row=>row.managed_version_id===context.version.id);context.rawItems=rawItems.filter(w=>w.managed_version_id===context.version.id);context.statuses=statuses;}
 const mappings=(await client.query('SELECT e.*,p.active,i.enabled AS identity_enabled,i.confirmed,i.corp_id FROM executor_identity_mappings e JOIN people p ON p.id=e.person_id JOIN identity_mappings i ON i.person_id=p.id WHERE e.source_project_id=ANY($1::uuid[])',[projects])).rows;
 const feedback=(await client.query("SELECT r.id AS record_id,r.source_record_id,r.created_time,CASE WHEN jsonb_typeof(v.raw_source->'fields'->'反馈记录')='string' THEN v.raw_source->'fields'->>'反馈记录' END AS feedback_record,v.raw_source->'fields'->>'TB工单id' AS submitted_task_number,v.raw_source->'fields'->>'任务' AS submitted_task_title,r.source_present,r.work_item_id,s.source_project_id,w.managed_version_id AS version_id,f.id AS validation_id,f.verdict,f.reasons,f.progress_percent,f.checked_at,EXISTS(SELECT 1 FROM valid_feedback_history prior WHERE prior.revision_id=r.latest_revision_id) AS previously_accepted,EXISTS(SELECT 1 FROM current_feedback current JOIN valid_feedback_history h ON h.id=current.history_id WHERE current.work_item_id=r.work_item_id AND current.state='valid' AND h.submitted_at>to_timestamp(r.created_time::double precision/1000)) AS superseded,EXISTS(SELECT 1 FROM feedback_reviews review WHERE review.validation_id=f.id) AS approved FROM feedback_records r JOIN feedback_sources s ON s.id=r.source_id LEFT JOIN feedback_revisions v ON v.id=r.latest_revision_id LEFT JOIN feedback_validations f ON f.id=r.current_validation_id AND f.revision_id=r.latest_revision_id LEFT JOIN work_items w ON w.id=r.work_item_id WHERE s.source_project_id=ANY($1::uuid[]) AND s.enabled AND (r.work_item_id IS NULL OR w.managed_version_id=ANY($2::uuid[])) ORDER BY r.id",[projects,ids])).rows;
 const notifications=(await client.query("SELECT n.id,n.work_item_id,n.status,w.managed_version_id AS version_id,v.source_project_id,a.id AS attempt_id,CASE WHEN (n.origin='manual' OR n.request_id IS NOT NULL) AND n.status='sending' AND n.updated_at<clock_timestamp()-interval '1 minute' THEN 'unknown' ELSE a.result END AS result,a.attempted_at FROM notification_jobs n JOIN work_items w ON w.id=n.work_item_id JOIN managed_versions v ON v.id=w.managed_version_id LEFT JOIN LATERAL(SELECT id,result,attempted_at FROM notification_attempts WHERE job_id=n.id ORDER BY attempted_at DESC,id DESC LIMIT 1) a ON true WHERE w.managed_version_id=ANY($1::uuid[]) AND n.status NOT IN ('sent','cancelled') ORDER BY n.id",[ids])).rows;
 const candidates=anomalyCandidates(contexts,mappings,feedback,notifications);
 const failures=(await client.query('SELECT version_id,error_reason FROM collection_schedule WHERE version_id=ANY($1::uuid[]) AND error_reason IS NOT NULL',[ids])).rows;
 for(const failure of failures){
  const version=contexts.find(c=>c.version.id===failure.version_id)?.version;
  if(version)candidates.push({key:'collection:'+version.id,section:'notification',projectId:version.source_project_id,versionIds:[version.id],versionName:version.display_name,kind:'自动采集异常',object:version.display_name,impact:failure.error_reason,owner:'系统管理员',guide:'核对来源、版本负责人及通知渠道。结果未知时禁止重发。',unknownAffected:true,works:[]});
 }
 return {contexts,candidates};
}

async function scan(client,corpId) {
 await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['anomalies:'+corpId]);
 const {contexts,candidates}=await readEvidence(client,corpId),byKey=new Map(candidates.map(x=>[x.key,x]));
 const previous=(await client.query('SELECT * FROM anomaly_issues WHERE corp_id=$1 ORDER BY id',[corpId])).rows;
 const oldByKey=new Map(previous.map(x=>[x.issue_key,x]));
 const append=(id,key,action,result,actor=null,at=null)=>client.query('INSERT INTO anomaly_events(issue_id,event_key,action,result,actor_id,snapshot,occurred_at) SELECT $1,$2,$3,$4,$5,snapshot,COALESCE($6::timestamptz,clock_timestamp()) FROM anomaly_issues WHERE id=$1 ON CONFLICT(issue_id,event_key) DO NOTHING',[id,key,action,result,actor,at]);
 for(const issue of candidates) {
  const old=oldByKey.get(issue.key);
  const incomplete=new Set(contexts.filter(c=>c.error).map(c=>c.version.id));
  if(old&&old.version_ids.some(id=>incomplete.has(id))) {
   for(const work of old.snapshot.works)if(incomplete.has(work.versionId)&&!issue.works.some(w=>w.id===work.id))issue.works.push(work);
   issue.versionIds=[...new Set([...issue.versionIds,...old.version_ids.filter(id=>incomplete.has(id))])].sort();
   issue.works.sort((a,b)=>a.id.localeCompare(b.id)); issue.unknownAffected=true;
  }
  const digest=hash(issue);
  if(!old){const saved=(await client.query("INSERT INTO anomaly_issues(corp_id,issue_key,status,source_project_id,version_ids,snapshot,evidence_hash,audit_cursor) VALUES($1,$2,'open',$3,$4,$5,$6,(SELECT COALESCE(max(id),0) FROM audit_events)) RETURNING id",[corpId,issue.key,issue.projectId,issue.versionIds,issue,digest])).rows[0];await append(saved.id,'discovered','发现异常','待处理');}
  else if(old.status!=='open'||old.evidence_hash!==digest){await client.query("UPDATE anomaly_issues SET status='open',snapshot=$2,evidence_hash=$3,version_ids=$4,last_seen_at=clock_timestamp(),resolved_at=NULL WHERE id=$1",[old.id,issue,digest,issue.versionIds]);await append(old.id,'change:'+hash([digest,old.last_seen_at]),old.status==='open'?'异常证据更新':'异常重新出现','待处理');}
 }
 for(const old of previous.filter(x=>x.status==='open'&&!byKey.has(x.issue_key))) {
  if(contexts.some(c=>(c.error||c.version.last_status==='failed'||c.version.last_status==='running')&&old.version_ids.includes(c.version.id)))continue;
  let active=old.version_ids.length?contexts.some(c=>old.version_ids.includes(c.version.id)):contexts.some(c=>c.version.source_project_id===old.source_project_id);
  if(old.snapshot.works.length&&!old.snapshot.works.some(work=>contexts.some(c=>c.management?.items.some(item=>item.id===work.id))))active=false;
  if(old.snapshot.section==='notification'&&old.snapshot.jobId) {
   const job=(await client.query('SELECT status FROM notification_jobs WHERE id=$1',[old.snapshot.jobId])).rows[0];
   if(!job||job.status==='cancelled')active=false;
  }
  if(['feedback','notification'].includes(old.snapshot.section)&&old.snapshot.works.length&&!old.snapshot.works.some(work=>contexts.some(c=>c.management?.items.some(item=>item.id===work.id&&item.kind==='professional'&&!terminal(item.semantic)))))active=false;
  if(old.snapshot.section==='feedback'&&old.issue_key.startsWith('feedback:')) {
   const record=(await client.query('SELECT r.source_present,s.enabled FROM feedback_records r JOIN feedback_sources s ON s.id=r.source_id WHERE r.id=$1',[old.issue_key.slice('feedback:'.length)])).rows[0];
   if(!record?.source_present||!record.enabled)active=false;
  }
  await client.query('UPDATE anomaly_issues SET status=$2,resolved_at=clock_timestamp(),last_seen_at=clock_timestamp() WHERE id=$1',[old.id,active?'resolved':'retired']);
  await append(old.id,'closed:'+hash(old.last_seen_at),active?'校验确认恢复':'退出当前管理范围',active?'已恢复':'停止当前跟踪');
 }
 const stored=(await client.query('SELECT * FROM anomaly_issues WHERE corp_id=$1 ORDER BY id',[corpId])).rows;
 if(stored.length) {
  // Audit IDs are not commit order; unique event keys also catch late commits.
  const links=(await client.query(
   "SELECT a.*,i.id AS issue_id FROM anomaly_issues i JOIN audit_events a ON a.occurred_at>=i.first_seen_at AND (i.status='open' OR a.occurred_at<=i.resolved_at) WHERE i.corp_id=$1 AND NOT EXISTS(SELECT 1 FROM anomaly_events e WHERE e.issue_id=i.id AND e.event_key='audit:'||a.id) AND ("
   +"(a.action LIKE 'version.sync.%' AND (i.version_ids::text[] @> ARRAY[a.after_value->>'versionId'] OR i.version_ids::text[] @> ARRAY[a.before_value->>'versionId'])) OR "
   +"(a.action LIKE 'work_item.deletion.%' AND EXISTS(SELECT 1 FROM jsonb_array_elements(i.snapshot->'works') w WHERE w->>'id'=a.after_value->>'itemId' OR w->>'id'=a.before_value->>'itemId')) OR "
   +"(i.snapshot->>'kind'='状态映射与恢复' AND a.action LIKE 'management.mapping.%' AND i.source_project_id::text IN (a.after_value->>'projectId',a.before_value->>'projectId',a.after_value->>'source_project_id',a.before_value->>'source_project_id')) OR "
   +"(i.snapshot->>'kind'='人员映射待确认' AND ((a.action LIKE 'feedback.%' AND i.source_project_id::text IN (a.after_value->>'projectId',a.before_value->>'projectId',a.after_value->>'source_project_id',a.before_value->>'source_project_id')) OR (a.action LIKE 'identity.%' AND i.snapshot->>'personId'=a.subject_id::text))) OR "
   +"(i.snapshot->>'section'='feedback' AND ((i.snapshot->>'validationId' IS NOT NULL AND i.snapshot->>'validationId'=a.after_value->>'validationId') OR (a.action LIKE 'feedback.%' AND (i.version_ids::text[] @> ARRAY[a.after_value->>'versionId'] OR i.version_ids::text[] @> ARRAY[a.before_value->>'versionId'] OR i.source_project_id::text IN (a.after_value->>'projectId',a.before_value->>'projectId',a.after_value->>'source_project_id',a.before_value->>'source_project_id')))))"
   +" OR (i.snapshot->>'section'='notification' AND a.action LIKE 'notification.%' AND i.snapshot->>'jobId'=a.after_value->>'jobId')"
   +") ORDER BY a.id,i.id",[corpId])).rows;
  for(const event of links) {
   await append(event.issue_id,'audit:'+event.id,event.action,event.action.endsWith('failed')||event.after_value?.verified===false?'未恢复':event.action.endsWith('saved')?'已保存，待验证':event.after_value?.verified===true?'已验证恢复':'已记录',event.actor_id,event.occurred_at);
   await client.query('UPDATE anomaly_issues SET audit_cursor=GREATEST(audit_cursor,$2::bigint) WHERE id=$1',[event.issue_id,event.id]);
  }
 }
 return {contexts,stored};
}

async function snapshot(pool,work) {
 for(let attempt=0;attempt<3;attempt++) {
  try {return await transaction(pool,async client=>{await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');return work(client);});}
  catch(error) {if(attempt===2||!(['40001','40P01'].includes(error.code)||(error.code==='23505'&&error.constraint==='anomaly_issues_corp_id_issue_key_key')))throw error;}
 }
}

export async function refreshAnomalies(pool,corpId) {
 if(typeof corpId!=='string'||!corpId)throw new Denied(400,'企业范围未确认');
 return snapshot(pool,client=>scan(client,corpId));
}

const feedbackImpactText = new Map([
 [
  "任务编号未唯一关联受控范围内的稳定任务",
  "无法找到对应的工单，请核对表单工单编号和是否在范围内"
 ],
 [
  "原始反馈来源当前缺失，需核对读取权限或记录状态",
  "本次未读取到这条反馈，请核对原记录和读取权限"
 ],
 [
  "原始来源记录当前缺失，待复核",
  "本次未读取到这条反馈，请核对原记录和读取权限"
 ],
 [
  "平台创建时间缺失或原记录创建时间发生变化",
  "反馈提交时间缺失或发生变化，请核对原记录"
 ],
 [
  "平台创建人发生变化",
  "反馈创建人发生变化，请核对原记录"
 ],
 [
  "平台创建时间晚于本次读取",
  "反馈提交时间晚于系统当前时间，请核对时间记录"
 ],
 [
  "版本未活跃或负责人未确认",
  "所属版本未纳管，或版本负责人尚未确认"
 ],
 [
  "当前来源读取未成功，反馈资格待重新核对",
  "最新 TB 数据获取失败，暂时无法确认这条反馈是否有效"
 ],
 [
  "提交不在当前已确认跟踪区间",
  "反馈提交时间不在当前版本跟踪时间范围内"
 ],
 [
  "不属于已确认职能的核心专业子单",
  "反馈的工单类型、职能不符合采集条件"
 ],
 [
  "任务或父需求来源结构待核对",
  "无法确认工单所属的需求，请核对工单和需求的来源数据"
 ],
 [
  "任务状态未确认、映射待恢复验证或已终态",
  "工单状态未确认、状态映射未验证，或工单已结束"
 ],
 [
  "任务完成或归档状态不允许反馈",
  "工单已完成、已归档，或完成状态无法确认"
 ],
 [
  "稳定任务身份、项目或可见编号证据不完整",
  "工单的来源 ID、项目或编号信息不完整或不一致"
 ],
 [
  "当前执行者的跨平台身份映射未确认或已停用",
  "工单执行者的 TB 与钉钉身份关联未确认或已停用"
 ],
 [
  "任务编号不匹配本次受控测试任务",
  "表单工单编号与对应 TB 工单不一致"
 ],
 [
  "任务标题与当前 Teambition 标题不匹配",
  "表单任务名称与当前 TB 工单名称不一致"
 ],
 [
  "平台创建人或提交人不是已确认执行者",
  "反馈创建人或表单提交人与工单执行者不一致"
 ],
 [
  "任务已终态、归档或状态未知",
  "工单已结束、已归档，或当前状态无法确认"
 ],
 [
  "平台提交时间无效",
  "反馈提交时间无效"
 ],
 [
  "进度必须能换算为 0–100 的整数百分比",
  "反馈进度格式不正确，请填写 0%～100% 的整数百分比"
 ],
 [
  "当前情况缺失或不支持",
  "“当前情况”未填写，或选项不受支持"
 ],
 [
  "风险原因、预估延期时间和所需协助未完整填写，需人工复核",
  "风险说明未填完整，请补充风险原因、预估延期时间和所需协助"
 ],
 [
  "风险原因、预估延期时间和所需协助需人工复核",
  "风险说明已提交，等待管理员复核"
 ],
 [
  "平台创建时间完全相同且内容冲突，保留上次仍有效的确定值，待复核",
  "同一时间存在内容不同的反馈，无法确定采用哪条；请重新提交正确反馈"
 ],
 [
  "同刻反馈存在冲突，保留上次可确认的值",
  "同一时间存在内容不同的反馈，无法确定采用哪条；请重新提交正确反馈"
 ],
 [
  "最近一次记录的投递结果为失败",
  "进度反馈通知发送失败，请查看发送记录"
 ],
 [
  "发送结果未确认，不能判断执行者是否收到，也不能自动重发",
  "进度反馈通知发送结果未知，请先核对回执，避免重复发送"
 ]
]);

// Translate presentation only; retain original validation evidence and lifecycle snapshots.
export function anomalyImpact(issue) {
 if(!['feedback','notification'].includes(issue.section))return issue.impact;
 if(issue.kind==='反馈待校验'&&issue.impact==='最新反馈尚未通过校验')return '这条反馈等待系统重新获取并校验';
 return issue.impact.split('；').map(reason=>feedbackImpactText.get(reason)||reason).join('；');
}

function redact(value,depth=0) {
 if(depth>6)return '[内容过长]';
 if(Array.isArray(value))return value.slice(0,50).map(v=>redact(v,depth+1));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).slice(0,50).map(([k,v])=>[k,/union|token|secret|password|csrf|url|raw_source|credential/i.test(k)?'[已隐藏]':redact(v,depth+1)]));
 return typeof value==='string'?value.replace(/https?:\/\/\S+|Bearer\s+\S+/gi,'[已隐藏]').slice(0,500):value;
}

function validateOptions({versionId,offset=0,kind='',from='',to=''}) {
 if(versionId&&!uuid(versionId)||!Number.isSafeInteger(offset)||offset<0||offset>1000000||typeof kind!=='string'||kind.length>50)throw new Denied(400,'异常查询参数不合法');
 for(const value of [from,to])if(value&&(value.startsWith('0000')||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value))throw new Denied(400,'审计日期不合法');
 if(from&&to&&from>to)throw new Denied(400,'开始日期不能晚于结束日期');
}

export async function readAnomalies(pool,actor,{corpId,versionId=null,kind='',offset=0,audit=false,from='',to=''}={}) {
 validateOptions({versionId,offset,kind,from,to});
 return snapshot(pool,async client=>{
  await requireCurrentRole(client,actor.id,audit?'admin':'viewer',false);
  if(!(await client.query('SELECT person_id FROM identity_mappings WHERE person_id=$1 AND corp_id=$2 AND enabled AND confirmed',[actor.id,corpId])).rowCount)throw new Denied(403,'当前人员不属于该企业范围');
  if(versionId&&!(await client.query('SELECT v.id FROM managed_versions v JOIN source_projects p ON p.id=v.source_project_id WHERE v.id=$1 AND p.corp_id=$2',[versionId,corpId])).rowCount)throw new Denied(404,'版本不存在');
  if(!(await client.query('SELECT 1 FROM identity_mappings WHERE person_id=$1 AND corp_id=$2 AND confirmed AND enabled',[actor.id,corpId])).rowCount)throw new Denied(403,'企业身份未确认');
  const {contexts,stored}=await scan(client,corpId);
  if(!audit&&versionId&&!contexts.some(c=>c.version.id===versionId))throw new Denied(404,'版本不存在或未纳管');
  if(audit){
   const records=(await client.query(
    "WITH entries AS (SELECT 'exception-'||e.id AS id,e.id AS sort_id,e.issue_id,e.snapshot->>'kind' AS kind,e.snapshot->>'object' AS object,e.action,e.result,COALESCE(p.display_name,'系统') AS actor,e.occurred_at,ARRAY(SELECT jsonb_array_elements_text(e.snapshot->'versionIds')::uuid) AS version_ids,e.snapshot,a.before_value,a.after_value,COALESCE(a.reason,'')::text AS reason FROM anomaly_events e JOIN anomaly_issues i ON i.id=e.issue_id LEFT JOIN people p ON p.id=e.actor_id LEFT JOIN audit_events a ON e.event_key='audit:'||a.id WHERE i.corp_id=$1 UNION ALL SELECT 'audit-'||a.id,a.id,NULL,'配置与系统记录',a.action,a.action,'已记录',COALESCE(p.display_name,'系统'),a.occurred_at,ARRAY(SELECT v.id FROM managed_versions v JOIN source_projects sp ON sp.id=v.source_project_id WHERE sp.corp_id=$1 AND (a.after_value->>'versionId'=v.id::text OR a.before_value->>'versionId'=v.id::text OR a.after_value->>'projectId'=v.source_project_id::text)),NULL,a.before_value,a.after_value,a.reason FROM audit_events a LEFT JOIN people p ON p.id=a.actor_id WHERE (EXISTS(SELECT 1 FROM identity_mappings m WHERE m.corp_id=$1 AND m.person_id=COALESCE(a.actor_id,a.subject_id)) OR EXISTS(SELECT 1 FROM managed_versions v JOIN source_projects sp ON sp.id=v.source_project_id WHERE sp.corp_id=$1 AND a.after_value->>'versionId'=v.id::text)) AND NOT EXISTS(SELECT 1 FROM anomaly_events e JOIN anomaly_issues i ON i.id=e.issue_id WHERE i.corp_id=$1 AND e.event_key='audit:'||a.id)) SELECT * FROM entries WHERE ($2::uuid IS NULL OR $2=ANY(version_ids)) AND ($3='' OR kind=$3) AND ($4='' OR occurred_at >= ($4||'T00:00:00+08:00')::timestamptz) AND ($5='' OR occurred_at < (($5||'T00:00:00+08:00')::timestamptz+interval '1 day')) ORDER BY occurred_at DESC,sort_id DESC,id DESC LIMIT 51 OFFSET $6",
    [corpId,versionId,kind,from,to,offset])).rows;
   return {types:[...new Set(stored.map(i=>i.snapshot.kind)),'配置与系统记录'].sort(),items:records.slice(0,50).map(e=>({id:e.id,issueNumber:e.issue_id?number(e.issue_id):null,kind:e.kind,object:e.issue_id?[e.kind,e.object,e.snapshot?anomalyImpact(e.snapshot):null].filter(Boolean).join(' · '):'配置与系统记录',action:actionNames[e.action]||e.action,result:e.result,actor:e.actor,occurredAt:e.occurred_at,changes:e.before_value||e.after_value?redact({before:e.before_value,after:e.after_value}):null,reason:redact(e.reason)})),nextOffset:records.length>50?offset+50:null};
  }
  const current=stored.filter(i=>i.status==='open'&&(!versionId||i.version_ids.includes(versionId)));
  const items=current.filter(i=>!kind||i.snapshot.kind===kind).map(i=>({...i.snapshot,impact:anomalyImpact(i.snapshot),id:i.id,number:number(i.id),firstSeenAt:i.first_seen_at,lastSeenAt:i.last_seen_at}));
  const works=new Set(current.flatMap(i=>i.snapshot.works.map(taskKey))),errors=contexts.filter(c=>c.error&&(!versionId||c.version.id===versionId)).map(c=>({versionId:c.version.id,message:c.error}));
  const perVersion=contexts.map(({version,error})=>{const group=current.filter(i=>i.version_ids.includes(version.id));return {versionId:version.id,pending:error?null:group.length,affected:error||group.some(i=>i.snapshot.unknownAffected)?null:new Set(group.flatMap(i=>i.snapshot.works.map(taskKey))).size,types:[...new Set(group.map(i=>i.snapshot.kind))].map(kind=>[kind,group.filter(i=>i.snapshot.kind===kind).length])};});
  return {items,perVersion,types:[...new Set(current.map(i=>i.snapshot.kind))].sort(),metrics:{pending:errors.length?null:current.length,affected:errors.length||current.some(i=>i.snapshot.unknownAffected)?null:works.size,knownAffected:works.size,pendingMappings:errors.length?null:current.filter(i=>i.snapshot.kind==='人员映射待确认').length},errors,checkedAt:new Date(),unassigned:stored.filter(i=>i.status==='open'&&!i.version_ids.length).length};
 });
}
