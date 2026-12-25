import {randomBytes} from 'node:crypto';
import {readJson} from '../app/config.mjs';
import {poolFor,migrate} from '../app/database.mjs';
import {bootstrap} from '../app/security.mjs';
import {enrollVersion,syncVersion} from '../app/version-source.mjs';
import {configureFeedback,refreshFeedbackBatch} from '../app/feedback.mjs';
export async function manualFixture() {
 const db=readJson(process.env.VIKINGPM_TEST_CONFIG);
 if(db.database!=='vikingpm_p01p02_test')throw Error('Only the isolated test database is allowed');
 const schema='manual_'+randomBytes(8).toString('hex'),setup=poolFor(db);await setup.query('CREATE SCHEMA '+schema);
 const pool=poolFor({...db,options:'-c search_path='+schema});
 const cleanup=async()=>{await pool.end();await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();};
 try{
 await migrate(pool);await bootstrap(pool,{confirmed:true,corpId:'fake',reason:'虚构通知隔离',people:[{displayName:'隔离所有者',unionId:'owner',role:'owner'},{displayName:'隔离查看者',unionId:'viewer',role:'viewer'},{displayName:'隔离执行者',unionId:'worker',role:'none'}]},'fake');
 const people=Object.fromEntries((await pool.query('SELECT p.id,p.display_name,i.union_id,g.role FROM people p JOIN identity_mappings i ON i.person_id=p.id JOIN access_grants g ON g.person_id=p.id')).rows.map(p=>[p.union_id,p]));
 const owner=people.owner,project='a'.repeat(24),sprint='b'.repeat(24),root='c'.repeat(24),task='d'.repeat(24);
 const version=await enrollVersion(pool,{corpId:'fake',projectId:project,projectName:'隔离项目',versionId:sprint,versionName:'手动通知隔离版',ownerId:owner.id,reason:'隔离纳入'},owner.id);
 await pool.query("UPDATE tracking_periods SET started_at=clock_timestamp()-interval '1 day'");
 const source={read:async()=>({items:[{sourceTaskId:root,title:'隔离核心需求',typeName:'需求',sourceStatusId:'active',status:'开发中',rawSource:{id:root,projectId:project,uniqueId:1,isArchived:false}},{sourceTaskId:task,visibleKey:'2',title:'隔离客户端联调',typeName:'子需求',functionName:'客户端',parentSourceTaskId:root,sourceStatusId:'active',status:'开发中',executorSourceId:'tb-worker',plannedStartAt:'2026-11-02',plannedDueAt:'2026-12-30',isDone:false,rawSource:{id:task,projectId:project,uniqueId:2,isArchived:false}}],activities:[],binding:{uniqueIdPrefix:'vkt',organizationId:'fake',categoryFieldId:'category',functionFieldId:'function',typeNames:{root:'需求',task:'子需求'},statusNames:{active:'开发中',done:'已完成',future:'待开始'}}})};
 await syncVersion(pool,version.id,source.read,{actorId:owner.id,reason:'初始隔离同步'});
 const projectId=(await pool.query('SELECT id FROM source_projects')).rows[0].id,workItemId=(await pool.query('SELECT id FROM work_items WHERE source_task_id=$1',[task])).rows[0].id;
 await pool.query("INSERT INTO status_mappings(source_project_id,status_id,semantic,recovery) VALUES($1,'active','developing','verified'),($1,'done','delivered','verified'),($1,'future','not_started','verified')",[projectId]);
 const settings={projectId,confirmed:true,enabled:true,reason:'核对虚构来源'};
 const registered=await configureFeedback(pool,owner,{...settings,kind:'source',baseId:'isolated-base',sheetId:'isolated-feedback'},[project]);
 await configureFeedback(pool,owner,{...settings,kind:'executor',executorId:'tb-worker',personId:people.worker.id},[project]);
 let sendCalls=0,reconcileCalls=0;
 const binding={baseId:'isolated-base',sheetId:'isolated-notices',workflowId:'isolated-flow',workflowVersion:'v1',senderName:'隔离发送人',formBaseUrl:'https://example.test/form'};
 const provider={settings:()=>structuredClone(binding),send:async()=>{sendCalls++;return {status:'accepted',recordId:'record_fake_1'};},reconcile:async()=>{reconcileCalls++;return {status:'accepted',recordId:'record_fake_1'};}};
 const ingest=async()=>refreshFeedbackBatch(pool,owner,{sourceIds:[registered.id],versionId:version.id,reason:'隔离有效反馈'},source,async()=>[{id:'feedback-1',createdTime:Date.now()-1000,createdBy:{unionId:'worker'},fields:{'TB工单id':'vkt-2','任务':'隔离客户端联调','提交人':{unionId:'worker'},'当前进度百分比':0.45,'当前情况':{name:'进度正常'}}}]);
 return {pool,cleanup,source,owner,people,projectId,version,target:{corpId:'fake',versionId:version.id,workItemId},provider,binding,ingest,calls:()=>({sendCalls,reconcileCalls})};
 }catch(e){await cleanup();throw e;}
}
