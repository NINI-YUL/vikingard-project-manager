import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {anomalyCandidates,anomalyImpact,readAnomalies,refreshAnomalies} from '../app/anomalies.mjs';
import {poolFor,migrate} from '../app/database.mjs';
import {readJson} from '../app/config.mjs';
import {bootstrap,establishSession,authenticate} from '../app/security.mjs';
import {createApplication} from '../app/server.mjs';
import {reviewDeletion} from '../app/manual-deletion.mjs';
import {enrollVersion,syncVersion} from '../app/version-source.mjs';

const version={id:'v',source_project_id:'project',display_name:'版本',corp_id:'fake',unique_id_prefix:'Viking',last_status:'succeeded'};
const work=id=>({id,sourceTaskId:id,key:id,title:'任务'+id,kind:'professional',sourcePresence:'current',semantic:'developing',executorSourceId:'executor',issues:[]});
const context=items=>({version,management:{items},rawItems:items.map(w=>({id:w.id,source_status_id:'dev'})),statuses:[{source_project_id:'project',status_id:'dev',semantic:'developing',recovery:'verified'}]});
const mapping={source_project_id:'project',executor_source_id:'executor',enabled:true,active:true,identity_enabled:true,confirmed:true,corp_id:'fake'};

test('anomaly candidates group shared mappings, retain task identity, and distinguish attempts from planned jobs',()=>{
 const c=context([work('1'),work('2')]);c.statuses=[];
 const issues=anomalyCandidates([c],[],[],[]);
 assert.equal(issues.filter(i=>i.kind==='状态映射与恢复').length,1);
 assert.equal(issues.find(i=>i.kind==='状态映射与恢复').works.length,2);
 assert.equal(issues.filter(i=>i.kind==='人员映射待确认').length,1);
 const jobs=[{id:'planned',version_id:'v',work_item_id:'1',status:'planned'},{id:'failed',version_id:'v',work_item_id:'1',status:'planned',attempt_id:'a',result:'failed'},{id:'cancelled',version_id:'v',work_item_id:'1',status:'cancelled',attempt_id:'b',result:'failed'},{id:'unknown',version_id:'v',work_item_id:'2',status:'unknown',attempt_id:'c',result:'unknown'}];
 const notices=anomalyCandidates([context([work('1'),work('2')])],[mapping],[],jobs);
 assert.deepEqual(notices.map(i=>i.kind).sort(),['投递失败','投递结果待核对']);
 assert.equal(notices[0].works[0].number,'Viking-1');
 const ended=context([{...work('1'),semantic:'delivered'}]);assert.deepEqual(anomalyCandidates([ended],[mapping],[{record_id:'old',source_present:true,source_project_id:'project',version_id:'v',work_item_id:'1',verdict:'reject',reasons:['任务已终态']}],[jobs[1]]),[],'ended work does not turn formerly valid feedback or obsolete notifications into active issues');
 const feedback=[{record_id:'bad',source_record_id:'source-feedback-123',created_time:1795680600000,submitted_task_number:'Viking-unknown',submitted_task_title:'原始反馈任务',source_present:true,source_project_id:'project',verdict:'reject',reasons:['工单编号待核对']},{record_id:'approved',version_id:'v',work_item_id:'1',source_present:true,verdict:'review',approved:true}];
 const records=anomalyCandidates([context([work('1')])],[mapping],feedback,[]);
 assert.equal(records.length,1);assert.equal(records[0].sourceRecordId,'source-feedback-123');assert.equal(records[0].submittedTaskNumber,'Viking-unknown');assert.equal(records[0].submittedTaskTitle,'原始反馈任务');assert.equal(records[0].submittedAt,new Date(1795680600000).toISOString());assert.equal(records[0].unknownAffected,true);assert.equal(records[0].works.length,0);
});

test('anomaly display uses approved feedback text without changing raw evidence',()=>{
 const cases=[
 [
  "任务编号未唯一关联受控范围内的稳定任务",
  "无法找到对应的工单，请核对表单工单编号和是否在范围内"
 ],
 [
  "原始反馈来源当前缺失，需核对读取权限或记录状态",
  "本次未读取到这条反馈，请核对原记录和读取权限"
 ],
 [
  "原始来源记录当前缺失，待复核",
  "本次未读取到这条反馈，请核对原记录和读取权限"
 ],
 [
  "平台创建时间缺失或原记录创建时间发生变化",
  "反馈提交时间缺失或发生变化，请核对原记录"
 ],
 [
  "平台创建人发生变化",
  "反馈创建人发生变化，请核对原记录"
 ],
 [
  "平台创建时间晚于本次读取",
  "反馈提交时间晚于系统当前时间，请核对时间记录"
 ],
 [
  "版本未活跃或负责人未确认",
  "所属版本未纳管，或版本负责人尚未确认"
 ],
 [
  "当前来源读取未成功，反馈资格待重新核对",
  "最新 TB 数据获取失败，暂时无法确认这条反馈是否有效"
 ],
 [
  "提交不在当前已确认跟踪区间",
  "反馈提交时间不在当前版本跟踪时间范围内"
 ],
 [
  "不属于已确认职能的核心专业子单",
  "反馈的工单类型、职能不符合采集条件"
 ],
 [
  "任务或父需求来源结构待核对",
  "无法确认工单所属的需求，请核对工单和需求的来源数据"
 ],
 [
  "任务状态未确认、映射待恢复验证或已终态",
  "工单状态未确认、状态映射未验证，或工单已结束"
 ],
 [
  "任务完成或归档状态不允许反馈",
  "工单已完成、已归档，或完成状态无法确认"
 ],
 [
  "稳定任务身份、项目或可见编号证据不完整",
  "工单的来源 ID、项目或编号信息不完整或不一致"
 ],
 [
  "当前执行者的跨平台身份映射未确认或已停用",
  "工单执行者的 TB 与钉钉身份关联未确认或已停用"
 ],
 [
  "任务编号不匹配本次受控测试任务",
  "表单工单编号与对应 TB 工单不一致"
 ],
 [
  "任务标题与当前 Teambition 标题不匹配",
  "表单任务名称与当前 TB 工单名称不一致"
 ],
 [
  "平台创建人或提交人不是已确认执行者",
  "反馈创建人或表单提交人与工单执行者不一致"
 ],
 [
  "任务已终态、归档或状态未知",
  "工单已结束、已归档，或当前状态无法确认"
 ],
 [
  "平台提交时间无效",
  "反馈提交时间无效"
 ],
 [
  "进度必须能换算为 0–100 的整数百分比",
  "反馈进度格式不正确，请填写 0%～100% 的整数百分比"
 ],
 [
  "当前情况缺失或不支持",
  "“当前情况”未填写，或选项不受支持"
 ],
 [
  "风险原因、预估延期时间和所需协助未完整填写，需人工复核",
  "风险说明未填完整，请补充风险原因、预估延期时间和所需协助"
 ],
 [
  "风险原因、预估延期时间和所需协助需人工复核",
  "风险说明已提交，等待管理员复核"
 ],
 [
  "平台创建时间完全相同且内容冲突，保留上次仍有效的确定值，待复核",
  "同一时间存在内容不同的反馈，无法确定采用哪条；请重新提交正确反馈"
 ],
 [
  "同刻反馈存在冲突，保留上次可确认的值",
  "同一时间存在内容不同的反馈，无法确定采用哪条；请重新提交正确反馈"
 ],
 [
  "最近一次记录的投递结果为失败",
  "进度反馈通知发送失败，请查看发送记录"
 ],
 [
  "发送结果未确认，不能判断执行者是否收到，也不能自动重发",
  "进度反馈通知发送结果未知，请先核对回执，避免重复发送"
 ],
 [
  "最新反馈尚未通过校验",
  "这条反馈等待系统重新获取并校验"
 ]
];
 for(const [impact,expected] of cases) {
  const issue={section:'feedback',kind:'反馈待校验',impact};
  assert.equal(anomalyImpact(issue),expected);assert.equal(issue.impact,impact);
 }
 assert.equal(anomalyImpact({section:'feedback',impact:'平台提交时间无效；当前情况缺失或不支持'}),'反馈提交时间无效；“当前情况”未填写，或选项不受支持');
 assert.equal(anomalyImpact({section:'feedback',impact:'未收录的新原因'}),'未收录的新原因');
 assert.equal(anomalyImpact({section:'task',impact:'平台提交时间无效'}),'平台提交时间无效');
 assert.equal(anomalyImpact({section:'notification',impact:'最近一次记录的投递结果为失败'}),'进度反馈通知发送失败，请查看发送记录');
});

test('anomalies PostgreSQL: lifecycle, real evidence, scoped audit, safe payloads and permissions',{skip:!process.env.VIKINGPM_TEST_CONFIG},async()=>{
 const db=readJson(process.env.VIKINGPM_TEST_CONFIG);assert.equal(db.database,'vikingpm_p01p02_test');assert.equal(db.host,'127.0.0.1');assert.equal(db.user,'vikingpm_migrator');
 const schema='anomalies_'+randomBytes(8).toString('hex'),setup=poolFor(db);await setup.query('CREATE SCHEMA '+schema);const pool=poolFor({...db,options:'-c search_path='+schema});let server;
 try {
  assert.equal(await migrate(pool),16);assert.equal(await migrate(pool),0);
  await bootstrap(pool,{confirmed:true,corpId:'fake',reason:'隔离验证',people:[{displayName:'管理员',unionId:'owner',role:'owner'},{displayName:'查看者',unionId:'viewer',role:'viewer'}]},'fake');
  const identities=(await pool.query('SELECT p.id,i.union_id,g.role FROM people p JOIN identity_mappings i ON i.person_id=p.id JOIN access_grants g ON g.person_id=p.id')).rows;
  const owner=identities.find(p=>p.union_id==='owner'),viewer=identities.find(p=>p.union_id==='viewer');
  const project='a'.repeat(24),root='c'.repeat(24),task='d'.repeat(24),other='e'.repeat(24);
  const enrolled=await enrollVersion(pool,{corpId:'fake',projectId:project,projectName:'隔离项目',versionId:'b'.repeat(24),versionName:'异常验证',ownerId:owner.id,reason:'隔离'},owner.id);
  const source={items:[{sourceTaskId:root,title:'真实需求',typeName:'需求',sourceStatusId:'pending',status:'待处理'},...[task,other].map((sourceTaskId,index)=>({sourceTaskId,title:'核心任务'+index,visibleKey:'10754'+index,parentSourceTaskId:root,typeName:'子需求',functionName:'客户端',executorSourceId:'executor',sourceStatusId:'dev',status:'开发中',plannedStartAt:'2026-11-27',plannedDueAt:'2026-12-02'}))],activities:[],binding:{uniqueIdPrefix:'Viking',organizationId:'org',categoryFieldId:'category',functionFieldId:'fn',typeNames:{},statusNames:{dev:'开发中',pending:'待处理'},statusDefinitions:[]}};
  const beforeFirstSync=await readAnomalies(pool,viewer,{corpId:'fake'});assert.equal(beforeFirstSync.metrics.pending,null,'no successful snapshot is unknown rather than zero');
  await syncVersion(pool,enrolled.id,async()=>source,{actorId:owner.id,reason:'隔离同步'});
  const projectId=(await pool.query('SELECT source_project_id FROM managed_versions WHERE id=$1',[enrolled.id])).rows[0].source_project_id;
  await pool.query("INSERT INTO status_mappings(source_project_id,status_id,semantic,recovery) VALUES($1,'pending','not_started','verified')",[projectId]);
  await pool.query('INSERT INTO executor_identity_mappings(source_project_id,executor_source_id,person_id,confirmed_by) VALUES($1,$2,$3,$4)',[projectId,'executor',viewer.id,owner.id]);
  const read=(extra={})=>readAnomalies(pool,viewer,{corpId:'fake',...extra});
  let data=await read();assert.equal(data.metrics.pending,1);assert.equal(data.metrics.affected,2);
  const original=data.items[0];assert.equal(original.kind,'状态映射与恢复');assert.match(original.number,/^EX-\d{6}$/);
  const events=async()=>Number((await pool.query('SELECT count(*) AS count FROM anomaly_events')).rows[0].count);
  const firstCount=await events();await Promise.all([read(),read()]);assert.equal(await events(),firstCount,'unchanged reads do not fabricate change events');
  await pool.query('INSERT INTO audit_events(actor_id,action,after_value,reason) VALUES($1,$2,$3,$4)',[owner.id,'management.mapping.saved',{projectId,value:[{status_id:'dev',semantic:'developing',unionId:'SECRET'}]},'隔离关联验证']);
  await read();
  const delayed=await pool.connect();
  try {
   await delayed.query('BEGIN');
   await delayed.query('INSERT INTO audit_events(actor_id,action,after_value,reason) VALUES($1,$2,$3,$4)',[owner.id,'management.mapping.saved',{projectId},'较早编号稍后提交']);
   await pool.query('INSERT INTO audit_events(actor_id,action,after_value,reason) VALUES($1,$2,$3,$4)',[owner.id,'management.mapping.saved',{projectId},'较晚编号先提交']);
   await read();await delayed.query('COMMIT');await read();
  } finally {await delayed.query('ROLLBACK').catch(()=>{});delayed.release();}
  const linked=await readAnomalies(pool,owner,{corpId:'fake',audit:true});
  const savedEvent=linked.items.find(event=>event.issueNumber===original.number&&event.action==='保存状态映射'&&event.changes?.after?.value);
  assert.ok(linked.items.some(event=>event.issueNumber===original.number&&event.reason==='较早编号稍后提交'),'out-of-order commits do not lose audit links');
  assert.ok(savedEvent);assert.equal(savedEvent.changes.after.value[0].semantic,'developing');assert.doesNotMatch(JSON.stringify(linked),/SECRET/);
  await pool.query("INSERT INTO status_mappings(source_project_id,status_id,semantic,recovery) VALUES($1,'dev','developing','pending')",[projectId]);
  data=await read();assert.equal(data.items[0].number,original.number);assert.equal(data.items[0].recovery,'pending','saving mapping alone cannot resolve issue');
  await pool.query("UPDATE status_mappings SET recovery='verified' WHERE source_project_id=$1 AND status_id='dev'",[projectId]);
  data=await read();assert.equal(data.metrics.pending,0);
  let history=await readAnomalies(pool,owner,{corpId:'fake',audit:true});assert.ok(history.items.some(e=>e.issueNumber===original.number&&e.action==='校验确认恢复'));
  await pool.query("UPDATE status_mappings SET recovery='pending' WHERE source_project_id=$1 AND status_id='dev'",[projectId]);
  assert.equal((await read()).items[0].number,original.number,'reappearance retains stable issue number');
  await pool.query("UPDATE source_sync_states SET last_status='failed',last_error_code='SOURCE_READ_FAILED' WHERE managed_version_id=$1",[enrolled.id]);
  await read();await pool.query("UPDATE status_mappings SET recovery='verified' WHERE source_project_id=$1 AND status_id='dev'",[projectId]);
  data=await read();assert.ok(data.items.some(i=>i.number===original.number),'failed source cannot establish recovery');assert.equal(data.metrics.affected,null);
  await pool.query("UPDATE source_sync_states SET last_status='succeeded' WHERE managed_version_id=$1",[enrolled.id]);await read();
  const workId=(await pool.query('SELECT id FROM work_items WHERE source_task_id=$1',[task])).rows[0].id;
  const sourceId=randomUUID(),recordId=randomUUID(),revisionId=randomUUID(),validationId=randomUUID();
  await pool.query('INSERT INTO feedback_sources(id,source_project_id,base_id,sheet_id,confirmed_by) VALUES($1,$2,$3,$4,$5)',[sourceId,projectId,'fake-base','fake-sheet',owner.id]);
  await pool.query('INSERT INTO feedback_records(id,source_id,source_record_id,work_item_id) VALUES($1,$2,$3,$4)',[recordId,sourceId,'record',workId]);
  await pool.query('INSERT INTO feedback_revisions(id,record_id,revision_hash,raw_source) VALUES($1,$2,$3,$4)',[revisionId,recordId,'revision',{private:'SECRET',fields:{'反馈记录':'20261202001','当前情况':{name:'存在风险'}}}]);
  await pool.query('INSERT INTO feedback_validations(id,revision_id,context_hash,verdict,reasons,progress_percent) VALUES($1,$2,$3,$4,$5,$6)',[validationId,revisionId,'context','reject','["编号不匹配"]',70]);
  await pool.query('UPDATE feedback_records SET latest_revision_id=$2,current_validation_id=$3 WHERE id=$1',[recordId,revisionId,validationId]);
  const jobId=randomUUID(),plannedId=randomUUID();
  for(const id of [jobId,plannedId])await pool.query("INSERT INTO notification_jobs(id,work_item_id,kind,recipient_person_id,recipient_union_id,form_url,status,source_key) VALUES($1,$2,'initial',$3,'SECRET_UNION','https://example.invalid/?token=SECRET','planned',$4)",[id,workId,viewer.id,id]);
  await pool.query("INSERT INTO notification_attempts(id,job_id,result,detail) VALUES($1,$2,'failed','Bearer SECRET_PROVIDER')",[randomUUID(),jobId]);
  data=await read();assert.equal(data.items.filter(i=>i.section==='feedback').length,1);assert.equal(data.items.filter(i=>i.section==='notification').length,1);assert.equal(data.items.find(i=>i.section==='feedback').feedbackRecord,'20261202001');assert.equal(data.items.find(i=>i.section==='notification').impact,'进度反馈通知发送失败，请查看发送记录');assert.equal(data.metrics.affected,1,'same task with two issues counts once');assert.doesNotMatch(JSON.stringify(data),/SECRET|recipient_union_id|form_url|raw_source/);
  const newerRecord=randomUUID(),newerRevision=randomUUID(),newerValidation=randomUUID(),newerHistory=randomUUID(),newerAt=new Date('2026-12-01T02:00:00Z');
  await pool.query('UPDATE feedback_records SET created_time=$2 WHERE id=$1',[recordId,newerAt.getTime()-1000]);
  await pool.query('INSERT INTO feedback_records(id,source_id,source_record_id,work_item_id,created_time) VALUES($1,$2,$3,$4,$5)',[newerRecord,sourceId,'newer-valid',workId,newerAt.getTime()]);
  await pool.query('INSERT INTO feedback_revisions(id,record_id,revision_hash,raw_source) VALUES($1,$2,$3,$4)',[newerRevision,newerRecord,'newer-revision',{}]);
  await pool.query("INSERT INTO feedback_validations(id,revision_id,context_hash,verdict,reasons,progress_percent) VALUES($1,$2,'newer-context','valid','[]',80)",[newerValidation,newerRevision]);
  await pool.query('UPDATE feedback_records SET latest_revision_id=$2,current_validation_id=$3 WHERE id=$1',[newerRecord,newerRevision,newerValidation]);
  await pool.query("INSERT INTO valid_feedback_history(id,work_item_id,validation_id,revision_id,submitted_at,progress_percent,situation,note,submitter_id) VALUES($1,$2,$3,$4,$5,80,'进度正常','',$6)",[newerHistory,workId,newerValidation,newerRevision,newerAt,viewer.id]);
  await pool.query("UPDATE current_feedback SET state='valid',history_id=$2 WHERE work_item_id=$1",[workId,newerHistory]);
  assert.equal((await read()).items.some(issue=>issue.key==='feedback:'+recordId),false,'a newer currently valid submission retires an older failed submission');
  assert.equal((await pool.query('SELECT history_id FROM current_feedback WHERE work_item_id=$1',[workId])).rows[0].history_id,newerHistory,'scanning does not overwrite current progress');
  await pool.query("UPDATE feedback_validations SET verdict='valid' WHERE id=$1",[validationId]);
  await pool.query("INSERT INTO current_feedback(work_item_id,state,reasons) VALUES($1,'review','[\"同刻进度冲突，保留上次确认值\"]') ON CONFLICT(work_item_id) DO UPDATE SET state=EXCLUDED.state,reasons=EXCLUDED.reasons",[workId]);
  assert.ok((await read()).items.some(issue=>issue.kind==='反馈数据冲突'),'current-value conflicts remain visible even when individual records passed validation');
  await pool.query('DELETE FROM current_feedback WHERE work_item_id=$1',[workId]);await read();
  const unassigned=randomUUID(),unassignedRevision=randomUUID(),unassignedValidation=randomUUID();
  await pool.query('INSERT INTO feedback_records(id,source_id,source_record_id) VALUES($1,$2,$3)',[unassigned,sourceId,'unassigned']);
  await pool.query('INSERT INTO feedback_revisions(id,record_id,revision_hash,raw_source) VALUES($1,$2,$3,$4)',[unassignedRevision,unassigned,'r2',{}]);
  await pool.query("INSERT INTO feedback_validations(id,revision_id,context_hash,verdict,reasons) VALUES($1,$2,'ctx2','reject','[\"工单不存在\"]')",[unassignedValidation,unassignedRevision]);
  await pool.query('UPDATE feedback_records SET latest_revision_id=$2,current_validation_id=$3 WHERE id=$1',[unassigned,unassignedRevision,unassignedValidation]);
  data=await read();assert.ok(data.items.some(i=>i.kind==='工单归属待确认'));assert.equal(data.metrics.affected,null);assert.ok(!(await read({versionId:enrolled.id})).items.some(i=>i.kind==='工单归属待确认'));
  await pool.query("INSERT INTO notification_attempts(id,job_id,result) VALUES($1,$2,'sent')",[randomUUID(),jobId]);await pool.query("UPDATE notification_jobs SET status='sent' WHERE id=$1",[jobId]);
  await pool.query("UPDATE feedback_validations SET verdict='valid' WHERE id=$1",[validationId]);
  data=await read();assert.equal(data.items.filter(i=>i.section==='notification').length,0);assert.equal(data.items.filter(i=>i.works.some(w=>w.id===workId)).length,0);
  const retained=(await pool.query('SELECT raw_source FROM feedback_revisions WHERE id=$1',[revisionId])).rows[0];assert.equal(retained.raw_source.private,'SECRET','raw evidence preserved');
  const beforeAudit=await events();await refreshAnomalies(pool,'fake');assert.equal(await events(),beforeAudit);
  await assert.rejects(readAnomalies(pool,viewer,{corpId:'fake',audit:true}),{status:403});await assert.rejects(read({corpId:'other'}),{status:403});await assert.rejects(read({versionId:randomUUID()}),{status:404});await assert.rejects(read({offset:-1}),{status:400});await assert.rejects(read({from:'2026-02-30'}),{status:400});await assert.rejects(read({from:'0000-01-01'}),{status:400});
  for(let i=0;i<55;i++)await pool.query("INSERT INTO audit_events(actor_id,action,reason,after_value) VALUES($1,'test.config','隔离记录',$2)",[owner.id,{position:'测试',unionId:'SECRET',url:'https://example.invalid/secret'}]);
  history=await readAnomalies(pool,owner,{corpId:'fake',audit:true});assert.equal(history.items.length,50);assert.equal(history.nextOffset,50);assert.doesNotMatch(JSON.stringify(history),/SECRET|https:\/\//);assert.ok((await readAnomalies(pool,owner,{corpId:'fake',audit:true,offset:50})).items.length>0);
  assert.deepEqual((await readAnomalies(pool,owner,{corpId:'fake',audit:true,from:'2099-01-01'})).items,[]);
  await pool.query("UPDATE work_items SET source_presence='missing_unknown' WHERE id=$1",[workId]);
  const missingIssue=(await read()).items.find(issue=>issue.kind==='来源与恢复'&&issue.works.some(w=>w.id===workId));assert.ok(missingIssue);
  await reviewDeletion(pool,owner,enrolled.id,workId,{action:'confirm',reason:'隔离人工核实删除',confirmed:true});await read();
  const deletionAudit=await readAnomalies(pool,owner,{corpId:'fake',audit:true,kind:'来源与恢复'});
  assert.ok(deletionAudit.items.some(event=>event.issueNumber===missingIssue.number&&event.action==='人工确认删除'));
  assert.ok(deletionAudit.items.some(event=>event.issueNumber===missingIssue.number&&event.result==='停止当前跟踪'));
  const config={origin:'http://127.0.0.1:0',loginEnabled:true,dingtalk:{corpId:'fake'}};
  server=createApplication(pool,config);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));config.origin='http://127.0.0.1:'+server.address().port;
  const session=await establishSession(pool,{corpId:'fake',unionId:'viewer'}),ownerSession=await establishSession(pool,{corpId:'fake',unionId:'owner'});
  const ownerActor=await authenticate(pool,ownerSession.token),viewerActor=await authenticate(pool,session.token);
  const get=(path,who=session)=>fetch(config.origin+path,{headers:{cookie:'vpm_session='+who.token}});
  assert.equal((await fetch(config.origin+'/api/anomalies')).status,401);
  assert.equal((await get('/api/anomalies')).status,200);
  assert.equal((await get('/api/anomalies/audit')).status,403);
  assert.equal((await get('/api/anomalies/audit',ownerSession)).status,200);
  assert.equal((await get('/api/anomalies?offset=-1')).status,400);
  const patch=(who,csrf)=>fetch(config.origin+'/api/personnel/'+viewer.id+'/position',{method:'PATCH',headers:{cookie:'vpm_session='+who.token,origin:config.origin,'x-csrf-token':csrf,'content-type':'application/json'},body:JSON.stringify({position:'测试'})});
  assert.equal((await patch(ownerSession,'invalid')).status,403);
  assert.equal((await patch(session,viewerActor.csrf)).status,403);
  const saved=await patch(ownerSession,ownerActor.csrf);assert.equal(saved.status,200);assert.equal((await saved.json()).anomalyWarning,undefined,'existing writes complete journal refresh without changing save semantics');
  await pool.query("UPDATE managed_versions SET lifecycle='stopped' WHERE id=$1",[enrolled.id]);
  assert.equal((await read()).metrics.pending,0,'out-of-scope issues retire without erasing evidence');
  const stoppedHistory=await readAnomalies(pool,owner,{corpId:'fake',audit:true,versionId:enrolled.id});
  assert.ok(stoppedHistory.items.some(event=>event.issueNumber===original.number),'historical version filters retain original event scope');
  await pool.query("UPDATE access_grants SET role='none' WHERE person_id=$1",[viewer.id]);await assert.rejects(read(),{status:403});
 } finally {if(server)await new Promise(resolve=>server.close(resolve));await pool.end();await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();}
});
