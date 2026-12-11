import {nextCollectionAt} from '../app/management-engine.mjs';
import {readProgressFeedback} from '../app/progress-feedback.mjs';
import {managementResults} from '../app/management.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {readJson} from '../app/config.mjs';
import {poolFor,migrate,transaction} from '../app/database.mjs';
import {bootstrap,changePerson,establishSession,authenticate} from '../app/security.mjs';
import {enrollVersion,syncVersion} from '../app/version-source.mjs';
import {configureFeedback,approveFeedbackReview,refreshFeedback,refreshFeedbackVersions,feedbackOverview} from '../app/feedback.mjs';
import {persistFeedback,revalidateFeedback,chooseCurrent,feedbackDisposition} from '../app/feedback-state.mjs';
import {readAnomalies} from '../app/anomalies.mjs';
import {createApplication} from '../app/server.mjs';

test('discard flag accepts only explicit discarded values and keeps legacy feedback active',()=>{
 for(const field of [undefined,null,'', '有效',{name:'有效'}])assert.equal(feedbackDisposition({fields:{'废弃':field}}),'active');
 for(const field of ['已废弃',{name:'已废弃'}])assert.equal(feedbackDisposition({fields:{'废弃':field}}),'discarded');
 for(const field of ['其他',false,0,[],{}])assert.equal(feedbackDisposition({fields:{'废弃':field}}),'unknown');
});

test('P06 equal-time conflict keeps last eligible determination; identical content is deterministic',()=>{
 const a={id:'a',recordId:'a',submitted_at:new Date(1000),contentHash:'a'},b={id:'b',recordId:'b',submitted_at:new Date(2000),contentHash:'b'},c={id:'c',recordId:'c',submitted_at:new Date(2000),contentHash:'c'};
 assert.deepEqual(chooseCurrent([],null),{historyId:null,state:'unknown',reasons:['尚无通过当前资格校验的有效反馈']});
 assert.equal(chooseCurrent([a,b],{history_id:'a'}).historyId,'b');
 assert.equal(chooseCurrent([a,b,c],{history_id:'a'}).historyId,'a');
 assert.equal(chooseCurrent([b,c],{history_id:'a'}).historyId,null);
 assert.equal(chooseCurrent([b,c],null).state,'review');
 assert.equal(chooseCurrent([{...c,contentHash:'b'},b],null).historyId,'b');
});

test('P06 PostgreSQL formal ingestion, revisions, eligibility, atomic failure, role boundaries and recovery',{skip:!process.env.VIKINGPM_TEST_CONFIG},async t=>{
 const db=readJson(process.env.VIKINGPM_TEST_CONFIG);assert.equal(db.database,'vikingpm_p01p02_test');assert.equal(db.user,'vikingpm_migrator');
 const schema='p06_'+randomBytes(8).toString('hex'),setup=poolFor(db);await setup.query('CREATE SCHEMA '+schema);const pool=poolFor({...db,options:'-c search_path='+schema});let server;
 try {
  await migrate(pool);await bootstrap(pool,{confirmed:true,corpId:'fake',reason:'隔离测试',people:[{displayName:'所有者',unionId:'owner',role:'owner'},{displayName:'查看者',unionId:'viewer',role:'viewer'},{displayName:'执行者',unionId:'worker',role:'none'}]},'fake');
  const people=Object.fromEntries((await pool.query('SELECT p.id,i.union_id,g.role FROM people p JOIN identity_mappings i ON i.person_id=p.id JOIN access_grants g ON g.person_id=p.id')).rows.map(p=>[p.union_id,p]));
  const owner=people.owner,viewer=people.viewer,project='a'.repeat(24),sprint='b'.repeat(24),root='c'.repeat(24),task='d'.repeat(24),baseTime=Date.now()-100000;
  const version=await enrollVersion(pool,{corpId:'fake',projectId:project,projectName:'隔离项目',versionId:sprint,versionName:'P06 隔离',ownerId:owner.id,reason:'隔离纳入'},owner.id);
  await pool.query('UPDATE tracking_periods SET started_at=$1',[new Date(baseTime-100000)]);
  let executor='tb-worker',status='active',title='核心专业工作',readFails=false;
  const source={read:async()=>{if(readFails)throw new Error('fake');return {items:[{sourceTaskId:root,title:'核心需求',typeName:'需求',sourceStatusId:'active',status:'进行中',rawSource:{id:root,projectId:project,uniqueId:1,isArchived:false}},{sourceTaskId:task,visibleKey:'2',title,typeName:'子需求',functionName:'UI界面',parentSourceTaskId:root,sourceStatusId:status,status:'进行中',executorSourceId:executor,plannedStartAt:'2026-11-02',plannedDueAt:'2026-11-13',isDone:status!=='active',rawSource:{id:task,projectId:project,uniqueId:2,isArchived:false}}],activities:[],binding:{uniqueIdPrefix:'vkt',organizationId:'fake',categoryFieldId:'category',functionFieldId:'function',typeNames:{root:'需求',task:'子需求'},statusNames:{active:'进行中',done:'已完成'}}};}};
  await syncVersion(pool,version.id,source.read,{actorId:owner.id,reason:'初始同步'});
  const projectId=(await pool.query('SELECT id FROM source_projects')).rows[0].id,workId=(await pool.query('SELECT id FROM work_items WHERE source_task_id=$1',[task])).rows[0].id;
  await pool.query("INSERT INTO status_mappings(source_project_id,status_id,semantic,recovery) VALUES($1,'active','developing','verified'),($1,'done','delivered','verified')",[projectId]);
  const settings={projectId,confirmed:true,enabled:true,reason:'核对受控来源'};
  const registered=await configureFeedback(pool,owner,{...settings,kind:'source',baseId:'isolated-base',sheetId:'isolated-sheet'},[project]);
  const sourceRow=(await pool.query('SELECT * FROM feedback_sources WHERE id=$1',[registered.id])).rows[0];
  await pool.query('UPDATE feedback_sources SET confirmed_at=$1',[new Date(baseTime-1000)]);sourceRow.confirmed_at=new Date(baseTime-1000);
  await configureFeedback(pool,owner,{...settings,kind:'executor',executorId:executor,personId:people.worker.id},[project]);
  const raw=(id,progress,time=baseTime,fields={})=>({id,createdTime:time,createdBy:{unionId:'worker'},fields:{'TB工单id':'vkt-2','任务':title,'提交人':{unionId:'worker'},'当前进度百分比':progress/100,'当前情况':{name:'进度正常'},...fields}});
  let records=[];
  const ingest=async rows=>{records=rows;return refreshFeedback(pool,owner,{sourceId:registered.id,versionId:version.id,reason:'隔离读取'},source,async()=>structuredClone(records));};
  const current=async()=>{const data=await feedbackOverview(pool,owner,version.id);return data.items.find(i=>i.id===workId);};
  const count=async table=>(await pool.query('SELECT count(*)::int AS n FROM '+table)).rows[0].n;
  await t.test('next collection uses inherited rules and calendars, stays read-only and never schedules notifications',async()=>{
    const rootId=(await pool.query('SELECT id FROM work_items WHERE source_task_id=$1',[root])).rows[0].id;
    const original=(await pool.query('SELECT * FROM management_rules')).rows;
    const at=new Date(),read=()=>readProgressFeedback(pool,viewer,{corpId:'fake',versionId:version.id},at);
    const notices=await count('notification_jobs'),audits=await count('audit_events');let holiday=null;
    try{
      const layers=[['system','system',[{day:2,time:'10:00'}]],['version',version.id,[{day:4,time:'16:00'}]],['requirement',rootId,[{day:5,time:'09:00'}]]];
      for(const [scope,key,schedules] of layers){
        await pool.query('INSERT INTO management_rules(scope,scope_key,values) VALUES($1,$2,$3) ON CONFLICT(scope,scope_key) DO UPDATE SET values=management_rules.values||EXCLUDED.values',[scope,key,{schedules}]);
        const item=(await read()).items.find(i=>i.workItemId===workId);
        assert.equal(item.collectionStatus,'需要采集');assert.equal(item.nextCollection.ruleSource,scope);
        assert.equal(item.nextCollection.at,nextCollectionAt(at,schedules));
        assert.deepEqual(item.nextCollection.schedules,schedules);
      }
      const item=(await read()).items.find(i=>i.workItemId===workId);holiday=item.nextCollection.at.slice(0,10);
      assert.equal((await pool.query('SELECT 1 FROM calendar_days WHERE day=$1',[holiday])).rowCount,0);
      await pool.query('INSERT INTO calendar_days(day,working) VALUES($1,false)',[holiday]);
      const skipped=(await read()).items.find(i=>i.workItemId===workId).nextCollection;
      assert.equal(skipped.at,nextCollectionAt(at,layers[2][2],{[holiday]:false}));
      assert.notEqual(skipped.at,item.nextCollection.at);
      assert.equal(await count('notification_jobs'),notices);assert.equal(await count('audit_events'),audits);
    }finally{
      await pool.query('DELETE FROM management_rules');
      for(const rule of original)await pool.query('INSERT INTO management_rules(scope,scope_key,values) VALUES($1,$2,$3)',[rule.scope,rule.scope_key,rule.values]);
      if(holiday)await pool.query('DELETE FROM calendar_days WHERE day=$1',[holiday]);
    }
  });
  await t.test('future work is deferred consistently in management and feedback without hiding data issues',async()=>{
    const original=(await pool.query('SELECT planned_start_at,planned_due_at FROM work_items WHERE id=$1',[workId])).rows[0];
    const start=new Date(Date.now()+7*86400000),end=new Date(Date.now()+14*86400000);
    const read=()=>readProgressFeedback(pool,viewer,{corpId:'fake',versionId:version.id});
    try{
      await pool.query("UPDATE status_mappings SET semantic='not_started' WHERE source_project_id=$1 AND status_id='active'",[projectId]);
      await pool.query('UPDATE work_items SET planned_start_at=$2,planned_due_at=$3 WHERE id=$1',[workId,start,end]);
      const management=await managementResults(pool,version.id);
      assert.equal(management.items.find(i=>i.id===workId).risk.level,'pending');
      assert.equal(management.risk.unknown,0);
      const deferred=(await read()).items.find(i=>i.workItemId===workId);
      assert.equal(deferred.collectionStatus,'待开始');assert.equal(deferred.riskLevel,'待开始');
      await pool.query('UPDATE work_items SET planned_due_at=NULL WHERE id=$1',[workId]);
      assert.equal((await managementResults(pool,version.id)).items.find(i=>i.id===workId).risk.level,'unknown');
      await pool.query('UPDATE work_items SET planned_due_at=$2 WHERE id=$1',[workId,end]);
      await pool.query('UPDATE executor_identity_mappings SET enabled=false WHERE source_project_id=$1',[projectId]);
      assert.equal((await managementResults(pool,version.id)).items.find(i=>i.id===workId).risk.level,'unknown');
      assert.equal((await read()).items.find(i=>i.workItemId===workId).collectionStatus,'暂无法采集');
    }finally{
      await pool.query('UPDATE executor_identity_mappings SET enabled=true WHERE source_project_id=$1',[projectId]);
      await pool.query("UPDATE status_mappings SET semantic='developing' WHERE source_project_id=$1 AND status_id='active'",[projectId]);
      await pool.query('UPDATE work_items SET planned_start_at=$2,planned_due_at=$3 WHERE id=$1',[workId,original.planned_start_at,original.planned_due_at]);
    }
  });
  await t.test('tracking boundary, integer bounds, creator and submitter both required',async()=>{
    await ingest([raw('old',90,baseTime-200000),raw('fraction',12.5),raw('wrong-number',30,baseTime,{'TB工单id':'wrong'}),raw('wrong-title',40,baseTime,{'任务':'wrong'}),{...raw('wrong-creator',50),createdBy:{unionId:'owner'}},raw('wrong-submitter',60,baseTime,{'提交人':{unionId:'owner'}})]);
    assert.equal((await current()).progressPercent,null);assert.equal(await count('valid_feedback_history'),0);assert.equal(await count('feedback_records'),6);
  });
  const first=raw('first',20),second=raw('second',70,baseTime+1000);
  await t.test('latest valid platform creation wins; wrong newer records never cover it; old notification link is allowed',async()=>{
    await ingest([first,second,raw('bad',99,baseTime+2000,{'任务':'wrong'})]);assert.equal((await current()).progressPercent,70);
    const validationsBefore=await count('feedback_validations');
    const managed=await managementResults(pool,version.id);
    assert.equal(managed.items.find(i=>i.id===workId).risk.level,'watch');
    assert.equal(managed.items.find(i=>i.id===workId).risk.lagPercentagePoints,30);
    assert.equal(managed.requirements[0].risk.level,'watch');
    assert.equal(await count('feedback_validations'),validationsBefore,'management reads must not revalidate/write feedback');
    assert.equal(await count('valid_feedback_history'),2);
    const before=await count('feedback_revisions');await ingest([first,second,raw('bad',99,baseTime+2000,{'任务':'wrong'})]);assert.equal(await count('feedback_revisions'),before);assert.equal(await count('valid_feedback_history'),2);
  });
  await t.test('shared progress feedback read keeps adopted/latest apart, is scoped and writes nothing',async()=>{
    const before=await count('feedback_validations'),audits=await count('audit_events');
    const read=options=>readProgressFeedback(pool,viewer,{corpId:'fake',versionId:version.id,...options});
    const data=await read(),row=data.items.find(i=>i.workItemId===workId);
    assert.equal(row.collectionStatus,'需要采集');assert.equal(row.latestValidFeedback.progressPercent,70);assert.equal(row.latestSubmission.adopted,false);assert.equal(row.submissionValidationResult,'校验未通过');assert.equal(row.riskLevel,'需关注');assert.equal(row.primaryUnknownCategory,null);
    const history=await read({workItemId:workId});assert.equal(history.history.length,2);assert.ok(history.unadopted.length>=1);assert.equal(history.latestValidFeedback.progressPercent,70);assert.equal(history.latestSubmission.id,row.latestSubmission.id);
    assert.equal(await count('feedback_validations'),before);assert.equal(await count('audit_events'),audits);assert.doesNotMatch(JSON.stringify(data),/union_id|unionId|raw_source|form_url/);
    await assert.rejects(readProgressFeedback(pool,viewer,{corpId:'other',versionId:version.id}),{status:404});await assert.rejects(read({workItemId:randomUUID()}),{status:404});
    await pool.query('UPDATE work_items SET planned_start_at=NULL WHERE id=$1',[workId]);
    const unknown=(await read()).items.find(i=>i.workItemId===workId);assert.equal(unknown.riskLevel,'未知');assert.equal(unknown.primaryUnknownCategory,'config_or_data');assert.equal(unknown.latestValidFeedback.progressPercent,70);
    await pool.query("UPDATE work_items SET planned_start_at='2026-11-02' WHERE id=$1",[workId]);
  });
  await t.test('current values refresh in one statement and recreate missing unknown rows',async()=>{
    const values=async client=>(await client.query('SELECT work_item_id,history_id,state,reasons FROM current_feedback ORDER BY work_item_id')).rows;
    const before=await values(pool),writes=[];
    await transaction(pool,async client=>{
      await client.query('SELECT id FROM security_state WHERE id=1 FOR UPDATE');
      await client.query("DELETE FROM current_feedback WHERE state='unknown'");
      await revalidateFeedback({query:async(sql,params)=>{if(sql.startsWith('INSERT INTO current_feedback'))writes.push(sql);return client.query(sql,params);}});
      assert.deepEqual(await values(client),before);
    });
    assert.equal(writes.length,1);
    assert.equal(before.length,Number((await pool.query('SELECT count(*) AS n FROM work_items')).rows[0].n));
  });
  await t.test('edits retain original creation order and revisions, including A-B-A; changed creation timestamp is rejected',async()=>{
    await ingest([{...first,modifiedTime:baseTime+9000,fields:{...first.fields,'当前进度百分比':0.3}},second]);assert.equal((await current()).progressPercent,70);
    await ingest([first,second]);assert.equal((await current()).progressPercent,70);
    await ingest([first,{...second,createdTime:baseTime+50000}]);assert.equal((await current()).progressPercent,20);
    await ingest([first,second]);assert.equal((await current()).progressPercent,70);
  });
  await t.test('read-only record drawer follows current source revision after A-B-A edits',async()=>{
    const history=await readProgressFeedback(pool,viewer,{corpId:'fake',versionId:version.id,workItemId:workId});
    const latest=(await pool.query('SELECT latest_revision_id FROM feedback_records WHERE source_record_id=$1',[history.latestSubmission.sourceRecordId])).rows[0].latest_revision_id;
    assert.equal(history.latestSubmission.id,latest);assert.equal(history.latestValidFeedback.progressPercent,70);
    await assert.rejects(readProgressFeedback(pool,{...people.worker,role:'viewer'},{corpId:'fake',versionId:version.id}),{status:403});
  });
  await t.test('equal-time conflict preserves last still valid determination and survives restart/read replays',async()=>{
    const tie=raw('tie',90,second.createdTime);await ingest([first,second,tie]);assert.equal((await current()).state,'review');assert.equal((await current()).progressPercent,70);
    const otherPool=poolFor({...db,options:'-c search_path='+schema});try{assert.equal((await feedbackOverview(otherPool,owner,version.id)).items.find(i=>i.id===workId).progressPercent,70);}finally{await otherPool.end();}
    await ingest([first,second]);assert.equal((await current()).state,'valid');
  });
  await t.test('qualification, executor, title, terminal state and identity changes revalidate; unknown is never zero',async()=>{
    executor='other';await syncVersion(pool,version.id,source.read,{actorId:owner.id,reason:'执行者改变'});assert.equal((await current()).progressPercent,null);
    executor='tb-worker';title='新标题';await syncVersion(pool,version.id,source.read,{actorId:owner.id,reason:'标题改变'});assert.equal((await current()).progressPercent,null);
    title='核心专业工作';await syncVersion(pool,version.id,source.read,{actorId:owner.id,reason:'恢复标题'});assert.equal((await current()).progressPercent,70);
    status='done';await syncVersion(pool,version.id,source.read,{actorId:owner.id,reason:'来源完成'});assert.equal((await current()).progressPercent,null);
    status='active';await ingest([first,second]);
    await changePerson(pool,owner.id,people.worker.id,{mappingEnabled:false,reason:'身份撤销'},'identity');assert.equal((await current()).progressPercent,null);
    await changePerson(pool,owner.id,people.worker.id,{mappingEnabled:true,reason:'身份恢复'},'identity');assert.equal((await current()).progressPercent,70);
    readFails=true;await assert.rejects(ingest([first,second]));assert.equal((await current()).progressPercent,null);readFails=false;await ingest([first,second]);assert.equal((await current()).progressPercent,70);
    await ingest([first,second,raw('hundred',100,baseTime+5000)]);assert.equal((await current()).progressPercent,100);assert.equal((await pool.query('SELECT source_is_done FROM work_items WHERE id=$1',[workId])).rows[0].source_is_done,false);
  });
  await t.test('transaction failure leaves neither partial raw revision/history nor wrong current',async()=>{
    const before=await count('feedback_records'),history=await count('valid_feedback_history'),value=(await current()).progressPercent;
    await assert.rejects(transaction(pool,async client=>{await client.query('SELECT id FROM security_state WHERE id=1 FOR UPDATE');await persistFeedback(client,sourceRow,[raw('rollback',80,baseTime+6000)]);throw new Error('forced rollback');}));
    assert.equal(await count('feedback_records'),before);assert.equal(await count('valid_feedback_history'),history);assert.equal((await current()).progressPercent,value);
    await assert.rejects(ingest([first,first]));assert.equal(await count('feedback_records'),before);
  });
  await t.test('risk description requires scoped human review; rejects cannot be manually approved',async()=>{
    const incomplete=raw('incomplete-risk',82,baseTime+8500,{'当前情况':{name:'存在风险'}});await ingest([first,second,incomplete]);let incompleteReview=(await feedbackOverview(pool,owner,version.id)).validations.find(v=>v.recordId==='incomplete-risk');assert.equal(incompleteReview.verdict,'review');assert.equal((await current()).progressPercent,70);
    const risk=raw('risk',85,baseTime+9000,{'当前情况':{name:'存在风险'},'风险原因':'接口延后','预估延期时间':'1天','所需协助':'接口协助'});
    await ingest([first,second,risk]);assert.equal((await current()).progressPercent,70);
    let review=(await feedbackOverview(pool,owner,version.id)).validations.find(v=>v.recordId==='risk');assert.equal(review.verdict,'review');
    await approveFeedbackReview(pool,owner,{validationId:review.validationId,confirmed:true,reason:'已核对原因、影响与所需协助'});assert.equal((await current()).progressPercent,85);
    await ingest([first,second,risk]);assert.equal((await current()).progressPercent,85);
    const managedRisk=await managementResults(pool,version.id);assert.equal(managedRisk.items.find(i=>i.id===workId).risk.level,'high');assert.equal(managedRisk.requirements[0].risk.level,'high');
    const olderPending=raw('older-pending-risk',30,baseTime+8700,{'当前情况':{name:'存在风险'},'风险原因':'原因','预估延期时间':'1天','所需协助':'否'});
    await ingest([first,second,risk,olderPending]);
    let pending=(await feedbackOverview(pool,owner,version.id)).pendingReviews;
    assert.equal(pending.length,1);assert.equal(pending[0].taskTitle,title);assert.equal(pending[0].progressPercent,30);
    const editedPending={...olderPending,fields:{...olderPending.fields,'预估延期时间':'2天'}};
    await ingest([first,second,risk,editedPending]);
    const page=await feedbackOverview(pool,owner,version.id,100);
    pending=page.pendingReviews;assert.equal(pending.length,1);assert.equal(pending[0].progressPercent,30);
    const oldPendingValidation=(await pool.query("SELECT f.id FROM feedback_validations f JOIN feedback_revisions v ON v.id=f.revision_id JOIN feedback_records r ON r.id=v.record_id WHERE r.source_record_id='older-pending-risk' AND v.id<>r.latest_revision_id LIMIT 1")).rows[0];
    assert.notEqual(pending[0].validationId,oldPendingValidation.id);
    await approveFeedbackReview(pool,owner,{validationId:pending[0].validationId,confirmed:true,reason:'测试修订复核'});
    assert.equal((await feedbackOverview(pool,owner,version.id)).pendingReviews.length,0);
    assert.equal((await current()).progressPercent,85);

    const bad=raw('bad-risk',95,baseTime+10000,{'任务':'wrong','当前情况':{name:'存在风险'}});await ingest([first,second,risk,bad]);review=(await feedbackOverview(pool,owner,version.id)).validations.find(v=>v.recordId==='bad-risk');
    await assert.rejects(approveFeedbackReview(pool,owner,{validationId:review.validationId,confirmed:true,reason:'拒绝不能放行'}),{status:409});
    const paused=raw('paused',90,baseTime+11000,{'当前情况':{name:'已暂停'}});await ingest([first,second,paused]);review=(await feedbackOverview(pool,owner,version.id)).validations.find(v=>v.recordId==='paused');await assert.rejects(approveFeedbackReview(pool,owner,{validationId:review.validationId,confirmed:true,reason:'含义尚未确认'}),{status:409});
    await ingest([first,second,raw('hundred',100,baseTime+5000)]);
  });
  await t.test('parallel imports serialize and revoked actor cannot commit fetched records',async()=>{
    let enter,release;const entered=new Promise(r=>{enter=r;}),gate=new Promise(r=>{release=r;});
    const pending=refreshFeedback(pool,owner,{sourceId:registered.id,versionId:version.id,reason:'并发读取'},source,async()=>{enter();await gate;return [first,second];});
    await entered;await assert.rejects(refreshFeedback(pool,owner,{sourceId:registered.id,versionId:version.id,reason:'另一并发读取'},source,async()=>[first]),{status:409});release();await pending;
    const before=await count('feedback_records');
    try{await assert.rejects(refreshFeedback(pool,owner,{sourceId:registered.id,versionId:version.id,reason:'读取期间降权'},source,async()=>{await pool.query("UPDATE access_grants SET role='viewer' WHERE person_id=$1",[owner.id]);return [raw('revoked',90,baseTime+8000)];}),{status:403});}finally{await pool.query("UPDATE access_grants SET role='owner' WHERE person_id=$1",[owner.id]);}
    assert.equal(await count('feedback_records'),before);await ingest([first,second,raw('hundred',100,baseTime+5000)]);
  });
  await t.test('read metadata follows current role even when caller retains an older owner snapshot',async()=>{
    try{await pool.query("UPDATE access_grants SET role='viewer' WHERE person_id=$1",[owner.id]);const overview=await feedbackOverview(pool,owner,version.id);assert.equal('sources' in overview,false);assert.equal('people' in overview,false);}finally{await pool.query("UPDATE access_grants SET role='owner' WHERE person_id=$1",[owner.id]);}
  });
  await t.test('tracking pause and mapping recovery pending remove current eligibility',async()=>{
    await pool.query("UPDATE managed_versions SET lifecycle='stopped'");assert.equal((await current()).progressPercent,null);await pool.query("UPDATE managed_versions SET lifecycle='enrolled'");
    await pool.query("UPDATE status_mappings SET recovery='pending'");assert.equal((await current()).progressPercent,null);await pool.query("UPDATE status_mappings SET recovery='verified'");assert.equal((await current()).progressPercent,100);
    await pool.query('UPDATE tracking_periods SET ended_at=now()');assert.equal((await current()).progressPercent,null);await pool.query('UPDATE tracking_periods SET ended_at=null');
  });
  await t.test('HTTP anonymous/viewer/CSRF rejection and no public raw-upload endpoint',async()=>{
    const config={origin:'http://127.0.0.1',loginEnabled:true,dingtalk:{corpId:'fake'},teambition:{projectId:project}};server=createApplication(pool,config,{source,feedbackReader:async()=>records});await new Promise(r=>server.listen(0,'127.0.0.1',r));config.origin='http://127.0.0.1:'+server.address().port;
    const view=await establishSession(pool,{corpId:'fake',unionId:'viewer'}),own=await establishSession(pool,{corpId:'fake',unionId:'owner'});view.csrf=(await authenticate(pool,view.token)).csrf;own.csrf=(await authenticate(pool,own.token)).csrf;
    const request=(path,session,method='GET',body,csrf=true)=>fetch(config.origin+path,{method,headers:{...(session?{cookie:'vpm_session='+session.token}:{}),...(method==='POST'?{'Content-Type':'application/json',Origin:config.origin,'x-csrf-token':csrf?session.csrf:''}:{})},...(body?{body:JSON.stringify(body)}:{})});
    assert.equal((await request('/api/feedback/versions/'+version.id)).status,401);
    assert.equal((await request('/api/progress-feedback/'+version.id)).status,401);
    assert.equal((await request('/api/progress-feedback/'+version.id,view)).status,200);
    assert.equal((await request('/api/progress-feedback/'+version.id+'/items/'+workId,view)).status,200);
    assert.equal((await request('/api/progress-feedback/'+version.id+'/items/'+randomUUID(),view)).status,404);
    assert.equal((await request('/api/progress-feedback/'+version.id,view,'POST',{})).status,404);
    const response=await request('/api/feedback/versions/'+version.id,view);assert.equal(response.status,200);assert.equal('people' in await response.json(),false);
    assert.equal((await request('/api/feedback/read',view,'POST',{})).status,403);assert.equal((await request('/api/feedback/configure',view,'POST',{})).status,403);assert.equal((await request('/api/feedback/read',own,'POST',{},false)).status,403);
    assert.equal((await request('/api/feedback/read',own,'POST',{sourceId:registered.id,versionId:version.id,reason:'伪造原始反馈',records:[]})).status,400);
    records=[first,second];assert.equal((await request('/api/feedback/read',own,'POST',{sourceId:registered.id,versionId:version.id,reason:'HTTP 受控读取'})).status,200);
    assert.equal((await request('/api/feedback/versions/'+version.id+'?offset=-1',own)).status,400);
    const batchResponse=await request('/api/feedback/read',own,'POST',{requests:[{versionId:version.id,sourceIds:[registered.id]}],reason:'HTTP 批量读取'});assert.equal(batchResponse.status,200);assert.equal((await batchResponse.json()).results[0].versionId,version.id);
    assert.equal((await request('/api/feedback/read',own,'POST',{requests:[{versionId:version.id,sourceIds:[registered.id],records:[]}],reason:'禁止批量上传原始数据'})).status,400);
    if(process.env.VIKINGPM_BROWSER_CHECK==='1') {
      const {chromium}=await import(process.env.VIKINGPM_PLAYWRIGHT_MODULE??'playwright');
      const browser=await chromium.launch({channel:'chrome',headless:true});
      try {
        for(const [session,admin] of [[own,true],[view,false]]) {
          const context=await browser.newContext({viewport:{width:1280,height:900}});
          await context.addCookies([{name:'vpm_session',value:session.token,url:config.origin}]);const page=await context.newPage();
          await page.goto(config.origin);await page.locator('#feedback-section').waitFor({state:'visible'});
          await page.waitForFunction(()=>document.getElementById('fb-count').textContent.includes('条有效历史'));
          assert.equal(await page.locator('#fb-admin').isVisible(),admin);assert.match(await page.locator('#fb-current').innerText(),/70%/);
          if(admin){await page.getByText('确认反馈来源（只读取现有表格）',{exact:true}).click();await page.locator('#fb-source-reason').fill('浏览器受控来源核对');await page.locator('#fb-base').fill('isolated-base');await page.locator('#fb-sheet').fill('isolated-sheet');await page.locator('#fb-source-confirm').check();await page.locator('#fb-source-form button').click();await page.waitForFunction(()=>document.getElementById('fb-message').textContent.includes('来源已保存'));}
          await page.setViewportSize({width:390,height:844});await page.screenshot({path:process.env.TEMP+'/vikingpm-p06-'+(admin?'owner':'viewer')+'-390.png',fullPage:true});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
          await context.close();
        }
      }finally{await browser.close();}
    }
  });
  await t.test('inactive versions freeze existing records and skip new submissions; explicit discard still deletes',async()=>{
    const original=raw('freeze-existing',40,baseTime+14000);await ingest([original]);
    const record=(await pool.query('SELECT id,latest_revision_id FROM feedback_records WHERE source_record_id=$1',[original.id])).rows[0];
    await pool.query("UPDATE managed_versions SET lifecycle='ended' WHERE id=$1",[version.id]);
    await transaction(pool,c=>persistFeedback(c,sourceRow,[{...original,fields:{...original.fields,'当前进度百分比':0.9}},raw('freeze-new',80,baseTime+14500)]));
    assert.equal((await pool.query('SELECT latest_revision_id FROM feedback_records WHERE id=$1',[record.id])).rows[0].latest_revision_id,record.latest_revision_id);
    assert.equal((await pool.query("SELECT 1 FROM feedback_records WHERE source_record_id='freeze-new'")).rowCount,0);
    await transaction(pool,c=>persistFeedback(c,sourceRow,[{...original,fields:{...original.fields,'废弃':'已废弃'}}]));
    assert.equal((await pool.query('SELECT 1 FROM feedback_records WHERE id=$1',[record.id])).rowCount,0);
    await pool.query("UPDATE managed_versions SET lifecycle='enrolled' WHERE id=$1",[version.id]);
  });
  await t.test('discarded feedback is not retained; discarding current selects older valid feedback or unknown',async()=>{
    const older=raw('discard-older',20,baseTime+10000),latest=raw('discard-latest',80,baseTime+11000);
    const unused=raw('discard-never-stored',90,baseTime+12000,{'废弃':{name:'已废弃'}});
    await ingest([older,latest,unused]);assert.equal((await current()).progressPercent,80);
    assert.equal((await pool.query('SELECT 1 FROM feedback_records WHERE source_record_id=$1',[unused.id])).rowCount,0);
    const ids=(await pool.query('SELECT r.id,v.id AS revision_id,f.id AS validation_id,h.id AS history_id FROM feedback_records r JOIN feedback_revisions v ON v.record_id=r.id JOIN feedback_validations f ON f.revision_id=v.id LEFT JOIN valid_feedback_history h ON h.revision_id=v.id WHERE r.source_record_id=$1',[latest.id])).rows;
    await ingest([older,{...latest,fields:{...latest.fields,'废弃':'已废弃'}}]);assert.equal((await current()).progressPercent,20);
    assert.equal((await pool.query('SELECT 1 FROM feedback_records WHERE source_record_id=$1',[latest.id])).rowCount,0);
    assert.equal((await pool.query('SELECT 1 FROM feedback_revisions WHERE id=ANY($1::uuid[])',[ids.map(r=>r.revision_id)])).rowCount,0);
    assert.equal((await pool.query('SELECT 1 FROM feedback_validations WHERE id=ANY($1::uuid[])',[ids.map(r=>r.validation_id)])).rowCount,0);
    assert.equal((await pool.query('SELECT 1 FROM valid_feedback_history WHERE id=ANY($1::uuid[])',[ids.map(r=>r.history_id)])).rowCount,0);
    await ingest([{...older,fields:{...older.fields,'废弃':{name:'已废弃'}}},{...latest,fields:{...latest.fields,'废弃':'已废弃'}}]);
    assert.equal((await current()).state,'unknown');assert.equal((await current()).progressPercent,null);
    const overview=await feedbackOverview(pool,owner,version.id);assert.ok(!overview.validations.some(v=>v.recordId.startsWith('discard-')));
    await ingest([older,latest]);assert.equal((await current()).progressPercent,80,'source restores original feedback through fresh validation');
    const restoredId=(await pool.query('SELECT id FROM feedback_records WHERE source_record_id=$1',[latest.id])).rows[0].id;
    await assert.rejects(transaction(pool,async client=>{await persistFeedback(client,sourceRow,[older,{...latest,fields:{...latest.fields,'废弃':'已废弃'}}],{revalidate:false});throw new Error('rollback discard');}),/rollback discard/);
    assert.equal((await pool.query('SELECT 1 FROM feedback_records WHERE id=$1',[restoredId])).rowCount,1,'cleanup rolls back with import');
    assert.equal((await current()).progressPercent,80);
    const functionInfo=(await pool.query("SELECT p.prosecdef,p.proconfig,EXISTS(SELECT 1 FROM aclexplode(p.proacl) acl WHERE acl.grantee=0 AND acl.privilege_type='EXECUTE') AS public_execute FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=current_schema() AND p.proname='forget_discarded_feedback'")).rows[0];
    assert.equal(functionInfo.prosecdef,true);assert.equal(functionInfo.public_execute,false);assert.ok(functionInfo.proconfig.some(value=>value.includes('pg_temp')));

    const unknown=raw('discard-unknown-status',95,baseTime+13000,{'废弃':{name:'待定'}});
    await ingest([older,latest,unknown]);assert.equal((await current()).progressPercent,80);
    assert.ok((await feedbackOverview(pool,owner,version.id)).validations.some(v=>v.recordId===unknown.id&&v.reasons.includes('废弃字段值无法确认，请使用空值、有效或已废弃')));
    const anomalies=await readAnomalies(pool,owner,{corpId:'fake'});const issue=anomalies.items.find(i=>i.sourceRecordId===unknown.id);assert.ok(issue);
    assert.ok((await pool.query('SELECT 1 FROM anomaly_events WHERE issue_id=$1',[issue.id])).rowCount>0);
    await ingest([older,latest,{...unknown,fields:{...unknown.fields,'废弃':'已废弃'}}]);
    assert.equal((await pool.query('SELECT 1 FROM anomaly_issues WHERE id=$1',[issue.id])).rowCount,0);
    assert.equal((await pool.query('SELECT 1 FROM anomaly_events WHERE issue_id=$1',[issue.id])).rowCount,0);
    assert.ok(!(await readAnomalies(pool,owner,{corpId:'fake',audit:true})).items.some(i=>i.issueNumber===issue.number));
    const risk=raw('discard-reviewed-risk',75,baseTime+14000,{'当前情况':{name:'存在风险'},'风险原因':'隔离原因','预估延期时间':'1天','所需协助':'隔离协助'});
    await ingest([older,latest,risk]);const review=(await feedbackOverview(pool,owner,version.id)).pendingReviews.find(r=>r.taskTitle===title);assert.ok(review);
    await approveFeedbackReview(pool,owner,{validationId:review.validationId,confirmed:true,reason:'隔离废弃复核回归'});assert.equal((await current()).progressPercent,75);
    await ingest([older,latest,{...risk,fields:{...risk.fields,'废弃':'已废弃'}}]);assert.equal((await current()).progressPercent,80);
    assert.equal((await pool.query('SELECT 1 FROM feedback_reviews WHERE validation_id=$1',[review.validationId])).rowCount,0);
    assert.equal((await pool.query("SELECT 1 FROM audit_events WHERE action='feedback.review.approved' AND after_value->>'validationId'=$1",[review.validationId])).rowCount,0);
    await assert.rejects(approveFeedbackReview(pool,owner,{validationId:review.validationId,confirmed:true,reason:'旧复核入口拒绝'}),{status:409});
    const secondSource=await configureFeedback(pool,owner,{...settings,kind:'source',baseId:'isolated-second-base',sheetId:'isolated-second-sheet'},[project]);
    const secondSourceRow=(await pool.query('SELECT * FROM feedback_sources WHERE id=$1',[secondSource.id])).rows[0];
    const scoped=raw('discard-same-source-id',40,baseTime+15000);
    await transaction(pool,async client=>{await persistFeedback(client,sourceRow,[first,second,scoped]);await persistFeedback(client,secondSourceRow,[scoped]);});
    await ingest([first,second,{...scoped,fields:{...scoped.fields,'废弃':'已废弃'}}]);
    assert.equal((await pool.query('SELECT 1 FROM feedback_records WHERE source_id=$1 AND source_record_id=$2',[registered.id,scoped.id])).rowCount,0);
    assert.equal((await pool.query('SELECT 1 FROM feedback_records WHERE source_id=$1 AND source_record_id=$2',[secondSource.id,scoped.id])).rowCount,1,'same ID in another source is retained');
    await transaction(pool,client=>persistFeedback(client,secondSourceRow,[{...scoped,fields:{...scoped.fields,'废弃':'已废弃'}}]));
    await pool.query('UPDATE feedback_sources SET enabled=false WHERE id=$1',[secondSource.id]);
    await ingest([first,second]);
  });
  await t.test('version views leave other current rows untouched and keep global identity ambiguity',async()=>{
    const other=await enrollVersion(pool,{corpId:'fake',projectId:project,projectName:'隔离项目',versionId:'e'.repeat(24),versionName:'另一隔离版本',ownerId:owner.id,reason:'跨版本范围回归'},owner.id);
    await syncVersion(pool,other.id,source.read,{actorId:owner.id,reason:'跨版本重复编号回归'});
    const otherRows=async()=>(await pool.query('SELECT c.* FROM current_feedback c JOIN work_items w ON w.id=c.work_item_id WHERE w.managed_version_id=$1 ORDER BY c.work_item_id',[other.id])).rows;
    const before=await otherRows();assert.equal(before.length,2);
    await ingest([first,second,raw('ambiguous',85,baseTime+7000)]);
    const checked=await otherRows();await feedbackOverview(pool,viewer,version.id);assert.deepEqual(await otherRows(),checked);
    assert.equal((await pool.query("SELECT work_item_id FROM feedback_records WHERE source_record_id='ambiguous'")).rows[0].work_item_id,null);
    assert.equal((await current()).progressPercent,70);
    await changePerson(pool,owner.id,people.worker.id,{mappingEnabled:false,reason:'全局身份撤销回归'},'identity');
    assert.notDeepEqual(await otherRows(),checked);
    assert.equal((await current()).progressPercent,null);
    await changePerson(pool,owner.id,people.worker.id,{mappingEnabled:true,reason:'全局身份恢复回归'},'identity');
    assert.equal((await current()).progressPercent,70);
  });
  await t.test('one user batch reads shared source once, refreshes current facts and preserves history schedule',async()=>{
    const versions=(await pool.query('SELECT id FROM managed_versions ORDER BY id')).rows;
    let tableReads=0;const facts=[];
    const before=(await pool.query('SELECT managed_version_id,cursor,next_due_at FROM source_sync_states ORDER BY managed_version_id')).rows;
    await pool.query("UPDATE work_items SET history_status='unread'");
    const historyBefore=await count('source_activities');
    const requests=versions.map(v=>({versionId:v.id,sourceIds:[registered.id]}));
    const batch=await refreshFeedbackVersions(pool,owner,{requests,reason:'批量共享来源回归'},{read:async binding=>{facts.push(binding);return source.read(binding);}},async()=>{tableReads++;return [first,second];});
    assert.equal(tableReads,1);assert.equal(facts.length,versions.length);assert.ok(facts.every(b=>b.includeActivities===false));assert.ok(batch.results.every(r=>!r.error));
    assert.deepEqual((await pool.query('SELECT managed_version_id,cursor,next_due_at FROM source_sync_states ORDER BY managed_version_id')).rows,before);
    assert.equal(await count('source_activities'),historyBefore);assert.ok((await pool.query('SELECT history_status FROM work_items')).rows.every(r=>r.history_status==='unread'));
    await refreshFeedbackVersions(pool,owner,{requests,reason:'下一次操作应重新读取'},source,async()=>{tableReads++;return [first,second];});assert.equal(tableReads,2);
    await assert.rejects(refreshFeedbackVersions(pool,viewer,{requests,reason:'查看者不可读取'},source,async()=>{throw new Error('must not read');}),{status:403});
    await assert.rejects(refreshFeedbackVersions(pool,owner,{requests:[requests[0],requests[0]],reason:'重复版本拒绝'},source,async()=>[]),{status:400});
    const failed=await refreshFeedbackVersions(pool,owner,{requests,reason:'共享来源失败不重复请求'},source,async()=>{tableReads++;throw new Error('PRIVATE_SOURCE_ERROR');});
    assert.equal(tableReads,3);assert.ok(failed.results.every(r=>r.error));assert.doesNotMatch(JSON.stringify(failed),/PRIVATE_SOURCE_ERROR/);
    const beforeFailure=await count('feedback_revisions');
    const failedFacts=await refreshFeedbackVersions(pool,owner,{requests,reason:'当前事实失败仍保留完整同步计划'},{read:async()=>{throw new Error('SOURCE_PRIVATE');}},async()=>[first,second,raw('must-not-import',90,baseTime+9000)]);
    assert.ok(failedFacts.results.every(r=>r.status===409));assert.equal(await count('feedback_revisions'),beforeFailure);assert.deepEqual((await pool.query('SELECT managed_version_id,cursor,next_due_at FROM source_sync_states ORDER BY managed_version_id')).rows,before);

  });
 }finally{if(server)await new Promise(r=>server.close(r));await pool.end();assert.match(schema,/^p06_[a-f0-9]{16}$/);await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();}
});
