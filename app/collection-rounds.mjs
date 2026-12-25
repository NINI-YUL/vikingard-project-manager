import {randomUUID} from 'node:crypto';
import {nextCollectionAt,dayOf} from './management-engine.mjs';

export function nextRetry(failures){
  const minutes=[1,5,30][failures.length-1];
  return minutes==null?null:new Date(+failures[0]+minutes*60000);
}
const weekdays = time => Array.from({length:7},(_,i)=>({day:i+1,time}));
export function deadlines(start,calendar) {
  const day=dayOf(start);
  const slot=nextCollectionAt(start,weekdays('17:30'),calendar);
  const remind=dayOf(slot)===day?slot:null;
  const escalate=nextCollectionAt(day+'T23:59:59+08:00',weekdays('09:30'),calendar);
  return {remind,escalate};
}
export async function missedInitials(client,versionId,now,workItemId=null){
  const result=await client.query(`WITH latest AS (
    SELECT DISTINCT ON (after_value->>'workItemId') id::text AS decision_id,after_value AS data,reason,
      (after_value->>'slot')::timestamptz AS slot
    FROM audit_events WHERE action='collection.decision' AND after_value->>'versionId'=$1
      AND ($3::text IS NULL OR after_value->>'workItemId'=$3) AND after_value->>'slot' IS NOT NULL
    ORDER BY after_value->>'workItemId',(after_value->>'slot')::timestamptz DESC,audit_events.id DESC)
    SELECT w.id,decision_id,slot,data->>'personId' AS person_id FROM latest JOIN work_items w ON w.id::text=data->>'workItemId'
    WHERE w.managed_version_id::text=$1 AND reason='超过30分钟，跳过执行者通知'
      AND data->>'kind'='initial' AND data->>'due'=data->>'slot' AND slot+interval '30 minutes'<$2
      AND (NOT data ? 'personId' OR data->>'executor'=w.executor_source_id)
      AND NOT EXISTS (SELECT FROM collection_requests WHERE work_item_id=w.id AND (closed_at IS NULL OR closed_at>=slot))
      AND NOT EXISTS (SELECT FROM notification_jobs WHERE work_item_id=w.id AND planned_at>=slot)
      AND NOT EXISTS (SELECT FROM valid_feedback_history WHERE work_item_id=w.id AND submitted_at>=slot)`,[versionId,now,workItemId]);
  return new Map(result.rows.map(r=>[r.id,r]));
}
export async function recordDecision(client,versionId,reason,data={}) {
  await client.query("INSERT INTO audit_events(action,after_value,reason) VALUES('collection.decision',$1,$2)",[{versionId,...data},reason]);
}
export async function closeRound(client,round,outcome,now,reason) {
  await client.query(`WITH changed AS (
    UPDATE collection_requests SET closed_at=COALESCE(closed_at,$2),outcome=$3
    WHERE id=$1 AND (closed_at IS NULL OR outcome='escalation_pending' AND outcome<>$3)
    RETURNING id,work_item_id,outcome)
    INSERT INTO audit_events(action,after_value,reason)
    SELECT 'collection.decision',jsonb_build_object('versionId',$4::uuid,'requestId',id,'workItemId',work_item_id,'outcome',outcome),$5 FROM changed`,
    [round.id,now,outcome,round.versionId,reason]);
}
export async function openRound(client,target,state,now) {
  const row=(await client.query('SELECT * FROM collection_requests WHERE work_item_id=$1 AND closed_at IS NULL FOR UPDATE',[target.workItemId])).rows[0];
  if(row){
    const changed=row.person_id!==state.receiver.person_id||row.executor_source_id!==state.receiver.executor_source_id;
    const answered=Date.parse(state.item.latestValidFeedback?.submittedAt)>=+row.started_at;
    if(!changed&&!answered)return row;
    await closeRound(client,{...row,versionId:target.versionId},changed?'ineligible':'answered',now,changed?'执行者变更':'已收到有效反馈');
  }
  return (await client.query('INSERT INTO collection_requests(id,work_item_id,person_id,executor_source_id,started_at) VALUES($1,$2,$3,$4,$5) RETURNING *',
    [randomUUID(),target.workItemId,state.receiver.person_id,state.receiver.executor_source_id,now])).rows[0];
}
export async function onResult(client,job) {
  if(!job.request_id)return;
  const round={id:job.request_id,versionId:job.message_snapshot.versionId};
  if(job.status==='sent'&&job.kind==='initial'){
    const days=(await client.query("SELECT to_char(day,'YYYY-MM-DD') AS day,working FROM calendar_days")).rows;
    const {remind,escalate}=deadlines(job.planned_at,Object.fromEntries(days.map(d=>[d.day,d.working])));
    await client.query('UPDATE collection_requests SET sent_at=$2,remind_at=$3,escalate_at=$4 WHERE id=$1 AND sent_at IS NULL AND closed_at IS NULL',[job.request_id,job.planned_at,remind,escalate]);
  }else if(job.status==='cancelled'||job.status==='failed'&&job.safe_to_retry&&job.origin==='manual'){
    const pending=await client.query('SELECT id FROM collection_requests WHERE id=$1 AND sent_at IS NULL',[round.id]);
    if(pending.rowCount)await closeRound(client,round,job.status,job.updated_at,'首发未提交');
  }
}
