import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {archived,historyVersion,historyOverview,readHistory} from '../app/history.mjs';
import {closureFixture,requirementId} from './history-fixtures.mjs';
import {poolFor,migrate} from '../app/database.mjs';
import {readJson} from '../app/config.mjs';
import {bootstrap,establishSession,authenticate} from '../app/security.mjs';
import {enrollVersion} from '../app/version-source.mjs';
import {createApplication} from '../app/server.mjs';
import {parseHash} from '../app/public/shell.js';

test('history admission excludes terminated, stopped/unarchived, missing release facts',()=>{
 const c=closureFixture();assert.equal(archived(c),true);
 for(const patch of [{outcome:'terminate'},{outcome:'stop'},{archive_selected:false},{actual_release_day:null}])assert.equal(archived({...c,...patch}),false);
 assert.equal(historyOverview([c,{...c,outcome:'terminate'},{...c,archive_selected:false}]).metrics.archived,1);
});
test('four metrics use final plans, frozen calendar and only comparable core requirements',()=>{
 const c=closureFixture(),v=historyVersion(c),m=historyOverview([c]).metrics;
 assert.equal(v.period.natural,44);assert.equal(v.period.working,32);assert.equal(v.planRelease,'2026-09-15');assert.equal(v.requirements.length,1);
 assert.equal(v.requirements[0].development.working,14);assert.equal(v.requirements[0].test.working,8);assert.equal(v.requirements[0].period.working,24);
 assert.deepEqual(m.release,{onTime:1,valid:1,unknown:0});assert.equal(m.requirements.onTime,1);assert.equal(m.requirements.valid,1);
 const unknown=closureFixture();unknown.managed_version_id='55555555-5555-4555-8555-555555555555';unknown.evidence.snapshot.version.source_metadata={};for(const item of unknown.evidence.snapshot.items)item.planned_due_at=null;
 const mixed=historyOverview([c,unknown]).metrics;assert.equal(mixed.period.working,32);assert.equal(mixed.period.valid,1);assert.equal(mixed.period.unknown,1);assert.equal(mixed.release.valid,1);assert.equal(mixed.requirements.valid,1);assert.equal(mixed.requirements.unknown,1);
 c.evidence.calendar.days.push({day:'2026-08-10',working:false,intervals:[]});assert.equal(historyVersion(c).period.working,31);
 const second=closureFixture();second.actual_release_day='2026-09-16';assert.equal(historyOverview([closureFixture(),second]).metrics.period.working,32.5);
});
test('legacy snapshots do not borrow live status, time, calendar or completion',()=>{
 const c=closureFixture();delete c.evidence.historySchema;delete c.evidence.snapshot.statusEvents;
 const v=historyVersion(c);assert.equal(v.requirements[0].actualEnd,null);assert.equal(v.requirements[0].development.working,null);assert.equal(v.items[0].semantic,null);
 delete c.evidence.calendar;assert.equal(historyVersion(c).period.working,null);assert.equal(historyVersion(c).period.natural,44);
 const noPlan=closureFixture();noPlan.evidence.snapshot.baselines=[];assert.equal(historyVersion(noPlan).items[0].plannedStartAt,noPlan.evidence.snapshot.items[0].planned_start_at);
});
test('post-release completion or reopening cannot rewrite release cutoff results',()=>{
 const c=closureFixture(),event=(id,at,from,to)=>({source_task_id:'req',source_activity_id:id,raw_source:{action:'update.taskflowstatus',createTime:at,content:{oldTfsId:from,tfsId:to}}});
 const expected=historyVersion(c).requirements[0].actualEnd;
 c.evidence.snapshot.items[0].last_synced_at='2026-09-18T10:00:00+08:00';c.evidence.snapshot.items[0].source_status_id='dev';c.evidence.snapshot.items[0].source_completed_at=null;
 c.evidence.snapshot.statusEvents.push(event('reopen','2026-09-17T10:00:00+08:00','done','dev'));
 assert.equal(historyVersion(c).requirements[0].actualEnd,expected);
 c.evidence.snapshot.statusEvents.push(event('before-release-reopen','2026-09-14T10:00:00+08:00','done','dev'));
 assert.equal(historyVersion(c).requirements[0].actualEnd,null);
});
test('auxiliary, defect and acceptance work do not enter development envelope, but block delivery',()=>{
 const c=closureFixture(),raw={...c.evidence.snapshot.items[1],id:'55555555-5555-4555-8555-555555555555',source_task_id:'aux',type_name:'任务',source_status_id:'dev',source_completed_at:null};
 c.evidence.snapshot.items.push(raw);c.evidence.snapshot.statusEvents.push({source_task_id:'aux',source_activity_id:'aux-start',raw_source:{action:'update.taskflowstatus',createTime:'2026-08-01T09:00:00+08:00',content:{tfsId:'dev',oldTfsId:'todo'}}});
 const r=historyVersion(c).requirements[0];assert.equal(r.development.working,14);assert.equal(r.actualEnd,null);assert.equal(r.items.length,3);
 c.evidence.snapshot.items[1].function_resolution='missing';assert.equal(historyVersion(c).requirements[0].development.working,null);
});
test('frozen unknown correction and source event mismatch never fall back to source completion',()=>{
 const c=closureFixture(),raw=c.evidence.snapshot.items[1];
 c.evidence.snapshot.actualCorrections=[{id:'correction',work_item_id:raw.id,stage:'development',active:true,anchors:['dev-start','dev-end'],start_anchor:'dev-start',end_anchor:'dev-end',fields:{end:{mode:'unknown',source:'2026-08-27T18:00:00+08:00'}},last_valid:{start:'2026-08-10T09:00:00+08:00',end:null}}];
 assert.equal(historyVersion(c).items.find(i=>i.id===raw.id).actualEnd,null);assert.equal(historyVersion(c).requirements[0].actualEnd,null);assert.equal(historyVersion(c).requirements[0].completed,true);
 const inconsistent=closureFixture();inconsistent.evidence.snapshot.items[0].source_status_id='dev';assert.equal(historyVersion(inconsistent).requirements[0].semantic,null);assert.equal(historyVersion(inconsistent).requirements[0].completed,null);
});
test('missing task scope and invalid dates remain unknown rather than zero',()=>{
 const c=closureFixture();delete c.evidence.snapshot.items;const v=historyVersion(c),m=historyOverview([c]).metrics;assert.equal(v.scopeKnown,false);assert.equal(m.requirements.scopeUnknown,1);assert.equal(m.requirements.percent,null);
 const bad=closureFixture();bad.actual_release_day='2026-02-30';assert.equal(archived(bad),false);const plan=closureFixture();plan.evidence.snapshot.version.source_metadata.startDate='2026-02-30';assert.equal(historyVersion(plan).period.natural,null);
});
test('delivery completion remains distinct from an earlier development-end marker',()=>{
 const c=closureFixture(),s=c.evidence.snapshot;
 s.mappings.push({status_id:'ready',semantic:'processing',markers:['development_end']});
 const end=s.statusEvents.find(e=>e.source_activity_id==='req-end');end.raw_source.createTime='2026-09-08T18:00:00+08:00';end.raw_source.content.tfsId='ready';
 s.statusEvents.push({source_task_id:'req',source_activity_id:'req-delivery',raw_source:{action:'update.taskflowstatus',createTime:'2026-09-12T18:00:00+08:00',content:{oldTfsId:'ready',tfsId:'done'}}});
 const r=historyVersion(c).requirements[0];assert.equal(r.actualEnd,'2026-09-12T18:00:00+08:00');assert.equal(r.comparison.onTime,false);assert.equal(r.development.end,'2026-08-27');
});
test('incomplete or stale history coverage never proves a release-cutoff result',()=>{
 const c=closureFixture();delete c.evidence.snapshot.historyCoverage;assert.equal(historyVersion(c).requirements[0].actualEnd,null);
 const stale=closureFixture();stale.evidence.snapshot.historyCoverage[0].read_started_at='2026-09-14T08:00:00+08:00';assert.equal(historyVersion(stale).requirements[0].actualEnd,null);
 const changed=closureFixture();changed.evidence.snapshot.historyCoverage[0].matches=false;assert.equal(historyVersion(changed).requirements[0].actualEnd,null);
});
test('history filters, ordering, deep links and empty/unknown metrics are recoverable',()=>{
 const c=closureFixture();assert.equal(historyOverview([c],{year:'2025'}).versions.length,0);assert.equal(historyOverview([]).metrics.period.working,null);assert.equal(historyOverview([]).metrics.requirements.percent,null);
 const route=parseHash('#/history/'+c.managed_version_id+'/'+requirementId+'?year=2026&sort=release-asc');assert.equal(route.versionId,c.managed_version_id);assert.equal(route.requirementId,requirementId);assert.equal(route.year,'2026');assert.equal(route.sort,'release-asc');
});
test('isolated PostgreSQL: history API is read-only, scoped, frozen and permission checked',{skip:!process.env.VIKINGPM_TEST_CONFIG},async()=>{
 const database=readJson(process.env.VIKINGPM_TEST_CONFIG);assert.equal(database.database,'vikingpm_p01p02_test');assert.equal(database.host,'127.0.0.1');assert.equal(database.user,'vikingpm_migrator');
 const schema='history_'+randomBytes(7).toString('hex'),setup=poolFor(database);await setup.query('CREATE SCHEMA '+schema);const pool=poolFor({...database,options:'-c search_path='+schema});let server;
 try{
  await migrate(pool);await bootstrap(pool,{confirmed:true,corpId:'fake',reason:'隔离验证',people:[{displayName:'管理员',unionId:'owner',role:'owner'},{displayName:'查看者',unionId:'viewer',role:'viewer'}]},'fake');
  const actors=(await pool.query('SELECT p.id,g.role FROM people p JOIN access_grants g ON g.person_id=p.id')).rows,owner=actors.find(p=>p.role==='owner'),viewer=actors.find(p=>p.role==='viewer');
  const enrolled=await enrollVersion(pool,{corpId:'fake',projectId:'project',projectName:'项目',versionId:'version',versionName:'实时版本名',ownerId:owner.id,reason:'隔离纳入'},owner.id),c=closureFixture();c.managed_version_id=enrolled.id;
  await pool.query('INSERT INTO version_closures(managed_version_id,outcome,actual_release_day,archive_selected,closed_by,evidence) VALUES($1,$2,$3,$4,$5,$6)',[enrolled.id,c.outcome,c.actual_release_day,c.archive_selected,owner.id,c.evidence]);
  const before=await readHistory(pool,viewer,{corpId:'fake',versionId:enrolled.id});assert.equal(before.name,'V2.6.0');assert.equal(before.period.working,32);assert.equal(before.requirements[0].development.working,14);assert.equal(before.requirements[0].workItemDetails.acceptance.count,0);assert.equal(before.requirements[0].workItemDetails.defects.count,0);assert.equal(before.requirements[0].workItemDetails.directIds.length,2);
  await pool.query("UPDATE managed_versions SET display_name='当前数据不应覆盖历史'");await pool.query("INSERT INTO calendar_days(day,working,intervals) VALUES('2026-08-10',false,'[]')");
  assert.deepEqual(await readHistory(pool,viewer,{corpId:'fake',versionId:enrolled.id}),before);
  await assert.rejects(readHistory(pool,{id:viewer.id,role:'none'},{corpId:'fake'}),{status:403});await assert.rejects(readHistory(pool,viewer,{corpId:'other',versionId:enrolled.id}),{status:404});
  const config={origin:'http://127.0.0.1',loginEnabled:true,dingtalk:{corpId:'fake'}};server=createApplication(pool,config);await new Promise(r=>server.listen(0,'127.0.0.1',r));config.origin='http://127.0.0.1:'+server.address().port;
  const session=await establishSession(pool,{corpId:'fake',unionId:'viewer'}),headers={cookie:'vpm_session='+session.token};
  assert.equal((await fetch(config.origin+'/api/history')).status,401);assert.equal((await fetch(config.origin+'/api/history',{headers})).status,200);assert.equal((await fetch(config.origin+'/api/history/versions/'+enrolled.id+'/requirements/'+requirementId,{headers})).status,200);
  assert.equal((await fetch(config.origin+'/api/history',{method:'POST',headers})).status,403);
  const csrf=(await authenticate(pool,session.token)).csrf;assert.equal((await fetch(config.origin+'/api/history',{method:'POST',headers:{...headers,origin:config.origin,'x-csrf-token':csrf,'content-type':'application/json'},body:'{}'})).status,404);
  await pool.query('UPDATE version_closures SET archive_selected=false WHERE managed_version_id=$1',[enrolled.id]);assert.equal((await readHistory(pool,viewer,{corpId:'fake'})).metrics.archived,0);await assert.rejects(readHistory(pool,viewer,{corpId:'fake',versionId:enrolled.id}),{status:404});assert.equal((await pool.query('SELECT evidence FROM version_closures')).rows[0].evidence.snapshot.items.length,3);
  await pool.query("UPDATE access_grants SET role='none' WHERE person_id=$1",[viewer.id]);await assert.rejects(readHistory(pool,viewer,{corpId:'fake'}),{status:403});
 }finally{if(server)await new Promise(r=>server.close(r));await pool.end();await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();}
});


test('history timeline includes only core professional subtasks and preserves original detail scope',async()=>{
 const {historyTimelineItems}=await import('../app/public/history-ui.js');
 const items=['professional','test','acceptance','defect','auxiliary','acceptance_task','professional','unknown'].map((kind,id)=>({kind,id}));
 const selected=historyTimelineItems(items);
 assert.deepEqual(selected.map(item=>item.id),[0,6]);
 assert.equal(selected[0],items[0]);
 assert.equal(items.length,8);
});


test('final TB iteration and task plans win over original baselines; Shanghai cutoff includes release day',()=>{
 const c=closureFixture(),s=c.evidence.snapshot;
 s.version.source_metadata={startDate:'2026-11-25T16:00:00.000Z',dueDate:'2026-12-03T15:59:59.999Z',firstConfirmedPlan:{startDate:'2020-01-01',dueDate:'2020-02-01'}};
 c.actual_release_day='2026-12-04';s.baselines.forEach(b=>b.planned_due_at='2020-01-01');
 const v=historyVersion(c);assert.equal(v.planStart,'2026-11-26');assert.equal(v.actualStart,'2026-11-26');assert.equal(v.planRelease,'2026-12-03');assert.equal(v.comparison.onTime,false);assert.equal(v.cutoff,'2026-12-04T23:59:59.999+08:00');assert.equal(v.items[0].plannedDueAt,s.items[0].planned_due_at);
 const sameDay=closureFixture();sameDay.actual_release_day='2026-09-10';assert.ok(historyVersion(sameDay).items[0].actualEnd); // completion at 18:00 on release day is inside the cutoff
});


test('requirement cycle starts only from complete core professional start evidence, retaining delivery gates',()=>{
 const c=closureFixture(),snapshot=c.evidence.snapshot;
 const auxiliary={...snapshot.items[1],id:'55555555-5555-4555-8555-555555555555',source_task_id:'aux',type_name:'任务',function_name:null};
 snapshot.items.push(auxiliary);
 snapshot.historyCoverage.push({...snapshot.historyCoverage[1],work_item_id:auxiliary.id});
 snapshot.statusEvents.push({source_task_id:'aux',source_activity_id:'aux-done',raw_source:{action:'update.taskflowstatus',createTime:'2026-09-10T18:00:00+08:00',content:{oldTfsId:'todo',tfsId:'done'}}});
 const requirement=historyVersion(c).requirements[0];
 assert.equal(requirement.items.find(i=>i.sourceTaskId==='aux').actualStart,null);
 assert.equal(requirement.period.start,'2026-08-10');assert.equal(requirement.period.working,24);
 assert.deepEqual(requirement.unavailable.cycleStart,[]);
 // An earlier auxiliary start must not move the core requirement cycle boundary.
 snapshot.statusEvents.unshift({source_task_id:'aux',source_activity_id:'aux-start',raw_source:{action:'update.taskflowstatus',createTime:'2026-08-01T09:00:00+08:00',content:{oldTfsId:'todo',tfsId:'dev'}}});
 snapshot.statusEvents.find(e=>e.source_activity_id==='aux-done').raw_source.content.oldTfsId='dev';
 assert.equal(historyVersion(c).requirements[0].period.start,'2026-08-10');
 snapshot.statusEvents=snapshot.statusEvents.filter(e=>e.source_activity_id!=='dev-start');
 const missing=historyVersion(c).requirements[0];assert.equal(missing.period.working,null);assert.deepEqual(missing.unavailable.cycleStart.map(i=>i.id),[snapshot.items[1].id]);
 snapshot.items=snapshot.items.filter(i=>i.type_name!=='子需求');
 assert.equal(historyVersion(c).requirements[0].period.start,null);
 assert.equal(historyVersion(c).requirements[0].period.working,null);
});


test('missing requirement plan includes complete frozen development, test and acceptance plans',()=>{
 const c=closureFixture(),snapshot=c.evidence.snapshot;
 snapshot.items[0].planned_due_at=null;
 const before=JSON.stringify(c);
 let r=historyVersion(c).requirements[0];
 assert.equal(r.plannedDueAt,'2026-09-10');assert.match(r.baselineEvidence,/由开发、测试及验收计划汇总/);assert.equal(r.unavailable.plan,null);
 assert.equal(r.comparison.onTime,true);assert.equal(historyOverview([c]).metrics.requirements.valid,1);assert.equal(historyOverview([c]).metrics.requirements.onTime,1);
 assert.equal(historyVersion(c).items[0].plannedDueAt,null);assert.equal(JSON.stringify(c),before);
 const second={...snapshot.items[1],id:'55555555-5555-4555-8555-555555555555',source_task_id:'core-2',planned_due_at:'2026-09-11T16:30:00Z'};
 snapshot.items.push(second);r=historyVersion(c).requirements[0];assert.equal(r.plannedDueAt,'2026-09-12');
 second.planned_due_at=null;r=historyVersion(c).requirements[0];assert.equal(r.plannedDueAt,null);assert.equal(r.comparison.onTime,null);assert.ok(r.unavailable.plan);
 second.planned_due_at='2026-02-30';assert.equal(historyVersion(c).requirements[0].plannedDueAt,null);
 snapshot.items[0].planned_due_at='2026-09-12T18:00:00+08:00';r=historyVersion(c).requirements[0];assert.equal(r.plannedDueAt,snapshot.items[0].planned_due_at);assert.doesNotMatch(r.baselineEvidence,/汇总/);
 snapshot.items[0].planned_due_at=null;snapshot.items=snapshot.items.filter(i=>i.type_name!=='子需求');assert.equal(historyVersion(c).requirements[0].plannedDueAt,null);
});
test('delivery plan covers multiple direct test and acceptance tasks but excludes their children and auxiliary work',()=>{
 const c=closureFixture(),s=c.evidence.snapshot;s.items[0].planned_due_at=null;
 const acceptance={...s.items[1],id:'66666666-6666-4666-8666-666666666666',source_task_id:'accept',type_name:'任务',category:'验收总单',planned_due_at:'2026-09-13T18:00:00+08:00'};
 const secondTest={...s.items[2],id:'77777777-7777-4777-8777-777777777777',source_task_id:'test-2',planned_due_at:'2026-09-11'};
 const secondAcceptance={...acceptance,id:'88888888-8888-4888-8888-888888888888',source_task_id:'accept-2',planned_due_at:'2026-09-12'};
 s.items.push(acceptance,secondTest,secondAcceptance);
 s.items.push({...acceptance,id:'99999999-9999-4999-8999-999999999999',source_task_id:'accept-child',category:null,parent_source_task_id:'accept',planned_due_at:'2026-09-30'});
 s.items.push({...s.items[2],id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',source_task_id:'defect',type_name:'缺陷',parent_source_task_id:'test',planned_due_at:'2026-09-30'});
 s.items.push({...acceptance,id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',source_task_id:'aux',category:null,planned_due_at:'2026-09-30'});
 const frozen=JSON.stringify(c);assert.equal(historyVersion(c).requirements[0].plannedDueAt,'2026-09-13');assert.equal(JSON.stringify(c),frozen);
 secondTest.planned_due_at='2026-09-14';assert.equal(historyVersion(c).requirements[0].plannedDueAt,'2026-09-14');
 for(const item of [acceptance,secondAcceptance,s.items[2],secondTest]){
  const saved=item.planned_due_at;
  for(const missing of [null,'2026-02-30']){item.planned_due_at=missing;const r=historyVersion(c).requirements[0];assert.equal(r.plannedDueAt,null);assert.ok(r.unavailable.plan);assert.equal(r.comparison.onTime,null);}
  item.planned_due_at=saved;
 }
});
