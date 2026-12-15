import {randomUUID} from 'node:crypto';
import {transaction,digest} from './database.mjs';
import {Denied,requireRole,requireCurrentRole} from './security.mjs';
import {syncVersion,authorizeSync,scheduledActor} from './version-source.mjs';
import {canonical,validateHistory} from './source-history.mjs';
import {refreshActualTimeCorrections} from './actual-time.mjs';
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const active=['queued','current','history'];
const stamp="COALESCE(w.source_updated_at::text,'')||':'||COALESCE(w.source_status_id,'')||':'||w.source_presence";
const actorFor=job=>job.actor_id??scheduledActor;
async function event(client,job,action,detail={}){await client.query('INSERT INTO audit_events(actor_id,action,after_value,reason) VALUES($1,$2,$3,$4)',[job.actor_id,action,{jobId:job.id,versionId:job.managed_version_id,...detail},'TB 当前数据与历史动态同步']);}
export async function enqueueTbSync(pool,actor,versionIds,{automatic=false}={}){
 if(!automatic)requireRole(actor,'admin');
 if(!Array.isArray(versionIds)||!versionIds.length||versionIds.length>100||!versionIds.every(uuid)||new Set(versionIds).size!==versionIds.length)throw new Denied(400,'请选择有效版本');
 return transaction(pool,async c=>{
  if(!automatic)await requireCurrentRole(c,actor.id,'admin');
  const ids=[];
  for(const versionId of versionIds){
   // Serialize enqueue without waiting for a long-running source read's version lock.
   await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['tb-sync-enqueue:'+versionId]);
   await authorizeSync(c,versionId,automatic?scheduledActor:actor.id,false);
   const v=(await c.query('SELECT lifecycle,resume_pending FROM managed_versions WHERE id=$1',[versionId])).rows[0];
   if(!v||v.lifecycle!=='enrolled'||v.resume_pending)throw new Denied(409,'版本未处于日常同步范围');
   let job=(await c.query("SELECT * FROM tb_sync_jobs WHERE managed_version_id=$1 AND status=ANY($2)",[versionId,active])).rows[0];
   if(!job){job=(await c.query('INSERT INTO tb_sync_jobs(id,managed_version_id,actor_id) VALUES($1,$2,$3) RETURNING *',[randomUUID(),versionId,automatic?null:actor.id])).rows[0];await event(c,job,'tb_sync.queued');}
   ids.push(job.id);
  }
  return {jobIds:ids};
 });
}
export async function readTbSync(pool,actor){
 requireRole(actor,'viewer');
 const jobs=(await pool.query(`SELECT j.*,v.display_name AS "versionName",count(i.work_item_id) FILTER(WHERE i.status<>'skipped')::int AS total,count(*) FILTER(WHERE i.status='completed')::int AS completed,count(*) FILTER(WHERE i.status='failed')::int AS failed,count(*) FILTER(WHERE i.status='running')::int AS running,count(*) FILTER(WHERE i.status='skipped')::int AS skipped FROM tb_sync_jobs j JOIN managed_versions v ON v.id=j.managed_version_id LEFT JOIN tb_sync_items i ON i.job_id=j.id WHERE v.lifecycle='enrolled' AND NOT v.resume_pending AND j.id IN(SELECT DISTINCT ON(managed_version_id) id FROM tb_sync_jobs ORDER BY managed_version_id,requested_at DESC,id DESC) GROUP BY j.id,v.display_name ORDER BY j.requested_at DESC`)).rows;
 for(const job of jobs)job.failures=(await pool.query("SELECT w.visible_key AS key,w.title,i.source_task_id AS \"sourceTaskId\",i.error_detail AS detail FROM tb_sync_items i JOIN work_items w ON w.id=i.work_item_id WHERE i.job_id=$1 AND i.status='failed' ORDER BY i.updated_at DESC LIMIT 10",[job.id])).rows;
 return {jobs};
}
export async function retryTbSync(pool,actor,id){
 requireRole(actor,'admin');if(!uuid(id))throw new Denied(400,'同步任务标识不合法');
 return transaction(pool,async c=>{
  await requireCurrentRole(c,actor.id,'admin');let j=(await c.query('SELECT * FROM tb_sync_jobs WHERE id=$1',[id])).rows[0];
  if(j){await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['tb-sync-enqueue:'+j.managed_version_id]);j=(await c.query('SELECT * FROM tb_sync_jobs WHERE id=$1 FOR UPDATE',[id])).rows[0];}
  if(!j)throw new Denied(404,'同步任务不存在');
  const newer=(await c.query('SELECT 1 FROM tb_sync_jobs WHERE managed_version_id=$1 AND requested_at>(SELECT requested_at FROM tb_sync_jobs WHERE id=$2)',[j.managed_version_id,j.id])).rowCount;
  if(j.status!=='failed'||newer)throw new Denied(409,'请查看当前同步任务，不能重复重试');
  const v=(await c.query('SELECT lifecycle,resume_pending FROM managed_versions WHERE id=$1',[j.managed_version_id])).rows[0];
  if(v.lifecycle!=='enrolled'||v.resume_pending)throw new Denied(409,'版本已退出日常同步范围');
  await c.query("UPDATE tb_sync_items SET status='pending',error_detail=NULL WHERE job_id=$1 AND status='failed'",[id]);
  await c.query("UPDATE tb_sync_jobs SET status='queued',current_status='pending',actor_id=$2,error_detail=NULL,finished_at=NULL,retry_count=retry_count+1,updated_at=clock_timestamp() WHERE id=$1",[id,actor.id]);
  await event(c,{...j,actor_id:actor.id},'tb_sync.retry');return {jobId:id};
 });
}
async function inVersion(pool,id,fn){return transaction(pool,async c=>{
 const job=(await c.query('SELECT * FROM tb_sync_jobs WHERE id=$1',[id])).rows[0];if(!job||!active.includes(job.status))return;
 if(!(await c.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS ok',['version:'+job.managed_version_id])).rows[0].ok)throw new Denied(409,'版本正在同步或保存');
 const v=(await c.query('SELECT v.*,p.teambition_project_id AS "projectId",p.corp_id AS "corpId" FROM managed_versions v JOIN source_projects p ON p.id=v.source_project_id WHERE v.id=$1',[job.managed_version_id])).rows[0];
 if(!v||v.lifecycle!=='enrolled'||v.resume_pending){await c.query("UPDATE tb_sync_jobs SET status='cancelled',error_detail='版本已退出日常同步范围',finished_at=clock_timestamp() WHERE id=$1",[id]);return;}
 await authorizeSync(c,v.id,actorFor(job));return fn(c,job,v);
});}
function failureText(error){return ({timeout:'历史查询超过20秒，请重试',rate_limited:'来源限流，请稍后重试',forbidden:'来源访问被拒绝，请核对权限',not_found:'来源工单未找到，请核对范围'}[error?.sourceFailureKind])||'历史读取或校验未完成，旧历史已保留，请重试';}
export function createTbSyncWorker(pool,source,{corpId,projectId,intervalSeconds=900,onError=()=>{}}){
 let timer,stopped=true,pending;const commits=new Map();
 const allowed=v=>{if(v.corpId!==corpId||v.projectId!==projectId)throw new Denied(409,'来源超出已批准范围');};
 async function current(job){
  try{
   let ready=false;
   await inVersion(pool,job.id,async(c,j,v)=>{allowed(v);await c.query("UPDATE tb_sync_jobs SET status='current',current_status='running',updated_at=clock_timestamp() WHERE id=$1",[j.id]);ready=true;});if(!ready)return;
   const result=await syncVersion(pool,job.managed_version_id,b=>{allowed(b);return source.read(b);},{actorId:actorFor(job),reason:'同步任务：获取当前工单数据',intervalSeconds,includeActivities:false});
   await inVersion(pool,job.id,async(c,j,v)=>{
    if(result.status!=='succeeded'){await c.query("UPDATE tb_sync_jobs SET status='failed',current_status='failed',error_detail=$2,finished_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1",[j.id,result.errorDetail??'当前数据获取失败，历史尚未开始']);await c.query("UPDATE source_sync_states SET next_due_at=clock_timestamp()+$2::integer*interval '1 second' WHERE managed_version_id=$1",[v.id,intervalSeconds]);return;}
    // A retry retains completed work unless the corresponding current facts changed.
    await c.query(`INSERT INTO tb_sync_items(job_id,work_item_id,source_task_id,expected_stamp,priority) SELECT $1,w.id,w.source_task_id,${stamp},w.history_status='unread' OR w.source_updated_at>COALESCE((SELECT max(a.fetched_at) FROM source_activities a WHERE a.source_task_id=w.source_task_id AND a.source_project_id=$2),'-infinity'::timestamptz) FROM work_items w WHERE w.managed_version_id=$3 AND w.source_presence='current' AND (w.manual_deletion->>'state') IS DISTINCT FROM 'confirmed' ON CONFLICT(job_id,work_item_id) DO UPDATE SET status=CASE WHEN tb_sync_items.expected_stamp=EXCLUDED.expected_stamp AND tb_sync_items.status<>'skipped' THEN tb_sync_items.status ELSE 'pending' END,expected_stamp=EXCLUDED.expected_stamp,priority=EXCLUDED.priority,updated_at=clock_timestamp()`,[j.id,v.source_project_id,v.id]);
    await c.query("UPDATE tb_sync_items i SET status='skipped',error_detail=NULL WHERE i.job_id=$1 AND NOT EXISTS(SELECT 1 FROM work_items w WHERE w.id=i.work_item_id AND w.source_presence='current' AND (w.manual_deletion->>'state') IS DISTINCT FROM 'confirmed')",[j.id]);
    await c.query("UPDATE tb_sync_jobs SET status='history',current_status='completed',error_detail=NULL,updated_at=clock_timestamp() WHERE id=$1",[j.id]);
   });
  }catch(error){
   if(error.status===409&&/正在同步|正在保存/.test(error.message)){await pool.query("UPDATE tb_sync_jobs SET status='queued',current_status='pending',updated_at=clock_timestamp() WHERE id=$1 AND status='current'",[job.id]);return;}
   await pool.query("UPDATE tb_sync_jobs SET status='failed',current_status='failed',error_detail='当前数据读取或身份校验失败，请核对后重试',finished_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1 AND status IN ('queued','current')",[job.id]);
  }
 }
 async function history(item){
  let binding,claimed=false;
  try{
   await transaction(pool,async c=>{const j=(await c.query("SELECT j.*,v.lifecycle,v.resume_pending,p.teambition_project_id AS \"projectId\",p.corp_id AS \"corpId\" FROM tb_sync_jobs j JOIN managed_versions v ON v.id=j.managed_version_id JOIN source_projects p ON p.id=v.source_project_id WHERE j.id=$1 AND j.status='history'",[item.job_id])).rows[0];if(!j||j.lifecycle!=='enrolled'||j.resume_pending)return;allowed(j);await authorizeSync(c,j.managed_version_id,actorFor(j),false);const claim=await c.query("UPDATE tb_sync_items SET status='running',attempts=attempts+1,updated_at=clock_timestamp() WHERE job_id=$1 AND work_item_id=$2 AND status='pending' RETURNING *",[j.id,item.work_item_id]);if(!claim.rowCount)return;item=claim.rows[0];binding={projectId:j.projectId,sourceTaskId:item.source_task_id};claimed=true;});if(!claimed)return;
   const data=await source.readHistory(binding);validateHistory(data,[{sourceTaskId:item.source_task_id}],[]);
   const commit=(commits.get(item.job_id)??Promise.resolve()).catch(()=>{}).then(()=>inVersion(pool,item.job_id,async(c,j,v)=>{
    const w=(await c.query(`SELECT w.*,${stamp} AS stamp FROM work_items w WHERE w.id=$1`,[item.work_item_id])).rows[0];
    if(!w||w.source_presence!=='current'||w.manual_deletion?.state==='confirmed'){await c.query("UPDATE tb_sync_items SET status='skipped',updated_at=clock_timestamp() WHERE job_id=$1 AND work_item_id=$2",[j.id,item.work_item_id]);return;}
    if(w.stamp!==item.expected_stamp)throw new Denied(422,'工单已更新，请重试以核对当前数据和历史');
    const transitions=data.activities.map(e=>e.activity).filter(a=>a.action==='update.taskflowstatus').sort((a,b)=>new Date(a.createTime)-new Date(b.createTime));let last=transitions.at(-1)?.content;try{if(typeof last==='string')last=JSON.parse(last);}catch{last=null;}
    if(last?.tfsId&&last.tfsId!==w.source_status_id)throw new Denied(422,'工单已更新，请重试以核对当前数据和历史');
    for(const entry of data.activities){const a=entry.activity;await c.query('INSERT INTO source_activities(source_project_id,source_task_id,source_activity_id,revision_hash,action,occurred_at,source_updated_at,raw_source) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING',[v.source_project_id,item.source_task_id,a.id,digest(JSON.stringify(canonical(a))),a.action,a.createTime,a.updateTime??null,a]);}
    await c.query("UPDATE work_items SET history_status='visible_read' WHERE id=$1",[item.work_item_id]);
    await refreshActualTimeCorrections(c,v.id,item.work_item_id);
    await c.query("UPDATE tb_sync_items SET status='completed',error_detail=NULL,updated_at=clock_timestamp() WHERE job_id=$1 AND work_item_id=$2",[j.id,item.work_item_id]);
    await c.query('UPDATE tb_sync_jobs SET updated_at=clock_timestamp() WHERE id=$1',[j.id]);
   }));commits.set(item.job_id,commit);try{await commit;}finally{if(commits.get(item.job_id)===commit)commits.delete(item.job_id);}
  }catch(error){
   if(!claimed){if([401,403,409].includes(error.status))await pool.query("UPDATE tb_sync_jobs SET status='failed',error_detail='同步权限或来源范围已变化，请管理员核对后重试',finished_at=clock_timestamp() WHERE id=$1 AND status='history'",[item.job_id]);return;}
   await pool.query("UPDATE tb_sync_items SET status=$3,error_detail=$4,updated_at=clock_timestamp() WHERE job_id=$1 AND work_item_id=$2 AND status='running'",[item.job_id,item.work_item_id,error.status===409?'pending':'failed',error.status===422?'工单已更新，请重试以核对当前数据和历史':failureText(error)]);
   await pool.query('UPDATE tb_sync_jobs SET updated_at=clock_timestamp() WHERE id=$1',[item.job_id]);
  }
 }
 async function finish(){
  const jobs=(await pool.query("SELECT j.id FROM tb_sync_jobs j WHERE j.status='history' AND NOT EXISTS(SELECT 1 FROM tb_sync_items i WHERE i.job_id=j.id AND i.status IN ('pending','running'))")).rows;
  for(const {id} of jobs)try{await inVersion(pool,id,async(c,j,v)=>{
   const counts=(await c.query("SELECT count(*) FILTER(WHERE status<>'skipped')::int AS total,count(*) FILTER(WHERE status='failed')::int AS failed FROM tb_sync_items WHERE job_id=$1",[id])).rows[0];
   const status=counts.failed?'failed':'completed';
   await c.query("UPDATE tb_sync_jobs SET status=$2,error_detail=$3,finished_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1",[id,status,counts.failed?'部分工单历史未完成，请重试失败项':null]);
   const runId=randomUUID();await c.query('INSERT INTO source_sync_runs(id,managed_version_id,started_at,finished_at,status,imported_count,error_code,error_detail) VALUES($1,$2,$3,clock_timestamp(),$4,$5,$6,$7)',[runId,v.id,j.requested_at,counts.failed?'failed':'succeeded',counts.total,counts.failed?'HISTORY_READ_FAILED':null,counts.failed?'部分工单历史未完成':null]);
   if(!counts.failed)await c.query("UPDATE source_sync_states SET cursor=$2,failure_count=0,next_due_at=clock_timestamp()+$3::integer*interval '1 second' WHERE managed_version_id=$1",[v.id,runId,intervalSeconds]);
   else await c.query("UPDATE source_sync_states SET failure_count=failure_count+1,next_due_at=clock_timestamp()+$2::integer*interval '1 second' WHERE managed_version_id=$1",[v.id,intervalSeconds]);
   await event(c,j,'tb_sync.'+status,counts);
  });}catch(error){if(!(error.status===409&&/正在同步|正在保存/.test(error.message))){await pool.query("UPDATE tb_sync_jobs SET status='failed',error_detail='同步资格或保存校验未通过，请核对后重试',finished_at=clock_timestamp() WHERE id=$1 AND status='history'",[id]);onError();}}
 }
 async function runOnce(){
  if(pending)return pending;
  pending=(async()=>{const leader=await pool.connect();let locked=false;try{
   locked=(await leader.query("SELECT pg_try_advisory_lock(hashtextextended('tb-sync-worker',0)) AS ok")).rows[0].ok;if(!locked)return;
   await pool.query("UPDATE tb_sync_items SET status='pending' WHERE status='running'");
   await pool.query("UPDATE tb_sync_jobs SET status='queued',current_status='pending' WHERE status='current'");
   await pool.query("UPDATE tb_sync_jobs j SET status='cancelled',error_detail='版本已退出日常同步范围',finished_at=clock_timestamp() WHERE j.status=ANY($1) AND EXISTS(SELECT 1 FROM managed_versions v WHERE v.id=j.managed_version_id AND (v.lifecycle<>'enrolled' OR v.resume_pending))",[active]);
   const currentJobs=(await pool.query("SELECT * FROM tb_sync_jobs WHERE status='queued' ORDER BY requested_at,id LIMIT 2")).rows;
   const items=(await pool.query("SELECT * FROM (SELECT i.*,j.updated_at AS job_turn_at,row_number() OVER(PARTITION BY i.job_id ORDER BY i.priority DESC,i.updated_at,i.work_item_id) AS turn FROM tb_sync_items i JOIN tb_sync_jobs j ON j.id=i.job_id WHERE j.status='history' AND i.status='pending') q ORDER BY turn,job_turn_at,job_id LIMIT 6")).rows;
   await Promise.all([...currentJobs.map(current),...items.map(history)]);await finish();
  }finally{if(locked)await leader.query("SELECT pg_advisory_unlock(hashtextextended('tb-sync-worker',0))").catch(()=>{});leader.release();}})();
  try{await pending;}finally{pending=null;}
 }
 return {runOnce,start(){if(!stopped)return;stopped=false;const tick=async()=>{try{await runOnce();}catch{onError();}finally{if(!stopped){timer=setTimeout(tick,1000);timer.unref();}}};void tick();},async stop(){stopped=true;clearTimeout(timer);await pending?.catch(()=>{});}};
}
