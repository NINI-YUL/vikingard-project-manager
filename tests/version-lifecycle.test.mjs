import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {managementCatalog,managementResults} from '../app/management.mjs';
import {poolFor,migrate} from '../app/database.mjs';
import {readJson} from '../app/config.mjs';
import {createApplication} from '../app/server.mjs';
import {bootstrap,establishSession,authenticate} from '../app/security.mjs';
import {enrollVersion,syncVersion} from '../app/version-source.mjs';
import {validateClosure,lifecyclePreview,changeLifecycle,lifecycleRecords,prepareResume,enrollmentPreview} from '../app/version-lifecycle.mjs';

test('closure validates exact lists, evidence, real date and dispositions',()=>{
 const preview={trustworthy:true,legacy:[{id:'work'}],risks:[],anomalies:[],critical:[{id:'critical'}]};
 const input={action:'release',reason:'版本负责人确认',confirmed:true,actualDate:'2026-11-30',archive:true,legacy:[{id:'work',owner:'负责人',plan:'后续处理'}],risks:[],anomalies:[],critical:[{id:'critical',verified:true,evidence:'核对来源工单'}]};
 assert.doesNotThrow(()=>validateClosure(input,preview));
 for(const patch of [{legacy:[]},{critical:[{id:'critical',verified:false,evidence:'证据'}]},{actualDate:'2026-02-30'},{confirmed:false},{archive:'yes'}])assert.throws(()=>validateClosure({...input,...patch},preview));
 assert.throws(()=>validateClosure({...input,action:'terminate'},preview));
});

test('PostgreSQL lifecycle: removal, stop/resume, closure, archive, permissions and concurrent sync',{skip:!process.env.VIKINGPM_TEST_CONFIG},async()=>{
 const database=readJson(process.env.VIKINGPM_TEST_CONFIG);assert.equal(database.database,'vikingpm_p01p02_test');assert.equal(database.host,'127.0.0.1');assert.equal(database.user,'vikingpm_migrator');
 const schema='lifecycle_'+randomBytes(7).toString('hex'),setup=poolFor(database);await setup.query('CREATE SCHEMA '+schema);const pool=poolFor({...database,options:'-c search_path='+schema});
 try{
  await migrate(pool);await bootstrap(pool,{confirmed:true,corpId:'fake',reason:'隔离验收',people:[{displayName:'owner',unionId:'owner',role:'owner'},{displayName:'viewer',unionId:'viewer',role:'viewer'}]},'fake');
  const people=(await pool.query('SELECT p.id,g.role FROM people p JOIN access_grants g ON g.person_id=p.id ORDER BY g.role')).rows,owner=people.find(p=>p.role==='owner'),viewer=people.find(p=>p.role==='viewer');
  const enroll=versionId=>enrollVersion(pool,{corpId:'fake',projectId:'project',projectName:'项目',versionId,versionName:versionId,ownerId:owner.id,reason:'隔离纳入'},owner.id);
  const send=async(v,input)=>{const p=input.action==='resume'&&(await lifecyclePreview(pool,owner,v.id)).version.lifecycle==='stopped'?await prepareResume(pool,owner,v.id,async()=>({items:[]})):await lifecyclePreview(pool,owner,v.id);return changeLifecycle(pool,owner,v.id,{token:p.token,restoreToken:p.restoreToken,reason:'核对并保存',confirmed:true,...input});};
  const empty=await enroll('empty');
  const candidate={projectId:'a'.repeat(24),versionId:'b'.repeat(24)},source={getSelectableVersion:async()=>({versionName:'候选',projectName:'项目'}),read:async()=>({items:[{sourceTaskId:'source-one',title:'真实需求',typeName:'需求'}]})};
  const read=await enrollmentPreview(pool,owner,candidate,source);assert.equal(read.itemCount,1);assert.equal(read.coreRequirementCount,1);assert.equal(read.issues.length,1);
  await assert.rejects(enrollmentPreview(pool,viewer,candidate,source),{status:403});await assert.rejects(enrollmentPreview(pool,owner,candidate,{...source,read:async()=>{throw Error('offline');}}),{status:409});assert.equal((await pool.query('SELECT count(*)::int AS n FROM managed_versions')).rows[0].n,1);

  const config={origin:'http://127.0.0.1',loginEnabled:true,dingtalk:{corpId:'fake'}};const server=createApplication(pool,config);await new Promise(r=>server.listen(0,'127.0.0.1',r));config.origin='http://127.0.0.1:'+server.address().port;
  try{
   const session=await establishSession(pool,{corpId:'fake',unionId:'owner'}),view=await establishSession(pool,{corpId:'fake',unionId:'viewer'});const csrf=(await authenticate(pool,session.token)).csrf;
   const request=(token,method='GET',body,withCsrf=true)=>fetch(config.origin+'/api/versions/'+empty.id+'/lifecycle',{method,headers:{...(token?{cookie:'vpm_session='+token}:{}),...(method==='POST'?{'Content-Type':'application/json',origin:config.origin,'x-csrf-token':withCsrf?csrf:''}:{})},...(body?{body:JSON.stringify(body)}:{})});
   assert.equal((await request()).status,401);assert.equal((await request(view.token)).status,403);const p=await (await request(session.token)).json();
   assert.equal((await request(session.token,'POST',{action:'remove',token:p.token,confirmed:true,reason:'权限测试'},false)).status,403);
   assert.equal((await request(session.token,'POST',{action:'release',token:p.token,confirmed:true,reason:'没有清单',actualDate:'2026-11-30',archive:true,legacy:[],risks:[],critical:[],anomalies:[]})).status,409);
   assert.equal((await request(session.token,'POST',{action:'remove',token:p.token,confirmed:true,reason:'HTTP 隔离移除'})).status,200);await enroll('empty');
  }finally{await new Promise(r=>server.close(r));}
await assert.rejects(lifecyclePreview(pool,viewer,empty.id),{status:403});
  await send(empty,{action:'remove'});assert.equal((await lifecyclePreview(pool,owner,empty.id)).version.lifecycle,'removed');
  assert.equal((await enroll('empty')).id,empty.id);assert.equal((await pool.query('SELECT count(*)::int AS n FROM tracking_periods WHERE managed_version_id=$1 AND ended_at IS NULL',[empty.id])).rows[0].n,1);
  await syncVersion(pool,empty.id,async()=>{throw Error('upstream');},{actorId:owner.id,reason:'失败同步'});
  await assert.rejects(send(empty,{action:'remove'}),{status:409});
  await send(empty,{action:'stop'});await assert.rejects(send(empty,{action:'stop'}),{status:409});
  await assert.rejects(syncVersion(pool,empty.id,async()=>({items:[]}),{actorId:owner.id,reason:'停止后同步'}),{status:409});
  await assert.rejects(prepareResume(pool,owner,empty.id,async()=>{throw Error('unavailable');}),{status:409});assert.equal((await lifecyclePreview(pool,owner,empty.id)).version.lifecycle,'stopped');
  await send(empty,{action:'resume',ownerId:owner.id,reviewSummary:'已核对负责人及当前规则'});
  assert.equal((await lifecyclePreview(pool,owner,empty.id)).version.resume_pending,true);assert.equal((await managementCatalog(pool)).versions.some(v=>v.id===empty.id),false);await assert.rejects(managementResults(pool,empty.id),{status:404});
  await syncVersion(pool,empty.id,async()=>{throw Error('failure');},{actorId:owner.id,reason:'恢复失败'});
  assert.equal((await lifecyclePreview(pool,owner,empty.id)).version.resume_pending,true);
  await syncVersion(pool,empty.id,async()=>({items:[]}),{actorId:owner.id,reason:'恢复成功'});
  assert.equal((await lifecyclePreview(pool,owner,empty.id)).version.resume_pending,false);
  const stale=await lifecyclePreview(pool,owner,empty.id);await pool.query("UPDATE managed_versions SET display_name='修改后' WHERE id=$1",[empty.id]);await assert.rejects(changeLifecycle(pool,owner,empty.id,{action:'stop',confirmed:true,reason:'过期提交',token:stale.token}),{status:409});
  let ready,finish;const started=new Promise(r=>ready=r),wait=new Promise(r=>finish=r);
  const busy=syncVersion(pool,empty.id,async()=>{ready();await wait;return {items:[]};},{actorId:owner.id,reason:'并发同步'});await started;await assert.rejects(send(empty,{action:'stop'}),{status:409});finish();await busy;
  await pool.query("INSERT INTO calendar_days(day,working,intervals) VALUES('2026-11-30',true,'[]')");
  await pool.query("INSERT INTO audit_events(actor_id,action,before_value,after_value,reason,occurred_at) VALUES($1,'management.calendar.saved',$2,$3,'隔离日历变更','2026-12-01T00:00:00+08:00')",[owner.id,{day:'2026-11-30',working:false,intervals:[]},{value:{day:'2026-11-30',working:true,intervals:[]}}]);
  await send(empty,{action:'release',actualDate:'2026-11-30',archive:true,legacy:[],risks:[],anomalies:[],critical:[]});
  await assert.rejects(send(empty,{action:'resume',ownerId:owner.id,reviewSummary:'不能恢复已结束'}),{status:409});
  await send(empty,{action:'archive',archive:false});const history=await lifecycleRecords(pool,owner);assert.equal(history.closures.length,1);assert.equal(history.closures[0].archive_selected,false);assert.equal(history.closures[0].evidence.cutoff,'2026-11-30T23:59:59.999+08:00');const frozenEvidence=(await pool.query('SELECT evidence FROM version_closures WHERE managed_version_id=$1',[empty.id])).rows[0].evidence;assert.equal(frozenEvidence.snapshot.lifecycleChanges.some(e=>e.action==='stop'),true);const frozenCalendar=frozenEvidence.calendar;assert.equal(frozenCalendar.days.find(d=>d.day==='2026-11-30').working,false);assert.equal((await pool.query("SELECT working FROM calendar_days WHERE day='2026-11-30'")).rows[0].working,true);assert.equal(history.events.filter(e=>e.action==='stop').length,1);
  const terminate=await enroll('terminate');
  await syncVersion(pool,terminate.id,async()=>({items:[{sourceTaskId:'unfinished',title:'未完成工单',typeName:'需求'}]}),{actorId:owner.id,reason:'遗留工单快照'});
  const item=(await pool.query('SELECT id FROM work_items WHERE managed_version_id=$1',[terminate.id])).rows[0];
  await pool.query("INSERT INTO notification_jobs(id,work_item_id,kind,recipient_person_id,recipient_union_id,form_url,status,source_key) VALUES(gen_random_uuid(),$1,'initial',$2,'fake','https://example.invalid','planned','test')",[item.id,owner.id]);
  const coverageJob=(await pool.query("INSERT INTO tb_sync_jobs(id,managed_version_id,actor_id,status,current_status,requested_at) VALUES(gen_random_uuid(),$1,$2,'completed','completed','2026-11-30T00:00:00+08:00') RETURNING id",[terminate.id,owner.id])).rows[0].id;
  await pool.query("INSERT INTO tb_sync_items(job_id,work_item_id,source_task_id,expected_stamp,status) SELECT $1,id,source_task_id,COALESCE(source_updated_at::text,'')||':'||COALESCE(source_status_id,'')||':'||source_presence,'completed' FROM work_items WHERE id=$2",[coverageJob,item.id]);
  await pool.query("INSERT INTO source_activities(source_project_id,source_task_id,source_activity_id,revision_hash,action,occurred_at,raw_source) VALUES($1,'unfinished','status-event','isolation','update.taskflowstatus','2026-11-29T09:00:00+08:00',$2)",[terminate.source_project_id,{action:'update.taskflowstatus',createTime:'2026-11-29T09:00:00+08:00',content:{tfsId:'developing'}}]);
  await pool.query("UPDATE source_activities SET fetched_at=(SELECT last_synced_at FROM work_items WHERE id=$1) WHERE source_project_id=$2 AND source_activity_id='status-event'",[item.id,terminate.source_project_id]);
  await send(terminate,{action:'terminate',riskDisposition:'已处理',legacyDisposition:'明确保留待后续处理'});assert.equal((await pool.query('SELECT status FROM notification_jobs WHERE work_item_id=$1',[item.id])).rows[0].status,'cancelled');assert.equal((await pool.query('SELECT source_completed_at FROM work_items WHERE id=$1',[item.id])).rows[0].source_completed_at,null);
  const captured=(await pool.query('SELECT evidence FROM version_closures WHERE managed_version_id=$1',[terminate.id])).rows[0].evidence;assert.equal(captured.historySchema,2);assert.equal(captured.snapshot.historyCoverage.length,1);assert.equal(captured.snapshot.historyCoverage[0].matches,true);assert.equal(captured.snapshot.historyCoverage[0].status,'completed');assert.equal(captured.snapshot.statusEvents[0].source_activity_id,'status-event');
  assert.equal((await pool.query('SELECT actual_release_day FROM version_closures WHERE managed_version_id=$1',[terminate.id])).rows[0].actual_release_day,null);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_events WHERE action LIKE 'version.%' ")).rows[0].n>8,true);
 }finally{await pool.end();await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();}
});
