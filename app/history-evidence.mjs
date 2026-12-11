// Shared by closure capture and legacy reads; never consult current task facts.
export function frozenHistoryProofs(items,closedAt){
  const closed=new Date(closedAt).getTime();
  return items.map(item=>({work_item_id:item.id,history_status:item.history_status,observed_at:item.last_synced_at,source_status_id:item.source_status_id,source_presence:item.source_presence,valid:item.history_status==='visible_read'&&item.source_presence==='current'&&Number.isFinite(new Date(item.last_synced_at).getTime())&&new Date(item.last_synced_at).getTime()<=closed}));
}
export async function loadFrozenStatusEvents(client,sourceProjectId,items,closedAt){
  if(!items.length)return [];
  // PostgreSQL microseconds are normalized to the millisecond precision stored by Node snapshots.
  // History workers may fetch older events after current facts; allow reads before closure,
  // but reject events/revisions newer than the frozen fact observation.
  return (await client.query(`SELECT a.source_task_id,a.source_activity_id,a.raw_source,a.fetched_at,a.source_updated_at,a.revision_hash FROM source_activities a JOIN jsonb_to_recordset($2::jsonb) AS w(source_task_id text,last_synced_at timestamptz) ON w.source_task_id=a.source_task_id WHERE a.source_project_id=$1 AND a.action='update.taskflowstatus' AND date_trunc('milliseconds',a.fetched_at)<=$3::timestamptz AND date_trunc('milliseconds',a.occurred_at)<=LEAST(w.last_synced_at,$3::timestamptz) AND (a.source_updated_at IS NULL OR date_trunc('milliseconds',a.source_updated_at)<=LEAST(w.last_synced_at,$3::timestamptz)) ORDER BY a.source_updated_at NULLS FIRST,a.fetched_at,a.revision_hash`,[sourceProjectId,JSON.stringify(items.map(i=>({source_task_id:i.source_task_id,last_synced_at:i.last_synced_at??null}))),closedAt])).rows;
}
export async function attachLegacyHistory(client,closures){
  for(const closure of closures){
    if(closure.evidence?.historySchema!=null||!Array.isArray(closure.evidence?.snapshot?.items))continue;
    const snapshot=closure.evidence.snapshot,projectId=snapshot.version?.source_project_id;
    if(!projectId)continue;
    const statusEvents=await loadFrozenStatusEvents(client,projectId,snapshot.items,closure.closed_at);
    closure.legacyHistory={statusEvents,historyProofs:frozenHistoryProofs(snapshot.items,closure.closed_at)};
  }
}
