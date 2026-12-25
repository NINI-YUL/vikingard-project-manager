import {scheduledActor,authorizeSync} from './version-source.mjs';
import {missedInitials,openRound,onResult} from './collection-rounds.mjs';
import {randomUUID} from 'node:crypto';
import {transaction,digest} from './database.mjs';
import {canonical} from './source-history.mjs';
import {Denied,requireCurrentRole} from './security.mjs';
import {progressFeedbackFromClient} from './progress-feedback.mjs';
import {buildProgressFormUrl} from '../scripts/dingtalk-progress-form-link.mjs';

const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const hash=v=>digest(JSON.stringify(canonical(v)));
const names={planned:'待发送',sending:'发送中',accepted:'接口已受理，等待核对平台结果',sent:'平台执行成功（人工核对）',failed:'明确失败',unknown:'结果未知，禁止重发',cancelled:'已取消'};
const active=['sending','accepted','unknown'];
function deadlineText(at) {
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(at).map(p=>[p.type,p.value]));
  return parts.year+'-'+parts.month+'-'+parts.day+' '+parts.hour+':'+parts.minute;
}
async function versionLock(client,versionId) {
  if(!(await client.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS locked',['version:'+versionId])).rows[0].locked)throw Object.assign(new Denied(409,'版本正在同步或处理通知，请稍后核对'),{versionBusy:true});
}
async function audit(client,actorId,action,jobId,versionId,after) {
  await client.query('INSERT INTO audit_events(actor_id,action,after_value,reason) VALUES($1,$2,$3,$4)',[actorId,action,{jobId,versionId,...after},'单工单反馈问卷；保留已有有效反馈']);
}
export async function jobView(client,job) {
  if(!job)return null;
  const attempt=(await client.query('SELECT id,result,attempted_at,detail,evidence FROM notification_attempts WHERE job_id=$1 ORDER BY attempted_at DESC,id DESC LIMIT 1',[job.id])).rows[0];
  const stale=job.status==='sending'&&Date.now()-new Date(job.updated_at).getTime()>60000;
  const status=stale?'unknown':job.status;
  const automatic=attempt?.evidence?.source==='workflow_writeback';
  const statusName=automatic?(status==='sent'?'平台执行成功（自动回写）':'发送节点失败（自动回写）'):names[status];
  return {id:job.id,status,statusName,receiptAt:attempt?.evidence?.receiptAt??null,createdAt:job.planned_at,updatedAt:job.updated_at,recordId:job.provider_record_id,attemptId:attempt?.id??null,detail:stale?'发送进程未记录最终结果；需先对账，禁止重发':attempt?.detail??null,executionId:attempt?.evidence?.executionId??null,resultSource:attempt?.evidence?.source??null,safeToRetry:job.safe_to_retry,origin:job.origin};
}
async function context(client,actor,{corpId,versionId,workItemId,now=new Date()},binding,{excludeJobId=null}={}) {
  const projection=await progressFeedbackFromClient(client,{...actor,role:'admin'},{corpId,versionId},now);
  const item=projection.items.find(i=>i.workItemId===workItemId);
  if(!item||item.collectionStatus!=='需要采集')throw new Denied(409,'工单已不满足当前采集资格，请重新读取进度反馈');
  const mapping=(await client.query(`SELECT e.person_id,e.executor_source_id,e.confirmed_at,i.union_id,p.display_name,w.planned_due_at,w.source_updated_at,w.last_synced_at
    FROM work_items w JOIN managed_versions v ON v.id=w.managed_version_id JOIN source_projects s ON s.id=v.source_project_id
    JOIN executor_identity_mappings e ON e.source_project_id=v.source_project_id AND e.executor_source_id=w.executor_source_id
    JOIN people p ON p.id=e.person_id JOIN identity_mappings i ON i.person_id=p.id
    WHERE w.id=$1 AND w.managed_version_id=$2 AND s.corp_id=$3 AND e.enabled AND p.active AND i.enabled AND i.confirmed AND i.corp_id=s.corp_id`,[workItemId,versionId,corpId])).rows;
  if(mapping.length!==1||mapping[0].person_id!==item.actualExecutorId)throw new Denied(409,'当前执行者身份映射异常，请先核对配置');
  const receiver=mapping[0],formUrl=buildProgressFormUrl(binding.formBaseUrl,{taskId:item.workItemNumber,taskTitle:item.workItemName});
  const message={versionId,versionName:item.versionName,requirementId:item.requirementId,requirementName:item.requirementName,workItemId,workItemNumber:item.workItemNumber,workItemName:item.workItemName,recipientName:receiver.display_name,senderName:binding.senderName,dueAt:receiver.planned_due_at?.toISOString()??null,title:'进度反馈：'+item.workItemName,body:'请更新任务的当前进度\n\n任务名称：'+item.workItemName+'\n任务截止时间：'+(receiver.planned_due_at?deadlineText(receiver.planned_due_at):'未配置')+'\n\n请点击下方按钮填写，预填信息无需修改',buttonName:'填写进度',formUrl,hasValidFeedback:!!item.latestValidFeedback};
  const latest=(await client.query("SELECT * FROM notification_jobs WHERE work_item_id=$1 AND ($2::uuid IS NULL OR id<>$2) ORDER BY CASE WHEN status IN ('sending','accepted','unknown') OR ((origin='manual' OR request_id IS NOT NULL) AND status='failed' AND NOT safe_to_retry) THEN 0 ELSE 1 END,planned_at DESC,id DESC LIMIT 1",[workItemId,excludeJobId])).rows[0];
  const last=await jobView(client,latest);
  const blocked=(await client.query("SELECT 1 FROM notification_jobs WHERE work_item_id=$1 AND ($2::uuid IS NULL OR id<>$2) AND (status IN ('sending','accepted','unknown') OR ((origin='manual' OR request_id IS NOT NULL) AND status='failed' AND NOT safe_to_retry)) LIMIT 1",[workItemId,excludeJobId])).rowCount>0;
  const facts={message,receiver,binding,feedbackId:item.latestValidFeedback?.id??null,latest:latest?{id:latest.id,status:latest.status,updatedAt:latest.updated_at,attemptId:last?.attemptId}:null};
  return {message,receiver,item,last,blocked,fingerprint:hash(facts)};
}
async function confirmationFingerprint(client,state,target){
  const {versionId,workItemId,skippedDecisionId}=target;
  if(skippedDecisionId===undefined)return state.fingerprint;
  const missed=(await missedInitials(client,versionId,new Date(),workItemId)).get(workItemId);
  if(target.retryJobId!==undefined||state.blocked||!missed||missed.decision_id!==skippedDecisionId||
    missed.person_id&&missed.person_id!==state.receiver.person_id)
    throw new Denied(409,'该跳过记录已不可补发，请刷新反馈采集列表');
  return 'skip:'+skippedDecisionId+':'+state.fingerprint;
}
async function retryRound(client,state,retryJobId){
  const job=state.last;
  if(!uuid(retryJobId)||job?.id!==retryJobId||job.status!=='failed'||!job.safeToRetry||state.blocked)
    throw new Denied(409,'该通知不符合补发条件，请刷新列表');
  const prior=(await client.query(`SELECT r.* FROM notification_jobs n JOIN collection_requests r ON r.id=n.request_id
    WHERE n.id=$1 AND n.kind='initial' AND NOT EXISTS(SELECT 1 FROM collection_requests later
      WHERE later.work_item_id=r.work_item_id AND later.started_at>r.started_at)`,[job.id])).rows[0];
  if(!prior||prior.person_id!==state.receiver.person_id||prior.executor_source_id!==state.receiver.executor_source_id||
    prior.sent_at||prior.outcome&&prior.outcome!=='failed'||Date.parse(state.item.latestValidFeedback?.submittedAt)>=+prior.started_at)
    throw new Denied(409,'执行者、轮次或反馈已变化，请刷新列表');
  return prior;
}
export async function previewQuestionnaire(pool,actor,target,provider) {
  if(!uuid(target.versionId)||!uuid(target.workItemId))throw new Denied(400,'通知对象不合法');
  return transaction(pool,async client=>{
    await requireCurrentRole(client,actor.id,'admin');await versionLock(client,target.versionId);
    const binding=provider.settings(),state=await context(client,actor,target,binding),confirmationId=randomUUID();
    if(target.retryJobId!==undefined)await retryRound(client,state,target.retryJobId);
    await client.query('INSERT INTO notification_confirmations(id,actor_id,work_item_id,version_id,fingerprint,retry_job_id) VALUES($1,$2,$3,$4,$5,$6)',[confirmationId,actor.id,target.workItemId,target.versionId,await confirmationFingerprint(client,state,target),target.retryJobId??null]);
    return {confirmationId,message:state.message,lastResult:state.last,canSend:!state.blocked,blockingReason:state.blocked?'已有发送中、待核对或不可安全重试的记录；请先核对原通知结果':null,expiresInSeconds:600,receiptMode:binding.receiptWriteback?'writeback':'operator',receiptNote:binding.receiptWriteback?'系统自动核对新通知的发送节点回写。受理不代表发送成功，发送成功不代表已读。':'平台执行结果目前由管理员查看原始日志后核对；写表成功仅表示受理，不代表发送成功或已读'};
  });
}
async function saveResult(client,actor,job,result,action='notification.manual.result') {
  if(job.origin==='scheduled')action=action.replace('.manual.','.scheduled.');
  const writeback=action.endsWith('.reconcile')&&validReceipt(job,result);
  const allowed=writeback?['sent','failed']:['accepted','failed','unknown','cancelled'];
  if(!allowed.includes(result?.status)||result.recordId!=null&&(typeof result.recordId!=='string'||result.recordId.length>200))result={status:'unknown',detail:'发送响应无法确认；禁止重发'};
  const detail={accepted:'中转表已受理，尚未确认平台执行结果',failed:'发送前检查失败，未提交通知',unknown:'发送结果未知，需对账；禁止重发',cancelled:'发送前资格或权限已变化，未提交'}[result.status];
  const evidence=writeback?{source:'workflow_writeback',recordId:result.recordId,receiptAt:result.receiptAt,workflowVersion:job.delivery_binding.workflowVersion}:{source:'record_api',recordId:result.recordId??null};
  await client.query('INSERT INTO notification_attempts(id,job_id,result,actor_id,provider_ref,detail,evidence) VALUES($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),job.id,result.status,actor?.id??null,result.recordId??job.provider_record_id??null,result.detail??detail,evidence]);
  const saved=(await client.query('UPDATE notification_jobs SET status=$2,provider_record_id=COALESCE($3,provider_record_id),safe_to_retry=$4,updated_at=clock_timestamp() WHERE id=$1 RETURNING *',[job.id,result.status,result.recordId??null,result.status==='failed'&&result.safeToRetry===true])).rows[0];
  await audit(client,actor?.id??null,action,job.id,job.message_snapshot.versionId,{status:result.status,...evidence});
  if(!result.keepRound)await onResult(client,saved);
  return jobView(client,saved);
}
export async function sendQuestionnaire(pool,actor,{confirmationId},provider,corpId) {
  if(!uuid(confirmationId))throw new Denied(400,'需要有效的发送确认');
  const claim=await transaction(pool,async client=>{
    await requireCurrentRole(client,actor.id,'admin');
    const confirmation=(await client.query('SELECT * FROM notification_confirmations WHERE id=$1 AND actor_id=$2 FOR UPDATE',[confirmationId,actor.id])).rows[0];
    if(!confirmation)throw new Denied(404,'发送确认不存在');
    if(confirmation.job_id){const job=(await client.query('SELECT * FROM notification_jobs WHERE id=$1',[confirmation.job_id])).rows[0];return {replayed:true,result:await jobView(client,job)};}
    if(new Date(confirmation.expires_at)<new Date())throw new Denied(409,'发送确认已过期，请重新打开确认窗口');
    await versionLock(client,confirmation.version_id);
    const binding=provider.settings(),target={versionId:confirmation.version_id,workItemId:confirmation.work_item_id,corpId},state=await context(client,actor,target,binding);
    if(confirmation.fingerprint.startsWith('skip:'))target.skippedDecisionId=confirmation.fingerprint.split(':')[1];
    if(state.blocked||await confirmationFingerprint(client,state,target)!==confirmation.fingerprint)throw new Denied(409,'工单、收件人或最近发送结果已变化，请重新确认');
    if(confirmation.retry_job_id){
      const prior=await retryRound(client,state,confirmation.retry_job_id);
      if(prior.outcome==='failed'){
        const reopened=await client.query("UPDATE collection_requests SET closed_at=NULL,outcome=NULL WHERE id=$1 AND outcome='failed' RETURNING id",[prior.id]);
        if(!reopened.rowCount)throw new Denied(409,'补发轮次已变化，请重新核对');
      }
      target.requestId=prior.id;
    }
    return claimJob(client,actor,target,state,binding,confirmationId);
  });
  return deliver(pool,actor,claim,provider);
}
async function claimJob(client,actor,target,state,binding,key,kind='initial') {
  const manual=actor.id!==scheduledActor,origin=manual?'manual':'scheduled',actorId=manual?actor.id:null;
  const now=target.now??new Date();
  const round=await openRound(client,target,state,now);
  if(target.requestId&&target.requestId!==round.id)throw new Denied(409,'采集轮次已变化');
  const job=(await client.query(`INSERT INTO notification_jobs(id,work_item_id,kind,recipient_person_id,recipient_union_id,form_url,due_at,status,source_key,origin,actor_id,message_snapshot,delivery_binding,request_id,planned_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,'sending',$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
    [randomUUID(),target.workItemId,kind,state.receiver.person_id,state.receiver.union_id,state.message.formUrl,state.message.dueAt,key,origin,actorId,state.message,binding,round.id,now])).rows[0];
  if(manual)await client.query('UPDATE notification_confirmations SET job_id=$2 WHERE id=$1',[key,job.id]);
  await client.query("INSERT INTO notification_attempts(id,job_id,result,actor_id,detail) VALUES($1,$2,'sending',$3,'发送请求已登记，尚未确认渠道结果')",[randomUUID(),job.id,actorId]);
  await audit(client,actorId,'notification.'+origin+'.request',job.id,target.versionId,{recipientPersonId:state.receiver.person_id,origin,requestId:round.id,kind,skippedDecisionId:target.skippedDecisionId});
  return {job,target,fingerprint:state.fingerprint};
}
export async function scheduledQuestionnaire(pool,target,provider,kind,key) {
  const actor={id:scheduledActor};
  const claim=await transaction(pool,async client=>{
    await authorizeSync(client,target.versionId,actor.id);
    await versionLock(client,target.versionId);
    const binding=provider.settings(),state=await context(client,actor,target,binding);
    if(state.blocked||state.receiver.person_id!==target.personId||state.receiver.executor_source_id!==target.executor||
       Date.parse(state.item.latestValidFeedback?.submittedAt)>=+target.since)throw new Denied(409,'反馈或通知资格已变化');
    const open=(await client.query('SELECT id FROM collection_requests WHERE work_item_id=$1 AND closed_at IS NULL',[target.workItemId])).rows[0];
    if((open?.id??null)!==(target.requestId??null))throw new Denied(409,'轮次已变化');
    return claimJob(client,actor,target,state,binding,key,kind);
  });
  return deliver(pool,actor,claim,provider);
}
async function deliver(pool,actor,claim,provider) {
  if(claim.replayed)return claim.result;
  let submitted=false;
  try {
    return await transaction(pool,async client=>{
      await authorizeSync(client,claim.target.versionId,actor.id);await versionLock(client,claim.target.versionId);
      const state=await context(client,actor,claim.target,provider.settings(),{excludeJobId:claim.job.id});
      if(state.blocked||state.fingerprint!==claim.fingerprint)throw new Denied(409,'发送前资格变化');
      const expired=()=>claim.target.expiresAt!=null&&+claim.target.clock()>claim.target.expiresAt;
      if(expired())return saveResult(client,null,claim.job,{status:'cancelled',detail:'已超出30分钟窗口，取消投递'});
      submitted=true;
      let result;try {result=await provider.send(claim.job,expired);}catch {result={status:'unknown'};}
      return saveResult(client,actor.id===scheduledActor?null:actor,claim.job,result);
    });
  } catch(error) {
    if(actor.id===scheduledActor&&!submitted){
      await transaction(pool,async client=>{
        await client.query("UPDATE notification_jobs SET source_key=source_key||':'||id WHERE id=$1",[claim.job.id]);
        await saveResult(client,null,claim.job,{status:'cancelled',keepRound:!!claim.target.requestId,detail:error.versionBusy?'版本占用，尚未提交，保留时点重试':'发送前资格变化，取消本次声明'});
      });
      throw error;
    }
    // The durable claim survives a crash or failed commit after a possible external write.
    return transaction(pool,client=>saveResult(client,actor.id===scheduledActor?null:actor,claim.job,{status:submitted?'unknown':'cancelled'}));
  }
}
async function scopedJob(client,actor,jobId,corpId) {
  await requireCurrentRole(client,actor.id,'admin');
  const job=(await client.query('SELECT n.* FROM notification_jobs n JOIN work_items w ON w.id=n.work_item_id JOIN managed_versions v ON v.id=w.managed_version_id JOIN source_projects s ON s.id=v.source_project_id WHERE n.id=$1 AND s.corp_id=$2 AND (n.origin=\'manual\' OR n.request_id IS NOT NULL) FOR UPDATE OF n',[jobId,corpId])).rows[0];
  if(!job)throw new Denied(404,'当前企业没有该问卷通知');
  return job;
}
export async function reconcileQuestionnaire(pool,actor,jobId,provider,corpId) {
  if(!uuid(jobId))throw new Denied(400,'通知记录不合法');
  return transaction(pool,async client=>{
    const job=await scopedJob(client,actor,jobId,corpId);
    if(!active.includes(job.status))return jobView(client,job);
    // Never race a live dispatch or repeat a potentially accepted external write.
    if(job.status==='sending'&&Date.now()-new Date(job.updated_at)<60000)throw new Denied(409,'发送请求仍在处理，请稍后核对');
    let result;try {result=await provider.reconcile(job);}catch {result={status:'unknown'};}
    result=receiptResult(job,result);
    return saveResult(client,actor,job,result,'notification.manual.reconcile');
  });
}
function validReceipt(job,result){
  return job.delivery_binding?.receiptWriteback&&result?.source==='workflow_writeback'&&['sent','failed'].includes(result.status)
    &&typeof result.recordId==='string'&&result.recordId.length>0&&result.recordId.length<=200
    &&(!job.provider_record_id||job.provider_record_id===result.recordId)&&Number.isFinite(Date.parse(result.receiptAt));
}
function receiptResult(job,result){
  if(job.delivery_binding?.receiptWriteback){
    if(validReceipt(job,result))return {...result,safeToRetry:false};
    if(result?.status==='accepted'&&(job.status==='unknown'||Date.now()-new Date(job.planned_at).getTime()>=120000))
      return {status:'unknown',recordId:result.recordId,detail:'未收到发送节点回写，禁止重发，请核对原始日志'};
  }
  return ['accepted','unknown'].includes(result?.status)?result:{status:'unknown'};
}

// Read outside the transaction. A newer operator decision always wins.
export async function reconcilePendingReceipts(pool,provider,corpId,includeOlder=true){
  const jobs=(await pool.query(`SELECT n.* FROM notification_jobs n JOIN work_items w ON n.work_item_id=w.id
    JOIN managed_versions v ON v.id=w.managed_version_id JOIN source_projects s ON s.id=v.source_project_id
    WHERE s.corp_id=$1 AND (n.origin='manual' OR n.request_id IS NOT NULL) AND n.delivery_binding->>'receiptWriteback'='true'
    AND (n.status='accepted' OR (n.status='sending' AND n.updated_at<now()-interval '60 seconds')
      OR (n.status='unknown' AND n.planned_at>now()-interval '24 hours' AND ($2::boolean OR n.planned_at>now()-interval '2 minutes')))
    ORDER BY n.planned_at DESC`,[corpId,includeOlder])).rows;
  let changes=0;
  for(const job of jobs){
    let read;
    try{read=await provider.reconcile(job);}catch{read={status:'unknown'};}
    const result=receiptResult(job,read);
    if(result.status===job.status&&(!result.recordId||job.provider_record_id===result.recordId))continue;
    await transaction(pool,async client=>{
      const current=(await client.query('SELECT * FROM notification_jobs WHERE id=$1 FOR UPDATE',[job.id])).rows[0];
      if(!current||current.status!==job.status||current.provider_record_id!==job.provider_record_id||+current.updated_at!==+job.updated_at)return;
      await saveResult(client,null,current,result,'notification.manual.reconcile');
      changes++;
    });
  }
  return changes;
}
export async function confirmQuestionnaireResult(pool,actor,input,corpId) {
  if(!uuid(input.jobId)||!uuid(input.expectedAttemptId)||!['sent','failed'].includes(input.result)||input.confirmed!==true||typeof input.executionId!=='string'||!/^[A-Za-z0-9_-]{5,200}$/.test(input.executionId)||typeof input.recordId!=='string'||!/^[A-Za-z0-9_-]{1,200}$/.test(input.recordId)||typeof input.nonDeliveryConfirmed!=='boolean')throw new Denied(400,'请核对中转记录、执行记录、发送节点结果和未送出证明');
  return transaction(pool,async client=>{
    const job=await scopedJob(client,actor,input.jobId,corpId),view=await jobView(client,job);
    if(view.attemptId!==input.expectedAttemptId||!['accepted','unknown','failed'].includes(job.status)||job.provider_record_id!==input.recordId)throw new Denied(409,'通知记录已变化或尚未核实中转记录，请先重新对账');
    if(input.result==='sent'&&input.nonDeliveryConfirmed)throw new Denied(400,'成功结果不能同时确认为未送出');
    const reused=(await client.query('SELECT id FROM notification_jobs WHERE provider_execution_id=$1 AND id<>$2',[input.executionId,job.id])).rowCount;
    if(reused||job.provider_execution_id&&job.provider_execution_id!==input.executionId)throw new Denied(409,'执行记录已用于另一通知或与原核对记录不一致');
    const evidence={source:'operator',executionId:input.executionId,recordId:input.recordId,matchedNotificationId:job.id,nonDeliveryConfirmed:input.nonDeliveryConfirmed,confirmed:true};
    await client.query('INSERT INTO notification_attempts(id,job_id,result,actor_id,provider_ref,detail,evidence) VALUES($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),job.id,input.result,actor.id,input.executionId,input.result==='sent'?'管理员核对原始执行日志：发送节点成功；未核实收件人已读':'管理员核对原始执行日志：发送失败'+(input.nonDeliveryConfirmed?'，确认消息未送出':'；未确认是否送出，禁止重发'),evidence]);
    const saved=(await client.query('UPDATE notification_jobs SET status=$2,safe_to_retry=$3,provider_execution_id=$4,updated_at=clock_timestamp() WHERE id=$1 RETURNING *',[job.id,input.result,input.result==='failed'&&input.nonDeliveryConfirmed,input.executionId])).rows[0];
    await audit(client,actor.id,'notification.manual.verified',job.id,job.message_snapshot.versionId,{result:input.result,...evidence});
    await onResult(client,saved);
    return jobView(client,saved);
  });
}
export async function questionnaireRequestStatus(pool,actor,confirmationId,corpId) {
  if(!uuid(confirmationId))throw new Denied(400,'发送确认不合法');
  return transaction(pool,async client=>{
    await requireCurrentRole(client,actor.id,'admin',false);
    const row=(await client.query('SELECT c.job_id FROM notification_confirmations c JOIN managed_versions v ON v.id=c.version_id JOIN source_projects p ON p.id=v.source_project_id WHERE c.id=$1 AND c.actor_id=$2 AND p.corp_id=$3',[confirmationId,actor.id,corpId])).rows[0];
    if(!row)throw new Denied(404,'发送确认不存在');
    return {result:row.job_id?await jobView(client,(await client.query('SELECT * FROM notification_jobs WHERE id=$1',[row.job_id])).rows[0]):null};
  });
}
