import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readJson} from '../app/config.mjs';
import {poolFor,migrate} from '../app/database.mjs';
import {bootstrap,establishSession,authenticate} from '../app/security.mjs';
import {enrollVersion} from '../app/version-source.mjs';
import {enqueueTbSync,readTbSync,retryTbSync,createTbSyncWorker} from '../app/tb-sync-jobs.mjs';
import {createApplication} from '../app/server.mjs';
const task=n=>(100+n).toString(16).padStart(24,'0'),project='b'.repeat(24);
test('durable TB sync: fair history, partial commit, failed-only retry, restart, permissions and cancellation',{skip:!process.env.VIKINGPM_TEST_CONFIG},async()=>{
 const db=readJson(process.env.VIKINGPM_TEST_CONFIG);assert.equal(db.database,'vikingpm_p01p02_test');assert.equal(db.user,'vikingpm_migrator');
 const schema='syncjobs_'+randomBytes(7).toString('hex'),setup=poolFor(db);await setup.query('CREATE SCHEMA '+schema);const pool=poolFor({...db,options:'-c search_path='+schema});let server;
 try{
  await migrate(pool);await bootstrap(pool,{confirmed:true,corpId:'fake',reason:'隔离任务验收',people:[{displayName:'owner',unionId:'owner',role:'owner'},{displayName:'viewer',unionId:'viewer',role:'viewer'}]},'fake');
  const people=(await pool.query('SELECT p.id,g.role FROM people p JOIN access_grants g ON g.person_id=p.id')).rows,owner=people.find(p=>p.role==='owner'),viewer=people.find(p=>p.role==='viewer');
  const enroll=versionId=>enrollVersion(pool,{corpId:'fake',projectId:project,projectName:'项目',versionId,versionName:versionId,ownerId:owner.id,reason:'隔离纳入'},owner.id);
  const a=await enroll('version-a'),b=await enroll('version-b');
  await assert.rejects(enqueueTbSync(pool,viewer,[a.id]),{status:403});await assert.rejects(enqueueTbSync(pool,owner,[a.id,a.id]),{status:400});
  const [queued,duplicate]=await Promise.all([enqueueTbSync(pool,owner,[a.id,b.id]),enqueueTbSync(pool,owner,[a.id])]);assert.equal(queued.jobIds[0],duplicate.jobIds[0]);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM tb_sync_jobs')).rows[0].n,2);
  let failures=true,secondPageFailure=false,changedTask=null;const reads=[];
  const source={read:async binding=>{assert.equal(binding.includeActivities,false);const base=binding.sourceVersionId==='version-a'?0:20;return {items:Array.from({length:binding.sourceVersionId==='version-a'?8:2},(_,i)=>({sourceTaskId:task(base+i),title:'工单'+(base+i),typeName:'任务',status:'待处理',sourceStatusId:'todo',sourceUpdatedAt:task(base+i)===changedTask?new Date(Date.now()+1000).toISOString():'2026-12-01T00:00:00Z'}))};},readHistory:async binding=>{reads.push(binding.sourceTaskId);if(failures&&binding.sourceTaskId===task(0))throw Error('FAKE_SECRET');if(secondPageFailure)throw Error('incomplete page');return {activities:[{sourceTaskId:binding.sourceTaskId,activity:{id:'event-'+binding.sourceTaskId,action:'update.taskflowstatus',boundToObjectId:binding.sourceTaskId,boundToObjectType:'task',createTime:'2026-12-01T00:00:00Z',content:{tfsId:'todo'}}}]};}};
  const options={corpId:'fake',projectId:project,intervalSeconds:900};const worker=createTbSyncWorker(pool,source,options);
  await worker.runOnce();let status=await readTbSync(pool,viewer);assert.ok(status.jobs.every(j=>j.current_status==='completed'&&j.status==='history'));
  // One history round contains work from both versions; small versions no longer wait for the large version to finish.
  await worker.runOnce();assert.ok(reads.some(id=>id===task(20)));assert.ok(reads.some(id=>id===task(1)));
  assert.ok((await pool.query('SELECT count(*)::int AS n FROM source_activities')).rows[0].n>0,'complete tasks commit before whole version finishes');
  for(let n=0;n<5;n++)await worker.runOnce();status=await readTbSync(pool,viewer);
  const failed=status.jobs.find(j=>j.managed_version_id===a.id),done=status.jobs.find(j=>j.managed_version_id===b.id);
  assert.equal(done.status,'completed');assert.equal(failed.status,'failed');assert.equal(failed.completed,7);assert.equal(failed.failed,1);assert.ok(!JSON.stringify(status).includes('FAKE_SECRET'));
  assert.equal((await pool.query('SELECT history_status FROM work_items WHERE source_task_id=$1',[task(0)])).rows[0].history_status,'unread');
  await assert.rejects(retryTbSync(pool,viewer,failed.id),{status:403});failures=false;reads.length=0;await retryTbSync(pool,owner,failed.id);await assert.rejects(retryTbSync(pool,owner,failed.id),{status:409});
  const restarted=createTbSyncWorker(pool,source,options);await restarted.runOnce();await restarted.runOnce();status=await readTbSync(pool,owner);assert.equal(status.jobs.find(j=>j.id===failed.id).status,'completed');assert.deepEqual(reads,[task(0)],'completed histories are not reread by retry');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM source_activities')).rows[0].n,10);
  // Recovery of work claimed before a process exit is durable, with no duplicate history revisions.
  changedTask=task(6);reads.length=0;const next=await enqueueTbSync(pool,owner,[a.id]);await restarted.runOnce();
  // The six selected items claim work concurrently. Their network call order is not deterministic.
  const priority=await pool.query('SELECT source_task_id FROM tb_sync_items WHERE job_id=$1 AND priority',[next.jobIds[0]]);
  assert.deepEqual(priority.rows.map(row=>row.source_task_id),[changedTask]);
  await restarted.runOnce();
  assert.equal(reads.length,6);
  assert.ok(reads.includes(changedTask),'changed current facts get history priority');
  await pool.query("UPDATE tb_sync_items SET status='running' WHERE job_id=$1",[next.jobIds[0]]);await restarted.runOnce();await restarted.runOnce();assert.equal((await readTbSync(pool,owner)).jobs.find(j=>j.id===next.jobIds[0]).status,'completed');assert.equal((await pool.query('SELECT count(*)::int AS n FROM source_activities')).rows[0].n,10);
  const revoked=await enqueueTbSync(pool,owner,[a.id]);await restarted.runOnce();await pool.query('UPDATE people SET active=false WHERE id=$1',[owner.id]);reads.length=0;await restarted.runOnce();assert.equal((await pool.query('SELECT status FROM tb_sync_jobs WHERE id=$1',[revoked.jobIds[0]])).rows[0].status,'failed');assert.equal(reads.length,0);await pool.query('UPDATE people SET active=true WHERE id=$1',[owner.id]);
  // Lifecycle changes while work is pending cancel the job without reading its history.
  const stop=await enqueueTbSync(pool,owner,[b.id]);await pool.query("UPDATE managed_versions SET lifecycle='stopped' WHERE id=$1",[b.id]);reads.length=0;await restarted.runOnce();
  assert.equal((await pool.query('SELECT status FROM tb_sync_jobs WHERE id=$1',[stop.jobIds[0]])).rows[0].status,'cancelled');
  assert.deepEqual((await readTbSync(pool,owner)).jobs.map(j=>j.managed_version_id),[a.id]);assert.equal(reads.length,0);
  const config={origin:'http://127.0.0.1',loginEnabled:true,dingtalk:{corpId:'fake'}};server=createApplication(pool,config,{source,syncProgress:true});await new Promise(r=>server.listen(0,'127.0.0.1',r));config.origin='http://127.0.0.1:'+server.address().port;
  const session=await establishSession(pool,{corpId:'fake',unionId:'owner'}),view=await establishSession(pool,{corpId:'fake',unionId:'viewer'}),csrf=(await authenticate(pool,session.token)).csrf;
  const request=(path,token,method='GET',body,valid=true)=>fetch(config.origin+path,{method,headers:{...(token?{cookie:'vpm_session='+token}:{}),...(method==='POST'?{'Content-Type':'application/json',origin:config.origin,'x-csrf-token':valid?csrf:''}:{})},...(body?{body:JSON.stringify(body)}:{})});
  assert.equal((await request('/api/tb-sync')).status,401);assert.equal((await request('/api/tb-sync',view.token)).status,200);assert.equal((await request('/api/tb-sync',view.token,'POST',{versionIds:[a.id]})).status,403);assert.equal((await request('/api/tb-sync',session.token,'POST',{versionIds:[a.id]},false)).status,403);assert.equal((await request('/api/tb-sync',session.token,'POST',{versionIds:[a.id]})).status,202);
  assert.equal((await (await request('/api/status',session.token)).json()).syncProgress,true);
 }finally{if(server)await new Promise(r=>server.close(r));await pool.end();assert.match(schema,/^syncjobs_[a-f0-9]{14}$/);await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();}
});
