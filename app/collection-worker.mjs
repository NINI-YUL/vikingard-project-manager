import {transaction} from './database.mjs';
import {scheduledActor} from './version-source.mjs';
import {refreshFeedbackVersions} from './feedback.mjs';
import {progressFeedbackFromClient} from './progress-feedback.mjs';
import {nextCollectionAt} from './management-engine.mjs';
import {scheduledQuestionnaire,reconcilePendingReceipts} from './manual-notifications.mjs';
import {closeRound,deadlines,recordDecision,nextRetry} from './collection-rounds.mjs';
import {escalate} from './collection-escalation.mjs';

const minute=60000, actor={id:scheduledActor};


function latestSlot(row,calendar,from,now,missed){
  const schedules=(row.nextCollection??(row.collectionStatus==='暂无法采集'?row.reportSchedule:null))?.schedules;
  if(!schedules)return null;
  let slot=null,at=from;
  while(true){
    const next=nextCollectionAt(at,schedules,calendar);
    if(!next||Date.parse(next)>+now)return slot;
    if(slot&&missed)missed.push(slot);
    slot=new Date(next);
    at=slot;
  }
}
async function rounds(pool,versionId){
  return (await pool.query(`SELECT r.*,w.managed_version_id AS "versionId",w.executor_source_id AS executor,
    w.visible_key,w.title,
    EXISTS(SELECT 1 FROM notification_jobs j WHERE j.request_id=r.id AND j.kind='reminder' AND j.status='sent') AS reminded,
    EXISTS(SELECT 1 FROM notification_jobs j WHERE j.request_id=r.id AND (j.status IN ('sending','accepted','unknown') OR j.status='failed' AND NOT j.safe_to_retry)) AS blocked
    FROM collection_requests r JOIN work_items w ON w.id=r.work_item_id
    WHERE w.managed_version_id=$1 AND (r.closed_at IS NULL OR r.outcome='escalation_pending')`,[versionId])).rows;
}
async function project(pool,opts,versionId,now){
  return transaction(pool,client=>progressFeedbackFromClient(client,actor,{corpId:opts.corpId,versionId,includeSchedule:true},now));
}
async function processVersion(pool,opts,version,now,summary){
  const {id:versionId,scanned_at:from}=version;
  const {items,calendar}=await project(pool,opts,versionId,now);
  const open=await rounds(pool,versionId);
  const executors=(await pool.query('SELECT id,executor_source_id FROM work_items WHERE managed_version_id=$1',[versionId])).rows;
  const pending=new Map(open.filter(r=>!r.closed_at).map(r=>[r.work_item_id,r]));
  for(const r of open){
    const row=items.find(i=>i.workItemId===r.work_item_id);
    if(row?.collectionStatus!=='需要采集'||r.executor_source_id!==r.executor||row.actualExecutorId!==r.person_id){
      await closeRound(pool,r,'ineligible',now,'任务、执行者或采集资格变化');
    }else if(Date.parse(row.latestValidFeedback?.submittedAt)>=+r.started_at){
      if(!r.closed_at)pending.delete(r.work_item_id);
      await closeRound(pool,r,'answered',now,'已采用本轮有效反馈');
    }else {
      if(opts.provider.sendSummary&&r.outcome==='escalation_pending')summary.push({...r,number:row.workItemNumber});
      continue;
    }
    r.closed_at=now;
  }
  for(const row of items){
    const id=row.workItemId,r=pending.get(id),missed=[],slot=latestSlot(row,calendar,from,now,missed);
    const log=(reason,data={})=>recordDecision(pool,versionId,reason,{workItemId:id,slot,...data});
    if(missed.length)await log('停机跨过多个采集时点，较早时点不补发',{missed});
    if(row.collectionStatus!=='需要采集'){
      if(slot)await log(row.collectionStatusReason,{skipped:true});
      continue;
    }
    if(r&&slot)await log('已有采集轮次，跳过重叠时点');
    if(r?.closed_at||!r&&!slot)continue;
    let kind='initial',due=slot,attempt=0;
    if(r){
      const jobs=(await pool.query('SELECT * FROM notification_jobs WHERE request_id=$1 ORDER BY planned_at DESC',[r.id])).rows;
      if(jobs.some(j=>['accepted','sending','unknown'].includes(j.status)||j.status==='failed'&&!j.safe_to_retry))continue;
      if(r.sent_at){
        const {remind,escalate:upgrade}=deadlines(r.sent_at,calendar);
        if(remind!==r.remind_at?.toISOString()||upgrade!==r.escalate_at?.toISOString())
          await pool.query('UPDATE collection_requests SET remind_at=$2,escalate_at=$3 WHERE id=$1',[r.id,remind,upgrade]);
        if(+now>=Date.parse(upgrade)){
          if(remind&&!r.reminder_skipped&&!jobs.some(j=>j.kind==='reminder')){
            await pool.query('UPDATE collection_requests SET reminder_skipped=true WHERE id=$1',[r.id]);
            await log('已到升级时间，跳过遗漏提醒',{remind});
          }
          if(opts.provider.sendSummary)summary.push({...r,number:row.workItemNumber});
          else await closeRound(pool,r,'escalation_pending',now,'本轮尚无有效反馈，已列入网站待跟进');
          continue;
        }
        if(!remind||r.reminder_skipped||+now<Date.parse(remind)||jobs.some(j=>j.kind==='reminder'&&j.status==='sent'))continue;
        kind='reminder';due=new Date(remind);
      }else due=r.started_at;
      const failures=jobs.filter(j=>j.origin==='scheduled'&&j.kind===kind&&j.status==='failed'&&j.safe_to_retry);
      attempt=failures.length;
      const retry=nextRetry(failures.map(j=>j.planned_at));
      if(attempt&&!retry){
        if(kind==='initial')await closeRound(pool,r,'failed',now,'首发重试已用尽');
        else await pool.query('UPDATE collection_requests SET reminder_skipped=true WHERE id=$1',[r.id]);
        await log('确认未送出，三次重试已用尽');continue;
      }
      if(retry&&now<retry)continue;
      if(retry)due=retry;
    }else if(Date.parse(row.latestValidFeedback?.submittedAt)>=+slot){
      await log('采集时点后已有有效反馈');continue;
    }
    const expiresAt=+due+30*minute;
    const dispatchTime=opts.clock();
    if(+dispatchTime>expiresAt){
      if(r&&kind==='initial')await closeRound(pool,r,'failed',now,'首发重试已超时');
      else if(r)await pool.query('UPDATE collection_requests SET reminder_skipped=true WHERE id=$1',[r.id]);
      await log('超过30分钟，跳过执行者通知',{kind,due,personId:row.actualExecutorId,executor:executors.find(e=>e.id===id)?.executor_source_id});continue;
    }
    const target={versionId,corpId:opts.corpId,workItemId:id,personId:row.actualExecutorId,now:dispatchTime,expiresAt,clock:opts.clock,
      executor:executors.find(e=>e.id===id)?.executor_source_id,requestId:r?.id,since:r?.started_at??slot};
    try{
      await scheduledQuestionnaire(pool,target,opts.provider,kind,[kind,r?.id??slot.toISOString(),attempt].join(':'));
    }catch(error){
      if(error.versionBusy){
        await log('版本暂时占用，保留原时点等待重试',{kind,due});
        throw error;
      }
      if(error.status!==409)throw error;
      await log('通知资格变化或已有发送记录',{kind});
    }
  }
}

async function scan(pool,opts,now){
  const {corpId,provider,source,readRecords}=opts;
  if(!opts.receiptPoller||opts.recovery)await reconcilePendingReceipts(pool,provider,corpId);
  await pool.query(`UPDATE collection_escalations e SET status='unknown',updated_at=$2
    FROM identity_mappings i WHERE i.person_id=e.person_id AND i.corp_id=$1 AND e.status='sending'`,[corpId,now]);
  const exited=(await pool.query(`SELECT r.id,v.id AS "versionId" FROM collection_requests r
    JOIN work_items w ON w.id=r.work_item_id JOIN managed_versions v ON v.id=w.managed_version_id
    JOIN source_projects p ON p.id=v.source_project_id WHERE p.corp_id=$1 AND (r.closed_at IS NULL OR r.outcome='escalation_pending')
    AND (v.lifecycle<>'enrolled' OR v.resume_pending)`,[corpId])).rows;
  for(const r of exited)await closeRound(pool,r,'ineligible',now,'版本已退出日常管理');
  const versions=(await pool.query(`SELECT v.id,c.scanned_at,c.read_at,c.error_reason,
    ARRAY(SELECT f.id FROM feedback_sources f WHERE f.source_project_id=p.id AND f.enabled) AS sources
    FROM managed_versions v JOIN source_projects p ON p.id=v.source_project_id
    LEFT JOIN collection_schedule c ON c.version_id=v.id
    WHERE p.corp_id=$1 AND v.lifecycle='enrolled' AND NOT v.resume_pending`,[corpId])).rows;
  const ready=[],summary=[];
  const failed=async(v,reason)=>{
    await pool.query('UPDATE collection_schedule SET error_reason=$2 WHERE version_id=$1',[v.id,reason]);
    if(reason!==v.error_reason)await recordDecision(pool,v.id,reason);
  };
  for(const v of versions){
    if(!v.scanned_at){
      v.scanned_at=new Date(Math.floor(+now/minute)*minute-1);
      await pool.query('INSERT INTO collection_schedule(version_id,scanned_at) VALUES($1,$2)',[v.id,v.scanned_at]);
    }
    if(!v.sources.length){await failed(v,'未启用反馈来源，自动采集暂停');continue;}
    try{
      const active=await rounds(pool,v.id);
      const due=active.some(r=>(!r.closed_at||provider.sendSummary)&&!r.blocked&&(!r.sent_at||r.escalate_at<=now||r.remind_at&&!r.reminded&&!r.reminder_skipped&&r.remind_at<=now));
      if(!opts.recovery&&v.read_at&&now-v.read_at<15*minute&&!due&&!v.error_reason){
        const view=await project(pool,opts,v.id,now);
        if(!view.items.some(row=>latestSlot(row,view.calendar,v.scanned_at,now))){
          await pool.query('UPDATE collection_schedule SET scanned_at=$2 WHERE version_id=$1',[v.id,now]);
          continue;
        }
      }
      ready.push(v);
    }catch{await failed(v,'版本或负责人资格校验失败，暂缓采集');}
  }
  for(let i=0;i<ready.length;i+=100){
    const group=ready.slice(i,i+100);
    const requests=group.map(v=>({versionId:v.id,sourceIds:v.sources}));
    const {results}=await refreshFeedbackVersions(pool,actor,{requests,reason:'自动采集前补读反馈与核对工单'},source,readRecords);
    for(const v of group){
      if(results.find(x=>x.versionId===v.id)?.error){await failed(v,'自动读取反馈或同步工单失败，暂停通知');continue;}
      try{
        await processVersion(pool,opts,v,now,summary);
        if(opts.recovery||v.error_reason||now-v.scanned_at>minute*2)
          await recordDecision(pool,v.id,'恢复补读完成，已重新核对资格',{from:v.scanned_at,to:now});
        await pool.query('UPDATE collection_schedule SET scanned_at=$2,read_at=$2,error_reason=NULL WHERE version_id=$1',[v.id,now]);
      }catch(error){await failed(v,error.versionBusy?'版本占用，等待窗口内重试':'通知渠道或调度处理失败，保留进度待恢复');}
    }
  }
  if(summary.length)await escalate(pool,opts,summary,now);
}

// Hold a session lock across independent commits. A crash releases it without losing durable claims.
export async function runCollection(pool,opts,now){
  const clock=opts.clock??(now?()=>now:()=>new Date());
  now??=clock();
  opts={...opts,clock};
  const lock=await pool.connect(),key='feedback-collection:'+opts.corpId;
  try{
    if(!(await lock.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS ok',[key])).rows[0].ok)return false;
    try{await scan(pool,opts,now);return true;}
    finally{await lock.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[key]);}
  }finally{lock.release();}
}
