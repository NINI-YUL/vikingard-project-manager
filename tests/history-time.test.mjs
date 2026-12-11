import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {closureFixture} from './history-fixtures.mjs';
import {historyVersion,readHistory} from '../app/history.mjs';
import {historicalTime,prepareHistoricalTime} from '../app/history-time.mjs';
import {poolFor,migrate} from '../app/database.mjs';
import {readJson} from '../app/config.mjs';
import {bootstrap,establishSession,authenticate} from '../app/security.mjs';
import {enrollVersion} from '../app/version-source.mjs';
import {createApplication} from '../app/server.mjs';
const fixture=()=>{const closure=closureFixture();closure.historyCorrections=[];return {closure,version:historyVersion(closure),token:'fixture'};};
const draft=data=>({token:data.token,itemId:data.version.items[1].id,reason:'核对实际开始',evidence:'原工单动态与负责人确认',fields:{start:{mode:'date',value:'2026-08-12'},end:{mode:'inherit'}}});
test('historical time validation preserves source, unknown and cutoff semantics',()=>{
 const data=fixture(),input=draft(data),plan=prepareHistoricalTime(data,input);
 assert.equal(plan.updated.actualStart,'2026-08-12');assert.equal(plan.updated.actualEnd,data.version.items[1].actualEnd);assert.equal(plan.impact.after.requirements[0].development.start,'2026-08-12');
 assert.equal(data.closure.historyCorrections.length,0);
 assert.throws(()=>prepareHistoricalTime(data,{...input,token:'stale'}),{status:409});
 for(const patch of [{reason:''},{evidence:''},{itemId:data.version.items[0].id},{fields:{start:{mode:'date',value:'2026-02-30'},end:{mode:'inherit'}}},{fields:{start:{mode:'date',value:'2026-09-16'},end:{mode:'inherit'}}},{fields:{start:{mode:'date',value:'2026-09-12'},end:{mode:'date',value:'2026-08-12'}}},{fields:{start:{mode:'inherit',value:'2026-08-12'},end:{mode:'inherit'}}}])assert.throws(()=>prepareHistoricalTime(data,{...input,...patch}),{status:400});
 const unknown=prepareHistoricalTime(data,{...input,fields:{start:{mode:'unknown'},end:{mode:'unknown'}}});assert.equal(unknown.updated.actualStart,null);assert.equal(unknown.updated.actualEnd,null);assert.equal(unknown.updated.completionAt,null);
 const legacy=fixture();delete legacy.closure.evidence.historySchema;legacy.version=historyVersion(legacy.closure);const manual=prepareHistoricalTime(legacy,{...draft(legacy),fields:{start:{mode:'date',value:'2026-08-12'},end:{mode:'date',value:'2026-09-15'}}});assert.equal(manual.updated.semantic,null);assert.equal(manual.updated.completionAt,null);assert.equal(manual.impact.after.requirements[0].completed,null);assert.equal(manual.updated.actualEnd,'2026-09-15');
});
test('plan correction validates independent dates, preserves actual facts and previews delivery results',()=>{
 const data=fixture();data.closure.evidence.snapshot.items[0].planned_due_at=null;data.version=historyVersion(data.closure);
 const input={...draft(data),itemId:data.version.items.find(i=>i.kind==='test').id,fields:{start:{mode:'inherit'},end:{mode:'inherit'}},plannedFields:{start:{mode:'date',value:'2026-09-01'},end:{mode:'date',value:'2026-09-20'}}};
 const frozen=JSON.stringify(data.closure),plan=prepareHistoricalTime(data,input);
 assert.equal(plan.updated.plannedDueAt,'2026-09-20');assert.equal(plan.updated.actualEnd,data.version.items.find(i=>i.id===input.itemId).actualEnd);assert.equal(plan.updated.semantic,'delivered');
 assert.equal(plan.after.effectivePlan.end,'2026-09-20');assert.equal(plan.impact.after.requirements[0].plannedDueAt,'2026-09-20');assert.equal(plan.impact.after.requirementOnTime.onTime,1);assert.equal(JSON.stringify(data.closure),frozen);
 const early=prepareHistoricalTime(data,{...input,plannedFields:{start:{mode:'inherit'},end:{mode:'date',value:'2026-09-05'}}});assert.equal(early.impact.after.requirements[0].comparison.onTime,false);assert.equal(early.impact.after.requirementOnTime.onTime,0);
 for(const plannedFields of [null,[],{}, {start:{mode:'date',value:'2026-02-30'},end:{mode:'inherit'}},{start:{mode:'inherit'},end:{mode:'date',value:'2026-08-01'}},{start:{mode:'date',value:'2026-09-22'},end:{mode:'date',value:'2026-09-21'}},{start:{mode:'unknown',value:'2026-09-01'},end:{mode:'inherit'}},{start:{mode:'bad'},end:{mode:'inherit'}}])assert.throws(()=>prepareHistoricalTime(data,{...input,plannedFields}),{status:400});
 const unknown=prepareHistoricalTime(data,{...input,plannedFields:{start:{mode:'unknown'},end:{mode:'unknown'}}});assert.equal(unknown.updated.plannedDueAt,null);assert.equal(unknown.impact.after.requirementOnTime.valid,0);assert.equal(unknown.impact.after.requirementOnTime.unknown,1);assert.equal(unknown.updated.actualEnd,plan.updated.actualEnd);
 assert.throws(()=>prepareHistoricalTime(data,{...input,fields:{start:{mode:'inherit'},end:{mode:'date',value:'2026-09-20'}}}),{status:400});
});
test('new plan audits coexist with legacy actual corrections and allow restoring each source independently',()=>{
 const data=fixture(),first=prepareHistoricalTime(data,draft(data));data.closure.historyCorrections.push(first.row);data.version=historyVersion(data.closure);
 const planned=prepareHistoricalTime(data,{...draft(data),fields:first.after.fields,plannedFields:{start:{mode:'date',value:'2026-08-09'},end:{mode:'date',value:'2026-08-28'}}});data.closure.historyCorrections.push(planned.row);data.version=historyVersion(data.closure);
 const legacy=prepareHistoricalTime(data,{...draft(data),fields:{start:{mode:'date',value:'2026-08-13'},end:{mode:'inherit'}}});data.closure.historyCorrections.push(legacy.row);data.version=historyVersion(data.closure);
 let item=data.version.items[1];assert.equal(item.plannedStartAt,'2026-08-09');assert.equal(item.plannedDueAt,'2026-08-28');assert.equal(item.actualStart,'2026-08-13');assert.equal(item.closurePlannedDueAt,'2026-08-27T18:00:00+08:00');assert.match(item.baselineEvidence,/人工核实/);
 const restored=prepareHistoricalTime(data,{...draft(data),fields:legacy.after.fields,plannedFields:{start:{mode:'inherit'},end:{mode:'inherit'}}});assert.equal(restored.updated.plannedDueAt,item.closurePlannedDueAt);assert.equal(restored.updated.actualStart,'2026-08-13');
 const restoreActual=prepareHistoricalTime(data,{...draft(data),fields:{start:{mode:'inherit'},end:{mode:'inherit'}}});assert.equal(restoreActual.updated.actualStart,historyVersion(closureFixture()).items[1].actualStart);assert.equal(restoreActual.updated.plannedDueAt,'2026-08-28');
});
test('isolated PostgreSQL historical corrections append audit, protect closure, scope, permission and preview',{skip:!process.env.VIKINGPM_TEST_CONFIG},async()=>{
 const database=readJson(process.env.VIKINGPM_TEST_CONFIG);assert.equal(database.database,'vikingpm_p01p02_test');assert.equal(database.host,'127.0.0.1');assert.equal(database.user,'vikingpm_migrator');
 const schema='history_time_'+randomBytes(7).toString('hex'),setup=poolFor(database);await setup.query('CREATE SCHEMA '+schema);const pool=poolFor({...database,options:'-c search_path='+schema});let server;
 try{
  await migrate(pool);await bootstrap(pool,{confirmed:true,corpId:'fake',reason:'隔离历史修正测试',people:[{displayName:'管理员',unionId:'owner',role:'owner'},{displayName:'查看者',unionId:'viewer',role:'viewer'}]},'fake');
  const actors=(await pool.query('SELECT p.id,g.role FROM people p JOIN access_grants g ON g.person_id=p.id')).rows,owner=actors.find(p=>p.role==='owner'),viewer=actors.find(p=>p.role==='viewer');
  const enrolled=await enrollVersion(pool,{corpId:'fake',projectId:'project',projectName:'项目',versionId:'version',versionName:'实时名称',ownerId:owner.id,reason:'隔离纳入'},owner.id),c=closureFixture();c.managed_version_id=enrolled.id;
  await pool.query("UPDATE managed_versions SET lifecycle='ended' WHERE id=$1",[enrolled.id]);await pool.query('INSERT INTO version_closures(managed_version_id,outcome,actual_release_day,archive_selected,closed_by,evidence) VALUES($1,$2,$3,$4,$5,$6)',[enrolled.id,c.outcome,c.actual_release_day,c.archive_selected,owner.id,c.evidence]);
  const options={corpId:'fake',versionId:enrolled.id},data=await historicalTime(pool,owner,options),before=(await pool.query('SELECT evidence FROM version_closures')).rows[0].evidence;
  assert.equal(data.items.length,2);assert.ok(data.items.every(i=>i.requirementTitle==='结算体验优化'));assert.equal(data.statusEvents.length,0);
  await assert.rejects(historicalTime(pool,viewer,options),{status:403});await assert.rejects(historicalTime(pool,owner,{...options,corpId:'other'}),{status:404});
  const input={...draft({token:data.token,version:historyVersion(c)}),itemId:data.items[0].id};
  const preview=await historicalTime(pool,owner,{...options,input});assert.equal(preview.saved,false);assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_events WHERE action='history.actual_time.corrected'")).rows[0].n,0);
  await assert.rejects(historicalTime(pool,owner,{...options,input:{...input,confirmed:true},save:true}),{status:400});
  await historicalTime(pool,owner,{...options,input:{...input,previewToken:preview.previewToken,confirmed:true},save:true});
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_events WHERE action='history.actual_time.corrected'")).rows[0].n,1);assert.deepEqual((await pool.query('SELECT evidence FROM version_closures')).rows[0].evidence,before);
  const viewed=await readHistory(pool,viewer,options);assert.equal(viewed.items.find(i=>i.id===input.itemId).actualStart,'2026-08-12');assert.equal(viewed.evidence.correctionHistory.length,1);
  await assert.rejects(historicalTime(pool,owner,{...options,input,save:true}),{status:409});
  const next=await historicalTime(pool,owner,options),restore={...input,token:next.token,fields:{start:{mode:'inherit'},end:{mode:'inherit'}}},restorePreview=await historicalTime(pool,owner,{...options,input:restore});
  await historicalTime(pool,owner,{...options,input:{...restore,previewToken:restorePreview.previewToken,confirmed:true},save:true});
  assert.equal((await readHistory(pool,viewer,options)).items.find(i=>i.id===input.itemId).actualStart,historyVersion(c).items.find(i=>i.id===input.itemId).actualStart);
  const planData=await historicalTime(pool,owner,options),planInput={...input,token:planData.token,fields:{start:{mode:'inherit'},end:{mode:'inherit'}},plannedFields:{start:{mode:'date',value:'2026-08-10'},end:{mode:'date',value:'2026-08-28'}}};
  const planPreview=await historicalTime(pool,owner,{...options,input:planInput});assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_events WHERE action='history.time.corrected'")).rows[0].n,0);
  await assert.rejects(historicalTime(pool,viewer,{...options,input:planInput,save:true}),{status:403});
  await assert.rejects(historicalTime(pool,owner,{...options,input:{...planInput,plannedFields:{start:{mode:'inherit'},end:{mode:'unknown'}},confirmed:true,previewToken:planPreview.previewToken},save:true}),{status:400});
  await historicalTime(pool,owner,{...options,input:{...planInput,confirmed:true,previewToken:planPreview.previewToken},save:true});
  const plannedView=await readHistory(pool,viewer,options);assert.equal(plannedView.items.find(i=>i.id===input.itemId).plannedDueAt,'2026-08-28');assert.equal(plannedView.evidence.correctionHistory.length,3);assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_events WHERE action='history.time.corrected'")).rows[0].n,1);assert.deepEqual((await pool.query('SELECT evidence FROM version_closures')).rows[0].evidence,before);
  await assert.rejects(historicalTime(pool,owner,{...options,input:{...planInput,confirmed:true,previewToken:planPreview.previewToken},save:true}),{status:409});
  const afterPlan=await historicalTime(pool,owner,options),restorePlan={...planInput,token:afterPlan.token,plannedFields:{start:{mode:'inherit'},end:{mode:'inherit'}}},restorePlanPreview=await historicalTime(pool,owner,{...options,input:restorePlan});
  await historicalTime(pool,owner,{...options,input:{...restorePlan,confirmed:true,previewToken:restorePlanPreview.previewToken},save:true});assert.equal((await readHistory(pool,viewer,options)).items.find(i=>i.id===input.itemId).plannedDueAt,c.evidence.snapshot.items[1].planned_due_at);
  const projectId=(await pool.query('SELECT source_project_id FROM managed_versions WHERE id=$1',[enrolled.id])).rows[0].source_project_id;
  await pool.query("INSERT INTO source_activities(source_project_id,source_task_id,source_activity_id,revision_hash,action,occurred_at,raw_source) VALUES($1,'dev','display-event','original','update.taskflowstatus','2026-08-10T09:00:00+08:00',$2)",[projectId,{action:'update.taskflowstatus',createTime:'2026-08-10T09:00:00+08:00',content:{oldTfsId:'todo',tfsId:'dev'}}]);
  const names=await historicalTime(pool,owner,options);assert.equal(names.statusEvents[0].fromName,'待处理');assert.equal(names.statusEvents[0].toName,'开发中');assert.equal(names.statusEvents[0].to,'dev');
  const config={origin:'http://127.0.0.1',loginEnabled:true,dingtalk:{corpId:'fake'}};server=createApplication(pool,config);await new Promise(r=>server.listen(0,'127.0.0.1',r));config.origin='http://127.0.0.1:'+server.address().port;
  const session=await establishSession(pool,{corpId:'fake',unionId:'owner'}),headers={cookie:'vpm_session='+session.token};
  const endpoint=config.origin+'/api/versions/'+enrolled.id+'/history-time';assert.equal((await fetch(endpoint)).status,401);assert.equal((await fetch(endpoint,{headers})).status,200);
  assert.equal((await fetch(endpoint+'/save',{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify(input)})).status,403);
  const csrf=(await authenticate(pool,session.token)).csrf,now=await historicalTime(pool,owner,options),body={...input,token:now.token,plannedFields:{start:{mode:'date',value:'2026-08-10'},end:{mode:'date',value:'2026-08-28'}}};
  const response=await fetch(endpoint+'/preview',{method:'POST',headers:{...headers,origin:config.origin,'x-csrf-token':csrf,'content-type':'application/json'},body:JSON.stringify(body)});assert.equal(response.status,200);
  const eventCount=(await pool.query('SELECT count(*)::int AS n FROM anomaly_events')).rows[0].n;await response.json();assert.equal((await pool.query('SELECT count(*)::int AS n FROM anomaly_events')).rows[0].n,eventCount);
  await pool.query("UPDATE access_grants SET role='none' WHERE person_id=$1",[owner.id]);await assert.rejects(historicalTime(pool,owner,options),{status:403});
 }finally{if(server)await new Promise(r=>server.close(r));await pool.end();await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();}
});


test('historical work-item search matches module context, function, title and number without changing scope',async()=>{
 const {filterHistoricalTimeItems}=await import('../app/public/version-lifecycle-ui.js');
 const items=[{id:'1',key:'108005',sourceTaskId:'task-A',title:'界面资源',functionName:'美术',typeName:'子需求',requirementTitle:'商城模块'}, {id:'2',key:'108006',title:'图标制作',functionName:'UI图标',requirementTitle:'战斗模块'}];
 assert.deepEqual(filterHistoricalTimeItems(items,' 商城 美术 ').map(i=>i.id),['1']);
 assert.deepEqual(filterHistoricalTimeItems(items,'TASK-a').map(i=>i.id),['1']);
 assert.deepEqual(filterHistoricalTimeItems(items,'108006').map(i=>i.id),['2']);
 assert.deepEqual(filterHistoricalTimeItems(items,'战斗 图标').map(i=>i.id),['2']);
 assert.deepEqual(filterHistoricalTimeItems(items,'没有的模块'),[]);
 assert.deepEqual(filterHistoricalTimeItems(items,'  '),items);assert.equal(items.length,2);
});
