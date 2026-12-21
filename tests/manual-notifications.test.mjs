import test from 'node:test';import assert from 'node:assert/strict';
import {manualFixture} from './manual-notifications-fixture.mjs';
import {reconcilePendingReceipts} from '../app/manual-notifications.mjs';
import {previewQuestionnaire,sendQuestionnaire,reconcileQuestionnaire,confirmQuestionnaireResult,questionnaireRequestStatus} from '../app/manual-notifications.mjs';
import {readProgressFeedback} from '../app/progress-feedback.mjs';
import {recordNotificationAttempt,planNotifications} from '../app/notifications.mjs';
import {readAnomalies} from '../app/anomalies.mjs';
import {createApplication} from '../app/server.mjs';import {establishSession,authenticate} from '../app/security.mjs';
const enabled=!!process.env.VIKINGPM_TEST_CONFIG;
async function scenario(work){const f=await manualFixture();try{return await work(f);}finally{await f.cleanup();}}
const preview=f=>previewQuestionnaire(f.pool,f.owner,f.target,f.provider);
const send=(f,p)=>sendQuestionnaire(f.pool,f.owner,{confirmationId:p.confirmationId},f.provider,'fake');
test('writeback timeout, late success and concurrent readers keep one delivery and one receipt',{skip:!enabled},()=>scenario(async f=>{
 f.binding.receiptWriteback=true;
 const p=await preview(f);assert.equal(p.receiptMode,'writeback');
 const job=await send(f,p),tick=()=>reconcilePendingReceipts(f.pool,f.provider,'fake');
 assert.equal(await tick(),0);
 await f.pool.query("UPDATE notification_jobs SET planned_at=now()-interval '3 minutes' WHERE id=$1",[job.id]);
 assert.equal(await tick(),1);assert.equal((await preview(f)).lastResult.status,'unknown');
 assert.equal((await preview(f)).canSend,false);
 assert((await readAnomalies(f.pool,f.owner,{corpId:'fake'})).items.some(i=>i.section==='notification'));
 f.provider.reconcile=async()=>({source:'workflow_writeback',recordId:job.recordId,receiptAt:new Date().toISOString(),status:'sent'});
 assert.equal((await Promise.all([tick(),tick()])).reduce((x,y)=>x+y),1);
 const next=await preview(f);assert(next.canSend);assert.equal(next.lastResult.status,'sent');assert.equal(next.lastResult.resultSource,'workflow_writeback');
 assert.equal(f.calls().sendCalls,1);assert.equal(await tick(),0);
 assert.equal((await readAnomalies(f.pool,f.owner,{corpId:'fake'})).items.filter(i=>i.section==='notification').length,0);
}));
test('manual verification wins over late workflow read',{skip:!enabled},()=>scenario(async f=>{
 f.binding.receiptWriteback=true;
 const job=await send(f,await preview(f));
 f.provider.reconcile=async()=>{
   await verify(f,job);
   return {source:'workflow_writeback',recordId:job.recordId,receiptAt:new Date().toISOString(),status:'failed'};
 };
 assert.equal(await reconcilePendingReceipts(f.pool,f.provider,'fake'),0);
 const p=await preview(f);assert.equal(p.lastResult.status,'sent');assert.equal(p.lastResult.resultSource,'operator');
}));
test('writeback failure does not permit retry and legacy jobs stay manual',{skip:!enabled},()=>scenario(async f=>{
 const job=await send(f,await preview(f));
 const tick=()=>reconcilePendingReceipts(f.pool,f.provider,'fake');
 assert.equal(await tick(),0);assert.equal(f.calls().reconcileCalls,0);
 await f.pool.query("UPDATE notification_jobs SET delivery_binding=delivery_binding||jsonb_build_object('receiptWriteback',true) WHERE id=$1",[job.id]);
 f.provider.reconcile=async()=>({source:'workflow_writeback',recordId:job.recordId,receiptAt:new Date().toISOString(),status:'failed',safeToRetry:true});
 assert.equal(await tick(),1);
 const p=await preview(f);assert.equal(p.lastResult.status,'failed');assert.equal(p.canSend,false);assert.equal(p.lastResult.safeToRetry,false);
 assert.equal(f.calls().sendCalls,1);
}));
const verify=(f,r,extra={})=>confirmQuestionnaireResult(f.pool,f.owner,{jobId:r.id,expectedAttemptId:r.attemptId,recordId:r.recordId,executionId:'platform_execution_fake_1',result:'sent',confirmed:true,nonDeliveryConfirmed:false,...extra},'fake');

test('manual notification migration, preview, accepted receipt and replay preserve valid feedback',{skip:!enabled},()=>scenario(async f=>{
 await f.ingest();const before=(await f.pool.query('SELECT * FROM current_feedback')).rows;
 assert.equal(before.find(c=>c.work_item_id===f.target.workItemId).state,'valid');
 const p=await preview(f);assert.equal(p.canSend,true);assert.equal(p.message.hasValidFeedback,true);assert.equal(p.message.workItemNumber,'vkt-2');assert.equal(p.message.recipientName,'隔离执行者');assert(!JSON.stringify(p).includes('union_id'));
 const result=await send(f,p);assert.equal(result.status,'accepted');assert.equal(result.recordId,'record_fake_1');
 const replay=await send(f,p);assert.equal(replay.id,result.id);assert.equal(f.calls().sendCalls,1);
 assert.equal((await questionnaireRequestStatus(f.pool,f.owner,p.confirmationId,'fake')).result.id,result.id);
 assert.deepEqual((await f.pool.query('SELECT * FROM current_feedback')).rows,before);
 assert.equal((await preview(f)).canSend,false);
 await assert.rejects(recordNotificationAttempt(f.pool,f.owner,result.id,'sent'),{status:409});
 await planNotifications(f.pool,f.owner,f.version.id,'https://example.test/form');
 assert.equal((await f.pool.query('SELECT status FROM notification_jobs WHERE id=$1',[result.id])).rows[0].status,'accepted');
}));
test('manual notification denies viewer and cross-enterprise request and revoked permission',{skip:!enabled},()=>scenario(async f=>{
 await assert.rejects(previewQuestionnaire(f.pool,{...f.people.viewer,role:'owner'},f.target,f.provider),{status:403});
 await assert.rejects(previewQuestionnaire(f.pool,f.owner,{...f.target,corpId:'other'},f.provider),{status:404});
 const p=await preview(f);await f.pool.query("UPDATE access_grants SET role='viewer' WHERE person_id=$1",[f.owner.id]);
 await assert.rejects(send(f,p),{status:403});assert.equal(f.calls().sendCalls,0);
}));
test('owner and another administrator racing to send share one dispatch',{skip:!enabled},()=>scenario(async f=>{
 const admin={...f.people.viewer,role:'admin'};
 await f.pool.query("UPDATE access_grants SET role='admin' WHERE person_id=$1",[admin.id]);
 const a=await preview(f),b=await previewQuestionnaire(f.pool,admin,f.target,f.provider);
 const results=await Promise.allSettled([send(f,a),sendQuestionnaire(f.pool,admin,{confirmationId:b.confirmationId},f.provider,'fake')]);
 assert.deepEqual(results.map(r=>r.value?.status??r.reason.status).sort(),[409,'accepted']);
 assert.equal(f.calls().sendCalls,1);
 assert.equal((await f.pool.query("SELECT id FROM notification_jobs WHERE origin='manual'")).rowCount,1);
}));
for(const outcome of ['failed','unknown'])test('writeback anomaly and audit persist once for '+outcome,{skip:!enabled},()=>scenario(async f=>{
 f.binding.receiptWriteback=true;
 await f.ingest();
 const before=(await f.pool.query('SELECT * FROM current_feedback ORDER BY work_item_id')).rows;
 const p=await preview(f),job=await send(f,p);
 f.provider.reconcile=async()=>({source:'workflow_writeback',recordId:job.recordId,receiptAt:new Date().toISOString(),status:outcome==='failed'?'failed':'invalid'});
 const tick=()=>reconcilePendingReceipts(f.pool,f.provider,'fake');
 assert.equal(await tick(),1);
 assert.equal(await tick(),0);
 assert.equal((await send(f,p)).status,outcome);
 assert.equal((await preview(f)).canSend,false);
 assert.equal(f.calls().sendCalls,1);
 const issues=await readAnomalies(f.pool,f.owner,{corpId:'fake'});
 assert(issues.items.some(i=>i.section==='notification'&&i.kind===(outcome==='failed'?'投递失败':'投递结果待核对')));
 assert.equal((await f.pool.query("SELECT id FROM audit_events WHERE action='notification.manual.reconcile' AND after_value->>'jobId'=$1 AND after_value->>'status'=$2",[job.id,outcome])).rowCount,1);
 assert.deepEqual((await f.pool.query('SELECT * FROM current_feedback ORDER BY work_item_id')).rows,before);
}));
test('manual concurrent confirmations and duplicate click dispatch exactly once',{skip:!enabled},()=>scenario(async f=>{
 const a=await preview(f),b=await preview(f);const results=await Promise.allSettled([send(f,a),send(f,a),send(f,b)]);
 assert.equal(f.calls().sendCalls,1);assert(results.some(r=>r.status==='fulfilled'&&r.value.status==='accepted'));
 assert.equal((await f.pool.query("SELECT count(*)::int AS n FROM notification_jobs WHERE origin='manual'")).rows[0].n,1);
 assert(results.some(r=>r.status==='rejected'&&r.reason.status===409));
}));
for(const [name,change] of [
 ['executor',f=>f.pool.query("UPDATE work_items SET executor_source_id='other' WHERE id=$1",[f.target.workItemId])],
 ['identity',f=>f.pool.query('UPDATE identity_mappings SET enabled=false WHERE person_id=$1',[f.people.worker.id])],
 ['terminal',f=>f.pool.query("UPDATE work_items SET source_status_id='done',source_is_done=true WHERE id=$1",[f.target.workItemId])],
 ['future',f=>f.pool.query("UPDATE work_items SET source_status_id='future',planned_start_at='2099-01-01',planned_due_at='2099-02-01' WHERE id=$1",[f.target.workItemId])],
 ['feedback source',f=>f.pool.query('UPDATE feedback_sources SET enabled=false')],
 ['version',f=>f.pool.query("UPDATE managed_versions SET lifecycle='stopped' WHERE id=$1",[f.version.id])],
 ['title',f=>f.pool.query("UPDATE work_items SET title='确认后新标题' WHERE id=$1",[f.target.workItemId])],
 ['channel',async f=>{f.binding.senderName='确认后新身份';}],
 ['expired confirmation',f=>f.pool.query("UPDATE notification_confirmations SET expires_at=clock_timestamp()-interval '1 second'")]
])test('manual rejects changed '+name+' after confirmation',{skip:!enabled},()=>scenario(async f=>{
 const p=await preview(f);await change(f);await assert.rejects(send(f,p));assert.equal(f.calls().sendCalls,0);
}));
test('manual failure retry is controlled and stale confirmation cannot resend',{skip:!enabled},()=>scenario(async f=>{
 let calls=0;f.provider.send=async()=>{calls++;return calls===1?{status:'failed',safeToRetry:true}:{status:'accepted',recordId:'retry_record'};};
 const p=await preview(f),failed=await send(f,p);assert.equal(failed.status,'failed');assert.equal(failed.safeToRetry,true);
 const again=await send(f,p);assert.equal(again.status,'failed');assert.equal(calls,1);
 const fresh=await preview(f);assert.equal(fresh.canSend,true);assert.equal((await send(f,fresh)).status,'accepted');assert.equal(calls,2);
}));
test('unknown response is never resent; read-only reconciliation and audited manual platform result',{skip:!enabled},()=>scenario(async f=>{
 let writes=0;f.provider.send=async()=>{writes++;throw Error('private upstream failure');};
 const p=await preview(f),result=await send(f,p);assert.equal(result.status,'unknown');assert.equal((await preview(f)).canSend,false);
 await send(f,p);assert.equal(writes,1);
 const anomalies=await readAnomalies(f.pool,f.owner,{corpId:'fake'});assert(anomalies.items.some(i=>i.section==='notification'));
 const reconciled=await reconcileQuestionnaire(f.pool,f.owner,result.id,f.provider,'fake');assert.equal(reconciled.status,'accepted');assert.equal(writes,1);
 await assert.rejects(verify(f,reconciled,{recordId:'wrong_record'}),{status:409});
 const successful=await verify(f,reconciled);assert.equal(successful.status,'sent');assert.equal(successful.resultSource,'operator');
 assert.equal((await preview(f)).canSend,true);await assert.rejects(verify(f,reconciled),{status:409});
 assert((await f.pool.query("SELECT 1 FROM audit_events WHERE action='notification.manual.verified'")).rowCount);
 assert.equal((await readAnomalies(f.pool,f.owner,{corpId:'fake'})).items.filter(i=>i.section==='notification').length,0);
}));
test('manual platform failure without non-delivery proof stays blocked',{skip:!enabled},()=>scenario(async f=>{
 const result=await send(f,await preview(f));const failed=await verify(f,result,{result:'failed'});
 assert.equal(failed.safeToRetry,false);assert.equal((await preview(f)).canSend,false);
}));
test('manual confirmed platform non-delivery allows a fresh explicit retry',{skip:!enabled},()=>scenario(async f=>{
 const result=await send(f,await preview(f));const failed=await verify(f,result,{result:'failed',nonDeliveryConfirmed:true});
 assert.equal(failed.safeToRetry,true);assert.equal((await preview(f)).canSend,true);
}));
test('stale dispatch survives process loss and is reconciled without a new submission',{skip:!enabled},()=>scenario(async f=>{
 const result=await send(f,await preview(f));await f.pool.query("UPDATE notification_jobs SET status='sending',updated_at=clock_timestamp()-interval '2 minutes' WHERE id=$1",[result.id]);
 assert.equal((await preview(f)).lastResult.status,'unknown');assert.equal((await preview(f)).canSend,false);
 const recovered=await reconcileQuestionnaire(f.pool,f.owner,result.id,f.provider,'fake');assert.equal(recovered.status,'accepted');assert.equal(f.calls().sendCalls,1);
}));
test('manual HTTP rejects anonymous, viewer, CSRF, unknown fields and arbitrary recipients',{skip:!enabled},()=>scenario(async f=>{
 const config={host:'127.0.0.1',port:0,origin:'http://127.0.0.1',dingtalk:{corpId:'fake'},loginEnabled:true};
 const server=createApplication(f.pool,config,{notificationProvider:f.provider});await new Promise(r=>server.listen(0,'127.0.0.1',r));config.origin='http://127.0.0.1:'+server.address().port;
 try{
 const endpoint=config.origin+'/api/notifications/questionnaire/preview';
 assert.equal((await fetch(endpoint,{method:'POST'})).status,401);
 for(const [who,status] of [['viewer',403],['owner',403]]){const session=await establishSession(f.pool,{corpId:'fake',unionId:who,displayName:who});
 session.csrf=(await authenticate(f.pool,session.token)).csrf;
 const headers={'Content-Type':'application/json',cookie:'vpm_session='+session.token,origin:config.origin,...(who==='viewer'?{'x-csrf-token':session.csrf}:{})};
 assert.equal((await fetch(endpoint,{method:'POST',headers,body:JSON.stringify(f.target)})).status,status);}
 const session=await establishSession(f.pool,{corpId:'fake',unionId:'owner',displayName:'owner'});session.csrf=(await authenticate(f.pool,session.token)).csrf;const headers={'Content-Type':'application/json',cookie:'vpm_session='+session.token,origin:config.origin,'x-csrf-token':session.csrf};
 const bad=await fetch(endpoint,{method:'POST',headers,body:JSON.stringify({versionId:f.version.id,workItemId:f.target.workItemId,recipient:'other'})});assert.equal(bad.status,400);
 assert.equal(f.calls().sendCalls,0);
 }finally{await new Promise(r=>server.close(r));}
}));
test('permission changes also hide the manual entry from an old actor snapshot',{skip:!enabled},()=>scenario(async f=>{
 await f.pool.query("UPDATE access_grants SET role='viewer' WHERE person_id=$1",[f.owner.id]);
 const rows=await readProgressFeedback(f.pool,f.owner,{corpId:'fake',versionId:f.version.id});assert.equal(rows.items.find(r=>r.workItemId===f.target.workItemId).canPushQuestionnaire,false);
}));
test('dispatch rechecks channel after durable claim and cancels without sending',{skip:!enabled},()=>scenario(async f=>{
 let reads=0;const original=f.provider.settings;f.provider.settings=()=>{reads++;if(reads>=3)throw Error('channel disabled');return original();};
 const result=await send(f,await preview(f));assert.equal(result.status,'cancelled');assert.equal(f.calls().sendCalls,0);
}));
test('a later scheduled plan does not hide an unresolved manual notification',{skip:!enabled},()=>scenario(async f=>{
 const result=await send(f,await preview(f));await planNotifications(f.pool,f.owner,f.version.id,'https://example.test/form');
 const p=await preview(f);assert.equal(p.canSend,false);assert.equal(p.lastResult.id,result.id);
}));
test('platform execution IDs cannot be reused for another notification',{skip:!enabled},()=>scenario(async f=>{
 const first=await send(f,await preview(f));await verify(f,first);
 const second=await send(f,await preview(f));await assert.rejects(verify(f,second),{status:409});
}));
test('unsafe failure can later receive audited proof of non-delivery',{skip:!enabled},()=>scenario(async f=>{
 const first=await send(f,await preview(f)),failed=await verify(f,first,{result:'failed'});
 const corrected=await verify(f,failed,{result:'failed',nonDeliveryConfirmed:true});assert.equal(corrected.safeToRetry,true);assert.equal((await preview(f)).canSend,true);
 assert.equal((await f.pool.query("SELECT count(*)::int AS n FROM notification_attempts WHERE job_id=$1 AND result='failed'",[first.id])).rows[0].n,2);
}));
test('stale process claim is visible as a notification anomaly, never a retry instruction',{skip:!enabled},()=>scenario(async f=>{
 const result=await send(f,await preview(f));await f.pool.query("UPDATE notification_jobs SET status='sending',updated_at=clock_timestamp()-interval '2 minutes' WHERE id=$1",[result.id]);
 const issues=await readAnomalies(f.pool,f.owner,{corpId:'fake'});assert(issues.items.some(i=>i.section==='notification'&&i.kind==='投递结果待核对'));
}));
