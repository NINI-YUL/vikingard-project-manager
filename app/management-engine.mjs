import {functions,foundationFunctions,detailFunctions} from './function-catalog.mjs';
export {functions};

export const semantics={not_started:'未开始',developing:'开发中',testing:'测试中',processing:'处理中，但不计时',paused:'暂停',delivered:'交付完成',non_delivery:'非交付终态'};
export const markers=['development_start','development_end','test_start','test_end'];
export const defaults={foundation:[...foundationFunctions],detail:[...detailFunctions],schedules:[{day:2,time:'10:00'},{day:4,time:'10:00'}],concurrency:3};
export function effectiveRules(layers){
  const result=Object.fromEntries(Object.entries(defaults).map(([key,value])=>[key,{value:structuredClone(value),source:'system'}]));
  for(const {scope,values} of layers)for(const [key,value] of Object.entries(values))result[key]={value:structuredClone(value),source:scope};
  return result;
}
export function validateRules(values,scope){
  if(!values||Array.isArray(values)||typeof values!=='object')throw new Error('规则格式不合法');
  for(const [key,value] of Object.entries(values)){
    if(!Object.hasOwn(defaults,key))throw new Error('未知规则项');
    if(['foundation','detail'].includes(key)&&(!Array.isArray(value)||new Set(value).size!==value.length||value.some(f=>!functions.includes(f))))throw new Error('职能范围不合法');
    if(key==='concurrency'&&(scope!=='system'||!Number.isInteger(value)||value<1||value>100))throw new Error('开发关注阈值仅允许在系统默认设置为 1–100 的整数');
    if(key==='schedules'&&(!Array.isArray(value)||value.length<1||value.length>21||value.some(x=>!x||Object.keys(x).some(k=>!['day','time'].includes(k))||!Number.isInteger(x.day)||x.day<1||x.day>7||!/^([01]\d|2[0-3]):[0-5]\d$/.test(x.time))||new Set(value.map(x=>x.day+'/'+x.time)).size!==value.length))throw new Error('采集时间须为不重复的星期与时分');
  }
}
export function validateEffective(rules){if(rules.foundation.value.some(f=>rules.detail.value.includes(f)))throw new Error('同一职能不能同时属于基础流程和细节完整');}
export function validDay(day){return typeof day==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isFinite(Date.parse(day+'T00:00:00Z'))&&new Date(day+'T00:00:00Z').toISOString().slice(0,10)===day&&day>='1900-01-01'&&day<='2200-12-31';}
export function dayOf(value){if(!value||!Number.isFinite(new Date(value).getTime()))return null;return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));}
export function dateRange(start,end){if(!validDay(start)||!validDay(end)||start>end)throw new Error('日期范围不合法');const days=[];for(let d=new Date(start+'T00:00:00Z');d.toISOString().slice(0,10)<=end;d.setUTCDate(d.getUTCDate()+1)){if(days.length>=3660)throw new Error('日期范围超过十年，需分段核对');days.push(d.toISOString().slice(0,10));}return days;}
export const standardWorkIntervals=[{start:'09:00',end:'12:00'},{start:'13:30',end:'18:00'}];
function calendarEntry(day,calendar={}){const entry=calendar[day];if(typeof entry==='boolean')return {working:entry,intervals:entry?standardWorkIntervals:[]};if(entry&&typeof entry==='object')return {working:entry.working,intervals:entry.working===false?[]:Array.isArray(entry.intervals)?entry.intervals:standardWorkIntervals};const n=new Date(day+'T00:00:00Z').getUTCDay();return {working:n!==0&&n!==6,intervals:n!==0&&n!==6?standardWorkIntervals:[]};}
function localTime(day,time){const [hour,minute]=time.split(':').map(Number);const [year,month,date]=day.split('-').map(Number);return new Date(Date.UTC(year,month-1,date,hour-8,minute));}
export function workingDay(day,calendar={}){if(!validDay(day))throw new Error('日期不合法');return calendarEntry(day,calendar).working;}
export function workingDays(start,end,calendar={}){return dateRange(start,end).filter(day=>workingDay(day,calendar)).length;}
export function calendarHours(start,end,calendar={}){if(!start||!end)return 0;const from=new Date(start),to=new Date(end);if(!Number.isFinite(from.getTime())||!Number.isFinite(to.getTime())||to<from)throw new Error('时长范围不合法');let ms=0;for(const day of dateRange(dayOf(from),dayOf(to))){for(const interval of calendarEntry(day,calendar).intervals){const a=Math.max(from.getTime(),localTime(day,interval.start).getTime()),b=Math.min(to.getTime(),localTime(day,interval.end).getTime());if(b>a)ms+=b-a;}}return ms/3600000;}
export function durationDays(hours){if(hours<0)throw new Error('时长不能为负数');if(hours===0)return 0;return Math.ceil((hours/7.5)*10-1e-9)/10;}
export function collectionDue(at,schedules,calendar={}){const day=dayOf(at);if(!day||!workingDay(day,calendar))return false;const n=new Date(day+'T00:00:00Z').getUTCDay()||7;const time=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(at));return schedules.some(s=>s.day===n&&s.time===time);}
export function nextCollectionAt(at,schedules,calendar={}){
  try{
    validateRules({schedules},'system');
    const now=at==null?NaN:new Date(at).getTime(),today=dayOf(at);
    if(!Number.isFinite(now)||!validDay(today)||!calendar||typeof calendar!=='object'||Array.isArray(calendar))return null;
    const weekday=new Date(today+'T00:00:00Z').getUTCDay()||7,candidates=[];
    for(const point of schedules){
      if(point.day<=5){
        const day=new Date(today+'T00:00:00Z');day.setUTCDate(day.getUTCDate()+(point.day-weekday+7)%7);
        if(localTime(day.toISOString().slice(0,10),point.time).getTime()<=now)day.setUTCDate(day.getUTCDate()+7);
        while(validDay(day.toISOString().slice(0,10))){
          const key=day.toISOString().slice(0,10);
          if(workingDay(key,calendar)){candidates.push(localTime(key,point.time).getTime());break;}
          day.setUTCDate(day.getUTCDate()+7);
        }
      }else{
        for(const key of Object.keys(calendar).filter(key=>validDay(key)&&key>=today).sort()){
          if((new Date(key+'T00:00:00Z').getUTCDay()||7)!==point.day||!workingDay(key,calendar))continue;
          const stamp=localTime(key,point.time).getTime();if(stamp>now){candidates.push(stamp);break;}
        }
      }
    }
    return candidates.length?new Date(Math.min(...candidates)).toISOString():null;
  }catch{return null;}
}
export const terminal=semantic=>semantic==='delivered'||semantic==='non_delivery';
export function objectKind(item,bySource){
  const parent=bySource.get(item.parent_source_task_id);
  if(item.type_name==='需求'&&!item.parent_source_task_id)return 'requirement';
  if(item.type_name==='优化需求总单'&&!item.parent_source_task_id)return 'optimization_container';
  if(!item.parent_source_task_id&&['任务','缺陷'].includes(item.type_name))return 'standalone';
  if(item.type_name==='优化需求'&&parent?.type_name==='优化需求总单')return 'optimization';
  if(item.type_name==='子需求'&&parent?.type_name==='需求')return 'professional';
  if(item.type_name==='测试任务'&&parent?.type_name==='需求')return 'test';
  if(item.type_name==='缺陷'&&parent?.type_name==='测试任务')return 'defect';
  if(item.type_name==='任务'){
    if(item.category==='验收总单'&&parent?.type_name==='需求')return 'acceptance';
    // Task trees can be split recursively. Resolve the nearest non-task ancestor.
    let cursor=item.parent_source_task_id,seen=new Set();
    while(cursor&&!seen.has(cursor)){
      seen.add(cursor);
      const ancestor=bySource.get(cursor);
      if(!ancestor)return 'unknown';
      if(ancestor.type_name==='任务'){
        if(ancestor.category==='验收总单')return 'acceptance_task';
        cursor=ancestor.parent_source_task_id;
        continue;
      }
      if(ancestor.type_name==='需求')return 'auxiliary';
      if(ancestor.type_name==='优化需求')return 'optimization_task';
      return 'unknown';
    }
    if (!cursor) return 'standalone';
  }
  return 'unknown';
}
export function stages(root,items,rules,mappings,exemptions=[]){
  const bySource=new Map(items.map(i=>[i.source_task_id,i]));const children=items.filter(i=>{let parent=i.parent_source_task_id;const seen=new Set();while(parent&&!seen.has(parent)){if(parent===root.source_task_id)return true;seen.add(parent);parent=bySource.get(parent)?.parent_source_task_id;}return false;});
  const eligible=i=>i.source_presence==='current'&&objectKind(i,bySource)!=='unknown'&&!i.structure_issues?.length&&Boolean(mappings[i.source_status_id]);
  const professional=children.filter(i=>objectKind(i,bySource)==='professional');
  const unassigned=items.some(i=>i.source_presence==='current'&&i.parent_source_task_id&&!bySource.has(i.parent_source_task_id));
  const professionalInvalidStructure=[...rules.foundation.value,...rules.detail.value].some(f=>!functions.includes(f))||Boolean(root.structure_issues?.length)||(professional.some(i=>i.structure_issues?.length)||children.some(i=>i.type_name==='子需求'&&!functions.includes(i.function_name)));const allTreeInvalidStructure=Boolean(root.structure_issues?.length)||unassigned||children.some(i=>objectKind(i,bySource)==='unknown'||(i.type_name==='子需求'&&!functions.includes(i.function_name)));
  const rootBlocked=root.source_presence!=='current'||!Object.hasOwn(mappings,root.source_status_id)||Boolean(root.structure_issues?.length);
  function selected(names){const selectedTasks=professional.filter(item=>names.includes(item.function_name)),dates=selectedTasks.map(item=>dayOf(item.planned_due_at)),knownDates=dates.filter(Boolean).sort();const plannedCompletion={latestDate:knownDates.at(-1)??null,unknownCount:dates.filter(date=>!date).length};const missing=[],blocked=rootBlocked?[root.source_task_id]:[],incompleteFunctions=[];let unknown=rootBlocked||professionalInvalidStructure,completedCount=0;for(const f of names){const members=professional.filter(i=>i.function_name===f);if(!members.length){if(exemptions.includes(f))completedCount++;else{missing.push(f);incompleteFunctions.push(f);unknown=true;}}else{let functionComplete=true;for(const i of members)if(!eligible(i)||!terminal(mappings[i.source_status_id]?.semantic)){blocked.push(i.source_task_id);functionComplete=false;if(!eligible(i))unknown=true;}if(functionComplete)completedCount++;else incompleteFunctions.push(f);}}
    return {plannedCompletion,calculable:!unknown,complete:root.source_presence==='current'&&Boolean(mappings[root.source_status_id])&&!professionalInvalidStructure&&!missing.length&&!blocked.length,completedCount,totalCount:names.length,incompleteFunctions,missingFunctions:missing,blockedTaskIds:blocked,blockedTaskCount:new Set(blocked).size,structureUnknown:professionalInvalidStructure};}
  const foundation=selected(rules.foundation.value),detail=selected([...rules.foundation.value,...rules.detail.value]);
  const blocked=children.filter(i=>!eligible(i)||!terminal(mappings[i.source_status_id]?.semantic)).map(i=>i.source_task_id);if(rootBlocked)blocked.push(root.source_task_id);
  const completedChildren=children.filter(i=>eligible(i)&&terminal(mappings[i.source_status_id].semantic)).length;
  return {foundation,detail,test:{calculable:!rootBlocked&&!allTreeInvalidStructure&&children.length>0&&children.every(eligible),complete:root.source_presence==='current'&&Boolean(mappings[root.source_status_id])&&!allTreeInvalidStructure&&children.length>0&&!blocked.length,completedCount:completedChildren,totalCount:children.length,blockedTaskIds:blocked,blockedTaskCount:new Set(blocked).size,empty:children.length===0},deliveredCount:children.filter(i=>eligible(i)&&mappings[i.source_status_id].semantic==='delivered').length,nonDeliveryCount:children.filter(i=>eligible(i)&&mappings[i.source_status_id].semantic==='non_delivery').length};
}
export function versionProgress(requirements,optimizations){
  const count=requirements.length;const result={coreRequirementCount:count};
  for(const key of ['foundation','detail','test']){const completed=requirements.filter(r=>r.stages[key].complete).length,unknown=requirements.filter(r=>!r.stages[key].calculable).length;result[key]={completed,unknown,total:count,percent:count>0&&unknown===0?completed/count*100:null};}
  result.optimization={total:optimizations.length,stateComplete:optimizations.filter(o=>o.stateComplete).length,unknown:optimizations.filter(o=>o.stateComplete===null).length,delivered:optimizations.filter(o=>o.delivered).length};return result;
}
export function optimizationSummary(items,mappings){
  const bySource=new Map(items.map(i=>[i.source_task_id,i]));const known=i=>i.source_presence==='current'&&objectKind(i,bySource)!=='unknown'&&!i.structure_issues?.length&&Object.hasOwn(mappings,i.source_status_id);const done=i=>known(i)?terminal(mappings[i.source_status_id].semantic):null;
  return items.filter(i=>objectKind(i,bySource)==='optimization').map(item=>{const children=items.filter(i=>i.parent_source_task_id===item.source_task_id);return {id:item.id,stateComplete:done(item),delivered:known(item)?mappings[item.source_status_id].semantic==='delivered':null,completionGate:children.length>0?children.every(known)?children.every(done):null:done(item)};});
}
export function timing(events,mappings,{syncStartAt,now=new Date(),calendar={}}){
 const rounds={development:[],test:[]};let previousStatus;
 const add=(round,end,includeEnd=true)=>{if(!round.openAt)return;const hours=calendarHours(round.openAt,end,calendar);round.hours+=hours;round.openAt=null;};
 for(const event of events){if(new Date(event.at)<new Date(syncStartAt)||new Date(event.at)>new Date(now))continue;const map=Object.hasOwn(mappings,event.statusId)?mappings[event.statusId]:null;if(previousStatus&&event.fromStatusId&&event.fromStatusId!==previousStatus)for(const list of Object.values(rounds)){const round=list.at(-1);if(round&&!round.end)round.unknown=true;}previousStatus=event.statusId;if(!map){for(const list of Object.values(rounds)){const round=list.at(-1);if(round&&!round.end){round.unknown=true;round.openAt=null;if(round.pauseAt){round.excluded.push({start:round.pauseAt,end:event.at});round.pauseAt=null;}}}continue;}for(const stage of ['development','test']){const list=rounds[stage],prefix=stage==='test'?'test':'development',counts=map.semantic===(stage==='test'?'testing':'developing');let round=list.at(-1);if(map.markers.includes(prefix+'_start')&&(!round||round.end||round.closed)){round={start:event.at,end:null,hours:0,openAt:counts?event.at:null,unknown:false,anchors:[],excluded:[],pauseAt:counts?null:event.at};list.push(round);}if(round&&!round.end&&!round.closed){if(event.id&&!round.anchors?.includes(event.id))(round.anchors??=[]).push(event.id);if(round.pauseAt&&(counts||terminal(map.semantic)||map.markers.includes(prefix+'_end'))){round.excluded.push({start:round.pauseAt,end:event.at});round.pauseAt=null;}if(map.markers.includes(prefix+'_end')){add(round,event.at);round.end=event.at;}else if(terminal(map.semantic)){round.unknown=true;round.openAt=null;round.closed=true;}else if(!counts){add(round,event.at,false);round.pauseAt??=event.at;}else if(!round.openAt)round.openAt=event.at;}else if(map.markers.includes(prefix+'_end')&&!round)list.push({start:null,end:event.at,hours:0,unknown:true,anchors:event.id?[event.id]:[]});}}
 return Object.fromEntries(Object.entries(rounds).map(([stage,list])=>{for(const round of list){if(!round.end&&round.openAt)add(round,now);if(round.pauseAt)(round.excluded??=[]).push({start:round.pauseAt,end:now});}const unknown=!list.length||list.some(r=>r.unknown);const hours=list.reduce((n,r)=>n+r.hours,0);return [stage,{rounds:list.map(r=>({start:r.start,end:r.end,...(r.anchors?.length?{anchors:r.anchors}:{}),...(r.excluded?.length?{excludedIntervals:r.excluded}:{}),hours:r.unknown?null:r.hours,workingDays:r.unknown?null:durationDays(r.hours)})),hours:unknown?null:hours,workingDays:unknown?null:durationDays(hours),unknown,currentWorkingDays:list.length&&!list.at(-1).unknown?durationDays(list.at(-1).hours):null,reopenCount:Math.max(0,list.length-1)}];}));
}
export function concurrency(items,threshold,calendar={}){const byVersion=new Map();for(const item of items){if(!byVersion.has(item.managed_version_id))byVersion.set(item.managed_version_id,new Map());byVersion.get(item.managed_version_id).set(item.source_task_id,item);}const actors=new Map();let excluded=0;
  for(const item of items){if(objectKind(item,byVersion.get(item.managed_version_id))!=='professional'||item.source_presence!=='current')continue;const start=dayOf(item.planned_start_at),end=dayOf(item.planned_due_at);if(!item.executor_source_id||!start||!end||start>end){excluded++;continue;}if(!actors.has(item.executor_source_id))actors.set(item.executor_source_id,new Map());const days=actors.get(item.executor_source_id);for(const day of dateRange(start,end)){if(!workingDay(day,calendar))continue;if(!days.has(day))days.set(day,[]);days.get(day).push(item.id);}}
  const attention=[];for(const [executorSourceId,days] of actors){let peak=null;for(const [day,ids] of days)if(ids.length>=threshold&&(!peak||ids.length>peak.taskIds.length))peak={day,taskIds:ids};if(peak)attention.push({executorSourceId,...peak,count:peak.taskIds.length});}return {threshold,attention,excluded,meaning:'计划区间重叠复核提示，不代表超载、实际工时或绩效'};
}
