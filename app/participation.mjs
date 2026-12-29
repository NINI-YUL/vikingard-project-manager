import {transaction} from './database.mjs';
import {Denied,requireRole,requireCurrentRole} from './security.mjs';
import {dayOf} from './management-engine.mjs';
import {participation} from './participation-engine.mjs';
import {positions} from './position-catalog.mjs';
import {frozenHistoryProofs} from './history-evidence.mjs';

const calendarOf=days=>Object.fromEntries(days.map(d=>[d.day,d]));

export async function readParticipation(pool,actor,corpId,input,now=new Date()){
  requireRole(actor,'viewer');
  const current=Number(dayOf(now).slice(0,4)),year=input===null?current:Number(input);
  if(!/^\d{4}$/.test(String(input??year))||year<2000||year>current)throw new Denied(400,'统计年份不合法');
  return transaction(pool,async client=>{
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await requireCurrentRole(client,actor.id,'viewer',false);
    const query=async(sql,...args)=>(await client.query(sql,args)).rows;
    const people=await query(`SELECT p.id,p.display_name name,p.position,p.active,i.enabled AS identity_enabled,i.confirmed,
      (p.active AND i.enabled AND i.confirmed AND EXISTS(SELECT FROM executor_identity_mappings e
      JOIN source_projects s ON s.id=e.source_project_id WHERE s.corp_id=i.corp_id AND e.person_id=p.id AND e.enabled)) enabled
      FROM people p JOIN identity_mappings i ON i.person_id=p.id
      WHERE i.corp_id=$1 ORDER BY p.display_name,p.id`,corpId);
    const calendar=calendarOf(await query("SELECT to_char(day,'YYYY-MM-DD') AS day,working,intervals FROM calendar_days"));
    const versions=[];
    const active=await query(`SELECT v.id,v.display_name,b.unique_id_prefix,v.source_project_id project,v.sync_start_at,s.last_success_at,s.last_status,
      c.evidence,c.closed_at FROM managed_versions v JOIN source_projects p ON p.id=v.source_project_id
      LEFT JOIN source_bindings b ON b.source_project_id=p.id
      LEFT JOIN source_sync_states s ON s.managed_version_id=v.id LEFT JOIN version_closures c ON c.managed_version_id=v.id
      WHERE p.corp_id=$1 AND ((v.lifecycle='enrolled' AND NOT v.resume_pending) OR c.outcome='release')
      ORDER BY c.closed_at DESC NULLS FIRST,v.id`,corpId);
    const enabled=new Set(people.filter(p=>p.enabled).map(p=>p.id));
    for(const v of active){
      const {id,project,evidence,closed_at}=v,snapshot=evidence?.snapshot;
      if(closed_at&&!snapshot)continue;
      const start=+new Date(snapshot?.version?.sync_start_at??v.sync_start_at);
      const end=Math.min(+now,+(closed_at??now),evidence?.cutoff?Date.parse(evidence.cutoff):Infinity,
        +new Date(snapshot?.version?.last_success_at??v.last_success_at??0));
      if(!Number.isFinite(start)||!(end>=start))continue;
      const maps=snapshot?.mappings??await query('SELECT * FROM status_mappings WHERE source_project_id=$1',project);
      const status=new Map(maps.filter(m=>m.recovery==='verified').map(m=>[m.status_id,m.semantic]));
      const identity=new Map((await query('SELECT executor_source_id,person_id FROM executor_identity_mappings WHERE source_project_id=$1 AND enabled',project))
        .filter(m=>enabled.has(m.person_id)).map(m=>[m.executor_source_id,m.person_id]));
      const facts=snapshot?.items??await query(`SELECT id,title,visible_key,source_task_id,parent_source_task_id,source_status_id,type_name,category,
        executor_source_id,history_status,function_name,structure_issues,source_presence,manual_deletion,last_synced_at
        FROM work_items WHERE managed_version_id=$1`,id);
      const legacy=closed_at&&evidence.historySchema==null&&snapshot.version?.source_project_id===project;
      const history=snapshot?.historyProofs??(legacy?frozenHistoryProofs(facts,closed_at):[]);
      const proofs=new Map(history.map(h=>[h.work_item_id,h.valid]));
      const items=facts.filter(i=>i.source_presence!=='out_of_scope'&&i.manual_deletion?.state!=='confirmed');
      const byId=new Map(),byTask=new Map();
      for(const i of items){
        i.valid=i.history_status==='visible_read'&&i.source_presence==='current'&&!i.structure_issues?.length&&
          status.has(i.source_status_id)&&(!closed_at||proofs.get(i.id)===true);
        i.events=[];i.supplements=[];i.feedback=[];
        byId.set(i.id,i);byTask.set(i.source_task_id,i);
      }
      const observed=legacy?Object.fromEntries(items.map(i=>[i.source_task_id,i.last_synced_at])):null;
      const events=await query(`SELECT DISTINCT ON (source_task_id,source_activity_id)
        source_task_id,occurred_at at_time,action,raw_source->'content' payload,raw_source->>'creatorId' actor
        FROM source_activities WHERE source_project_id=$1 AND source_task_id=ANY($2::text[])
        AND action IN ('update_executor','update.taskflowstatus') AND fetched_at<=$3 AND occurred_at<=$4
        AND (source_updated_at IS NULL OR source_updated_at<=$4)
        AND ($5::jsonb IS NULL OR GREATEST(occurred_at,source_updated_at)<=($5::jsonb->>source_task_id)::timestamptz)
        ORDER BY source_task_id,source_activity_id,source_updated_at DESC NULLS LAST,fetched_at DESC,revision_hash DESC`,
        project,[...byTask.keys()],closed_at??now,new Date(end),observed);
      for(const e of events)byTask.get(e.source_task_id).events.push({action:e.action,at:e.at_time,actor:e.actor,content:e.payload});
      const feedback=await query(`SELECT h.work_item_id,h.submitter_id,h.submitted_at FROM valid_feedback_history h
        JOIN feedback_revisions r ON r.id=h.revision_id JOIN feedback_records f ON f.latest_revision_id=r.id
        WHERE h.work_item_id=ANY($1::uuid[]) AND h.recorded_at<=$2`,[...byId.keys()],closed_at??now);
      for(const f of feedback)byId.get(f.work_item_id).feedback.push(f);
      const spans=snapshot?snapshot.supplements??[]:await query('SELECT * FROM work_supplements WHERE managed_version_id=$1 AND revoked_at IS NULL',id);
      for(const s of spans)if(!s.revoked_at)byId.get(s.work_item_id)?.supplements.push(s);
      const rules=snapshot?.rules??await query("SELECT * FROM management_rules WHERE scope='system' OR scope_key=$1 OR scope_key=ANY($2::text[])",id,[...byId.keys()]);
      const exemptions=snapshot?.exemptions??await query('SELECT * FROM function_exemptions WHERE requirement_id=ANY($1::uuid[])',[...byId.keys()]);
      const periods=await query('SELECT started_at,ended_at FROM tracking_periods WHERE managed_version_id=$1 AND started_at<=$2 ORDER BY started_at',id,new Date(end));
      const gaps=periods.flatMap((p,i)=>p.ended_at&&+p.ended_at<end?
        [{start:+p.ended_at,end:Math.min(end,+(periods[i+1]?.started_at??end))}]:[]);
      versions.push({id,project,name:snapshot?.version?.display_name??v.display_name,prefix:snapshot?.version?.unique_id_prefix??v.unique_id_prefix,
        identity,status,start,end,items,rules,exemptions,gaps,incomplete:!items.length||(!closed_at&&v.last_status==='failed'),
        calendar:evidence?.calendar?.days?calendarOf(evidence.calendar.days):calendar});
    }
    const result=participation({people,versions,calendar,year,now:+now});
    return {...result,positions,partial:result.partial||versions.length!==active.length};
  });
}
