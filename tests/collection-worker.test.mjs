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
scenario('未启用管理员渠道时不发送问卷替代，异常可追踪',async f=>{
  delete f.provider.sendSummary;
  await f.run('10:00');
  await f.run('09:30',23);
  assert.deepEqual(f.sent,['initial']);
  assert.match((await f.pool.query('SELECT error_reason FROM collection_schedule')).rows[0].error_reason,/汇总渠道/);
  const {refreshAnomalies}=await import('../app/anomalies.mjs');
  await refreshAnomalies(f.pool,'fake');
  assert.equal((await f.pool.query("SELECT 1 FROM anomaly_issues WHERE issue_key LIKE 'collection:%' AND status='open'")).rowCount,1);
});
