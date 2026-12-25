import {randomUUID} from 'node:crypto';
import {transaction} from './database.mjs';
import {requireCurrentRole,Denied} from './security.mjs';
import {recordDecision,closeRound,nextRetry} from './collection-rounds.mjs';

const admins=`SELECT p.id,i.union_id FROM people p JOIN access_grants g ON g.person_id=p.id
 JOIN identity_mappings i ON i.person_id=p.id WHERE i.corp_id=$1 AND i.enabled AND i.confirmed AND p.active AND g.role IN ('owner','admin')`;
async function check(client,corpId,recipient,rows){
  await client.query('SELECT id FROM security_state WHERE id=1 FOR UPDATE');
  if(!(await client.query(admins,[corpId])).rows.some(a=>a.id===recipient.id&&a.union_id===recipient.union_id))return [];
  const valid=(await client.query(`SELECT r.id FROM collection_requests r JOIN work_items w ON w.id=r.work_item_id
    JOIN managed_versions v ON v.id=w.managed_version_id JOIN source_projects p ON p.id=v.source_project_id
    JOIN executor_identity_mappings e ON e.source_project_id=p.id AND e.executor_source_id=w.executor_source_id
    JOIN identity_mappings i ON i.person_id=e.person_id JOIN people u ON u.id=i.person_id
    WHERE r.id=ANY($1::uuid[]) AND (r.closed_at IS NULL OR r.outcome='escalation_pending') AND v.lifecycle='enrolled' AND NOT v.resume_pending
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
      await closeRound(pool,r,'escalation_pending',now,reason);
      if(changed.rowCount)await recordDecision(pool,r.versionId,reason,{requestId:r.id});
    }
    return;
  }
  for(const person of recipients){
    const batches=await transaction(pool,async client=>{
      const checked=await check(client,corpId,person,rows);
      const prior=(await client.query('SELECT * FROM collection_escalations WHERE person_id=$1 AND request_ids && $2::uuid[] ORDER BY created_at DESC',[person.id,checked.map(r=>r.id)])).rows;
      const pending=checked.filter(r=>{
        const attempts=prior.filter(a=>a.request_ids.includes(r.id));
        const due=nextRetry(attempts.map(a=>a.created_at));
        return !attempts.length||attempts.every(a=>a.status==='failed'&&a.safe_to_retry)&&due&&now>=due;
      });
      // Keep the last retry separate so manual review never covers a still-retryable item.
      const final=pending.filter(r=>!nextRetry([now,...prior.filter(a=>a.request_ids.includes(r.id)).map(a=>a.created_at)]));
      const batches=[];
      for(const items of [pending.filter(r=>!final.includes(r)),final]){
        if(!items.length)continue;
        const snapshot=items.map(r=>({number:r.number,title:r.title,versionId:r.versionId}));
        const id=randomUUID();
        await client.query("INSERT INTO collection_escalations(id,person_id,request_ids,snapshot,status,created_at,updated_at) VALUES($1,$2,$3,$4,'sending',$5,$5)",[id,person.id,items.map(r=>r.id),JSON.stringify(snapshot),now]);
        batches.push({pending:items,id,snapshot,exhausted:items===final});
      }
      return batches;
    });
    for(const batch of batches)await transaction(pool,async client=>{
      const valid=await check(client,corpId,person,batch.pending);
      let result={status:'failed',safeToRetry:true};
      if(valid.length===batch.pending.length){
        try{result=await provider.sendSummary({id:batch.id,recipient:person.union_id,items:batch.snapshot});}
        catch{result={status:'unknown'};}
      }
      const status=['sent','failed'].includes(result?.status)?result.status:'unknown';
      await client.query('UPDATE collection_escalations SET status=$2,safe_to_retry=$3,updated_at=$4 WHERE id=$1',[batch.id,status,status==='failed'&&result.safeToRetry===true,now]);
      if(status==='failed'&&result.safeToRetry&&batch.exhausted)
        await client.query('UPDATE collection_escalations SET exhausted=true WHERE id=$1',[batch.id]);
      for(const r of batch.pending)await recordDecision(client,r.versionId,'管理员汇总结果',{requestId:r.id,batchId:batch.id,personId:person.id,status});
    });
  }
  for(const r of rows){
    const delivered=(await pool.query("SELECT DISTINCT person_id FROM collection_escalations WHERE status='sent' AND $1=ANY(request_ids)",[r.id])).rows;
    if(recipients.every(p=>delivered.some(d=>d.person_id===p.id)))await closeRound(pool,r,'escalated',now,'已汇总通知管理员');
    else {
      const attempts=(await pool.query('SELECT * FROM collection_escalations WHERE $1=ANY(request_ids) ORDER BY created_at DESC',[r.id])).rows;
      const retry=recipients.some(p=>{
        const list=attempts.filter(a=>a.person_id===p.id);
        return !list.length||list.every(a=>a.safe_to_retry)&&nextRetry(list.map(a=>a.created_at));
      });
      await closeRound(pool,r,retry?'escalation_pending':'escalation_review',now,
        retry?'管理员汇总等待重试':'管理员汇总未确认成功，转人工核对');
    }
  }
}

export async function reviewEscalations(pool,actor,corpId,input){
  return transaction(pool,async client=>{
    await requireCurrentRole(client,actor.id,'admin');
    const scope=` FROM collection_escalations e JOIN people p ON p.id=e.person_id
      WHERE e.status IN ('unknown','failed') AND (NOT e.safe_to_retry OR e.exhausted) AND e.reviewed_at IS NULL
      AND EXISTS(SELECT 1 FROM collection_requests r JOIN work_items w ON w.id=r.work_item_id
        JOIN managed_versions v ON v.id=w.managed_version_id JOIN source_projects s ON s.id=v.source_project_id
        WHERE r.id=ANY(e.request_ids) AND s.corp_id=$1)`;
    if(input===undefined)return (await client.query('SELECT e.id,e.snapshot,e.created_at,e.status,p.display_name'+scope+' ORDER BY e.created_at DESC',[corpId])).rows;
    const {id,result,executionId,reason,confirmed}=input??{};
    if(!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)||!['sent','failed'].includes(result)||confirmed!==true||
      typeof executionId!=='string'||!/^[\w-]{5,120}$/.test(executionId)||typeof reason!=='string'||!reason.trim()||reason.length>300)
      throw new Denied(400,'请确认执行记录编号、核对依据和投递结果');
    const row=(await client.query('SELECT e.id,e.request_ids'+scope+' AND e.id=$2 FOR UPDATE OF e',[corpId,id])).rows[0];
    if(!row)throw new Denied(409,'汇总记录已处理或不在当前范围');
    if((await client.query('SELECT 1 FROM collection_escalations WHERE execution_id=$1',[executionId])).rowCount)throw new Denied(409,'执行记录已使用');
    await client.query('UPDATE collection_escalations SET status=$2,reviewed_by=$3,execution_id=$4,review_reason=$5,reviewed_at=now(),updated_at=now() WHERE id=$1',[id,result,actor.id,executionId,reason.trim()]);
    await client.query(`UPDATE collection_requests r SET outcome='escalated'
      WHERE id=ANY($2::uuid[]) AND outcome='escalation_review'
      AND NOT EXISTS(SELECT 1 FROM (${admins}) a WHERE NOT EXISTS(
        SELECT 1 FROM collection_escalations e WHERE e.person_id=a.id AND r.id=ANY(e.request_ids) AND e.status='sent'))
      AND EXISTS(SELECT 1 FROM collection_escalations e WHERE r.id=ANY(e.request_ids) AND e.status='sent')`,[corpId,row.request_ids]);
    await client.query("INSERT INTO audit_events(actor_id,action,after_value,reason) VALUES($1,'collection.review',$2,$3)",[actor.id,{id,result,executionId,requests:row.request_ids},reason.trim()]);
    return {id,result};
  });
}
