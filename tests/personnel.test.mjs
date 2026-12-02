import {managementResults} from '../app/management.mjs';
import {positions} from '../app/position-catalog.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {personnelSummary,readPersonnel,setPersonnelPosition} from '../app/personnel.mjs';
import {readJson} from '../app/config.mjs';
import {poolFor,migrate} from '../app/database.mjs';
import {bootstrap,establishSession,authenticate,changePerson} from '../app/security.mjs';
import {enrollVersion,syncVersion} from '../app/version-source.mjs';
import {createApplication} from '../app/server.mjs';
const person={id:'person',display_name:'同名',position:'测试',active:true,identity_enabled:true,confirmed:true};
const mapping={person_id:'person',source_project_id:'project',executor_source_id:'executor',enabled:true};
const root={id:'root',kind:'requirement',sourceTaskId:'root',title:'需求'};
const task=(id,extra={})=>({id,sourceTaskId:id,parentSourceTaskId:'root',kind:'professional',executorSourceId:'executor',sourcePresence:'current',semantic:'developing',functionName:'客户端',plannedStartAt:'2026-12-01',plannedDueAt:'2026-12-04',due:{overdue:false,dueSoon:true},...extra});
const context=items=>({version:{id:'version',source_project_id:'project',display_name:'版本',last_status:'succeeded'},management:{items:[root,...items],calendar:{},concurrency:{threshold:3}}});

test('personnel shares one in-hand set and excludes terminal, participants and other executors',()=>{
 const items=[task('a',{due:{overdue:true,dueSoon:true}}),task('b'),task('c'),task('done',{semantic:'delivered'}),task('cancel',{semantic:'non_delivery'}),task('other',{executorSourceId:'someone',participantSourceIds:['executor']}),task('aux',{kind:'auxiliary'})];
 const r=personnelSummary(person,[mapping],[context(items)]);
 assert.deepEqual(r.metrics,{inHand:3,concurrency:3,overdue:1,dueSoon:2});assert.equal(r.items.length,3);assert.equal(r.requirementCount,1);assert.equal(r.position,'测试');
 const fewer=personnelSummary(person,[mapping],[context(items.slice(1))]);assert.equal(fewer.metrics.concurrency,0,'terminal tasks cannot push two current tasks above threshold');
 assert.equal(personnelSummary({...person,id:'same-name-person'},[mapping],[context(items)]).items.length,0,'name does not attach tasks');
});
test('personnel preserves unknown plans, status, mapping and source failures',()=>{
 const missing=personnelSummary(person,[mapping],[context([task('missing',{plannedStartAt:null})])]);assert.equal(missing.metrics.inHand,1);assert.equal(missing.metrics.overdue,null);assert.equal(missing.metrics.dueSoon,null);assert.equal(missing.metrics.concurrency,null);
 const missingDue=personnelSummary(person,[mapping],[context([task('missing-due',{due:{}})])]);assert.equal(missingDue.metrics.overdue,null);assert.equal(missingDue.metrics.dueSoon,null);
 assert.equal(personnelSummary(person,[mapping],[context([task('unknown',{semantic:null})])]).metrics.inHand,null);
 assert.equal(personnelSummary(person,[mapping],[context([task('hidden',{sourcePresence:'missing_unknown'})])]).metrics.inHand,null);
 assert.equal(personnelSummary(person,[],[context([])]).metrics.inHand,null);
 assert.equal(personnelSummary({...person,confirmed:false},[mapping],[context([task('a')])]).items.length,0);
 const failed=context([]);failed.version.last_status='failed';assert.equal(personnelSummary(person,[mapping],[failed]).metrics.inHand,null);
 assert.deepEqual(personnelSummary(person,[mapping],[context([])]).metrics,{inHand:0,concurrency:0,overdue:0,dueSoon:0});
});
test('personnel aggregates one configured identity across projects and calendar-aware overlaps',()=>{
 const a=context([task('a'),task('b')]);
 const b=context([task('c',{functionName:'服务端',executorSourceId:'executor-b'})]);b.version={...b.version,id:'version-b',source_project_id:'project-b'};
 const r=personnelSummary(person,[mapping,{...mapping,source_project_id:'project-b',executor_source_id:'executor-b'}],[a,b]);
 assert.equal(r.metrics.inHand,3);assert.equal(r.metrics.concurrency,3);assert.equal(r.requirementCount,2);assert.equal(r.position,'测试','task functions never alter personnel position');
 const weekend=context([task('a',{plannedStartAt:'2026-12-05',plannedDueAt:'2026-12-05'}),task('b',{plannedStartAt:'2026-12-05',plannedDueAt:'2026-12-05'}),task('c',{plannedStartAt:'2026-12-05',plannedDueAt:'2026-12-05'})]);
 assert.equal(personnelSummary(person,[mapping],[weekend]).metrics.concurrency,0);
 weekend.management.calendar={'2026-12-05':{working:true}};assert.equal(personnelSummary(person,[mapping],[weekend]).metrics.concurrency,3);
});

test('personnel PostgreSQL: configured people only, viewer reads, truthful history and no external writes',{skip:!process.env.VIKINGPM_TEST_CONFIG},async()=>{
 const db=readJson(process.env.VIKINGPM_TEST_CONFIG);assert.equal(db.database,'vikingpm_p01p02_test');assert.equal(db.host,'127.0.0.1');assert.equal(db.user,'vikingpm_migrator');
 const schema='personnel_'+randomBytes(8).toString('hex'),setup=poolFor(db);await setup.query('CREATE SCHEMA '+schema);const pool=poolFor({...db,options:'-c search_path='+schema});let server;
 try {
  await migrate(pool);await bootstrap(pool,{confirmed:true,corpId:'fake',reason:'隔离',people:[{displayName:'管理员',unionId:'owner',role:'owner'},{displayName:'同名',unionId:'viewer',role:'viewer'},{displayName:'同名',unionId:'other',role:'viewer'}]},'fake');
  const people=Object.fromEntries((await pool.query('SELECT p.id,i.union_id,g.role FROM people p JOIN identity_mappings i ON i.person_id=p.id JOIN access_grants g ON g.person_id=p.id')).rows.map(p=>[p.union_id,p]));
  const owner=people.owner,viewer=people.viewer,project='a'.repeat(24),version='b'.repeat(24),root='c'.repeat(24),sourceId='d'.repeat(24);
  const managed=await enrollVersion(pool,{corpId:'fake',projectId:project,projectName:'隔离项目',versionId:version,versionName:'人员验证',ownerId:owner.id,reason:'隔离'},owner.id);
  const source={items:[{sourceTaskId:root,title:'真实需求',typeName:'需求',sourceStatusId:'pending',status:'待处理'},...['1','2','3','4','5','6'].map((id,index)=>({sourceTaskId:id.repeat(24),title:'任务'+id,visibleKey:'10700'+id,parentSourceTaskId:root,typeName:'子需求',functionName:'客户端',executorSourceId:index===5?'unconfigured':sourceId,sourceStatusId:index===3?'done':index===4?'cancel':'dev',status:'原始状态',plannedStartAt:'2026-11-27',plannedDueAt:index===0?'2026-11-27':'2026-12-02'}))],activities:[],binding:{uniqueIdPrefix:'Viking',organizationId:'org',categoryFieldId:'category',functionFieldId:'fn',typeNames:{},statusNames:{dev:'开发中',done:'已完成',cancel:'取消',pending:'待处理'},statusDefinitions:[]}};
  const options={actorId:owner.id,reason:'隔离同步'};
  await syncVersion(pool,managed.id,async()=>source,options);
  const projectDb=(await pool.query('SELECT source_project_id FROM managed_versions WHERE id=$1',[managed.id])).rows[0].source_project_id;
  for(const [id,semantic] of [['pending','not_started'],['dev','developing'],['done','delivered'],['cancel','non_delivery']])await pool.query("INSERT INTO status_mappings(source_project_id,status_id,semantic,recovery) VALUES($1,$2,$3,'verified')",[projectDb,id,semantic]);
  await pool.query('INSERT INTO executor_identity_mappings(source_project_id,executor_source_id,person_id,confirmed_by) VALUES($1,$2,$3,$4)',[projectDb,sourceId,viewer.id,owner.id]);
  await pool.query('INSERT INTO executor_identity_mappings(source_project_id,executor_source_id,person_id,confirmed_by) VALUES($1,$2,$3,$4)',[projectDb,'configured-with-no-tasks',owner.id,owner.id]);
  const read=(extra={})=>readPersonnel(pool,viewer,{corpId:'fake',...extra},new Date('2026-12-01T02:00:00Z'));
  const directory=await read();assert.equal(directory.people.length,1);assert.equal(directory.people.some(p=>p.id===owner.id),false,'configured person without core tasks stays out of directory');assert.equal(directory.people.some(p=>p.id===people.other.id),false,'unmapped identity cannot establish assigned core tasks');assert.equal(directory.people.some(p=>p.id==='unconfigured'),false);assert.equal(directory.people.find(p=>p.id===viewer.id).metrics.inHand,3);
  assert.equal((await read({personId:viewer.id})).position,null);
  assert.equal(await migrate(pool),0,'migration repeat is idempotent');
  await assert.rejects(setPersonnelPosition(pool,viewer,viewer.id,{position:'测试',reason:'越权'},'fake'),{status:403});
  for(const input of [{position:'x'.repeat(51),reason:'过长'},{position:'测试',reason:123},{position:'测试\n岗位',reason:'非法字符'},{position:'测试',reason:'非法字段',role:'owner'}])await assert.rejects(setPersonnelPosition(pool,owner,viewer.id,input,'fake'),{status:400});
  await assert.rejects(setPersonnelPosition(pool,owner,viewer.id,{position:'测试',reason:'跨企业'},'another-corp'),{status:404});
  assert.deepEqual(positions,['测试','策划','客户端','服务端','美术','运营','PM','UI','动效']);
  for(const position of positions){await setPersonnelPosition(pool,owner,viewer.id,{position,reason:'验证岗位下拉选项'},'fake');assert.equal((await read()).people[0].position,position);}
  await assert.rejects(setPersonnelPosition(pool,owner,viewer.id,{position:'其他岗位',reason:'不在选项中'},'fake'),{status:400});assert.equal((await read()).people[0].position,'动效');
  await pool.query('UPDATE people SET position=$2 WHERE id=$1',[viewer.id,'历史自定义岗位']);assert.equal((await read({personId:viewer.id})).position,'历史自定义岗位','existing values are not silently rewritten');
  await setPersonnelPosition(pool,owner,viewer.id,{position:' 测试 ',reason:'隔离岗位配置'},'fake');
  assert.equal((await read()).people[0].position,'测试');
  await setPersonnelPosition(pool,owner,viewer.id,{position:'UI'},'fake');
  assert.equal((await pool.query("SELECT reason FROM audit_events WHERE subject_id=$1 AND action='personnel.position.change' ORDER BY occurred_at DESC,id DESC LIMIT 1",[viewer.id])).rows[0].reason,'调整岗位归属');
  await setPersonnelPosition(pool,owner,viewer.id,{position:'测试',reason:''},'fake');
  await changePerson(pool,owner.id,people.other.id,{role:'admin'},'access');
  await changePerson(pool,owner.id,people.other.id,{mappingEnabled:false},'identity');
  await changePerson(pool,owner.id,people.other.id,{mappingEnabled:true,reason:''},'identity');
  const editAudit=(await pool.query("SELECT action,reason FROM audit_events WHERE subject_id=$1 AND action IN ('access.change','identity.change')",[people.other.id])).rows;
  assert.ok(editAudit.some(e=>e.action==='access.change'&&e.reason==='调整系统权限'));assert.ok(editAudit.filter(e=>e.action==='identity.change').every(e=>e.reason==='调整身份配置'));

  assert.ok((await read({personId:viewer.id,history:true})).items.some(e=>e.kind==='position'&&e.text.includes('测试')));
  const detail=await read({personId:viewer.id});assert.equal(detail.items.length,3);assert.equal(detail.metrics.concurrency,3);assert.equal(detail.metrics.overdue,1);assert.equal(detail.metrics.dueSoon,2);assert.equal(detail.requirementCount,1);assert.equal(detail.deliveryStatus,'none');assert.ok(detail.changes.length<=5);assert.ok(detail.changes.every(c=>!c.text.includes('任务6')));
  const unknown=await read({personId:people.other.id});assert.equal(unknown.metrics.inHand,null);assert.equal(unknown.mappingStatus,'pending');assert.equal(unknown.items.length,0);
  const calls=[];const traced={async connect(){const client=await pool.connect();return {query(...args){calls.push(args);return client.query(...args);},release(){client.release();}};}};
  await readPersonnel(traced,viewer,{corpId:'fake',personId:viewer.id,history:true});assert.equal(calls.some(([sql])=>sql.includes('source_activities')||sql.includes('management_state')),false,'history skips management/timing reads');
  calls.length=0;const projected=await readPersonnel(traced,viewer,{corpId:'fake',personId:viewer.id},new Date('2026-12-01T02:00:00Z'));assert.equal(calls.some(([sql])=>sql.includes('FROM source_activities')||sql.includes('FROM actual_time_corrections')),false,'personnel skips unused actual-time reads');assert.ok(projected.items.every(item=>!Object.hasOwn(item,'timing')&&!Object.hasOwn(item,'sourceTiming')),'omitted actual times are not fabricated');
  const complete=await managementResults(pool,managed.id,new Date('2026-12-01T02:00:00Z'));
  for(const item of projected.items){const original=complete.items.find(f=>f.id===item.id);assert.ok(original.timing);for(const field of ['semantic','plannedStartAt','plannedDueAt','due','risk','planWorkingDays','rawStatus','functionName'])assert.deepEqual(item[field],original[field],field+' unchanged by personnel projection');}

  const initialHistory=await read({personId:viewer.id,history:true});await syncVersion(pool,managed.id,async()=>source,options);assert.equal((await read({personId:viewer.id,history:true})).items.length,initialHistory.items.length,'no-change sync creates no personnel changes');
  source.items[1].plannedDueAt='2026-12-03';await syncVersion(pool,managed.id,async()=>source,options);
  const history=await read({personId:viewer.id,history:true});assert.ok(history.items.some(e=>e.text.startsWith('计划时间调整')));assert.ok(history.items.filter(e=>e.kind==='observation').every(e=>e.at));assert.ok(history.items.some(e=>e.taskNumber==='107001'&&e.uniqueIdPrefix==='Viking'));
  const item=(await pool.query('SELECT id FROM work_items WHERE source_task_id=$1',['1'.repeat(24)])).rows[0];
  const job=randomUUID();await pool.query("INSERT INTO notification_jobs(id,work_item_id,kind,recipient_person_id,recipient_union_id,form_url,status,source_key) VALUES($1,$2,'initial',$3,'NEVER_EXPOSE_UNION','https://example.invalid/form','planned','test')",[job,item.id,viewer.id]);
  await pool.query("INSERT INTO notification_attempts(id,job_id,result) VALUES($1,$2,'failed')",[randomUUID(),job]);
  const before=await pool.query('SELECT count(*)::int AS n FROM audit_events');const delivered=await read({personId:viewer.id});assert.equal(delivered.deliveryStatus,'failed');assert.ok(delivered.changes.some(e=>e.kind==='delivery'&&e.taskNumber==='107001'&&e.uniqueIdPrefix==='Viking'));
  const after=await pool.query('SELECT count(*)::int AS n FROM audit_events');assert.equal(before.rows[0].n,after.rows[0].n,'read does not write audit');assert.doesNotMatch(JSON.stringify(delivered),/NEVER_EXPOSE_UNION|form_url|recipient_union_id/);
  await assert.rejects(read({personId:randomUUID()}),{status:404});await assert.rejects(read({versionId:randomUUID()}),{status:404});await assert.rejects(read({personId:'invalid'}),{status:400});
  const config={origin:'http://127.0.0.1',loginEnabled:true,dingtalk:{corpId:'fake'}};server=createApplication(pool,config);await new Promise(r=>server.listen(0,'127.0.0.1',r));config.origin='http://127.0.0.1:'+server.address().port;
  const session=await establishSession(pool,{corpId:'fake',unionId:'viewer'});const request=(path,method='GET')=>fetch(config.origin+path,{method,headers:{cookie:'vpm_session='+session.token}});
  assert.equal((await fetch(config.origin+'/api/personnel')).status,401);assert.equal((await request('/api/personnel')).status,200);assert.equal((await request('/api/personnel/'+viewer.id)).status,200);assert.equal((await request('/api/personnel/'+viewer.id+'/history')).status,200);assert.equal((await request('/api/access')).status,403);assert.equal((await request('/api/personnel','POST')).status,403);
  const ownerSession=await establishSession(pool,{corpId:'fake',unionId:'owner'}),ownerActor=await authenticate(pool,ownerSession.token),viewerActor=await authenticate(pool,session.token);
  const patch=(who,csrf,value)=>fetch(config.origin+'/api/personnel/'+viewer.id+'/position',{method:'PATCH',headers:{cookie:'vpm_session='+who.token,origin:config.origin,'x-csrf-token':csrf,'content-type':'application/json'},body:JSON.stringify(value)});
  assert.equal((await patch(ownerSession,'wrong',{position:'策划',reason:'CSRF'})).status,403);
  assert.equal((await patch(session,viewerActor.csrf,{position:'策划',reason:'查看者越权'})).status,403);
  assert.equal((await patch(ownerSession,ownerActor.csrf,{position:'',reason:'清空岗位'})).status,200);
  assert.equal((await read({personId:viewer.id})).position,null);assert.ok(await authenticate(pool,session.token),'position change does not revoke login sessions');
  const serialized=await(await request('/api/personnel/'+viewer.id)).text();assert.doesNotMatch(serialized,/NEVER_EXPOSE_UNION|union_id|csrf/);
  await pool.query("UPDATE work_items SET source_status_id='done' WHERE executor_source_id=$1",[sourceId]);assert.equal((await read()).people.length,0,'only terminal tasks do not keep a person in current directory');assert.equal((await read({personId:viewer.id})).metrics.inHand,0);
  await pool.query("UPDATE source_sync_states SET last_status='failed' WHERE managed_version_id=$1",[managed.id]);await assert.rejects(read(),{status:503});
  await pool.query("UPDATE access_grants SET role='none' WHERE person_id=$1",[viewer.id]);await assert.rejects(read(),{status:403});assert.equal((await request('/api/personnel')).status,401);
 } finally {if(server)await new Promise(r=>server.close(r));await pool.end();assert.match(schema,/^personnel_[a-f0-9]{16}$/);await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();}
});
