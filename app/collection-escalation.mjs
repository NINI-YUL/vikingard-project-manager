import {randomUUID} from 'node:crypto';
import {transaction} from './database.mjs';
import {recordDecision,closeRound} from './collection-rounds.mjs';

const admins=`SELECT p.id,i.union_id FROM people p JOIN access_grants g ON g.person_id=p.id
 JOIN identity_mappings i ON i.person_id=p.id WHERE i.corp_id=$1 AND i.enabled AND i.confirmed AND p.active AND g.role IN ('owner','admin')`;
async function check(client,corpId,recipient,rows){
  await client.query('SELECT id FROM security_state WHERE id=1 FOR UPDATE');
  if(!(await client.query(admins,[corpId])).rows.some(a=>a.id===recipient.id&&a.union_id===recipient.union_id))return [];
  const valid=(await client.query(`SELECT r.id FROM collection_requests r JOIN work_items w ON w.id=r.work_item_id
    JOIN managed_versions v ON v.id=w.managed_version_id JOIN source_projects p ON p.id=v.source_project_id
    JOIN executor_identity_mappings e ON e.source_project_id=p.id AND e.executor_source_id=w.executor_source_id
    JOIN identity_mappings i ON i.person_id=e.person_id JOIN people u ON u.id=i.person_id
    WHERE r.id=ANY($1::uuid[]) AND r.closed_at IS NULL AND v.lifecycle='enrolled' AND NOT v.resume_pending
    AND p.corp_id=$2 AND i.corp_id=$2 AND e.enabled AND i.enabled AND i.confirmed AND u.active AND e.person_id=r.person_id
    AND w.executor_source_id=r.executor_source_id AND NOT w.source_is_done
    AND NOT EXISTS(SELECT 1 FROM current_feedback c JOIN valid_feedback_history h ON h.id=c.history_id WHERE c.work_item_id=w.id AND h.submitted_at>=r.started_at)
    AND NOT EXISTS(SELECT 1 FROM notification_jobs n WHERE n.request_id=r.id AND n.status IN ('sending','accepted','unknown'))
    FOR UPDATE OF r`,[rows.map(r=>r.id),corpId])).rows;
  return rows.filter(r=>valid.some(v=>v.id===r.id));
}
export async function escalate(pool,{corpId,provider},rows,now){
  const recipients=(await pool.query(admins,[corpId])).rows;
  if(!recipients.length||!provider.sendSummary){
    for(const r of rows){
      const reason=recipients.length?'管理员汇总渠道未启用':'缺少有效管理员身份';
      const changed=await pool.query('UPDATE collection_schedule SET error_reason=$2 WHERE version_id=$1 AND error_reason IS DISTINCT FROM $2',[r.versionId,reason]);
      if(changed.rowCount)await recordDecision(pool,r.versionId,reason,{requestId:r.id});
    }
    return;
  }
  for(const person of recipients){
    const batch=await transaction(pool,async client=>{
      const checked=await check(client,corpId,person,rows);
      const prior=(await client.query('SELECT * FROM collection_escalations WHERE person_id=$1 AND request_ids && $2::uuid[] ORDER BY created_at DESC',[person.id,checked.map(r=>r.id)])).rows;
      const pending=checked.filter(r=>{
        const attempts=prior.filter(a=>a.request_ids.includes(r.id));
        return !attempts.length||attempts.every(a=>a.status==='failed'&&a.safe_to_retry)&&now-attempts[0].created_at>=[1,5,30][attempts.length-1]*60000;
      });
      if(!pending.length)return;
      const snapshot=pending.map(r=>({number:r.number,title:r.title,versionId:r.versionId}));
      const id=randomUUID();
      await client.query("INSERT INTO collection_escalations(id,person_id,request_ids,snapshot,status,created_at,updated_at) VALUES($1,$2,$3,$4,'sending',$5,$5)",[id,person.id,pending.map(r=>r.id),JSON.stringify(snapshot),now]);
      return {pending,id,snapshot};
    });
    if(!batch)continue;
    await transaction(pool,async client=>{
      const valid=await check(client,corpId,person,batch.pending);
      let result={status:'failed',safeToRetry:true};
      if(valid.length===batch.pending.length){
        try{result=await provider.sendSummary({id:batch.id,recipient:person.union_id,items:batch.snapshot});}
        catch{result={status:'unknown'};}
      }
      const status=['sent','failed'].includes(result?.status)?result.status:'unknown';
      await client.query('UPDATE collection_escalations SET status=$2,safe_to_retry=$3,updated_at=$4 WHERE id=$1',[batch.id,status,status==='failed'&&result.safeToRetry===true,now]);
      for(const r of batch.pending)await recordDecision(client,r.versionId,'管理员汇总结果',{requestId:r.id,batchId:batch.id,personId:person.id,status});
    });
  }
  for(const r of rows){
    const delivered=(await pool.query("SELECT DISTINCT person_id FROM collection_escalations WHERE status='sent' AND $1=ANY(request_ids)",[r.id])).rows;
    if(recipients.every(p=>delivered.some(d=>d.person_id===p.id)))await closeRound(pool,r,'escalated',now,'已汇总通知管理员');
    else await pool.query("UPDATE collection_schedule SET error_reason='管理员汇总未确认成功，请核对结果' WHERE version_id=$1",[r.versionId]);
  }
}
