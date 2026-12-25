import {collectionReport} from '../app/collection-report.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {manualFixture} from './manual-notifications-fixture.mjs';
import {runCollection} from '../app/collection-worker.mjs';
import {deadlines} from '../app/collection-rounds.mjs';
import {previewQuestionnaire,sendQuestionnaire} from '../app/manual-notifications.mjs';

const at=(time,day=22)=>new Date('2026-12-'+day+'T'+time+':00+08:00');
test('北京时间提醒和升级，调休、跨日及晚间手动首发',()=>{
  assert.deepEqual(deadlines(at('10:00'),{}),{remind:at('17:30').toISOString(),escalate:at('09:30',23).toISOString()});
  for(const time of ['17:30','23:30'])assert.deepEqual(deadlines(at(time),{}),{remind:null,escalate:at('09:30',23).toISOString()});
  assert.deepEqual(deadlines(at('08:30',26),{}),{remind:null,escalate:at('09:30',28).toISOString()});
  assert.equal(deadlines(at('10:00',25),{'2026-12-26':true}).escalate,at('09:30',26).toISOString());
  assert.equal(deadlines(at('10:00'),{'2026-12-23':false}).escalate,at('09:30',24).toISOString());
});
const scenario=(name,work)=>test(name,{skip:!process.env.VIKINGPM_TEST_CONFIG},async t=>{
  t.mock.method(Date,'now',()=>+at('23:59',31));
  const f=await manualFixture();
  t.after(f.cleanup);
  await f.pool.query("UPDATE tracking_periods SET started_at='2026-11-01'");
  const records=[],sent=[],summaries=[];
  let reads=0;
  f.binding.receiptWriteback=true;
  f.provider.send=async job=>{sent.push(job.kind);return {status:'accepted',recordId:job.id};};
  f.provider.reconcile=async job=>({status:'sent',recordId:job.id,source:'workflow_writeback',receiptAt:job.planned_at.toISOString()});
  f.provider.sendSummary=async batch=>{summaries.push(batch);return {status:'sent'};};
  const opts={corpId:'fake',provider:f.provider,source:f.source,readRecords:async()=>{reads++;return records;}};
  const run=(time,day)=>runCollection(f.pool,opts,at(time,day));
  const state=async()=> (await f.pool.query('SELECT * FROM collection_requests ORDER BY started_at')).rows;
  await work({...f,opts,run,state,sent,summaries,records,reads:()=>reads});
});
scenario('正常首发、单次提醒、管理员汇总及重复恢复',async({run,sent,summaries,state,pool})=>{
  await run('10:00');
  assert.deepEqual(sent,['initial'],JSON.stringify((await pool.query('SELECT error_reason FROM collection_schedule')).rows));
  await run('10:01');
  assert.ok((await state())[0].sent_at);
  await run('17:30');
  await run('17:31');
  await run('09:30',23);
  await run('09:31',23);
  assert.deepEqual(sent,['initial','reminder']);
  assert.equal(summaries.length,1);
  assert.equal(summaries[0].recipient,'owner');
  assert.equal((await state())[0].outcome,'escalated');
});
scenario('遗漏30分钟可发，超过窗口跳过，重复执行无重复发送',async({run,sent,pool})=>{
  await run('09:40');
  await run('10:31');
  assert.equal(sent.length,0);
  assert.ok((await pool.query("SELECT 1 FROM audit_events WHERE reason LIKE '%30分钟%'")).rowCount);
  await Promise.all([run('10:30',24),run('10:30',24)]);
  assert.deepEqual(sent,['initial']);
});
scenario('提交后补读，停止催办，保留历史并允许新一轮',async({run,sent,records,state,reads})=>{
  await run('10:00');
  await run('10:01');
  records.push({id:'one',createdTime:+at('10:10'),createdBy:{unionId:'worker'},fields:{'TB工单id':'vkt-2','任务':'隔离客户端联调','提交人':{unionId:'worker'},'当前进度百分比':0.45,'当前情况':{name:'进度正常'}}});
  const before=reads();
  await run('10:14');
  assert.equal(reads(),before);
  await run('10:16');
  await run('17:30');
  assert.equal((await state())[0].outcome,'answered');
  await run('10:00',24);
  assert.deepEqual(sent,['initial','initial']);
});
scenario('自动发出后旧手动确认失效',async f=>{
  const preview=await previewQuestionnaire(f.pool,f.owner,f.target,f.provider);
  await f.run('10:00');
  await assert.rejects(sendQuestionnaire(f.pool,f.owner,preview,f.provider,'fake'));
  assert.equal(f.sent.length,1);
});
scenario('明确未送出的失败依次等待1、5、30分钟，只重试三次',async f=>{
  let calls=0;
  f.provider.send=async()=>{calls++;return {status:'failed',safeToRetry:true};};
  for(const time of ['10:00','10:01','10:05','10:06','10:35','10:36','10:37'])await f.run(time);
  assert.equal(calls,4);
  assert.equal((await f.state())[0].outcome,'failed');
});
scenario('中断后仅查回执，未知结果不重发，不升级管理员',async f=>{
  await f.run('10:00');
  await f.pool.query("UPDATE notification_jobs SET status='sending',updated_at=clock_timestamp()-interval '2 minutes'");
  f.provider.reconcile=async()=>({status:'unknown'});
  f.opts.recovery=true;
  await f.run('17:30');
  await f.run('09:30',23);
  assert.equal((await f.pool.query("SELECT status FROM notification_jobs")).rows[0].status,'unknown');
  assert.equal(f.sent.length,1);
  assert.equal(f.summaries.length,0);
});
scenario('读表中断暂停提醒，恢复补读后不重复发送',async f=>{
  await f.run('10:00');
  f.opts.readRecords=async()=>{throw Error('fixture offline');};
  await f.run('17:30');
  assert.equal(f.sent.length,1);
  f.opts.readRecords=async()=>[];
  f.opts.recovery=true;
  await f.run('17:34');
  await f.run('17:35');
  assert.deepEqual(f.sent,['initial','reminder']);
});
scenario('更换执行者停止本轮，新执行者等下次采集',async f=>{
  await f.run('10:00');
  await f.pool.query('UPDATE executor_identity_mappings SET person_id=$1',[f.people.viewer.id]);
  await f.run('17:30');
  assert.equal((await f.state())[0].outcome,'ineligible');
  assert.equal(f.sent.length,1);
  await f.run('10:00',24);
  assert.equal((await f.state())[1].person_id,f.people.viewer.id);
});
scenario('任务完成停止提醒',async f=>{
  await f.run('10:00');
  const read=f.source.read;
  f.source.read=async()=>{const data=await read();Object.assign(data.items[1],{isDone:true,sourceStatusId:'done',status:'已完成'});return data;};
  await f.run('17:30');
  assert.equal((await f.state())[0].outcome,'ineligible');
  assert.equal(f.sent.length,1);
});
scenario('未知管理员汇总不重复交付，即使重复恢复',async f=>{
  let count=0;
  f.provider.sendSummary=async()=>{count++;throw Error('timeout');};
  await f.run('10:00');
  await f.run('09:30',23);
  await f.run('09:31',23);
  assert.equal(count,1);
  assert.equal((await f.pool.query('SELECT status FROM collection_escalations')).rows[0].status,'unknown');
});
scenario('发送后事务回滚保留声明和未知结果',async f=>{
  await f.pool.query(`CREATE FUNCTION break_receipt() RETURNS trigger AS $$ BEGIN
    IF NEW.status='accepted' THEN RAISE EXCEPTION 'mock rollback'; END IF;
    RETURN NEW; END $$ LANGUAGE plpgsql;
    CREATE TRIGGER fail_commit BEFORE UPDATE ON notification_jobs FOR EACH ROW EXECUTE FUNCTION break_receipt()`);
  await f.run('10:00');
  assert.equal((await f.pool.query('SELECT status FROM notification_jobs')).rows[0].status,'unknown');
  await f.run('10:01');
  assert.equal(f.sent.length,1);
});
scenario('历史本地计划不进入新调度，不改原状态',async f=>{
  const {planNotifications}=await import('../app/notifications.mjs');
  await planNotifications(f.pool,f.owner,f.version.id,f.binding.formBaseUrl);
  await f.run('10:00');
  await f.run('10:01');
  assert.equal((await f.pool.query("SELECT * FROM notification_jobs WHERE request_id IS NULL AND status='planned'")).rowCount,1);
  assert.deepEqual(f.sent,['initial']);
});
scenario('手动确认与定时请求并发，只有一次渠道调用',async f=>{
  const preview=await previewQuestionnaire(f.pool,f.owner,f.target,f.provider);
  const result=await Promise.allSettled([f.run('10:00'),sendQuestionnaire(f.pool,f.owner,preview,f.provider,'fake')]);
  assert.ok(result.some(r=>r.status==='fulfilled'));
  assert.equal(f.sent.length,1);
  assert.equal((await f.state()).length,1);
});
scenario('网站待跟进跨日展示，不发送管理员消息，不产生渠道异常',async f=>{
  delete f.provider.sendSummary;
  await f.run('10:00');
  await f.run('09:30',23);
  assert.deepEqual(f.sent,['initial']);
  assert.equal((await f.pool.query('SELECT error_reason FROM collection_schedule')).rows[0].error_reason,null);
  const report=()=>collectionReport(f.pool,f.owner,'fake',{},at('09:31',23));
  const count=async()=> (await collectionReport(f.pool,f.owner,'fake',{follow:'count'},at('09:31',23))).count;
  assert.equal((await report()).rows.length,0);
  assert.equal((await report()).followUps[0].reminder,'待跟进');
  assert.equal(await count(),1);
  await assert.rejects(collectionReport(f.pool,f.people.viewer,'fake',{follow:'count'}),{status:403});
  await f.run('09:31',23);
  assert.equal(await count(),1);
  assert.equal((await f.pool.query('SELECT * FROM collection_escalations')).rowCount,0);
  f.records.push({id:'late',createdTime:+at('09:32',23),createdBy:{unionId:'worker'},fields:{'TB工单id':'vkt-2','任务':'隔离客户端联调','提交人':{unionId:'worker'},'当前进度百分比':0.45,'当前情况':{name:'进度正常'}}});
  await f.run('09:46',23);
  assert.equal(await count(),0);
  assert.equal((await report()).followUps.length,0);
  assert.equal((await f.state())[0].outcome,'answered');
  const {refreshAnomalies}=await import('../app/anomalies.mjs');
  await refreshAnomalies(f.pool,'fake');
  assert.equal((await f.pool.query("SELECT 1 FROM anomaly_issues WHERE issue_key LIKE 'collection:%' AND status='open'")).rowCount,0);
});
scenario('恢复补读周二的反馈，周四窗口内仍发新问卷',async f=>{
  await f.run('10:00');
  f.records.push({id:'old',createdTime:+at('15:00'),createdBy:{unionId:'worker'},fields:{'TB工单id':'vkt-2','任务':'隔离客户端联调','提交人':{unionId:'worker'},'当前进度百分比':0.45,'当前情况':{name:'进度正常'}}});
  f.opts.recovery=true;
  await f.run('10:05',24);
  await f.run('10:06',24);
  assert.deepEqual(f.sent,['initial','initial']);
  assert.equal((await f.state())[0].outcome,'answered');
});
scenario('两轮都到期只列最近待跟进轮次，转交后解除',async f=>{
  delete f.provider.sendSummary;
  await f.run('10:00');await f.run('09:30',23);await f.run('10:00',24);await f.run('09:30',25);
  const list=async()=> (await collectionReport(f.pool,f.owner,'fake',{follow:'only'},at('09:31',25))).followUps;
  assert.deepEqual((await list()).map(r=>r.roundNo),[2]);
  await f.pool.query("UPDATE work_items SET executor_source_id='other' WHERE id=$1",[f.target.workItemId]);
  assert.equal((await list()).length,0);
});
scenario('汇总渠道关闭，下一轮仍可发送',async f=>{
  delete f.provider.sendSummary;
  await f.run('10:00');await f.run('09:30',23);await f.run('10:00',24);
  assert.deepEqual(f.sent,['initial','initial']);
  assert.equal((await f.state())[0].outcome,'escalation_pending');
});
scenario('管理员汇总未知后可核对，拒绝越权与重复确认，不再投递',async f=>{
  const {reviewEscalations}=await import('../app/collection-escalation.mjs');
  f.provider.sendSummary=async()=>({status:'unknown'});
  await f.run('10:00');await f.run('09:30',23);await f.run('10:00',24);
  const review=(input,user=f.owner)=>reviewEscalations(f.pool,user,'fake',input);
  const [{id}]=await review();
  const input={id,confirmed:true,executionId:'test_evidence',reason:'模拟执行记录',result:'sent'};
  await assert.rejects(review(input,f.people.viewer),{status:403});
  await assert.rejects(review({...input,confirmed:false}),{status:400});
  await review(input);
  assert.equal((await f.state())[0].outcome,'escalated');
  await assert.rejects(review(input),{status:409});
  assert.deepEqual(await review(),[]);
  assert.deepEqual(f.sent,['initial','initial']);
  assert.equal((await f.pool.query("SELECT 1 FROM audit_events WHERE action='collection.review'")).rowCount,1);
});
scenario('查重前到达30分钟边界，渠道提交前超时则取消',async f=>{
  let time=at('10:29');
  f.opts.clock=()=>time;
  await f.run('09:59');
  f.provider.send=async(job,expired)=>{
    time=at('10:32');
    if(expired())return {status:'cancelled'};
    f.sent.push(job.kind);
    return {status:'accepted'};
  };
  await f.run('10:29');
  assert.equal((await f.state())[0].outcome,'cancelled');
  assert.deepEqual(f.sent,[]);
});
scenario('补读耗时跨过30分钟窗口，不再调用渠道',async f=>{
  await f.run('09:55');
  f.opts.clock=()=>at('10:32');
  await f.run('10:29');
  assert.deepEqual(f.sent,[]);
});
scenario('首发遇到临时版本锁，释放后窗口内只发一次',async f=>{
  const lock=await f.pool.connect();
  const query=f.pool.query.bind(f.pool);
  let held=false;
  f.pool.query=async(sql,...args)=>{
    if(!held&&String(sql).includes('SELECT id,executor_source_id FROM work_items')){
      held=true;
      await lock.query("SELECT pg_advisory_lock(hashtextextended($1,0))",['version:'+f.version.id]);
    }
    return query(sql,...args);
  };
  try{await f.run('10:00');assert.ok(held);assert.deepEqual(f.sent,[]);}
  finally{await lock.query('SELECT pg_advisory_unlock_all()');lock.release();f.pool.query=query;}
  await f.run('10:02');await f.run('10:03');
  assert.deepEqual(f.sent,['initial']);
});
scenario('管理员渠道恢复后仅补交一次，保留下一轮问卷',async f=>{
  const send=f.provider.sendSummary;
  delete f.provider.sendSummary;
  await f.run('10:00');await f.run('09:30',23);await f.run('10:00',24);
  f.provider.sendSummary=send;
  await f.run('10:01',24);await f.run('10:02',24);
  assert.equal(f.summaries.length,1);
  assert.deepEqual((await f.state()).map(r=>r.outcome),['escalated',null]);
});
scenario('管理员三次重试用尽转人工，停止自动重试',async f=>{
  const {reviewEscalations}=await import('../app/collection-escalation.mjs');
  let calls=0;
  f.provider.sendSummary=async()=>{calls++;return {status:'failed',safeToRetry:true};};
  await f.run('10:00');
  for(const time of ['09:30','09:31','09:35','09:36','10:05','10:06','10:07'])await f.run(time,23);
  assert.equal(calls,4);
  assert.equal((await reviewEscalations(f.pool,f.owner,'fake')).length,1);
  assert.equal((await f.state())[0].outcome,'escalation_review');
});
scenario('管理员渠道恢复前收到反馈，取消旧汇总',async f=>{
  const send=f.provider.sendSummary;
  delete f.provider.sendSummary;
  await f.run('10:00');await f.run('09:30',23);
  f.records.push({id:'late',createdTime:+at('09:31',23),createdBy:{unionId:'worker'},fields:{'TB工单id':'vkt-2','任务':'隔离客户端联调','提交人':{unionId:'worker'},'当前进度百分比':0.45,'当前情况':{name:'进度正常'}}});
  f.provider.sendSummary=send;
  await f.run('09:32',23);
  assert.equal(f.summaries.length,0);
  assert.equal((await f.state())[0].outcome,'answered');
});
scenario('首次重试登记后版本占用，保留轮次直至重试成功',async f=>{
  const send=f.provider.send;
  f.provider.send=async()=>({status:'failed',safeToRetry:true});
  await f.run('10:00');
  f.provider.send=send;
  const settings=f.provider.settings.bind(f.provider);
  let calls=0;
  f.provider.settings=()=>{
    if(++calls===2)throw Object.assign(new Error('模拟发送前锁冲突'),{versionBusy:true,status:409});
    return settings();
  };
  await f.run('10:01');
  assert.equal((await f.state())[0].closed_at,null);
  assert.equal((await f.pool.query("SELECT 1 FROM notification_jobs WHERE status='cancelled'")).rowCount,1);
  await f.run('10:02');await f.run('10:03');
  assert.deepEqual(f.sent,['initial']);
  assert.equal((await f.state()).length,1);
});
scenario('提醒提交前快照变化，释放业务键后只提醒一次',async f=>{
  await f.run('10:00');await f.run('10:01');
  const settings=f.provider.settings.bind(f.provider);
  let calls=0;
  f.provider.settings=()=>++calls===2?{...settings(),senderName:'模拟变化'}:settings();
  await f.run('17:30');
  assert.deepEqual(f.sent,['initial']);
  await f.run('17:31');await f.run('17:32');
  assert.deepEqual(f.sent,['initial','reminder']);
});
scenario('采集列表仅管理员可读，预计采集、已受理、成功与提醒合为一轮',async f=>{
  const report=(time,actor=f.owner)=>collectionReport(f.pool,actor,'fake',{},at(time));
  await assert.rejects(report('09:59',f.people.viewer),{status:403});
  await assert.rejects(collectionReport(f.pool,f.owner,'fake',{from:'2026-02-30'}),{status:400});
  await f.run('09:59');
  assert.equal((await report('09:59')).rows[0].delivery,'待发送');
  await f.run('10:00');
  assert.equal((await report('10:00')).rows[0].delivery,'已受理');
  await f.run('17:30');await f.run('17:31');
  const {rows}=await report('17:31');
  assert.equal(rows.length,1);
  assert.equal(rows[0].delivery,'发送成功');
  assert.equal(rows[0].reminder,'已提醒');
  assert.equal(rows[0].roundNo,1);
  assert.equal(rows[0].latestKind,'自动提醒');
  assert.deepEqual(rows[0].time,at('10:00'));
  assert.deepEqual(rows[0].latestTime,at('17:30'));
  assert.equal(rows[0].logs.length,2);
  assert.equal(rows[0].retryJobId,null);
});
scenario('超窗首发批量补发核对审计、权限和并发，保留原跳过记录',async f=>{
  await f.run('10:00',21);
  await f.run('10:01',21);
  await f.run('09:30');
  await f.run('11:00');
  const report=()=>collectionReport(f.pool,f.owner,'fake',{},at('11:00'));
  const row=(await report()).rows.find(x=>x.skippedDecisionId);
  assert.ok(row);
  const target={...f.target,skippedDecisionId:row.skippedDecisionId};
  const preview=(actor=f.owner,t=target)=>previewQuestionnaire(f.pool,actor,t,f.provider);
  await assert.rejects(preview(f.people.viewer),{status:403});
  await assert.rejects(preview(f.owner,{...target,skippedDecisionId:'0'}),{status:409});
  const a=await preview(),b=await preview(),before=f.sent.length,prior=(await f.state()).length;
  const results=await Promise.allSettled([a,b].map(p=>sendQuestionnaire(f.pool,f.owner,p,f.provider,'fake')));
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(f.sent.length,before+1);
  assert.equal((await f.state()).length,prior+1);
  assert.ok((await report()).rows.some(x=>x.delivery==='已跳过'&&!x.skippedDecisionId));
  await assert.rejects(preview(),{status:409});
});
scenario('旧超窗记录补发预览后收到反馈，禁止确认',async f=>{
  await f.run('09:59');
  await f.run('11:00');
  await f.pool.query("UPDATE audit_events SET after_value=after_value-'personId'-'executor' WHERE action='collection.decision'");
  const {rows}=await collectionReport(f.pool,f.owner,'fake',{},at('11:00'));
  assert.ok(rows[0].skippedDecisionId);
  const target={...f.target,skippedDecisionId:rows[0].skippedDecisionId};
  const preview=await previewQuestionnaire(f.pool,f.owner,target,f.provider);
  await f.ingest();
  await assert.rejects(sendQuestionnaire(f.pool,f.owner,preview,f.provider,'fake'),{status:409});
  assert.equal(f.sent.length,0);
});
scenario('批量补发仅允许明确失败的最新通知，预览后出现其他通知则拒绝',async f=>{
  f.provider.send=async()=>({status:'failed',safeToRetry:true});
  await f.run('10:00');
  const {rows}=await collectionReport(f.pool,f.owner,'fake',{},at('10:00'));
  assert.ok(rows[0].retryJobId);
  const target={...f.target,retryJobId:rows[0].retryJobId};
  const preview=await previewQuestionnaire(f.pool,f.owner,target,f.provider);
  await f.run('10:01');
  await assert.rejects(previewQuestionnaire(f.pool,f.owner,target,f.provider),{status:409});
  await assert.rejects(sendQuestionnaire(f.pool,f.owner,preview,f.provider,'fake'),{status:409});
});
scenario('确认补发复用已关闭的失败轮次，重复提交只产生一次渠道调用',async f=>{
  const send=f.provider.send;
  f.provider.send=async()=>({status:'failed',safeToRetry:true});
  await f.run('10:00');await f.run('11:00');
  const [round]=await f.state();
  assert.equal(round.outcome,'failed');
  f.provider.send=send;
  const retryJobId=(await f.pool.query("SELECT id FROM notification_jobs WHERE status='failed'")).rows[0].id;
  const p=await previewQuestionnaire(f.pool,f.owner,{...f.target,retryJobId},f.provider);
  await sendQuestionnaire(f.pool,f.owner,p,f.provider,'fake');
  await sendQuestionnaire(f.pool,f.owner,p,f.provider,'fake');
  assert.equal(f.sent.length,1);
  assert.deepEqual((await f.state()).map(r=>[r.id,r.outcome]),[[round.id,null]]);
});
scenario('停机超时有证据可查，没有调度记录时不推算过去的跳过任务',async f=>{
  const read=()=>collectionReport(f.pool,f.owner,'fake',{},at('11:00'));
  assert.equal((await read()).rows.length,0);
  await f.run('09:50');await f.run('11:00');
  const {rows}=await read();
  assert.equal(rows.length,1);
  assert.equal(rows[0].delivery,'已跳过');
  assert.match(rows[0].logs[0][1],/未发起/);
  assert.match(rows[0].logs[0][2],/30分钟/);
});
scenario('反馈只归属一次，下一轮显示本轮反馈未更新',async f=>{
  await f.run('10:00');
  f.records.push({id:'report',createdTime:+at('15:00'),createdBy:{unionId:'worker'},fields:{'TB工单id':'vkt-2','任务':'隔离客户端联调','提交人':{unionId:'worker'},'当前进度百分比':0.45,'当前情况':{name:'进度正常'}}});
  await f.run('10:05',24);
  const report=await collectionReport(f.pool,f.owner,'fake',{from:'2026-12-22'},at('10:06',24));
  assert.deepEqual(report.rows.map(x=>x.feedback),['本轮反馈未更新','本轮已反馈']);
  assert.deepEqual(report.rows.map(x=>x.roundNo),[2,1]);
  const today=await collectionReport(f.pool,f.owner,'fake',{},at('10:06',24));
  assert.equal(today.rows[0].roundNo,2);
  assert.equal(today.rows[0].latestKind,'首次推送');
});
scenario('管理员汇总不覆盖执行者最近发送时间和类型',async f=>{
  await f.run('10:00');await f.run('17:30');await f.run('09:30',23);
  const {rows}=await collectionReport(f.pool,f.owner,'fake',{from:'2026-12-22'},at('09:31',23));
  assert.equal(rows[0].reminder,'已升级管理员');
  assert.equal(rows[0].latestKind,'自动提醒');
  assert.deepEqual(rows[0].latestTime,at('17:30'));
  assert.equal(rows[0].roundNo,1);
});
scenario('提醒超时未知显示该次结果，不能按首发成功展示或允许补发',async f=>{
  await f.run('10:00');await f.run('10:01');
  f.provider.send=async()=>({status:'unknown'});
  await f.run('17:30');
  const {rows}=await collectionReport(f.pool,f.owner,'fake',{},at('17:31'));
  assert.equal(rows[0].delivery,'结果未知');
  assert.equal(rows[0].retryJobId,null);
  assert.equal(rows[0].latestKind,'自动提醒');
  assert.deepEqual(rows[0].time,at('10:00'));
});
scenario('未来日期和跨周查询只预览，不创建轮次或发送通知',async f=>{
  const read=(from,to)=>collectionReport(f.pool,f.owner,'fake',{from,to},at('15:00',23));
  const tomorrow=(await read('2026-12-24','2026-12-24')).rows;
  assert.equal(tomorrow.length,1);
  assert.deepEqual(tomorrow[0].at,at('10:00',24));
  assert.equal(tomorrow[0].delivery,'待发送');
  assert.equal(tomorrow[0].future,true);
  assert.equal(tomorrow[0].feedback,'未到采集时间');
  assert.deepEqual((await read('2026-12-21','2026-12-27')).rows,tomorrow);
  assert.deepEqual((await read('2026-12-24','2026-12-29')).rows.map(x=>x.at),[at('10:00',29),at('10:00',24)]);
  assert.deepEqual(await f.state(),[]);
  assert.deepEqual(f.sent,[]);
});
scenario('无轮次的旧通知受理未确认时，未来计划展示防重原因',async f=>{
  await f.run('10:00');
  await f.pool.query('UPDATE notification_jobs SET request_id=NULL');
  await f.pool.query('DELETE FROM collection_requests');
  const {rows}=await collectionReport(f.pool,f.owner,'fake',{from:'2026-12-24',to:'2026-12-24'},at('15:00',23));
  assert.equal(rows[0].delivery,'暂缓发送');
  assert.match(rows[0].blockReason,/已受理/);
  assert.equal(rows[0].time,null);
  assert.equal(rows[0].future,true);
  assert.equal(f.sent.length,1);
});
