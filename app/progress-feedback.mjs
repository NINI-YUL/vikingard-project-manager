import {authorizeSync,scheduledActor} from './version-source.mjs';
import {transaction} from './database.mjs';
import {Denied,requireRole,requireCurrentRole} from './security.mjs';
import {managementResultsFromClient} from './management.mjs';
import {feedbackTaskIssues} from './feedback-state.mjs';
import {terminal,nextCollectionAt} from './management-engine.mjs';

const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const text=value=>typeof value==='string'?value:null;
const date=value=>value!=null&&Number.isFinite(new Date(value).getTime())?new Date(value).toISOString():null;
const labels={high:'高风险',watch:'需关注',normal:'正常',pending:'待开始',unknown:'未知'};
const issueNames={version:'版本未活跃或负责人待确认',sync:'最新来源数据尚未读取成功',period:'当前跟踪区间待确认',function:'职能或采集范围待确认',structure:'工单或所属需求的来源、结构待核对',status:'状态映射待确认或待验证',terminal:'工单完成或归档状态不允许采集',identity:'工单来源身份或编号信息待核对',mapping:'实际执行者的人员映射待确认或已停用',source:'反馈来源未配置或已停用'};

// Only project safe display fields; union IDs and raw source payloads never leave the service.
export function submissionView(row) {
  if(!row)return null;
  const fields=row.fields||{};
  const progress=row.accepted_progress_percent??row.progress_percent;
  const accepted=Boolean(row.history_id)&&(row.verdict==='valid'||row.verdict==='review'&&row.approved===true);
  return {id:row.revision_id,sourceRecordId:row.source_record_id,feedbackRecord:text(fields['反馈记录']),submittedTaskNumber:text(fields['TB工单id']),submittedTaskName:text(fields['任务']),submittedAt:date(row.submitted_at??(row.created_time!=null?Number(row.created_time):null)),submitterName:row.submitter_name||'待确认',progressPercent:Number.isInteger(progress)?progress:null,submittedProgress:text(fields['当前进度百分比'])??(typeof fields['当前进度百分比']==='number'?String(fields['当前进度百分比']):null),situation:row.situation??text(fields['当前情况']?.name),help:text(fields['所需协助']),note:row.note??['风险原因','预估延期时间','所需协助'].map(name=>name+'：'+(text(fields[name])||'未提供')).join('\n'),validationResult:row.verdict==='valid'?'校验通过':row.verdict==='review'?(accepted?'已复核通过':'等待复核'):row.verdict==='reject'?'校验未通过':'等待系统校验',verdict:row.verdict??null,adopted:accepted,wasAdopted:Boolean(row.history_id),reasons:Array.isArray(row.reasons)?row.reasons:[],sourcePresent:row.source_present!==false};
}

export function feedbackRow({fact,task,root,version,issues=[],current={},valid=null,latest=null,canManage=false}) {
  const notNeeded=fact.kind!=='professional'||terminal(fact.semantic);
  const deferredStart=!notNeeded&&!issues.length&&fact.risk?.level==='pending';
  const configIssues=issues.map(issue=>({code:issue.code,message:issueNames[issue.code]||issue.message}));
  const collectionStatus=notNeeded?'无需采集':configIssues.length?'暂无法采集':deferredStart?'待开始':'需要采集';
  const collectionStatusReason=notNeeded?(terminal(fact.semantic)?'工单已进入终态':'不属于核心专业子单采集范围'):configIssues.length?configIssues.map(i=>i.message).join('；'):deferredStart?'尚未到计划开始时间，暂不进入反馈风险判断':'核心专业子单，当前资格已确认';
  const riskApplicable=fact.kind==='professional';
  const riskLevel=fact.risk?.level==='pending'&&configIssues.length?'未知':labels[fact.risk?.level]||'未知';
  const review=current.state==='review'||latest&&(!latest.adopted||latest.sourcePresent===false);
  const unknown=[];
  if(riskApplicable&&riskLevel==='未知') {
    unknown.push(...configIssues);
    if(fact.planWorkingDays==null||!fact.plannedStartAt||!fact.plannedDueAt)unknown.push({code:'plan',message:'计划时间缺失、倒置或没有有效工作时段，无法比较进度'});
    if(review)unknown.push({code:'review',message:current.state==='review'?'同一时间的反馈内容存在冲突，需核对提交':latest?.reasons?.join('；')||'最近提交尚未通过校验，请核对提交'});
    if(!valid)unknown.push({code:'feedback',message:'暂无当前采用的有效反馈'});
    if(!unknown.length)unknown.push({code:'data',message:fact.risk?.reason||'风险依据不足，暂无法判断'});
  }
  const primary=unknown[0];
  const primaryUnknownCategory=!primary?null:['review'].includes(primary.code)?'review_submission':primary.code==='feedback'?'need_feedback':'config_or_data';
  const suggestedActionType=primary?.code==='mapping'?'people':primary?.code==='status'?'status':primary?.code==='plan'?'plan':primaryUnknownCategory==='review_submission'?'review':primaryUnknownCategory==='need_feedback'?'feedback':primary?'anomaly':'records';
  const actionTarget=suggestedActionType==='people'?(canManage?'#/config?section=people':null):suggestedActionType==='status'?(canManage?'#/config?section=status':null):suggestedActionType==='anomaly'?'#/anomalies?version='+version.id:null;
  return {versionId:version.id,versionName:version.display_name,requirementId:root?.id??null,requirementName:root?.title||'所属需求待核对',workItemId:fact.id,sourceTaskId:fact.sourceTaskId,workItemName:fact.title,workItemNumber:version.unique_id_prefix&&fact.key?version.unique_id_prefix+'-'+fact.key:fact.key||'编号未知',functionName:fact.functionName||'待确认',actualExecutorId:fact.executorPersonId||null,actualExecutorName:fact.executorName||'待确认',executorMappingStatus:issues.some(i=>i.code==='mapping')?'待确认':'已确认',collectionStatus,collectionStatusReason,latestValidFeedback:valid,latestSubmission:latest,submissionValidationResult:latest?.validationResult||'暂无提交',riskApplicable,feedbackHandlingStatus:notNeeded?'不适用':deferredStart?'尚未到采集时间':current.state==='review'?'有新提交待核对':latest&&!latest.adopted?(valid?'有新提交待核对':'最近提交未采用'):riskLevel==='未知'&&valid?'数据不足，暂无法判断':valid?'已有有效反馈':'暂无有效反馈',riskLevel,riskUnknownReason:primary?.message||null,primaryUnknownCategory,additionalUnknownReasons:[...new Set(unknown.slice(1).map(i=>i.message))],suggestedActionType,actionTarget};
}

const revisionsSql=`SELECT r.id AS record_id,r.source_record_id,r.created_time,r.source_present,r.work_item_id,r.latest_revision_id,v.id AS revision_id,v.raw_source->'fields' AS fields,
 f.verdict,f.reasons,f.progress_percent,EXISTS(SELECT 1 FROM feedback_reviews review WHERE review.validation_id=f.id) AS approved,h.progress_percent AS accepted_progress_percent,h.id AS history_id,h.submitted_at,h.situation,h.note,COALESCE(hp.display_name,rp.display_name) AS submitter_name
 FROM feedback_records r JOIN feedback_revisions v ON v.record_id=r.id
 LEFT JOIN LATERAL (SELECT * FROM feedback_validations f WHERE f.revision_id=v.id ORDER BY (f.id=r.current_validation_id) DESC,f.checked_at DESC,f.id DESC LIMIT 1) f ON true
 LEFT JOIN valid_feedback_history h ON h.revision_id=v.id LEFT JOIN people hp ON hp.id=h.submitter_id
 LEFT JOIN feedback_sources s ON s.id=r.source_id LEFT JOIN source_projects sp ON sp.id=s.source_project_id
 LEFT JOIN identity_mappings identity ON identity.union_id=r.created_by_union_id AND identity.corp_id=sp.corp_id
 LEFT JOIN people rp ON rp.id=identity.person_id`;

export async function readProgressFeedback(pool,actor,{corpId,versionId,workItemId=null},now=new Date()) {
  requireRole(actor,'viewer');
  if(!uuid(versionId)||(workItemId&&!uuid(workItemId)))throw new Denied(400,'反馈查询对象不合法');
  return transaction(pool,async client=>{
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    return progressFeedbackFromClient(client,actor,{corpId,versionId,workItemId},now);
  });
}

// Notification writers reuse this projection under the permission and version locks.
export async function progressFeedbackFromClient(client,actor,{corpId,versionId,workItemId=null,includeSchedule=false},now=new Date()) {
    if(actor.id===scheduledActor)await authorizeSync(client,versionId,actor.id,false);
    else await requireCurrentRole(client,actor.id,'viewer',false);
    const currentRole=actor.id===scheduledActor?null:(await client.query('SELECT role FROM access_grants WHERE person_id=$1',[actor.id])).rows[0]?.role;
    const version=(await client.query("SELECT v.*,p.corp_id,p.teambition_project_id,b.unique_id_prefix FROM managed_versions v JOIN source_projects p ON p.id=v.source_project_id LEFT JOIN source_bindings b ON b.source_project_id=p.id WHERE v.id=$1 AND p.corp_id=$2 AND v.lifecycle='enrolled' AND NOT v.resume_pending",[versionId,corpId])).rows[0];
    if(!version)throw new Denied(404,'当前可见活跃版本不存在');
    const management=await managementResultsFromClient(client,versionId,now,{includeActualTime:false});
    const items=(await client.query('SELECT * FROM work_items WHERE managed_version_id=$1',[versionId])).rows;
    const target=workItemId&&management.items.find(i=>i.id===workItemId);
    if(workItemId&&!target)throw new Denied(404,'当前版本中没有该工作单');
    const currents=(await client.query('SELECT c.* FROM current_feedback c JOIN work_items w ON w.id=c.work_item_id WHERE w.managed_version_id=$1',[versionId])).rows;
    const revisions=(await client.query(revisionsSql+` JOIN work_items w ON w.id=r.work_item_id WHERE w.managed_version_id=$1 AND ($2::uuid IS NULL OR w.id=$2) ${workItemId?'':'AND v.id=r.latest_revision_id'} ORDER BY r.created_time DESC NULLS LAST,r.id,v.observed_at DESC,v.id`,[versionId,workItemId])).rows;
    // Current points to an immutable history revision, which may differ from a later edited source row.
    const validRows=(await client.query(`SELECT c.work_item_id,c.state,v.id AS revision_id,v.raw_source->'fields' AS fields,h.id AS history_id,h.submitted_at,h.progress_percent,h.situation,h.note,p.display_name AS submitter_name,f.verdict,f.reasons,EXISTS(SELECT 1 FROM feedback_reviews review WHERE review.validation_id=f.id) AS approved,r.source_record_id FROM current_feedback c JOIN work_items w ON w.id=c.work_item_id JOIN valid_feedback_history h ON h.id=c.history_id JOIN feedback_revisions v ON v.id=h.revision_id JOIN feedback_records r ON r.id=v.record_id JOIN feedback_validations f ON f.id=h.validation_id JOIN people p ON p.id=h.submitter_id WHERE w.managed_version_id=$1`,[versionId])).rows;
    if(workItemId) {
      const records=revisions.map(submissionView),current=validRows.find(r=>r.work_item_id===workItemId);
      return {workItemId,workItemName:target.title,latestValidFeedback:submissionView(current),latestSubmission:submissionView(revisions.find(r=>r.revision_id===r.latest_revision_id)),history:records.filter(r=>r.wasAdopted),unadopted:records.filter(r=>!r.adopted)};
    }
    const mappings=(await client.query('SELECT e.*,p.active,p.display_name,i.enabled AS identity_enabled,i.confirmed,i.corp_id FROM executor_identity_mappings e JOIN people p ON p.id=e.person_id JOIN identity_mappings i ON i.person_id=p.id WHERE e.source_project_id=$1',[version.source_project_id])).rows;
    const statuses=(await client.query('SELECT * FROM status_mappings WHERE source_project_id=$1',[version.source_project_id])).rows;
    const periods=(await client.query('SELECT * FROM tracking_periods WHERE managed_version_id=$1',[versionId])).rows;
    const sources=(await client.query('SELECT enabled FROM feedback_sources WHERE source_project_id=$1',[version.source_project_id])).rows;
    const rounds=(await client.query(`SELECT DISTINCT ON (r.work_item_id) r.*,j.status AS delivery
      FROM collection_requests r JOIN work_items w ON w.id=r.work_item_id
      LEFT JOIN LATERAL(SELECT status FROM notification_jobs WHERE request_id=r.id ORDER BY planned_at DESC LIMIT 1) j ON true
      WHERE w.managed_version_id=$1 ORDER BY r.work_item_id,r.started_at DESC`,[versionId])).rows;
    const roots=management.items.filter(i=>management.requirements.some(r=>r.id===i.id));
    const collectionTimes=new Map(management.requirements.map(requirement=>{
      const rule=requirement.rules?.schedules,at=nextCollectionAt(now,rule?.value,management.calendar);
      return [requirement.id,{at,ruleSource:rule?.source??null,schedules:rule?.value??null,reason:at?null:'采集时间或工作日历不足以确定下一次时间，请核对配置'}];
    }));
    const rows=management.items.filter(fact=>roots.some(root=>root.sourceTaskId===fact.parentSourceTaskId)).map(fact=>{
      const task=items.find(i=>i.id===fact.id),root=roots.find(r=>r.sourceTaskId===fact.parentSourceTaskId),mapping=mappings.find(m=>m.executor_source_id===task?.executor_source_id);
      const issues=feedbackTaskIssues({task,items,version,prefix:version.unique_id_prefix,mapping,periods,sync:{last_status:management.sourceSyncStatus},status:statuses.find(s=>s.status_id===task?.source_status_id)},now.getTime());
      if(!sources.some(s=>s.enabled))issues.push({code:'source',message:issueNames.source});
      const row=feedbackRow({fact:{...fact,executorPersonId:mapping?.enabled&&mapping.active&&mapping.identity_enabled&&mapping.confirmed?mapping.person_id:null,executorName:mapping?.enabled&&mapping.active&&mapping.identity_enabled&&mapping.confirmed?mapping.display_name:null},task,root,version,issues,current:currents.find(c=>c.work_item_id===fact.id),valid:submissionView(validRows.find(r=>r.work_item_id===fact.id)),latest:submissionView(revisions.find(r=>r.work_item_id===fact.id)),canManage:['owner','admin'].includes(currentRole)});
      const round=rounds.find(r=>r.work_item_id===fact.id&&r.person_id===row.actualExecutorId&&r.executor_source_id===task.executor_source_id);
      let followUp=null;
      if(round&&row.collectionStatus==='需要采集'&&!['ineligible','cancelled'].includes(round.outcome)){
        const valid=row.latestValidFeedback;
        if(Date.parse(valid?.submittedAt)>=+round.started_at)followUp='本轮已反馈';
        else if(['unknown','accepted','sending'].includes(round.delivery))followUp='发送结果待核对';
        else if(!round.sent_at)followUp='尚未确认首发成功';
        else if(now>=(round.remind_at??round.escalate_at))followUp=valid?'本轮反馈未更新':'未反馈';
        else followUp=valid?'等待更新':'等待反馈';
      }
      return {...row,followUp,canPushQuestionnaire:['owner','admin'].includes(currentRole)&&row.collectionStatus==='需要采集',...(includeSchedule&&row.riskApplicable&&row.collectionStatus!=='无需采集'?{reportSchedule:collectionTimes.get(root?.id)}:{}),nextCollection:row.collectionStatus==='需要采集'?collectionTimes.get(root?.id)??{at:null,reason:'所属需求的采集规则待确认'}:null};
    });
    return {versionId,...(includeSchedule||actor.id===scheduledActor?{calendar:management.calendar}:{}),items:rows,unknownCount:rows.filter(r=>r.riskLevel==='未知'&&management.items.find(i=>i.id===r.workItemId)?.kind==='professional').length,calculatedAt:now};
}
