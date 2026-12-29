import {calendarHours,workingDay,terminal,objectKind,effectiveRules} from './management-engine.mjs';

const dayMs=86400000;
const day=ms=>new Date(ms+8*3600000).toISOString().slice(0,10);
const midnight=date=>Date.parse(date+'T00:00:00+08:00');
const time=value=>value?new Date(value).getTime():NaN;
const rank={idle:0,tuning:1,unknown:2,development:3};
const productive=new Set(['developing','processing','testing','delivered']);
const invalid=()=>({unknown:true,turns:[],states:[],spans:[]});

// Events are projected from the same source revision. Never bridge a broken handoff.
export function replay(item,{start,end,calendar,identity,status}){
  if(!item.valid||!(start<=end))return invalid();
  const moves=[],states=[];
  for(const e of item.events){
    const at=time(e.at);
    if(!Number.isFinite(at))return invalid();
    if(at>end)continue;
    let c=e.content;
    try{if(typeof c==='string')c=JSON.parse(c);}catch{return invalid();}
    if(e.action==='update_executor'){
      if(!c||!Object.hasOwn(c,'_executorId')||!Object.hasOwn(c,'_oldExecutorId'))return invalid();
      if(c._executorId!==c._oldExecutorId)moves.push({at,from:c._oldExecutorId||null,to:c._executorId||null});
    }else if(e.action==='update.taskflowstatus'){
      if(!c?.tfsId)return invalid();
      states.push({at,from:c.oldTfsId,to:c.tfsId,actor:e.actor,type:status.get(c.tfsId)});
    }
  }
  for(const list of [moves,states]){
    list.sort((a,b)=>a.at-b.at);
    if(list.some((e,i)=>i&&(e.at===list[i-1].at||e.from!==list[i-1].to)))return invalid();
  }
  if((moves.length&&moves.at(-1).to!==(item.executor_source_id||null))||
     (states.length&&states.at(-1).to!==item.source_status_id))return invalid();
  const initial=states.length?states[0].from:item.source_status_id;
  const initialOwner=moves.length?moves[0].from:item.executor_source_id;
  const turns=[],spans=[];
  const lastReopen=states.findLast(e=>status.get(e.from)==='delivered'&&e.type&&!terminal(e.type));
  let owner=initialOwner,since=start,knownStart=false;
  for(const move of [...moves,{at:end,to:null,open:true}]){
    const until=move.at;
    const person=identity.get(owner);
    if(person&&until>=since){
      const actions=states.filter(e=>e.at>=since&&e.at<=until&&e.actor===owner&&productive.has(e.type));
      const proofs=actions.map(e=>e.at);
      for(const f of item.feedback??[]){
        const at=time(f.submitted_at);
        if(f.submitter_id===person&&at>=since&&at<=(move.open?until:until-1))proofs.push(at);
      }
      for(const s of item.supplements??[]){
        const a=Math.max(since,time(s.starts_at)),b=Math.min(until,time(s.ends_at));
        if(b>a){spans.push({person,a,b});proofs.push(a);}
      }
      const changes=states.filter(e=>e.at>=since&&e.at<=until);
      const last=changes.at(-1);
      const finished=last?.type==='delivered'&&last.at>=Math.max(...proofs);
      const exit=finished?(last.at<lastReopen?.at?null:last.at):move.open?null:until;
      const reason=proofs.length?'valid':move.open||!knownStart?'pending':
        calendarHours(new Date(since),new Date(until),calendar)<=5/60?'suspect':'pending';
      // Reassignment alone on a delivered item does not start a new turn.
      const prior=states.findLast(e=>e.at<=since);
      const alreadyDone=(prior?prior.type:status.get(initial))==='delivered';
      if(!alreadyDone||proofs.length||changes.some(e=>e.type&&!terminal(e.type))){
        turns.push({person,since,until,first:proofs.length?Math.min(...proofs):null,exit,reason,open:!!move.open});
      }
    }
    since=Math.max(start,until);
    knownStart=until>=start;
    owner=move.to;
  }
  const last=states.at(-1);
  let completed=null;
  if(last?.type==='delivered'&&last.at>=start){
    const candidates=turns.filter(t=>t.reason==='valid'&&t.first<=last.at&&last.at>=t.since&&last.at<=t.until);
    const final=candidates.length===1?candidates[0]:candidates.find(t=>t.person===identity.get(last.actor));
    if(final)completed={person:final.person,at:last.at};
  }
  return {turns,spans,states,initial:status.get(initial),completed};
}

function ticketType(item){
  if(item.type_name==='缺陷')return '缺陷';
  if(['acceptance','acceptance_task'].includes(item.kind))return '验收优化';
  if(['professional','test','auxiliary'].includes(item.kind))return '核心需求';
  return '迭代';
}

function phase(members,missing){
  const core=members.filter(i=>i.core);
  if(core.some(i=>['developing','processing'].includes(i.state)))return 'development';
  if(!core.length||missing||members.some(i=>!i.state))return 'unknown';
  if(!core.every(i=>terminal(i.state)))return 'idle';
  const checks=members.filter(i=>['test','defect','acceptance','acceptance_task'].includes(i.kind));
  if(!checks.some(i=>i.kind==='test'))return 'unknown';
  return checks.some(i=>!terminal(i.state))?'tuning':'idle';
}

function mark(row,a,b,stage){
  if(b<a)return;
  for(let n=midnight(day(a));n<=b;n+=dayMs){
    const key=day(n);
    if(rank[stage]>rank[row.days.get(key)??'idle'])row.days.set(key,stage);
  }
}

function projectRequirement(group,rows,version){
  const {root,members}=group;
  const rules=effectiveRules(['system','version','requirement'].flatMap(scope=>
    version.rules.filter(r=>r.scope===scope&&r.scope_key===({system:'system',version:version.id,requirement:root.id})[scope])));
  const required=[...rules.foundation.value,...rules.detail.value];
  const links=new Map(),events=[];
  for(const item of members){
    item.core=item.kind==='professional'&&required.includes(item.function_name);
    item.state=item.history.initial;
    for(const e of item.history.states)events.push({...e,item});
    for(const t of item.history.turns){
      if(t.reason==='valid')links.set(t.person,Math.min(links.get(t.person)??Infinity,t.first));
    }
  }
  const missing=required.some(f=>!members.some(i=>i.core&&i.function_name===f)&&
    !version.exemptions.some(e=>e.requirement_id===root.id&&e.function_name===f&&!e.applicable));
  let cursor=version.start;
  function paint(stop){
    if(stop<cursor)return;
    const stage=phase(members,missing);
    if(stage==='idle')return;
    for(const [person,first] of links)mark(rows.get(person),Math.max(cursor,first),stop,stage);
  }
  for(const event of events.sort((a,b)=>a.at-b.at)){
    paint(event.at-1);
    event.item.state=event.type;
    cursor=Math.max(cursor,event.at);
  }
  paint(version.end);
}

function totalOutside(spans,month){
  const a=midnight(month+'-01'),b=new Date(a+8*3600000);
  b.setUTCMonth(b.getUTCMonth()+1);
  const end=+b-8*3600000;
  let cursor=a,ms=0;
  for(const s of spans.sort((x,y)=>x.a-y.a)){
    ms+=Math.max(0,Math.min(end,s.b)-Math.max(cursor,s.a));
    cursor=Math.max(cursor,s.b);
  }
  return ms/3600000;
}

function totals(dates,stages){
  const counts={development:0,tuning:0,idle:0,unknown:0};
  let working=0,elapsed=0;
  for(const d of dates){
    if(!d.working)continue;
    working++;
    if(stages[d.index]==='future')continue;
    elapsed++;
    counts[stages[d.index]]++;
  }
  return {working,elapsed,...counts};
}

export function participation({people,versions,calendar,year,now}){
  const today=day(now),start=midnight(year+'-01-01'),end=midnight((year+1)+'-01-01');
  const dates=[];
  for(let n=start;n<end;n+=dayMs){
    const date=day(n),working=workingDay(date,calendar);
    dates.push({date,working,index:dates.length,special:working&&!workingDay(date,{})});
  }
  const months=Array.from({length:12},(_,i)=>dates.filter(d=>Number(d.date.slice(5,7))===i+1));
  const cutoff=versions.length?Math.max(...versions.map(v=>v.end)):null;
  const firstYear=Math.min(Number(today.slice(0,4)),...versions.map(v=>Number(day(v.start).slice(0,4))));
  const years=Array.from({length:Number(today.slice(0,4))-firstYear+1},(_,i)=>Number(today.slice(0,4))-i);
  const rows=new Map(people.map(p=>[p.id,{...p,days:new Map(),unresolved:new Set(),spans:[],counts:new Map(),finished:new Map(),suspect:0,pending:0}]));
  const seen=new Set();
  for(const v of versions){
    const items=new Map(v.items.map(i=>[i.source_task_id,i])),groups=new Map();
    let incomplete=v.incomplete;
    for(const i of items.values()){
      i.kind=objectKind(i,items);
      if(i.kind==='requirement')groups.set(i.source_task_id,{root:i,members:[]});
    }
    for(const item of items.values()){
      if(['requirement','optimization_container'].includes(item.kind))continue;
      const key=v.project+':'+item.source_task_id;
      const duplicate=seen.has(key);
      seen.add(key);
      const h=item.history=replay(item,v);
      if(h.unknown||item.kind==='unknown'||duplicate){
        incomplete=true;
        continue;
      }
      let root=item;
      const path=new Set();
      while(root?.parent_source_task_id&&!path.has(root)){
        path.add(root);root=items.get(root.parent_source_task_id);
      }
      const group=groups.get(root?.source_task_id);
      group?.members.push(item);
      for(const span of h.spans)rows.get(span.person).spans.push(span);
      for(const t of h.turns){
        const row=rows.get(t.person);
        if(t.reason!=='valid'){
          row[t.reason]++;
          if(group)mark(row,t.since,t.until,'unknown');
          if(!t.open)row.unresolved.add(day(t.until));
          if(!t.open)continue;
        }
        if(t.exit===null)row.counts.delete(key);
        else row.counts.set(key,day(t.exit));
      }
      if(h.completed)rows.get(h.completed.person).finished.set(key,{
        date:day(h.completed.at),ticket:{
          versionId:v.id,version:v.name,key:item.visible_key,prefix:v.prefix,
          title:item.title,type:ticketType(item),sourceId:item.source_task_id
        }
      });
    }
    for(const g of groups.values())projectRequirement(g,rows,v);
    const gaps=new Set();
    for(const gap of v.gaps??[]){
      for(let n=midnight(day(gap.start));n<gap.end;n+=dayMs)gaps.add(day(n));
    }
    for(const row of rows.values()){
      const mapped=[...v.identity.values()].includes(row.id);
      const stage=!mapped||incomplete?'unknown':'idle';
      for(let n=midnight(day(v.start));n<=v.end;n+=dayMs){
        const d=day(n),existing=row.days.get(d);
        if(gaps.has(d)){
          row.days.set(d,'unknown');
          row.unresolved.add(d);
          continue;
        }
        if(!existing||rank[stage]>rank[existing])row.days.set(d,stage);
        if(incomplete)row.unresolved.add(d);
      }
    }
  }
  const result=[];
  for(const row of rows.values()){
    const {id,name,position,enabled,days,spans,counts,finished,suspect,pending}=row;
    for(const d of dates)if(d.date<=today&&!days.has(d.date))days.set(d.date,'unknown');
    const segments=[];
    const byDate=new Map();
    for(const d of [...days.keys()].sort()){
      const stage=days.get(d);
      let segment=segments.at(-1);
      if(stage!==segment?.stage||midnight(d)-midnight(segment.end)!==dayMs){
        segment={start:d,end:d,stage,participated:0,completed:0};
        segments.push(segment);
      }
      segment.end=d;
      byDate.set(d,segment);
    }
    for(const d of counts.values())if(byDate.has(d))byDate.get(d).participated++;
    for(const {date,ticket} of finished.values()){
      const segment=byDate.get(date);
      if(!segment)continue;
      (segment.tickets??=[]).push(ticket);
      segment.completed=segment.tickets.length;
    }
    for(const d of row.unresolved)if(byDate.has(d))byDate.get(d).partial=true;
    const hours=Array.from({length:12},(_,i)=>totalOutside(spans,year+'-'+String(i+1).padStart(2,'0')));
    const stages=dates.map(({date})=>date>today?'future':days.get(date)??'unknown');
    const visible=segments.filter(s=>s.end>=dates[0].date&&s.start<=dates.at(-1).date);
    for(const s of visible){
      s.ongoing=s.stage!=='unknown'&&cutoff!==null&&s.end===day(cutoff);
      s.workdays=months.map(list=>list.filter(d=>d.working&&s.start<=d.date&&d.date<=s.end).length);
    }
    const reason=enabled?null:!row.active?'人员已停用':!row.identity_enabled?'身份已停用':!row.confirmed?'映射待确认':'执行者未映射';
    result.push({id,name,position,enabled,reason,suspect,pending,hours,stages,
      annual:totals(dates,stages),monthly:months.map(list=>totals(list,stages)),segments:visible});
  }
  const days=dates.map(d=>d.date>today?'future':'unknown');
  return {year,years,today,dates,people:result,cutoff,partial:!cutoff||versions.some(v=>v.incomplete)||
    result.some(p=>p.enabled&&p.annual.unknown>0),annual:totals(dates,days),monthly:months.map(list=>totals(list,days))};
}
