import {missedInitials} from './collection-rounds.mjs';
import {transaction} from './database.mjs';
import {Denied,requireCurrentRole} from './security.mjs';
import {dayOf,nextCollectionAt} from './management-engine.mjs';
import {progressFeedbackFromClient} from './progress-feedback.mjs';

const delivery={sending:'发送中',accepted:'已受理',sent:'发送成功',unknown:'结果未知',failed:'发送失败',cancelled:'已跳过'};
const byTask=rows=>{
  const map=new Map();
  for(const r of rows){
    if(!map.has(r.work_item_id))map.set(r.work_item_id,[]);
    map.get(r.work_item_id).push(r);
  }
  return map;
};
const midnight=date=>new Date(date+'T00:00:00+08:00');
function bounds({from,to},now){
  const start=midnight(from??dayOf(now)),end=midnight(to??dayOf(now));
  if(!Number.isFinite(+start)||!Number.isFinite(+end)||from&&dayOf(start)!==from||to&&dayOf(end)!==to||start>end)
    throw new Denied(400,'请选择有效的采集日期范围');
  return [start,new Date(+end+86400000)];
}
export async function collectionReport(pool,actor,corpId,query={},now=new Date()){
  const [start,end]=bounds(query,now);
  return transaction(pool,async client=>{
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await requireCurrentRole(client,actor.id,'admin',false);
    const followIds=(await client.query(`SELECT DISTINCT ON (w.id) r.id
      FROM collection_requests r JOIN work_items w ON w.id=r.work_item_id
      JOIN managed_versions v ON v.id=w.managed_version_id JOIN source_projects p ON p.id=v.source_project_id
      JOIN people u ON u.id=r.person_id JOIN identity_mappings i ON i.person_id=u.id AND i.corp_id=p.corp_id
      JOIN executor_identity_mappings e ON e.source_project_id=p.id AND e.executor_source_id=w.executor_source_id AND e.person_id=u.id
      WHERE p.corp_id=$1 AND ($2::text IS NULL OR v.id::text=$2) AND v.lifecycle='enrolled' AND NOT v.resume_pending
        AND r.outcome='escalation_pending' AND r.sent_at IS NOT NULL AND NOT w.source_is_done
        AND r.executor_source_id=w.executor_source_id AND u.active AND e.enabled AND i.enabled AND i.confirmed
        AND EXISTS(SELECT 1 FROM notification_jobs n WHERE n.request_id=r.id AND n.kind='initial' AND n.status='sent')
        AND NOT EXISTS(SELECT 1 FROM current_feedback c JOIN valid_feedback_history h ON h.id=c.history_id
          WHERE c.work_item_id=w.id AND h.submitter_id=r.person_id AND h.submitted_at>=r.started_at)
      ORDER BY w.id,r.started_at DESC,r.id DESC`,[corpId,query.version||null])).rows.map(r=>r.id);
    if(query.follow==='count')return {count:followIds.length};
    if(query.follow==='only'&&!followIds.length)return {followUps:[]};
    const versions=(await client.query(`SELECT v.id,c.error_reason,c.scanned_at FROM managed_versions v
      JOIN source_projects p ON p.id=v.source_project_id LEFT JOIN collection_schedule c ON c.version_id=v.id
      WHERE p.corp_id=$1 AND v.lifecycle='enrolled' AND NOT v.resume_pending AND ($2::text IS NULL OR v.id::text=$2)`,[corpId,query.version||null])).rows;
    if(query.version&&!versions.length)throw new Denied(404,'当前活跃版本不存在');
    const rows=[];
    for(const v of versions){
      const {items,calendar}=await progressFeedbackFromClient(client,actor,{corpId,versionId:v.id,includeSchedule:true},now);
      const rounds=byTask((await client.query(`WITH scope AS (
        SELECT r.*,lead(r.started_at) OVER sequence AS next_at,
          (count(*) FILTER (WHERE r.outcome IS DISTINCT FROM 'cancelled') OVER sequence)::int AS round_no
        FROM collection_requests r JOIN work_items w ON w.id=r.work_item_id WHERE w.managed_version_id=$1
        WINDOW sequence AS (PARTITION BY r.work_item_id ORDER BY r.started_at,r.id))
        SELECT r.*,p.display_name FROM scope r JOIN people p ON p.id=r.person_id
        WHERE r.id=ANY($4::uuid[]) OR NOT $5::boolean AND r.started_at<$3 AND (r.started_at>=$2 OR r.closed_at IS NULL OR r.closed_at>=$2)
        ORDER BY r.started_at DESC,r.id DESC`,[v.id,start,end,followIds,query.follow==='only'])).rows);
      const ids=[...rounds.values()].flat().map(r=>r.id);
      const jobs=(await client.query(`SELECT n.id,n.request_id,n.kind,n.origin,n.status,n.planned_at,n.updated_at,n.safe_to_retry,
        n.message_snapshot->>'workItemNumber' AS code,n.message_snapshot->>'workItemName' AS title,
        n.message_snapshot->>'recipientName' AS recipient,n.message_snapshot->>'requirementName' AS requirement,
        a.detail,a.id AS attempt_id,n.provider_record_id
        FROM notification_jobs n LEFT JOIN LATERAL (SELECT id,detail FROM notification_attempts WHERE job_id=n.id
        ORDER BY attempted_at DESC,id DESC LIMIT 1) a ON true WHERE n.request_id=ANY($1::uuid[]) ORDER BY n.planned_at,n.id`,[ids])).rows;
      const summaries=(await client.query(`SELECT e.id,e.request_ids,e.status,e.created_at,e.reviewed_at,e.review_reason,p.display_name
        FROM collection_escalations e JOIN people p ON p.id=e.person_id WHERE e.request_ids && $1::uuid[] ORDER BY e.created_at`,[ids])).rows;
      const history=byTask((await client.query(`SELECT h.work_item_id,h.submitted_at,h.progress_percent,h.situation,h.note,h.submitter_id,
        h.id=c.history_id AS current FROM valid_feedback_history h JOIN work_items w ON w.id=h.work_item_id
        LEFT JOIN current_feedback c ON c.work_item_id=w.id WHERE w.managed_version_id=$1 ORDER BY h.submitted_at DESC,h.recorded_at DESC`,[v.id])).rows);
      // Match the send guard, including legacy jobs without a collection request.
      const blocked=new Map((await client.query(`SELECT DISTINCT ON (n.work_item_id) n.work_item_id,n.status
        FROM notification_jobs n JOIN work_items w ON w.id=n.work_item_id
        WHERE w.managed_version_id=$1 AND (n.status IN ('sending','accepted','unknown') OR
          (n.origin='manual' OR n.request_id IS NOT NULL) AND n.status='failed' AND NOT n.safe_to_retry)
        ORDER BY n.work_item_id,n.planned_at DESC,n.id DESC`,[v.id])).rows.map(r=>[r.work_item_id,r.status]));
      const decisions=byTask((await client.query(`SELECT after_value->>'workItemId' AS work_item_id,after_value AS data,reason
        FROM audit_events WHERE action='collection.decision' AND after_value->>'versionId'=$1 AND after_value ? 'workItemId'
        AND (after_value ? 'slot' OR after_value ? 'missed') ORDER BY id DESC`,[v.id])).rows);
      const missedByTask=await missedInitials(client,v.id,now);
      const today=midnight(dayOf(now)),plans=new Map();
      function upcoming(schedules){
        const key=JSON.stringify(schedules);
        if(plans.has(key))return plans.get(key);
        const times=[];
        let cursor=new Date(Math.max(+today,+start)-1);
        while(cursor<end){
          const next=nextCollectionAt(cursor,schedules,calendar);
          if(!next||Date.parse(next)>=+end||Date.parse(next)<=+cursor)break;
          cursor=new Date(next);
          times.push(cursor);
          if(times.length>10000)throw new Denied(400,'计划过多，请缩短查询日期范围');
        }
        plans.set(key,times);
        return times;
      }
      for(const item of items){
        const id=item.workItemId,requests=rounds.get(id)??[],valid=history.get(id)??[];
        const base={versionId:v.id,workItemId:id,code:item.workItemNumber,title:item.workItemName,person:item.actualExecutorName,
          version:item.versionName,req:item.requirementName,mode:'自动推送'};
        const feedback=(at,until,person,live)=>{
          const before=valid.find(h=>h.submitted_at<at&&h.submitter_id===person);
          const answer=valid.find(h=>h.submitted_at>=at&&(!until||h.submitted_at<until)&&h.submitter_id===person&&(!live||h.current));
          const describe=h=>h?[h.submitted_at,h.progress_percent+'% · '+h.situation,h.note]:null;
          return {feedback:answer?'本轮已反馈':before?'本轮反馈未更新':'未反馈',answer:describe(answer),history:describe(before)};
        };
        for(const r of requests){
          const follow=followIds.includes(r.id),outside=r.started_at<start||r.started_at>=end;
          if(outside&&!follow||['cancelled','ineligible'].includes(r.outcome))continue;
          const attempts=jobs.filter(j=>j.request_id===r.id);
          const submitted=attempts.filter(j=>j.status!=='cancelled');
          const first=submitted.find(j=>j.kind==='initial'),last=submitted.at(-1);
          if(!first)continue;
          const kind=j=>j===first?'首次推送':j.kind==='reminder'?'自动提醒':j.origin==='manual'?'人工补发':'自动重试';
          const summary=summaries.filter(e=>e.request_ids.includes(r.id));
          const pending=attempts.find(j=>['sending','unknown','accepted'].includes(j.status)||j.status==='failed'&&!j.safe_to_retry);
          const status=j=>j.status==='sending'&&now-j.updated_at>60000?'结果未知':delivery[j.status];
          const answer=feedback(r.started_at,r.next_at,r.person_id,!r.closed_at);
          const reminded=attempts.some(j=>j.kind==='reminder'&&j.status==='sent');
          const reminder=r.outcome==='escalated'?'已升级管理员':r.outcome==='escalation_review'?'汇总待核对':
            r.outcome==='escalation_pending'?follow?'待跟进':'已转交跟进':answer.answer?'无需提醒':pending?'暂停提醒':
            !r.sent_at?'未启动':reminded?'已提醒':r.reminder_skipped||!r.remind_at?'已跳过提醒':'待提醒';
          const logs=attempts.map(j=>[j.planned_at,(j.status==='cancelled'?'提交前取消':kind(j))+' · '+status(j),j.detail]);
          for(const e of summary){
            logs.push([e.created_at,'管理员汇总 · '+e.display_name,delivery[e.status]]);
            if(e.reviewed_at)logs.push([e.reviewed_at,'人工核对',e.review_reason]);
          }
          if(r.outcome==='escalation_pending')logs.push([r.closed_at,'已列入网站待跟进']);
          if(answer.answer)logs.push([answer.answer[0],'已采用有效反馈',answer.answer[1]]);
          const retry=!missedByTask.has(id)&&last.kind==='initial'&&last.status==='failed'&&last.safe_to_retry&&!pending&&!answer.answer&&!r.sent_at&&!r.next_at&&
            item.collectionStatus==='需要采集'&&r.person_id===item.actualExecutorId;
          rows.push({...base,...answer,follow,outside,id:r.id,at:r.started_at,roundNo:r.round_no,time:first.planned_at,
            latestTime:last.planned_at,latestKind:kind(last),person:first.recipient||r.display_name,
            code:first.code||base.code,title:first.title||base.title,req:first.requirement||base.req,
            mode:first.origin==='manual'?'手动推送':'自动推送',delivery:status(last),reminder,reminded,
            retryJobId:retry?last.id:null,logs:logs.sort((a,b)=>a[0]-b[0]),summaryIds:summary.map(e=>e.id),
            review:pending?{id:pending.id,status:pending.status,statusName:status(pending),recordId:pending.provider_record_id,
              attemptId:pending.attempt_id,origin:pending.origin,createdAt:pending.planned_at,detail:pending.detail,kind:pending.kind}:null});
        }

        if(query.follow==='only')continue;
        const slots=new Map();
        function plan(at,reason,projected=false){
          if(!(at>=start&&at<end)||slots.has(+at))return;
          if(at<=now&&requests.some(r=>r.started_at<=at&&(!r.closed_at||r.closed_at>at)||
            r.started_at>=at&&r.started_at-at<=1800000))return;
          if(projected&&at<=now&&(!v.scanned_at||now-at>1800000&&!reason))return;
          if(projected&&at>now){
            const previous=blocked.get(id);
            const blockReason=previous?({
              accepted:'上次通知已受理，尚未确认发送结果',
              sending:'上次通知仍在发送中',unknown:'上次通知结果未知，需先核对',
              failed:'上次通知无法确认未送出，需先核对'
            })[previous]:requests.some(r=>!r.closed_at)?'上一轮采集尚未结束':reason;
            slots.set(+at,{...base,id:id+'_'+Number(at),at,time:null,roundNo:null,latestTime:null,latestKind:null,
              future:true,blockReason,delivery:blockReason?'暂缓发送':'待发送',feedback:'未到采集时间',reminder:'未启动',
              logs:[[at,'预计采集',blockReason||'发送前将重新核对采集资格']],summaryIds:[]});
            return;
          }
          const pending=projected&&!reason;
          const missed=missedByTask.get(id);
          const skippedDecisionId=!pending&&+missed?.slot===+at&&(!missed.person_id||missed.person_id===item.actualExecutorId)&&!blocked.has(id)&&item.collectionStatus==='需要采集'
            ?missed.decision_id:undefined;
          slots.set(+at,{...base,id:id+'_'+Number(at),at,time:null,roundNo:null,latestTime:null,latestKind:null,delivery:pending?'待发送':'已跳过',
            skippedDecisionId,
            reminder:'未启动',...feedback(at,requests.filter(r=>r.started_at>at).at(-1)?.started_at,item.actualExecutorId,true),
            logs:[[at,pending?'预计采集':'未发起问卷',reason||'未找到该时点的发送记录']],summaryIds:[]});
        }
        for(const {data,reason} of decisions.get(id)??[]){
          for(const missed of data.missed??[])plan(new Date(missed),'停机跨过多个采集时点');
          if(data.slot&&!data.missed&&!data.requestId&&data.kind!=='reminder'&&!reason.includes('已有采集轮次')&&!reason.includes('暂时占用'))
            plan(new Date(data.slot),reason);
        }
        if(end>today&&item.reportSchedule?.schedules&&item.collectionStatus!=='待开始'){
          const reason=item.collectionStatus==='需要采集'?null:item.collectionStatusReason;
          for(const at of upcoming(item.reportSchedule.schedules))plan(at,reason,true);
        }
        rows.push(...slots.values());
      }
    }
    rows.sort((a,b)=>b.at-a.at||a.code.localeCompare(b.code));
    return {rows:rows.filter(r=>!r.outside),followUps:rows.filter(r=>r.follow),today:dayOf(now)};
  });
}
