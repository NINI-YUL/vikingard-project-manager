const labels={development:'开发',tuning:'调优',idle:'空闲',unknown:'未知',future:'未发生'};
const keys={development:'dev',tuning:'tune',idle:'idle',unknown:'unknown',future:'future'};
const types=['development','tuning','idle'];
const pad=n=>String(n).padStart(2,'0');
const names={year:'年度堆叠条',month:'月度甘特时间带'};
const months=Array.from({length:12},(_,i)=>i+1);
function el(cls,text,tag='div'){
  const node=document.createElement(tag);
  if(cls)node.className=cls;
  if(text!=null)node.textContent=text;
  return node;
}
const note=text=>el('note',text,'span');
function button(cls,text,click){
  const b=el(cls,text,'button');
  b.type='button';
  b.onclick=click;
  return b;
}
function scroll(cls,label){
  const box=el(cls);
  box.tabIndex=0;
  box.setAttribute('role','region');
  box.setAttribute('aria-label',label);
  return box;
}
function detail(cls,description,render){
  const b=button(cls,null,()=>{
    const dialog=el(render?'stage-detail':'detail',render?null:description,'dialog');
    dialog.setAttribute('aria-label',render?'阶段工单明细':'阶段信息');
    if(render)render(dialog);
    else dialog.append(button(null,'关闭',()=>dialog.close()));
    b.closest('.part-page').append(dialog);
    dialog.onclose=()=>dialog.remove();
    dialog.showModal();
  });
  b.title=description;
  b.setAttribute('aria-label',description);
  b.setAttribute('aria-haspopup','dialog');
  return b;
}
function legend(){
  const list=el('legend');
  for(const key of Object.keys(labels)){
    const label=el(null,null,'span');
    label.append(el(keys[key]+'-key',null,'i'),labels[key]+(types.includes(key)?'期':''));
    list.append(label);
  }
  return list;
}
function identity(person){
  return (person.position||'未设职能')+(person.enabled?'':' · '+person.reason);
}
function total(summary,key){
  return summary.elapsed>summary.unknown?summary[key]:'—';
}
function annual(panel,data,people,empty){
  const box=scroll('scroll','年度工作日阶段分布'),sheet=el('year-sheet'),head=el('year-header'),header=el('month-names');
  const ranges=months.map(m=>data.dates.filter(d=>d.working&&Number(d.date.slice(5,7))===m));
  for(const m of months)header.append(el(null,m+'月','span'));
  head.append(el(null,'人员 / 当前职能'),header,el());
  sheet.append(head);
  for(const p of people){
    const row=el('year-row'),who=el('person'),track=el('year-track'),totals=el('totals');
    who.append(el(null,p.name,'b'),note(identity(p)));
    for(const days of ranges){
      const strip=el('month-track');
      for(let i=0;i<days.length;){
        const stage=p.stages[days[i].index];
        let j=i+1;
        while(j<days.length&&p.stages[days[j].index]===stage)j++;
        const title=[p.name,days[i].date+' 至 '+days[j-1].date,labels[stage]+' '+(j-i)+' 个工作日'].join(' · ');
        const piece=stage==='future'?el('piece future'):detail('piece '+keys[stage],title);
        piece.style.flex=String(j-i);
        strip.append(piece);
        i=j;
      }
      track.append(strip);
    }
    for(const key of types){
      const cell=el();
      cell.append(el(null,total(p.annual,key),'b'),el(null,labels[key]+'天','span'));
      totals.append(cell);
    }
    row.append(who,track,totals);
    sheet.append(row);
  }
  box.append(sheet);
  panel.append(box);
  if(!people.length)panel.append(el('empty',empty));
  panel.append(el('foot','空闲只表示没有关联的核心需求在开发或调优；仍可处理其他工作单。未知与未来不计入空闲。'));
}
function dayHeader(days,today){
  const head=el('month-headrow'),columns=el('days'),weeks=el('weeks'),dates=el('dates');
  let start=0,week=1;
  days.forEach(({date,cls,working},i)=>{
    const dow=new Date(date+'T00:00Z').getUTCDay();
    if(dow===0||i===days.length-1){
      const n=i-start+1;
      const range=days[start].date.slice(5)+(n>1?'-'+date.slice(8):'');
      const label='W'+week++;
      const span=el(null,label+(n<3?'':' · '+range),'span');
      span.style.width=n*40+'px';
      span.title=label+' · '+range;
      weeks.append(span);
      start=i+1;
    }
    const cell=el(cls,date.slice(8));
    cell.append(el(null,'日一二三四五六'[dow],'small'));
    if(!working)cell.append(el('rest-mark','休','small'));
    if(date===today)cell.setAttribute('aria-current','date');
    cell.title=date+(working?(cls.includes('special')?' 特殊工作日':' 工作日'):' 休息日');
    dates.append(cell);
  });
  columns.append(weeks,dates);
  head.append(el('month-name','人员 / 当前职能'),columns);
  return head;
}
function ticketFilter(parent,label,allText,choices,refresh){
  const field=el('ticket-field',label),menu=el('ticket-menu',null,'details');
  const summary=el(null,allText,'summary'),options=el('ticket-options');
  menu.setAttribute('aria-label',label);
  menu.append(summary,options);
  field.append(menu);
  parent.append(field);
  function option(text){
    const row=el(null,null,'label'),input=el(null,null,'input');
    input.type='checkbox';
    input.checked=true;
    row.append(input,text);
    options.append(row);
    return input;
  }
  const all=option('全选'),inputs=new Map();
  for(const [id,name] of choices)inputs.set(id,option(name));
  all.disabled=!inputs.size;
  options.onchange=event=>{
    if(event.target===all)for(const input of inputs.values())input.checked=all.checked;
    const count=[...inputs.values()].filter(input=>input.checked).length;
    all.checked=count===inputs.size;
    all.indeterminate=count>0&&!all.checked;
    summary.textContent=all.checked?allText:count?'已选 '+count+' 项':'未选择';
    refresh();
  };
  return id=>inputs.get(id).checked;
}
function stageDetail(dialog,p,s,formatTaskNumber){
  const tickets=s.tickets??[],types=['迭代','核心需求','验收优化','缺陷'];
  const typeLabel=type=>type==='迭代'?'版本优化':type;
  const groups=new Map();
  for(const ticket of tickets){
    if(!groups.has(ticket.versionId))groups.set(ticket.versionId,{name:ticket.version||'迭代名称待核',rows:[]});
    groups.get(ticket.versionId).rows.push(ticket);
  }
  const versions=[...groups].sort((a,b)=>b[1].name.localeCompare(a[1].name,'zh',{numeric:true}));
  for(const [,group] of versions)group.rows.sort((a,b)=>types.indexOf(a.type)-types.indexOf(b.type));
  const top=el('ticket-top'),heading=el('ticket-heading'),meta=el('ticket-meta');
  const close=button('ticket-close','×',()=>dialog.close());
  close.title='关闭';
  close.setAttribute('aria-label','关闭');
  heading.append(el(null,'阶段工单明细','h2'),el('ticket-stage',labels[s.stage]+(s.ongoing&&s.stage!=='idle'?'中':''),'span'),close);
  meta.append(el(null,p.name+' · '+identity(p),'strong'),el(null,'阶段周期　'+s.start+' 至 '+s.end,'span'),
    el(null,s.partial?'数量待核 · 已核实 '+tickets.length+' 张':'已完成 '+tickets.length+' 张','span'));
  top.append(heading,meta);
  const filters=el('ticket-filters'),amount=el('ticket-amount'),box=scroll('ticket-box','阶段工单列表'),columns=el('ticket-columns'),list=el();
  const versionSelected=ticketFilter(filters,'迭代','全部迭代',versions.map(([id,g])=>[id,g.name]),refresh);
  const typeSelected=ticketFilter(filters,'工单类型','全部类型',types.map(t=>[t,typeLabel(t)]),refresh);
  amount.setAttribute('aria-live','polite');
  filters.append(amount);
  columns.append(el(null,'工单类型　 /　 工单名称','span'),el(null,'工单 ID','span'));
  box.append(columns,list);
  dialog.append(top,filters,box);
  dialog.onclick=event=>{
    for(const menu of filters.querySelectorAll('details[open]'))if(!menu.contains(event.target))menu.open=false;
  };
  dialog.oncancel=event=>{
    const menu=filters.querySelector('details[open]');
    if(!menu)return;
    event.preventDefault();
    menu.open=false;
    menu.querySelector('summary').focus();
  };
  function refresh(){
    list.replaceChildren();
    box.scrollTop=0;
    let count=0;
    for(const [id,group] of versions){
      if(!versionSelected(id))continue;
      const rows=group.rows.filter(t=>typeSelected(t.type));
      if(!rows.length)continue;
      count+=rows.length;
      const section=el(null,null,'details'),summary=el(null,group.name,'summary');
      section.open=true;
      summary.append(el(null,rows.length+' 张','small'));
      section.append(summary);
      for(const t of rows){
        const row=el('ticket-row');
        row.append(el('ticket-kind kind-'+types.indexOf(t.type),typeLabel(t.type),'span'),el(null,t.title||'名称待核','span'),
          el('ticket-id',t.key?formatTaskNumber(t.key,t.prefix):t.sourceId,'span'));
        section.append(row);
      }
      list.append(section);
    }
    amount.replaceChildren('当前显示 ',el(null,count,'b'),' / '+tickets.length+' 张');
    if(!count)list.append(el('ticket-empty',tickets.length?'当前筛选条件下暂无工单':s.partial?'暂无已核实工单':'该阶段暂无已完成工单'));
  }
  refresh();
}
function monthly(panel,data,people,empty,month,change,formatTaskNumber){
  const tools=el('month-controls'),box=scroll('month-table-frame','月度阶段时间带'),sheet=el('month-sheet');
  for(const m of months){
    const b=button('month-button'+(m===month?' active':''),pad(m)+'月',()=>change({month:m}));
    b.dataset.month=m;
    b.setAttribute('aria-pressed',m===month);
    tools.append(b);
  }
  const days=data.dates.filter(d=>Number(d.date.slice(5,7))===month).map(d=>({...d,
    cls:'date'+(!d.working?' off':d.special?' special':'')+(d.date===data.today?' now':'')}));
  sheet.append(dayHeader(days,data.today));
  for(const p of people){
    const row=el('month-row'),who=el('month-name'),person=el('month-identity'),stats=p.monthly[month-1];
    const job=note(identity(p));
    job.title=identity(p);
    person.append(el(null,p.name,'b'),job);
    who.append(person,note(types.map(k=>labels[k]+' '+total(stats,k)+'天').join(' · ')));
    const columns=el('days'),grid=el('day-grid');
    for(const d of days)grid.append(el(d.cls));
    for(const s of p.segments){
      if(s.end<days[0].date||s.start>days.at(-1).date)continue;
      const left=Math.max(0,days.findIndex(d=>d.date>=s.start));
      const length=days.findLastIndex(d=>d.date<=s.end)-left+1;
      const count=s.partial?'数量待核':(s.ongoing?'ING ':'共 ')+s.completed+'张';
      const known=s.stage!=='unknown';
      const desc=[p.name,identity(p),labels[s.stage],s.start+' 至 '+s.end];
      if(known)desc.push(count,'本月 '+s.workdays[month-1]+' 个工作日');
      const b=detail('segment '+keys[s.stage]+(length<3?' short':''),desc.join(' · '),
        known?dialog=>stageDetail(dialog,p,s,formatTaskNumber):null);
      b.style.left=left*40+2+'px';
      b.style.width=length*40-4+'px';
      b.append(el(null,labels[s.stage]+(known?' · '+s.workdays[month-1]+'天':''),'span'));
      if(known)b.append(el(null,count,'b'));
      grid.append(b);
    }
    columns.append(grid);
    row.append(who,columns);
    sheet.append(row);
  }
  const marker=days.findIndex(d=>d.date===data.today);
  if(marker>=0&&people.length){
    const line=el('today-line');
    line.style.left='calc(var(--label) + '+(marker*40+20)+'px)';
    line.setAttribute('aria-hidden','true');
    sheet.append(line);
  }
  box.append(sheet);
  panel.append(tools,box);
  if(!people.length)panel.append(el('empty',empty));
  panel.append(el('foot','跨月阶段显示整个阶段的已完成工单数，各月不重复累计。天数按当月工作日计算。ING 表示阶段仍在进行中。空闲期间也可能完成其他工单。'));
}
function select(label,options,selected,onchange){
  const field=el(null,label+' ','label'),control=el('select',null,'select');
  for(const [value,text] of options)control.add(new Option(text,value));
  control.value=selected;
  control.onchange=()=>onchange(control.value);
  field.append(control);
  return field;
}

export async function renderParticipationPage(view,{api,navigate,filters,cache,formatTaskNumber}){
  const root=el('part-page');
  view.append(root);
  const query=new URLSearchParams(filters);
  const year=query.get('year');
  let data;
  try{
    if(cache&&year===String(cache.data.year)&&Date.now()<cache.expires){
      data=cache.data;
      view.participationCache=cache;
    }else{
      data=await api('/api/participation'+(/^\d{4}$/.test(year)?'?year='+year:''));
      if(!data.years.includes(data.year))data=await api('/api/participation');
      view.participationCache={data,expires:Date.now()+30000};
    }
  }catch{
    const error=el('empty','人力参与度数据读取失败。');
    error.setAttribute('role','alert');
    error.append(button('month-button','重试',()=>navigate(location.hash)));
    root.append(error);
    return;
  }
  const state={view:query.get('view')==='month'?'month':'year',year:data.year,
    month:months.includes(Number(query.get('month')))?Number(query.get('month')):Number(data.today.slice(5,7)),
    position:data.positions.includes(query.get('position'))?query.get('position'):'',all:query.get('all')==='1'?'1':'0'};
  const url=next=>'#/participation?'+new URLSearchParams({...state,...next});
  const change=next=>{
    if(Object.entries(next).some(([key,value])=>value!==state[key]))navigate(url(next));
  };
  const toolbar=el('toolbar'),tabs=el('tabs'),fields=el('filters');
  tabs.setAttribute('role','tablist');
  tabs.setAttribute('aria-label','参与度视图');
  for(const [key,text] of Object.entries(names)){
    const active=key===state.view;
    const tab=button('tab'+(active?' active':''),text,()=>change({view:key}));
    tab.setAttribute('role','tab');
    tab.setAttribute('aria-selected',active);
    tab.dataset.view=key;
    tab.onkeydown=e=>{
      if(['ArrowLeft','ArrowRight'].includes(e.key)){
        e.preventDefault();
        change({view:key==='month'?'year':'month'});
      }
    };
    tabs.append(tab);
  }
  const label=el(null,null,'label'),all=el(null,null,'input');
  all.type='checkbox';all.checked=state.all==='1';
  all.onchange=()=>change({all:all.checked?'1':'0'});
  label.append(all,'显示全部人员');
  fields.append(select('年份',data.years.map(y=>[y,y]),state.year,year=>change({year})),
    select('职能',[['','全部职能'],...data.positions.map(p=>[p,p])],state.position,position=>change({position})),label);
  toolbar.append(tabs,fields);
  const monthlyMode=state.view==='month',panel=el('panel'),head=el('panel-head'),title=el();
  const totals=monthlyMode?data.monthly[state.month-1]:data.annual;
  title.append(el(null,names[state.view]+' · '+data.year+(monthlyMode?'-'+pad(state.month):''),'h2'));
  if(monthlyMode)title.append(note('阶段长度按日显示；括号数字属于整段阶段'));
  title.append(note((monthlyMode?'本月':'全年')+'工作日 '+totals.working+' 天'));
  if(!monthlyMode&&data.year===Number(data.today.slice(0,4)))title.append(note('当前已工作 '+totals.elapsed+' 天'));
  head.append(title,legend());
  panel.append(head);
  const people=data.people.filter(p=>(p.enabled||all.checked)&&(!state.position||state.position===p.position));
  const empty=data.people.length?'当前筛选范围暂无人员':'人员配置中暂无人员';
  if(monthlyMode)monthly(panel,data,people,empty,state.month,change,formatTaskNumber);
  else annual(panel,data,people,empty);
  root.append(toolbar,panel);
  const stamp=data.cutoff?new Intl.DateTimeFormat('sv-SE',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Shanghai'}).format(data.cutoff):null;
  view.participationSubtitle=(stamp?'数据截至 '+stamp:'暂无数据截止时间')+(data.partial?' · 部分数据未知':'');
  view.participationHash=url({});
}
