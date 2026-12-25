import {historyWorkItemDetails} from './history-workitems.mjs';
import {attachLegacyHistory} from './history-evidence.mjs';
import {transaction} from './database.mjs';
import {Denied,requireRole,requireCurrentRole} from './security.mjs';
import {validDay,dayOf,dateRange,workingDays,objectKind,timing,functions,standardWorkIntervals} from './management-engine.mjs';
import {correctTiming} from './actual-time-engine.mjs';

const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const day=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}/.test(value)?(validDay(value.slice(0,10))?dayOf(value):null):dayOf(value);
const terminal=value=>['delivered','non_delivery'].includes(value);
const unknownTiming=()=>({development:{unknown:true,rounds:[],workingDays:null},test:{unknown:true,rounds:[],workingDays:null}});
export function archived(closure){return closure.outcome==='release'&&validDay(day(closure.actual_release_day))&&closure.archive_selected===true;}
function period(start,end,calendar){
  if(!start||!end||start>end)return {start:start??null,end:end??null,natural:null,working:null};
  try{return {start,end,natural:dateRange(start,end).length,working:calendar?workingDays(start,end,calendar):null};}
  catch{return {start,end,natural:null,working:null};}
}
function comparison(plan,actual,calendar){
  if(!plan||!actual)return {onTime:null,lateDays:null};
  return {onTime:actual<=plan,lateDays:actual<=plan?0:period(plan,actual,calendar).working===null?null:workingDays(plan,actual,calendar)-workingDays(plan,plan,calendar)};
}
function eventsFor(snapshot){
  const latest=new Map();
  for(const row of snapshot.statusEvents??[])latest.set(row.source_task_id+':'+row.source_activity_id,row);
  const result=new Map();
  for(const row of latest.values()){
    const a=row.raw_source;if(a?.action!=='update.taskflowstatus')continue;
    let content;try{content=typeof a.content==='string'?JSON.parse(a.content):a.content;}catch{continue;}
    if(typeof content?.tfsId!=='string'||!a.createTime||!day(a.createTime)||!Number.isFinite(Date.parse(a.createTime)))continue;
    const list=result.get(row.source_task_id)??[];
    list.push({id:row.source_activity_id,at:a.createTime,statusId:content.tfsId,fromStatusId:content.oldTfsId});result.set(row.source_task_id,list);
  }
  for(const list of result.values())list.sort((a,b)=>new Date(a.at)-new Date(b.at)||a.id.localeCompare(b.id));
  return result;
}
function envelope(items,calendar){
  if(!items.length||items.some(i=>!i.actualStart||!i.actualEnd))return period(null,null,calendar);
  return period(items.map(i=>day(i.actualStart)).sort()[0],items.map(i=>day(i.actualEnd)).sort().at(-1),calendar);
}
export function historyVersion(closure){
  const evidence=closure.evidence??{},snapshot=closure.legacyHistory?{...evidence.snapshot,...closure.legacyHistory}:evidence.snapshot??{},version=snapshot.version??{};
  const release=day(closure.actual_release_day),cutoff=release+'T23:59:59.999+08:00';
  const frozenCalendar=evidence.calendar;
  // Standard hours must be frozen too: an old record cannot silently inherit future defaults.
  const calendar=Array.isArray(frozenCalendar?.days)&&Array.isArray(frozenCalendar.standardIntervals)&&frozenCalendar.standardIntervals.length===standardWorkIntervals.length&&standardWorkIntervals.every((interval,index)=>frozenCalendar.standardIntervals[index]?.start===interval.start&&frozenCalendar.standardIntervals[index]?.end===interval.end)?Object.fromEntries(frozenCalendar.days.map(d=>[d.day,{working:d.working,intervals:d.intervals}])):null;
  const mappings=Object.fromEntries((snapshot.mappings??[]).map(m=>[m.status_id,{semantic:m.semantic,markers:m.markers??[],recovery:m.recovery}]));
  const sourceItems=(snapshot.items??[]).filter(i=>i.source_presence!=='out_of_scope'&&i.manual_deletion?.state!=='confirmed');
  const bySource=new Map(sourceItems.map(i=>[i.source_task_id,i])),events=eventsFor(snapshot);
  const scopeKnown=Array.isArray(snapshot.items)&&sourceItems.every(i=>objectKind(i,bySource)!=='unknown');
  const corrections=new Map(),planCorrections=new Map();
  for(const row of closure.historyCorrections??[]){if(row.after_value.fields)corrections.set(row.after_value.itemId,row);if(row.after_value.plannedFields)planCorrections.set(row.after_value.itemId,row);}
  const coverage=new Map((snapshot.historyCoverage??[]).map(c=>[c.work_item_id,c]));
  const hasEvents=(evidence.historySchema>=1||Boolean(closure.legacyHistory))&&Array.isArray(snapshot.statusEvents);
  const proofs=new Map((snapshot.historyProofs??[]).map(p=>[p.work_item_id,p]));
  const items=sourceItems.map(raw=>{
    const all=events.get(raw.source_task_id)??[],before=all.filter(e=>new Date(e.at)<=new Date(cutoff));
    const observedBefore=raw.last_synced_at&&new Date(raw.last_synced_at)<=new Date(cutoff);
    const latestEvent=all.at(-1);
    const last=before.at(-1),firstAfter=all.find(e=>new Date(e.at)>new Date(cutoff));
    const statusId=hasEvents?(last?.statusId??firstAfter?.fromStatusId??(observedBefore?raw.source_status_id:null)):null;
    const read=coverage.get(raw.id),covered=read?.status==='completed'&&read.current_status==='completed'&&read.job_status!=='cancelled'&&read.matches===true&&new Date(read.read_started_at)>=new Date(cutoff);
    const proof=proofs.get(raw.id),observation=Date.parse(raw.last_synced_at);
    const proofValid=proof?.valid===true&&proof.history_status==='visible_read'&&proof.source_status_id===raw.source_status_id&&proof.source_presence===raw.source_presence&&proof.observed_at===raw.last_synced_at&&Number.isFinite(observation)&&observation<=new Date(closure.closed_at).getTime();
    const recordedRead=(evidence.historySchema>=2||closure.legacyHistory)?proofValid:covered;
    const chainValid=all.every((e,index)=>!index||!e.fromStatusId||e.fromStatusId===all[index-1].statusId);
    const reliable=recordedRead&&chainValid&&hasEvents&&raw.history_status==='visible_read'&&raw.source_presence==='current'&&Boolean(statusId)&&(!latestEvent||latestEvent.statusId===raw.source_status_id)&&(!last||!firstAfter||!firstAfter.fromStatusId||firstAfter.fromStatusId===last.statusId);
    const semantic=reliable?mappings[statusId]?.semantic??null:null;
    let sourceTiming=unknownTiming(),adjusted={timing:sourceTiming,corrections:[]};
    if(reliable&&calendar){try{
      sourceTiming=timing(before,mappings,{syncStartAt:version.sync_start_at,now:new Date(cutoff),calendar});
      adjusted=correctTiming(sourceTiming,(snapshot.actualCorrections??[]).filter(c=>c.work_item_id===raw.id&&c.active),{calendar,now:new Date(cutoff),supplements:(snapshot.supplements??[]).filter(s=>s.work_item_id===raw.id)});
    }catch{sourceTiming=unknownTiming();adjusted={timing:sourceTiming,corrections:[]};}}
    const kind=objectKind(raw,bySource),stage=kind==='test'?'test':'development',span=adjusted.timing[stage];
    const rounds=span?.rounds??[],validRounds=rounds.length>0&&!span.unknown&&!adjusted.corrections.some(c=>c.pending||c.conflicts?.length)&&rounds.every(r=>r.start&&r.end&&!r.unknown&&day(r.end)<=release&&new Date(r.start)<=new Date(r.end));
    const correctionsSafe=!adjusted.corrections.some(c=>c.pending||c.conflicts?.length);
    let actualStart=rounds.length&&correctionsSafe&&!span.unknown&&rounds.every(r=>r.start&&!r.unknown&&day(r.start)<=release)?rounds[0].start:null;
    const endOverride=(snapshot.actualCorrections??[]).some(c=>c.work_item_id===raw.id&&c.active&&c.stage===stage&&c.fields?.end);
    const correctedEnd=correctionsSafe&&calendar&&rounds.at(-1)?.end&&day(rounds.at(-1).end)<=release?rounds.at(-1).end:null;
    const completed=terminal(mappings[last?.statusId]?.semantic)?last.at:(raw.source_completed_at&&day(raw.source_completed_at)<=release&&observedBefore?raw.source_completed_at:null);
    let actualEnd=reliable&&terminal(semantic)?(endOverride?correctedEnd:validRounds?rounds.at(-1).end:completed):null;
    let completionAt=reliable&&terminal(semantic)?(endOverride?correctedEnd:completed):null;
    const manual=corrections.get(raw.id),fields=manual?.after_value.fields;
    if(fields){
      if(fields.start.mode!=='inherit')actualStart=fields.start.mode==='date'?fields.start.value:null;
      if(fields.end.mode!=='inherit'){actualEnd=fields.end.mode==='date'?fields.end.value:null;completionAt=terminal(semantic)?actualEnd:null;}
    }
    const planCorrection=planCorrections.get(raw.id),plannedFields=planCorrection?.after_value.plannedFields;
    const plannedValue=(key,source)=>!plannedFields||plannedFields[key].mode==='inherit'?source??null:plannedFields[key].mode==='date'?plannedFields[key].value:null;
    const plannedStartAt=plannedValue('start',raw.planned_start_at),plannedDueAt=plannedValue('end',raw.planned_due_at);
    const ownPeriod=period(day(actualStart),day(actualEnd),calendar);
    return {id:raw.id,sourceTaskId:raw.source_task_id,parentSourceTaskId:raw.parent_source_task_id,key:raw.visible_key,title:raw.title,typeName:raw.type_name,kind,structureIssues:raw.structure_issues??[],functionName:raw.function_name,functionResolution:raw.function_resolution,rawStatus:semantic?(snapshot.statusNames?.[statusId]??raw.raw_status??'未知'):'上线截点状态未知',closureStatus:raw.raw_status??'未知',stateObservedAt:raw.last_synced_at??null,statusEvidence:reliable?(closure.legacyHistory?'结束前留存事件与冻结快照匹配':'结束时冻结事件与快照匹配'):'历史状态证据不足',semantic,plannedStartAt,plannedDueAt,closurePlannedStartAt:raw.planned_start_at,closurePlannedDueAt:raw.planned_due_at,baselineEvidence:plannedFields?.end.mode&&plannedFields.end.mode!=='inherit'?'人工核实的历史计划（保留结束时原计划）':'结束时冻结的 TB 工单最终计划',planCorrection:planCorrection?{reason:planCorrection.reason,evidence:planCorrection.after_value.evidence,at:planCorrection.occurred_at,actorId:planCorrection.actor_id,fields:plannedFields}:null,historyCorrection:manual?{reason:manual.reason,evidence:manual.after_value.evidence,at:manual.occurred_at,actorId:manual.actor_id,fields}:null,actualStart,actualEnd,completionAt,period:ownPeriod,comparison:comparison(day(plannedDueAt),day(actualEnd),calendar),timing:adjusted.timing,sourceTiming,timingCorrections:adjusted.corrections,issues:reliable?[]:[!hasEvents?'未找到结束前可用状态历史':!recordedRead?'结束时历史读取标记缺失或与快照不匹配':!chainValid?'状态事件前后不连续':!statusId?'无法确定日期截点内状态':'状态事件与结束快照不一致'],planWorkingDays:period(day(plannedStartAt),day(plannedDueAt),calendar).working,sourcePresence:raw.source_presence};
  });
  const itemBySource=new Map(items.map(i=>[i.sourceTaskId,i]));
  const requirements=items.filter(i=>i.kind==='requirement').map(root=>{
    const descendants=items.filter(i=>{let parent=i.parentSourceTaskId;const seen=new Set();while(parent&&!seen.has(parent)){if(parent===root.sourceTaskId)return true;seen.add(parent);parent=itemBySource.get(parent)?.parentSourceTaskId;}return false;});
    const delivered=root.semantic==='delivered'&&!root.structureIssues.length&&descendants.every(i=>i.kind!=='unknown'&&!i.structureIssues.length&&terminal(i.semantic));
    const completed=!root.semantic||root.structureIssues.length||descendants.some(i=>!i.semantic||i.kind==='unknown'||i.structureIssues.length)?null:delivered;
    const completeDates=[root,...descendants].map(i=>i.completionAt);
    const actualEnd=delivered&&completeDates.every(Boolean)?completeDates.sort((a,b)=>new Date(a)-new Date(b)).at(-1):null;
    const professional=descendants.filter(i=>i.kind==='professional');
    const planItems=descendants.filter(i=>i.kind==='professional'||i.parentSourceTaskId===root.sourceTaskId&&['test','acceptance'].includes(i.kind));
    const planDays=planItems.map(i=>day(i.plannedDueAt));
    const fallbackPlan=!root.plannedDueAt&&professional.length>0&&planDays.every(Boolean)?planDays.sort().at(-1):null;
    const plannedDueAt=root.plannedDueAt??fallbackPlan;
    const baselineEvidence=root.plannedDueAt?root.baselineEvidence:fallbackPlan?'由开发、测试及验收计划汇总（冻结计划及有据修正中的最晚计划完成时间）':'需求总单及开发、测试、验收计划依据不完整';
    const development=professional.filter(i=>i.functionResolution==='confirmed'&&functions.includes(i.functionName));
    const test=descendants.filter(i=>i.kind==='test'),acceptance=descendants.filter(i=>i.kind==='acceptance');
    const cycleStart=professional.length&&professional.every(i=>day(i.actualStart))?professional.map(i=>day(i.actualStart)).sort()[0]:null;
    const cycle=period(cycleStart,day(actualEnd),calendar);
    const missingStart=list=>list.filter(i=>!i.actualStart).map(i=>({id:i.id,key:i.key,title:i.title}));
    const missingEnd=list=>list.filter(i=>!i.actualEnd).map(i=>({id:i.id,key:i.key,title:i.title}));
    const unavailable={plan:plannedDueAt?null:'需求总单未保存计划截止时间，且核心专业子单、直属测试任务或验收总单计划不完整，或没有核心专业子单；不借用版本计划',status:[root,...descendants].filter(i=>!i.semantic).map(i=>({id:i.id,title:i.title,issues:i.issues})),cycleStart:missingStart(professional),developmentStart:missingStart(development),developmentEnd:missingEnd(development),testStart:missingStart(test),testEnd:missingEnd(test)};
    return {...root,workItemDetails:historyWorkItemDetails(snapshot,root.sourceTaskId),plannedDueAt,baselineEvidence,completed,items:descendants,actualEnd,unavailable,period:cycle,development:professional.length===development.length?envelope(development,calendar):period(null,null,calendar),test:envelope(test,calendar),acceptance:envelope(acceptance,calendar),terminalCount:descendants.filter(i=>terminal(i.semantic)).length,totalCount:descendants.length,comparison:comparison(day(plannedDueAt),day(actualEnd),calendar)};
  });
  const plan=version.source_metadata??{};
  return {id:closure.managed_version_id,name:version.display_name??'版本名称未知',projectName:version.project_name??'来源项目未知',sourceVersionId:version.source_version_id??null,sourceProjectId:version.teambition_project_id??null,uniqueIdPrefix:version.unique_id_prefix??null,outcome:closure.outcome,archived:closure.archive_selected,release,cutoff,closedAt:closure.closed_at,snapshotAt:version.last_success_at??null,planStart:day(plan.startDate),actualStart:day(plan.startDate),planRelease:day(plan.dueDate),period:period(day(plan.startDate),release,calendar),scopeKnown,comparison:comparison(day(plan.dueDate),release,calendar),requirements,items,calendar,hasEvents,historySource:closure.legacyHistory?'结束前本地留存事件（兼容读取）':'结束时冻结事件',evidence:{changes:snapshot.lifecycleChanges??[],correctionHistory:[...(snapshot.correctionHistory??[]),...(closure.historyCorrections??[])],historyCoverage:snapshot.historyCoverage??[],reason:evidence.reason??'未知',calendar:frozenCalendar??null,mappings:snapshot.mappings??[],rules:snapshot.rules??[],exemptions:snapshot.exemptions??[],corrections:snapshot.actualCorrections??[],legacy:evidence.legacy??[],risks:evidence.risks??[],anomalies:evidence.anomalies??[],critical:evidence.critical??[]},notice:'上线日期按北京时间当日结束划分，仅为日期级截点，不代表真实上线时分；同一天内无法区分上线前后顺序。状态以结束时保存的最近观察为依据；观察时间早于日终时，不保证其后至日终没有变化。'};
}
const median=values=>{const sorted=values.filter(v=>v!==null).sort((a,b)=>a-b),n=sorted.length;return n?(sorted[Math.floor((n-1)/2)]+sorted[Math.floor(n/2)])/2:null;};
export function historyOverview(closures,{year='',sort='release-desc'}={}){
  const all=closures.filter(archived).map(historyVersion),versions=all.filter(v=>!year||v.release.startsWith(year+'-'));
  versions.sort((a,b)=>(sort==='release-asc'?1:-1)*(a.release.localeCompare(b.release)||a.name.localeCompare(b.name,'zh-CN')));
  const requirements=versions.filter(v=>v.scopeKnown).flatMap(v=>v.requirements),comparable=requirements.filter(r=>r.comparison.onTime!==null),releaseKnown=versions.filter(v=>v.comparison.onTime!==null);
  return {years:[...new Set(all.map(v=>v.release.slice(0,4)))].sort().reverse(),total:all.length,versions:versions.map(({items,calendar,evidence,...v})=>({...v,requirements:v.requirements.map(({items,timing,sourceTiming,...r})=>r)})),metrics:{archived:versions.length,period:{working:median(versions.map(v=>v.period.working)),natural:median(versions.map(v=>v.period.natural)),valid:versions.filter(v=>v.period.working!==null).length,naturalValid:versions.filter(v=>v.period.natural!==null).length,unknown:versions.filter(v=>v.period.working===null).length},release:{onTime:releaseKnown.filter(v=>v.comparison.onTime).length,valid:releaseKnown.length,unknown:versions.length-releaseKnown.length},requirements:{scopeUnknown:versions.filter(v=>!v.scopeKnown).length,onTime:comparable.filter(r=>r.comparison.onTime).length,valid:comparable.length,unknown:requirements.length-comparable.length,total:requirements.length,percent:comparable.length?comparable.filter(r=>r.comparison.onTime).length/comparable.length*100:null}}};
}
export async function readHistory(pool,actor,{corpId,versionId=null,requirementId=null,year='',sort='release-desc'}={}){
  requireRole(actor,'viewer');
  if((versionId&&!uuid(versionId))||(requirementId&&!uuid(requirementId))||(year&&!/^\d{4}$/.test(year))||!['release-desc','release-asc'].includes(sort))throw new Denied(400,'历史查询参数不合法');
  return transaction(pool,async client=>{
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await requireCurrentRole(client,actor.id,'viewer',false);
    const closures=(await client.query(`SELECT c.*,to_char(c.actual_release_day,'YYYY-MM-DD') AS actual_release_day FROM version_closures c JOIN managed_versions v ON v.id=c.managed_version_id JOIN source_projects p ON p.id=v.source_project_id WHERE p.corp_id=$1 AND c.outcome='release' AND c.actual_release_day IS NOT NULL AND c.archive_selected=true`,[corpId])).rows;
    await attachLegacyHistory(client,closures);
    await attachHistoryCorrections(client,closures);
    if(!versionId)return historyOverview(closures,{year,sort});
    const closure=closures.find(c=>c.managed_version_id===versionId);if(!closure)throw new Denied(404,'历史版本不存在、未留档或无权查看');
    const version=historyVersion(closure);if(!requirementId)return version;
    const requirement=version.requirements.find(r=>r.id===requirementId);if(!requirement)throw new Denied(404,'历史核心需求不存在或不属于该版本');
    return {version:{...version,items:undefined,requirements:undefined},requirement};
  });
}

// Only explicit administrator corrections supplement a closure; live task facts never do.
export async function attachHistoryCorrections(client,closures){
  if(!closures.length)return;
  const rows=(await client.query("SELECT id::text,actor_id,after_value,reason,occurred_at FROM audit_events WHERE action IN ('history.actual_time.corrected','history.time.corrected') AND after_value->>'versionId'=ANY($1::text[]) ORDER BY occurred_at,id",[closures.map(c=>c.managed_version_id)])).rows;
  for(const closure of closures)closure.historyCorrections=rows.filter(r=>r.after_value.versionId===closure.managed_version_id);
}
