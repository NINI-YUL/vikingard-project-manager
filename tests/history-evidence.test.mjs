import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {closureFixture} from './history-fixtures.mjs';
import {historyVersion,readHistory} from '../app/history.mjs';
import {frozenHistoryProofs} from '../app/history-evidence.mjs';
import {poolFor,migrate} from '../app/database.mjs';
import {readJson} from '../app/config.mjs';
import {bootstrap} from '../app/security.mjs';
import {enrollVersion,syncVersion} from '../app/version-source.mjs';
import {lifecyclePreview,changeLifecycle} from '../app/version-lifecycle.mjs';

test('schema2 uses frozen history-read marker and observation, not a future end-of-day read',()=>{
 const c=closureFixture(),s=c.evidence.snapshot;c.evidence.historySchema=2;c.actual_release_day='2026-09-10';c.closed_at='2026-09-10T20:00:00+08:00';s.items.forEach(i=>i.last_synced_at='2026-09-10T19:00:00+08:00');s.historyProofs=frozenHistoryProofs(s.items,c.closed_at);delete s.historyCoverage;
 assert.equal(historyVersion(c).requirements[0].completed,true);assert.equal(historyVersion(c).requirements[0].actualEnd,'2026-09-10T18:00:00+08:00');
 s.historyProofs[0].source_status_id='changed';assert.equal(historyVersion(c).requirements[0].completed,null);
 s.historyProofs=frozenHistoryProofs(s.items,c.closed_at);s.statusEvents.find(e=>e.source_activity_id==='req-end').raw_source.content.oldTfsId='gap';assert.equal(historyVersion(c).requirements[0].completed,null);
 const future=closureFixture();future.evidence.historySchema=2;future.evidence.snapshot.items[0].last_synced_at='2099-01-01T00:00:00Z';future.evidence.snapshot.historyProofs=frozenHistoryProofs(future.evidence.snapshot.items,future.closed_at);assert.equal(historyVersion(future).requirements[0].completed,null);
});

test('isolated database: legacy as-of events and new normal closure work without manual compatibility',{skip:!process.env.VIKINGPM_TEST_CONFIG},async()=>{
 const database=readJson(process.env.VIKINGPM_TEST_CONFIG);assert.equal(database.database,'vikingpm_p01p02_test');assert.equal(database.host,'127.0.0.1');assert.equal(database.user,'vikingpm_migrator');
 const schema='history_evidence_'+randomBytes(7).toString('hex'),setup=poolFor(database);await setup.query('CREATE SCHEMA '+schema);const pool=poolFor({...database,options:'-c search_path='+schema});
 try{
 await migrate(pool);await bootstrap(pool,{confirmed:true,corpId:'fake',reason:'隔离历史闭环',people:[{displayName:'管理员',unionId:'owner',role:'owner'},{displayName:'查看者',unionId:'viewer',role:'viewer'}]},'fake');
 const actors=(await pool.query('SELECT p.id,g.role FROM people p JOIN access_grants g ON g.person_id=p.id')).rows,owner=actors.find(a=>a.role==='owner'),viewer=actors.find(a=>a.role==='viewer');
 const v=await enrollVersion(pool,{corpId:'fake',projectId:'project',projectName:'项目',versionId:'legacy',versionName:'旧版',ownerId:owner.id,reason:'隔离纳入'},owner.id),closure=closureFixture(),s=closure.evidence.snapshot;
 closure.managed_version_id=v.id;s.version.source_project_id=v.source_project_id;delete closure.evidence.historySchema;const events=s.statusEvents;delete s.statusEvents;delete s.historyCoverage;
 await pool.query("UPDATE managed_versions SET lifecycle='ended' WHERE id=$1",[v.id]);await pool.query('INSERT INTO version_closures(managed_version_id,outcome,actual_release_day,archive_selected,closed_at,closed_by,evidence) VALUES($1,$2,$3,true,$4,$5,$6)',[v.id,'release',closure.actual_release_day,closure.closed_at,owner.id,closure.evidence]);
 for(const e of events)await pool.query("INSERT INTO source_activities(source_project_id,source_task_id,source_activity_id,revision_hash,action,occurred_at,fetched_at,raw_source) VALUES($1,$2,$3,'original','update.taskflowstatus',$4,'2026-09-16T08:30:00+08:00',$5)",[v.source_project_id,e.source_task_id,e.source_activity_id,e.raw_source.createTime,e.raw_source]);
 const options={corpId:'fake',versionId:v.id},before=await readHistory(pool,viewer,options);assert.equal(before.requirements[0].completed,true);assert.equal(before.requirements[0].development.working,14);assert.equal(before.requirements[0].test.working,8);assert.equal(before.historySource,'结束前本地留存事件（兼容读取）');
 const revised={...events[0].raw_source,content:{oldTfsId:'todo',tfsId:'done'}};
 await pool.query("INSERT INTO source_activities(source_project_id,source_task_id,source_activity_id,revision_hash,action,occurred_at,fetched_at,source_updated_at,raw_source) VALUES($1,'req','req-start','later','update.taskflowstatus',$2,'2026-09-17T10:00:00+08:00','2026-09-17T10:00:00+08:00',$3)",[v.source_project_id,events[0].raw_source.createTime,revised]);
 await pool.query("INSERT INTO source_activities(source_project_id,source_task_id,source_activity_id,revision_hash,action,occurred_at,fetched_at,raw_source) VALUES($1,'req','reopened','later','update.taskflowstatus','2026-09-17T10:00:00+08:00','2026-09-17T11:00:00+08:00',$2)",[v.source_project_id,{action:'update.taskflowstatus',createTime:'2026-09-17T10:00:00+08:00',content:{oldTfsId:'done',tfsId:'dev'}}]);
 await pool.query("UPDATE managed_versions SET display_name='实时改名'");await pool.query("INSERT INTO calendar_days(day,working,intervals) VALUES('2026-08-10',false,'[]')");assert.deepEqual(await readHistory(pool,viewer,options),before);assert.deepEqual((await pool.query('SELECT evidence FROM version_closures WHERE managed_version_id=$1',[v.id])).rows[0].evidence,closure.evidence);
 await assert.rejects(readHistory(pool,viewer,{...options,corpId:'other'}),{status:404});
 // Normal old synchronization -> release on the same day -> history, with no sync-job table.
 const n=await enrollVersion(pool,{corpId:'fake',projectId:'normal',projectName:'正常闭环',versionId:'new',versionName:'新版本',ownerId:owner.id,reason:'隔离纳入'},owner.id);
 await pool.query("UPDATE managed_versions SET sync_start_at='2026-08-01T00:00:00+08:00' WHERE id=$1",[n.id]);
 for(const m of s.mappings)await pool.query("INSERT INTO status_mappings(source_project_id,status_id,semantic,markers,recovery) VALUES($1,$2,$3,$4,'verified')",[n.source_project_id,m.status_id,m.semantic,JSON.stringify(m.markers)]);
 await syncVersion(pool,n.id,async()=>({versionMetadata:{startDate:'2026-08-03',dueDate:'2026-09-15'},items:s.items.map(i=>({sourceTaskId:i.source_task_id,title:i.title,typeName:i.type_name,parentSourceTaskId:i.parent_source_task_id,functionName:i.function_name,sourceStatusId:i.source_status_id,rawStatus:i.raw_status,sourceCompletedAt:i.source_completed_at,plannedStartAt:i.planned_start_at,plannedDueAt:i.planned_due_at,availability:'available'})),activities:events.map(e=>({sourceTaskId:e.source_task_id,activity:{...e.raw_source,id:e.source_activity_id,boundToObjectId:e.source_task_id,boundToObjectType:'task'}}))}),{actorId:owner.id,reason:'隔离正常全量同步'});
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const preview=await lifecyclePreview(pool,owner,n.id),input={action:'release',actualDate:today,archive:true,reason:'隔离当天正常结束',confirmed:true,token:preview.token};
 for(const name of ['legacy','risks','anomalies','critical'])input[name]=preview[name].map(i=>name==='critical'?{id:i.id,verified:true,evidence:'隔离核实'}:{id:i.id,owner:'负责人',plan:'已核实',...(name==='anomalies'?{impact:'日期缺失时未知'}:{})});
 await changeLifecycle(pool,owner,n.id,input);
 const saved=(await pool.query('SELECT evidence FROM version_closures WHERE managed_version_id=$1',[n.id])).rows[0].evidence;assert.equal(saved.historySchema,2);assert.equal(saved.snapshot.statusEvents.length,6);assert.equal(saved.snapshot.historyProofs.length,3);assert.ok(saved.snapshot.historyProofs.every(p=>p.valid));assert.equal(saved.snapshot.historyCoverage.length,0);
 const normal=await readHistory(pool,viewer,{corpId:'fake',versionId:n.id});assert.equal(normal.requirements[0].completed,true);assert.equal(normal.requirements[0].development.working,13);assert.equal(normal.requirements[0].test.working,8);assert.equal(normal.historySource,'结束时冻结事件');
 }finally{await pool.end();await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();}
});
