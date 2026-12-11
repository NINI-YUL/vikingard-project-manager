export function filterHistoricalTimeItems(items,query){
 const words=query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
 return items.filter(item=>{const text=[item.key,item.sourceTaskId,item.title,item.functionName,item.typeName,item.requirementTitle].filter(Boolean).join(' ').toLocaleLowerCase();return words.every(word=>text.includes(word));});
}
// Version management uses normal DOM components; prototype scripts are not loaded here.
export function setupVersionLifecycle({api,node,button,buildTable,formatDate,host,forms,editable,onChanged,syncOne}){
 const dialog=node('dialog','config-v2-dialog lifecycle-dialog');dialog.setAttribute('aria-label','版本管理');forms.append(dialog);
 let opener=null;host.tabIndex=-1;
 dialog.addEventListener('close',()=>{dialog.classList.remove('history-time-dialog');if(opener?.isConnected)opener.focus();else host.focus({preventScroll:true});});
 dialog.addEventListener('click',e=>{if(e.target===dialog&&!dialog.classList.contains('history-time-dialog')){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();}});
 const candidateCache={value:null,expires:0,pending:null};
 function candidates(){if(candidateCache.value&&Date.now()<candidateCache.expires)return Promise.resolve(candidateCache.value);if(candidateCache.pending)return candidateCache.pending;candidateCache.pending=api('/api/source-candidates').then(value=>{candidateCache.value=value;candidateCache.expires=Date.now()+60000;return value;}).finally(()=>{candidateCache.pending=null;});return candidateCache.pending;}
 const day=value=>value&&Number.isFinite(new Date(value).getTime())?new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value)):'未知';
 const field=(parent,label,type='text',value='')=>{const wrap=node('label','field'),input=node(type==='textarea'?'textarea':type==='select'?'select':'input','input');if(input.tagName==='INPUT')input.type=type;input.required=true;input.value=value;input.setAttribute('aria-label',label);wrap.append(node('span',null,label.split(' · ')[0]),input);parent.append(wrap);return input;};
 const check=(parent,label)=>{const input=field(parent,label,'checkbox');input.value='true';return input;};
 const section=(parent,title)=>{const box=node('section','lifecycle-group');box.append(node('h3',null,title));parent.append(box);return box;};
 async function open(version,action,event){
  dialog.setAttribute('aria-label','版本管理');
  opener=event?.currentTarget??document.activeElement;dialog.replaceChildren(node('p',null,'正在读取当前版本事实…'));dialog.showModal();
  try{const [preview,people]=await Promise.all([(action==='resume'?api('/api/versions/'+version.id+'/lifecycle/resume-preview',{method:'POST',body:{}}):api('/api/versions/'+version.id+'/lifecycle')),action==='resume'?api('/api/version-people'):Promise.resolve([])]);render(preview,action,people);}catch(error){dialog.replaceChildren(node('p','error-box',error.message),button('重试',()=>{dialog.close();open(version,action);}),button('关闭',()=>dialog.close()));}
 }
 function render(preview,initial,people){
  const v=preview.version,head=node('header','lifecycle-head'),heading=node('div');heading.append(node('h2',null,v.display_name+' · '+(initial==='remove'?'移除版本':initial==='resume'?'恢复纳入':initial==='archive'?'历史留档':'结束管理确认')),node('p','note','确认处理方式后保存记录；不修改 Teambition 数据。'));head.append(heading,button('关闭',()=>dialog.close(),'button small'));
  const body=node('div','lifecycle-body'),form=node('form','lifecycle-form');dialog.replaceChildren(head,body);body.append(form);
  let mode=initial;
  const tabs=node('div','lifecycle-modes'),content=node('div'),drafts={};
  if(['release','terminate','stop'].includes(initial)){for(const [value,label] of [['release','已上线并结束'],['terminate','未上线，终止管理'],['stop','误选，停止纳入']]){const tab=button(label,()=>{drafts[mode]=Object.fromEntries([...content.querySelectorAll('input,select,textarea')].map(e=>[e.getAttribute('aria-label'),e.type==='checkbox'?e.checked:e.value]));mode=value;draw();},'button');tab.dataset.mode=value;tabs.append(tab);}form.append(tabs);}
  form.append(content);
  const error=node('p','error-box');error.hidden=true;error.setAttribute('role','alert');
  const actions=node('footer','lifecycle-actions'),save=button('',()=>{},'button primary');save.type='submit';actions.append(button('取消',()=>dialog.close()),save);form.append(error,actions);
  const scroll=node('div','lifecycle-scroll');scroll.append(...[...form.children].filter(child=>child!==actions));form.prepend(scroll);
  let collect;
  function draw(){
   content.replaceChildren();for(const t of tabs.children)t.classList.toggle('active',t.dataset.mode===mode);
   const note={release:'版本负责人须确认实际向目标用户上线。未完成工单须逐项明确负责人和处理方式；实际完成时间不补造。关键事实异常未核实前不能结束。',terminate:'未上线停止开发不填写实际上线时间，也不计入已上线历史指标。',stop:'仅用于已产生管理数据的误选版本。停止后退出日常管理；已采集数据和操作记录保留，不进入完结版本或已上线历史。',remove:'仅尚无同步、反馈、通知数据的版本可以移除。操作不删除 Teambition 版本。',resume:'重新核对当前范围、负责人、工单快照及规则。恢复后进行真实同步，成功前暂停采集与通知；中断期间不补造过程。',archive:'选入日常管理与选入历史留档是两个独立决定。取消留档不删除已留存事实。'}[mode];content.append(node('p',['release','stop','remove'].includes(mode)?'lifecycle-notice':'note',note));
   let date,archive,owner,review,riskDisposition,legacyDisposition;const lists={};
   if(mode==='release'){
    const stats=node('div','lifecycle-stats');for(const [label,value] of [['未完成工单',preview.trustworthy?preview.legacy.length+' 张':'未知'],['风险与数据异常',preview.trustworthy?preview.risks.length+preview.anomalies.length+preview.critical.length+' 项':'未知'],['结束后','停止常规同步、采集与通知']]){const cell=node('div');cell.append(node('span','note',label),node('div',null,value));stats.append(cell);}content.append(stats);
    date=field(content,'实际上线日期','date');archive=check(content,'选入版本历史数据统计');archive.checked=true;
    for(const [name,title] of [['legacy','未完成工单'],['critical','关键事实异常 · 未核实前阻止结束'],['risks','未解决业务风险 · 明确后续安排'],['anomalies','其他数据异常 · 留存影响和处理安排']]){
     const box=section(content,title);if(!preview[name].length)box.append(node('p','note','无待处理项'));lists[name]=preview[name].map(item=>{const row=node('div','lifecycle-item'+(name==='critical'?' lifecycle-critical':''));row.append(node('strong',null,item.title),node('div','note','任务 ID：'+(v.unique_id_prefix&&item.key?v.unique_id_prefix+'-'+item.key:item.sourceTaskId||'待核对')),node('p','note',item.problem||'实际完成时间不补造'));box.append(row);
      if(name==='critical'){const evidence=field(row,'核实依据 · '+item.id),verified=check(row,'已核实 · '+item.id);return ()=>({id:item.id,evidence:evidence.value,verified:verified.checked});}
      const owner=field(row,'后续负责人 · '+name+' · '+item.id),plan=field(row,'后续处理方式 · '+name+' · '+item.id),impact=name==='anomalies'?field(row,'指标影响 · '+item.id):null;return ()=>({id:item.id,owner:owner.value,plan:plan.value,...(impact?{impact:impact.value}:{})});
     });
    }
    if(!preview.trustworthy)content.append(node('p','error-box','尚无可信的当前工单清单，请先完成来源同步。'));
   }
   if(mode==='terminate'){
    const select=(label,values)=>{const input=field(content,label,'select');for(const value of ['',...values]){const option=node('option',null,value||'请选择');option.value=value;input.append(option);}return input;};
    riskDisposition=select('风险与异常处理',['已处理','明确保留记录']);legacyDisposition=select('遗留事项处理',['已处理','明确保留待后续处理']);
   }
   if(mode==='resume'){
    owner=field(content,'版本负责人','select');for(const person of people){const option=node('option',null,person.displayName);option.value=person.id;owner.append(option);}owner.value=v.owner_id||'';
    const scope=section(content,'当前范围与规则');scope.append(node('p','note','原跟踪起点：'+formatDate(v.sync_start_at)+' · 停止纳入：'+formatDate(v.stopped_at)),node('p',null,v.project_name+' · '+v.display_name),node('p','note','新跟踪起点：确认恢复时记录。当前规则和待配置问题须复核。'),node('p','note','当前 TB 快照 '+(preview.currentSnapshot?.count??'未知')+' 张 · 待配置问题 '+(preview.currentSnapshot?.issues.length??'未知')+' 项'));
    for(const item of preview.currentSnapshot?.issues??[])scope.append(node('p','note',item.title+' · '+item.id+' · 待核对 '+item.issues.join('、')));
    for(const [key,label] of [['foundation','基础流程'],['detail','细节完整']])scope.append(node('p','note',label+'：'+(preview.resolvedRules?.[key]?.value?.join('、')||'待确认')));
    review=field(content,'当前快照、范围与规则复核依据','textarea');
    check(content,'已核对版本负责人、工单范围、规则和当前结构／状态');
   }
   if(mode==='archive'){const original=preview.closure?.archive_selected??false,status=node('p','note',original?'当前已纳入历史留档。':'当前未纳入历史留档。');content.append(status,node('p','note','勾选表示纳入历史留档；取消勾选表示取消纳入。取消留档不会删除已保存的历史事实。'));archive=check(content,'纳入版本历史留档');archive.checked=original;archive.addEventListener('change',()=>{const changed=archive.checked!==original;save.textContent=changed?(archive.checked?'确认纳入历史留档':'确认取消纳入历史留档'):(original?'当前已纳入历史留档':'当前未纳入历史留档');save.disabled=!changed;});}
   const reason=mode==='resume'?review:field(content,mode==='stop'?'误选原因':mode==='terminate'?'终止原因':mode==='remove'?'移除原因':'确认依据与操作原因','textarea');reason.maxLength=2000;if(mode==='terminate')riskDisposition.closest('label').before(reason.closest('label'));if(mode==='stop'||mode==='resume')reason.classList.add('lifecycle-long-reason');
   const confirmed=['stop','remove'].includes(mode)?{checked:true}:check(content,mode==='resume'?'已确认保留旧事实；中断期间标为资料不完整，不推算历时或重复计数':'版本负责人已确认上述结果，保留历史反馈、状态和通知记录');
   save.textContent=mode==='archive'?(archive?.checked?'当前已纳入历史留档':'当前未纳入历史留档'):{release:'确认',terminate:'确认终止管理',stop:'确认停止纳入',remove:'确认移除',resume:'确认恢复纳入'}[mode];save.disabled=mode==='archive'||mode==='release'&&!preview.trustworthy||mode==='remove'&&preview.hasManagementData||mode==='stop'&&!preview.hasManagementData;
   collect=()=>({action:mode,token:preview.token,restoreToken:preview.restoreToken,reason:reason.value,confirmed:confirmed.checked,...(date?{actualDate:date.value}:{}),...(archive?{archive:archive.checked}:{}),...(owner?{ownerId:owner.value,reviewSummary:review.value}:{}),...(riskDisposition?{riskDisposition:riskDisposition.value,legacyDisposition:legacyDisposition.value}:{}),...Object.fromEntries(Object.entries(lists).map(([name,items])=>[name,items.map(read=>read())]))});
   for(const input of content.querySelectorAll('input,select,textarea')){const value=drafts[mode]?.[input.getAttribute('aria-label')];if(value!==undefined){if(input.type==='checkbox')input.checked=value;else input.value=value;}}
  }
  draw();
  form.addEventListener('submit',async event=>{event.preventDefault();if(!form.reportValidity())return;save.disabled=true;error.hidden=true;try{await api('/api/versions/'+v.id+'/lifecycle',{method:'POST',body:collect()});dialog.close();if(mode==='resume')await syncOne({id:v.id,displayName:v.display_name},'恢复纳入后获取当前工单快照');try{await onChanged();await refresh();host.focus({preventScroll:true});}catch(e){host.prepend(node('p','error-box','操作已保存，页面刷新失败，请刷新核对；无需重复保存。'));}}catch(e){error.hidden=false;error.textContent=e.message+'；输入已保留。若数据已变化，请关闭后重新核对。';}finally{save.disabled=false;}});
 }
 async function openHistoryTime(version,event){
  opener=event?.currentTarget??document.activeElement;dialog.classList.add('history-time-dialog');dialog.setAttribute('aria-label','修正计划/实际时间');dialog.replaceChildren(node('p',null,'正在读取冻结事实与本地状态事件…'));dialog.showModal();
  try{
   const data=await api('/api/versions/'+version.managed_version_id+'/history-time');
   const head=node('header','lifecycle-head'),body=node('div','lifecycle-body'),form=node('form','lifecycle-form');head.append(node('h2',null,data.version.name+' · 修正计划/实际时间'),button('关闭',()=>dialog.close()));dialog.replaceChildren(head,body);body.append(form);
   form.append(node('p','note','原始结束快照保留。补录当时确认的计划，或核实实际日期；不确认完成状态。日期均按北京时间，实际日期不得晚于上线日 '+data.version.release+'，计划日期可晚于上线日。'));
   const combo=node('div','field lifecycle-combobox'),comboLabel=node('label',null,'工单'),input=node('input','input'),control=node('div','lifecycle-combobox-control');
   input.id='history-time-item';comboLabel.htmlFor=input.id;input.type='text';input.placeholder='输入模块、所属需求、职能、名称或工单编号';input.autocomplete='off';input.setAttribute('role','combobox');input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-expanded','false');input.required=true;
   const toggle=button('▾',()=>{if(opened)closeOptions();else{input.focus();openOptions();}},'lifecycle-combobox-toggle');toggle.tabIndex=-1;toggle.setAttribute('aria-label','展开工单选项');toggle.addEventListener('mousedown',event=>event.preventDefault());
   const popup=node('div','lifecycle-combobox-popup'),listbox=node('div','lifecycle-combobox-list'),count=node('p','note');listbox.id='history-time-items';listbox.setAttribute('role','listbox');listbox.setAttribute('aria-label','工单选项');input.setAttribute('aria-controls',listbox.id);count.setAttribute('role','status');count.setAttribute('aria-live','polite');control.append(input,toggle);popup.append(count,listbox);combo.append(comboLabel,control,popup);form.append(combo);
   let selectedId=null,visibleItems=[],activeIndex=-1,opened=false;
   const facts=node('div'),inputs=node('div'),events=node('div');form.append(facts,inputs,events);
   let generation=0;const controls={},plannedControls={};
   for(const [name,title,target,planned] of [['plan','计划时间',plannedControls,true],['actual','实际时间',controls,false]]){
    const block=section(inputs,title);block.classList.add('history-time-block');block.dataset.timeKind=name;
    block.append(node('p','note',planned?'填写当时确认的计划，不能用实际日期代替计划。':'填写经核实的实际发生日期，不根据计划推算。'));
    const pair=node('div','history-time-pair');block.append(pair);
    for(const [key,position] of [['start','开始'],['end','结束']]){
     const label=(planned?'计划':'实际')+position+'时间',group=node('fieldset','history-time-column history-time-'+key);group.append(node('legend',null,label));pair.append(group);
     const mode=field(group,label+'处理方式','select');for(const [value,text] of [['inherit','采用结束时来源'],['date','人工核实日期'],['unknown','标记未知']]){const option=node('option',null,text);option.value=value;mode.append(option);}
     const value=field(group,label+'日期（北京时间）','date');if(!planned)value.max=data.version.release;value.required=false;value.disabled=true;
     mode.addEventListener('change',()=>{value.disabled=mode.value!=='date';value.required=mode.value==='date';invalidate();});value.addEventListener('input',invalidate);target[key]={mode,value};
    }
   }
   const reason=field(form,'修正原因','textarea'),evidence=field(form,'核实依据','textarea');reason.maxLength=evidence.maxLength=2000;
   const result=node('div');result.tabIndex=-1;result.setAttribute('role','region');result.setAttribute('aria-label','修正影响预览');const error=node('p','error-box');error.hidden=true;error.setAttribute('role','alert');const actions=node('footer','lifecycle-actions'),preview=button('预览影响',()=>{},'button primary'),save=button('确认保存修正',()=>{},'button primary');preview.type='submit';save.disabled=true;actions.append(button('取消',()=>dialog.close()),preview,save);form.append(result,error,actions);const scroll=node('div','lifecycle-scroll');scroll.append(...[...form.children].filter(child=>child!==actions));form.prepend(scroll);
   let pending=null;
   function invalidate(){generation++;pending=null;save.disabled=true;result.replaceChildren();}
   function draw(){invalidate();error.hidden=true;const item=data.items.find(i=>i.id===selectedId);
    inputs.hidden=!item;events.hidden=!item;preview.disabled=!item;reason.disabled=evidence.disabled=!item;
    if(!item){facts.replaceChildren(node('p','note','请在工单下拉框中输入筛选并选择工单。'));return;}
    facts.replaceChildren(node('p','note','当前历史计划：'+day(item.plannedStartAt)+' → '+day(item.plannedDueAt)),node('p','note','当前历史实际：'+day(item.actualStart)+' → '+day(item.actualEnd)),node('p','note','结束快照状态：'+item.closureStatus+'；上线截点状态：'+item.rawStatus));
    for(const [target,existingFields] of [[plannedControls,item.planCorrection?.fields],[controls,item.historyCorrection?.fields]])for(const key of ['start','end']){const existing=existingFields?.[key];target[key].mode.value=existing?.mode??'inherit';target[key].value.value=existing?.value?day(existing.value):'';target[key].value.disabled=target[key].mode.value!=='date';target[key].value.required=target[key].mode.value==='date';}
    const statusCell=(name,id)=>{const cell=node('td');cell.append(node('div',null,name??'状态名称未留存'),node('div','note','ID：'+(id??'未知')));return cell;};
    events.replaceChildren(node('h3',null,'本地留存状态事件（供核对，不自动视为完整历史）'));const statusEvents=data.statusEvents.filter(e=>e.sourceTaskId===item.sourceTaskId);if(!statusEvents.length)events.append(node('p','note','未找到本地状态事件，请提供其他可核实依据。'));else events.append(buildTable('工单状态事件',['时间（北京时间）','原状态','新状态'],statusEvents.map(e=>{const row=node('tr');row.append(node('td',null,formatDate(e.at)),statusCell(e.fromName,e.from),statusCell(e.toName,e.to));return row;}),'无状态事件'));
    events.append(node('p','note','状态 ID 是 TB 工作流状态节点的内部标识，不是工单编号。名称仅采用结束时留存的记录；缺少名称时保留 ID 供核对。'));
    if(item.planCorrection)events.append(node('p','note','最近计划修正：'+item.planCorrection.reason+'；依据：'+item.planCorrection.evidence));
    if(item.historyCorrection)events.append(node('p','note','最近人工修正：'+item.historyCorrection.reason+'；依据：'+item.historyCorrection.evidence));
   }
   const itemLabel=item=>(item.key??item.sourceTaskId)+' · '+item.title+(item.requirementTitle?' · '+item.requirementTitle:'');
   function closeOptions(){opened=false;input.setAttribute('aria-expanded','false');toggle.setAttribute('aria-expanded','false');popup.hidden=true;input.removeAttribute('aria-activedescendant');}
   function activate(index){activeIndex=index;const options=[...listbox.children];for(const [i,option] of options.entries())option.classList.toggle('active',i===index);if(index<0){input.removeAttribute('aria-activedescendant');return;}input.setAttribute('aria-activedescendant',options[index].id);options[index].scrollIntoView({block:'nearest'});}
   function choose(item){selectedId=item.id;input.value=itemLabel(item);closeOptions();draw();}
   function renderOptions(){
    const selected=data.items.find(item=>item.id===selectedId),query=selected&&input.value===itemLabel(selected)?'':input.value;visibleItems=filterHistoricalTimeItems(data.items,query);listbox.replaceChildren();
    for(const [index,item] of visibleItems.entries()){
     const option=node('div','lifecycle-combobox-option',itemLabel(item));option.id='history-time-option-'+index;option.setAttribute('role','option');option.setAttribute('aria-selected',String(item.id===selectedId));
     option.addEventListener('mousedown',event=>event.preventDefault());option.addEventListener('click',()=>choose(item));option.addEventListener('mouseenter',()=>activate(index));listbox.append(option);
    }
    if(!visibleItems.length)listbox.append(node('p','note',data.items.length?'暂无匹配工单':'暂无可核对工单'));
    count.textContent='匹配 '+visibleItems.length+' / '+data.items.length+' 张工单';activate(visibleItems.findIndex(item=>item.id===selectedId));
   }
   function openOptions(){if(opened)return;opened=true;popup.hidden=false;input.setAttribute('aria-expanded','true');toggle.setAttribute('aria-expanded','true');renderOptions();}
   input.addEventListener('focus',()=>{if(selectedId)input.select();openOptions();});
   input.addEventListener('click',openOptions);
   input.addEventListener('input',()=>{selectedId=null;draw();if(opened)renderOptions();else openOptions();});
   input.addEventListener('keydown',event=>{
    if(event.isComposing)return;
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){
     event.preventDefault();openOptions();if(!visibleItems.length)return;
     activate(activeIndex<0?(event.key==='ArrowDown'?0:visibleItems.length-1):(activeIndex+(event.key==='ArrowDown'?1:-1)+visibleItems.length)%visibleItems.length);
    }else if(event.key==='Enter'&&opened){event.preventDefault();if(visibleItems.length)choose(visibleItems[activeIndex<0?0:activeIndex]);}
    else if(event.key==='Escape'&&opened){event.preventDefault();event.stopPropagation();closeOptions();}
   });
   input.addEventListener('blur',closeOptions);
   reason.addEventListener('input',invalidate);evidence.addEventListener('input',invalidate);
   if(data.items.length){selectedId=data.items[0].id;input.value=itemLabel(data.items[0]);}closeOptions();draw();
   form.addEventListener('submit',async e=>{e.preventDefault();if(!selectedId||!form.reportValidity())return;error.hidden=true;preview.disabled=true;save.disabled=true;
     const fields=Object.fromEntries(Object.entries(controls).map(([key,{mode,value}])=>[key,{mode:mode.value,...(mode.value==='date'?{value:value.value}:{})}]));const submittedGeneration=generation;const plannedFields=Object.fromEntries(Object.entries(plannedControls).map(([key,{mode,value}])=>[key,{mode:mode.value,...(mode.value==='date'?{value:value.value}:{})}]));const draft={token:data.token,itemId:selectedId,fields,plannedFields,reason:reason.value,evidence:evidence.value};
    try{const response=await api('/api/versions/'+version.managed_version_id+'/history-time/preview',{method:'POST',body:draft});if(generation!==submittedGeneration)return;pending={...draft,previewToken:response.previewToken};result.replaceChildren(node('h3',null,'修正影响预览'),node('p',null,'计划起止：'+day(response.item.plannedStartAt)+' → '+day(response.item.plannedDueAt)),node('p',null,'实际起止：'+day(response.item.actualStart)+' → '+day(response.item.actualEnd)),node('p','note',response.notice));const days=v=>v===null?'不可计算':v+'工作日',comparison=v=>v.onTime===null?'未知':v.onTime?'按时':v.lateDays===null?'延期（工作日不可计算）':'延期 '+v.lateDays+' 工作日';for(const after of response.impact.after.requirements){const before=response.impact.before.requirements.find(r=>r.id===after.id);result.append(node('p','note',after.title+'：计划完成 '+day(before.plannedDueAt)+' → '+day(after.plannedDueAt)+'；结果 '+comparison(before.comparison)+' → '+comparison(after.comparison)+'；开发周期 '+days(before.development.working)+' → '+days(after.development.working)+'；测试周期 '+days(before.test.working)+' → '+days(after.test.working)+'；需求周期 '+days(before.period.working)+' → '+days(after.period.working)));}const beforeRate=response.impact.before.requirementOnTime,afterRate=response.impact.after.requirementOnTime;result.append(node('p','note',response.impact.after.archived?'本版本核心需求按时完成：'+beforeRate.onTime+' / '+beforeRate.valid+'（未知 '+beforeRate.unknown+'） → '+afterRate.onTime+' / '+afterRate.valid+'（未知 '+afterRate.unknown+'）':'本版本未纳入历史统计；日期修正保留，不影响总览指标。'));save.disabled=false;result.focus({preventScroll:true});scroll.scrollTop+=result.getBoundingClientRect().top-scroll.getBoundingClientRect().top;}catch(e){pending=null;error.textContent=e.message;error.hidden=false;}finally{preview.disabled=!selectedId;}
   });
   save.addEventListener('click',async()=>{if(!pending)return;save.disabled=true;preview.disabled=true;try{await api('/api/versions/'+version.managed_version_id+'/history-time/save',{method:'POST',body:{...pending,confirmed:true}});dialog.close();await refresh();}catch(e){error.textContent=e.message;error.hidden=false;pending=null;}finally{preview.disabled=!selectedId;}});
  }catch(error){dialog.replaceChildren(node('p','error-box',error.message),button('关闭',()=>dialog.close()));}
 }
 const closedState={search:'',releaseFrom:'',releaseTo:'',page:1,pageSize:20};let closedGeneration=0,refreshGeneration=0,searchTimer=null,composing=false;
 const closed=node('section','lifecycle-records closure-browser'),closedHead=node('div','closure-head'),closedFilters=node('form','closure-filters'),closedResults=node('div','closure-results'),closedPager=node('nav','closure-pagination');closedPager.setAttribute('aria-label','完结版本分页');
 closedHead.append(node('h2',null,'完结版本'),closedFilters);closed.append(closedHead,closedResults,closedPager);
 const closedSearch=node('input','input');closedSearch.type='search';closedSearch.maxLength=200;closedSearch.placeholder='版本名称 / 来源项目';closedSearch.setAttribute('aria-label','搜索完结版本名称或来源项目');
 const releaseDates=node('div','closure-dates'),releaseFrom=node('input','input'),releaseTo=node('input','input');releaseFrom.type=releaseTo.type='date';releaseFrom.setAttribute('aria-label','实际上线开始日期');releaseTo.setAttribute('aria-label','实际上线结束日期');releaseDates.append(node('span','note','实际上线日期'),releaseFrom,node('span','note','至'),releaseTo);
 const allTime=button('全部时间',()=>{releaseFrom.value=releaseTo.value='';closedState.releaseFrom=closedState.releaseTo='';closedState.page=1;void loadClosed();});closedFilters.append(closedSearch,releaseDates,allTime);
 function closedQuery(){return '/api/version-lifecycle?'+new URLSearchParams(Object.entries(closedState).map(([key,value])=>[key,String(value)]));}
 function closedError(message){closedResults.removeAttribute('aria-busy');const box=node('div','error-box',message);box.setAttribute('role','alert');closedResults.replaceChildren(box,button('重试',()=>loadClosed()));closedPager.replaceChildren();}
 function renderClosed(records,focus=false){
  closedResults.removeAttribute('aria-busy');const p=records.pagination;closedState.page=p.page;closedState.pageSize=p.pageSize;
  const table=buildTable('完结版本',['TB 版本','结束结果','实际上线时间','历史统计','留存处理','确认完结时间','编辑'],records.closures.map(c=>{const row=node('tr'),archive=node('td');archive.append(node('span',null,c.archive_selected?'已纳入历史留档':'未纳入历史留档'));if(editable&&c.outcome==='release'){archive.append(document.createTextNode(' '),button('调整',e=>open({id:c.managed_version_id},'archive',e)));}const retained=node('td');retained.append(node('div',null,c.outcome==='release'?'遗留 '+(c.evidence?.legacy?.length??'未知')+' 张已逐项确认':'风险与异常：'+(c.evidence?.riskDisposition||'已留存')+'；遗留：'+(c.evidence?.legacyDisposition||'已留存')));for(const kind of ['legacy','risks','critical','anomalies'])for(const entry of c.evidence?.[kind]??[])retained.append(node('div','note',(entry.title||entry.id)+'：'+(kind==='critical'?entry.evidence:[entry.owner,entry.plan,entry.impact,kind==='anomalies'?'受影响历史指标不可计算':''].filter(Boolean).join(' · '))));if(c.evidence?.reason)retained.append(node('p','note','原因：'+c.evidence.reason));const edit=node('td');if(editable&&c.outcome==='release')edit.append(button('修正计划/实际时间',e=>openHistoryTime(c,e)));else edit.textContent='—';const name=node('td');name.append(node('strong',null,c.display_name),node('div','note',c.project_name??'来源项目未知'));row.append(name,node('td',null,c.outcome==='release'?'已上线结束':'未上线终止'),node('td',null,c.actual_release_day?day(c.actual_release_day):'不适用'),archive,retained,node('td',null,formatDate(c.closed_at)),edit);return row;}),closedState.search||closedState.releaseFrom||closedState.releaseTo?'没有符合搜索或实际上线日期范围的完结版本。':'暂无完结版本');table.tabIndex=0;closedResults.replaceChildren(table);
  const status=node('span','note','共 '+p.total+' 条 · 第 '+p.page+' / '+p.totalPages+' 页');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  const size=node('select','input');size.setAttribute('aria-label','完结版本每页条数');for(const number of [20,50]){const option=node('option',null,number+' 条 / 页');option.value=number;option.selected=number===p.pageSize;size.append(option);}size.addEventListener('change',()=>{closedState.pageSize=Number(size.value);closedState.page=1;void loadClosed(true);});
  const previous=button('上一页',()=>{closedState.page=p.page-1;void loadClosed(true);}),next=button('下一页',()=>{closedState.page=p.page+1;void loadClosed(true);});previous.disabled=p.page<=1;next.disabled=p.page>=p.totalPages;closedPager.replaceChildren(status,size,previous,next);if(focus)table.focus({preventScroll:true});
 }
 async function loadClosed(focus=false){
  clearTimeout(searchTimer);const generation=++closedGeneration;
  if(closedState.releaseFrom&&closedState.releaseTo&&closedState.releaseFrom>closedState.releaseTo){closedError('实际上线开始日期不能晚于结束日期。');return;}
  const loading=node('p','note','正在读取完结版本…');loading.setAttribute('role','status');closedResults.setAttribute('aria-busy','true');closedResults.replaceChildren(loading);closedPager.replaceChildren();
  try{const records=await api(closedQuery());if(generation!==closedGeneration||!host.isConnected)return;renderClosed(records,focus);}catch(error){if(generation===closedGeneration&&host.isConnected)closedError('完结版本读取失败：'+error.message);}
 }
 function searchChanged(){closedState.search=closedSearch.value;closedState.page=1;clearTimeout(searchTimer);++closedGeneration;const loading=node('p','note','正在读取完结版本…');loading.setAttribute('role','status');closedResults.replaceChildren(loading);closedPager.replaceChildren();if(!composing)searchTimer=setTimeout(()=>{if(host.isConnected)void loadClosed();},250);}
 closedSearch.addEventListener('compositionstart',()=>{composing=true;});closedSearch.addEventListener('compositionend',()=>{composing=false;searchChanged();});closedSearch.addEventListener('input',searchChanged);
 closedFilters.addEventListener('submit',event=>{event.preventDefault();if(!composing){closedState.search=closedSearch.value;closedState.page=1;void loadClosed();}});
 for(const input of [releaseFrom,releaseTo])input.addEventListener('change',()=>{closedState.releaseFrom=releaseFrom.value;closedState.releaseTo=releaseTo.value;closedState.page=1;void loadClosed();});
 async function refresh(){
  const refreshRequest=++refreshGeneration,closedRequest=++closedGeneration;clearTimeout(searchTimer);
  try{
   const [versions,records]=await Promise.all([api('/api/versions'),api(closedQuery())]);
   if(refreshRequest!==refreshGeneration)return;

   const rows=versions.filter(v=>v.lifecycle==='enrolled').map(v=>{const row=node('tr'),name=node('td'),meta=v.sourceMetadata??{};name.append(node('strong',null,v.displayName),node('div','note','同步起点 '+formatDate(v.syncStartAt)),node('div','note',(v.ownerName||'负责人待确认')+' · '+({never:'待首次同步',running:'正在同步',succeeded:'同步成功',failed:'同步失败，已有数据保留'}[v.syncStatus]||'同步状态未知')));const actions=node('td','config-row-actions');if(editable){actions.append(button(v.resumePending?'重试恢复同步':v.syncStatus==='never'?'首次同步':v.syncStatus==='failed'?'重试同步':'同步',()=>syncOne(v)));if(!v.resumePending)actions.append(button('结束管理',e=>open(v,'release',e)));const remove=button('移除',e=>open(v,'remove',e));remove.disabled=v.hasManagementData!==false||v.resumePending;remove.title=remove.disabled?'已有管理数据，不可移除；误选请停止纳入':'尚无管理数据，可以移除';actions.append(remove);}row.append(name,node('td',null,day(meta.startDate)+' → '+day(meta.dueDate)),node('td',null,meta.status||'未知'),(()=>{const cell=node('td'),label=v.resumePending?'待恢复同步':v.syncStatus==='succeeded'?(meta.status==='closed'||meta.status==='已结束'?'待确认上线':'活跃'):'待同步核对';cell.append(node('span','pill '+(label==='活跃'?'green':'amber'),label));return cell;})(),actions);return row;});
   const table=buildTable('版本管理',['TB 版本','计划起止','TB 状态','本系统状态','操作'],rows,'暂无活跃版本');table.classList.add('lifecycle-table');table.querySelectorAll('th')[2].title='Teambition 中的版本状态，不代表已确认实际上线，也不会自动结束本系统管理。';
   if(closedRequest===closedGeneration)renderClosed(records);
   const stopped=node('section','lifecycle-records');stopped.append(node('h2',null,'停止纳入记录'));stopped.append(buildTable('停止纳入记录',['TB 版本','处理结果','时间','原因及留存','操作'],records.events.filter(e=>e.action==='stop').map(e=>{const row=node('tr'),v=versions.find(v=>v.id===e.managed_version_id),resume=records.events.find(r=>r.action==='resume'&&r.managed_version_id===e.managed_version_id&&r.occurred_at>e.occurred_at),actions=node('td'),detail=node('td');detail.append(node('div',null,e.reason),node('p','note','原跟踪起点：'+formatDate(e.details?.trackingStart)),node('p','note','已采集数据与操作记录保留；中断期间不补造过程。'));if(resume)detail.append(node('p','note','恢复时间：'+formatDate(resume.occurred_at)+' · 复核：'+(resume.details?.reviewSummary||'已保存')));if(editable&&v?.lifecycle==='stopped'&&!resume)actions.append(button('恢复纳入',ev=>open(v,'resume',ev)));else actions.textContent=resume?'已恢复':'—';row.append(node('td',null,e.display_name),node('td',null,resume?'已恢复纳入':'误选，停止纳入'),node('td',null,formatDate(e.occurred_at)),detail,actions);return row;}),'暂无停止纳入记录'));
   host.replaceChildren(table,node('p','note','误选且尚无管理数据可移除；已有数据的误选版本在结束管理中选择停止纳入。TB 状态或计划截止不自动结束管理。'),closed,...(records.events.some(e=>e.action==='stop')?[stopped]:[]));
  }catch(e){if(refreshRequest===refreshGeneration)host.replaceChildren(node('p','error-box',e.message),button('重试',refresh));}
 }

 async function openEnrollment(event){
  dialog.setAttribute('aria-label','选择版本');
  opener=event?.currentTarget??document.activeElement;dialog.replaceChildren(node('p',null,'正在读取 Teambition 候选版本…'));dialog.showModal();
  try{
   const [all,people,versions]=await Promise.all([candidates(),api('/api/version-people'),api('/api/versions')]);
   const choices=all.filter(c=>!versions.some(v=>v.sourceVersionId===c.versionId&&v.projectId===c.projectId&&v.lifecycle!=='removed'));
   const head=node('header','lifecycle-head');head.append(node('h2',null,'选择版本'),button('关闭',()=>dialog.close()));const body=node('div','lifecycle-body'),form=node('form','lifecycle-form');body.append(form);dialog.replaceChildren(head,body);
   const search=field(form,'搜索 Teambition 版本','search');search.required=false;const list=node('div','lifecycle-candidates'),review=node('div'),error=node('p','error-box');error.hidden=true;error.setAttribute('role','alert');form.append(list,review,error);
   const actions=node('footer','lifecycle-actions'),save=button('确认启用',()=>{},'button primary');save.type='submit';save.disabled=true;actions.append(button('取消',()=>dialog.close()),save);form.append(actions);
   const scroll=node('div','lifecycle-scroll');scroll.append(...[...form.children].filter(child=>child!==actions));form.prepend(scroll);
   let chosen=null,owner,reason,confirmed;
   function draw(){list.replaceChildren();for(const choice of choices.filter(c=>c.versionName.toLocaleLowerCase().includes(search.value.toLocaleLowerCase()))){const item=button('',()=>{chosen=choice;draw();drawReview();},'lifecycle-candidate');item.classList.toggle('active',choice===chosen);item.setAttribute('aria-pressed',String(choice===chosen));item.append(node('strong',null,choice.versionName),node('span','note',day(choice.startDate)+' → '+day(choice.dueDate)),node('span','note',choice.projectName));list.append(item);}if(!list.children.length)list.append(node('p','note','暂无可选择版本'));}
   async function drawReview(){review.replaceChildren();const box=section(review,'选择的版本 · '+chosen.versionName);box.append(node('p','note','同步起点：启用确认时刻。正式纳入后读取当前工单结构与状态；当前任务数量和待配置问题以本次真实只读预览为准；纳入后仍会再次同步。'));
    owner=field(box,'版本负责人','select');const placeholder=node('option',null,'请选择负责人');placeholder.value='';owner.append(placeholder);for(const person of people){const option=node('option',null,person.displayName);option.value=person.id;owner.append(option);}if(!people.length){const option=node('option',null,'暂无已核实负责人');option.value='';owner.append(option);}
    box.append(node('p','note','管理范围：'+chosen.projectName+' / '+chosen.versionName));

    box.append(node('p','note','启用前的流转与历时不自动追溯。字段和状态的待配置问题在首次真实同步后显示，不伪造验证通过。'));
    reason=field(box,'核对依据与纳入原因','textarea');reason.maxLength=500;confirmed=check(box,'已核对版本身份、负责人、管理范围与规则');save.disabled=true;
    const snapshotBox=section(box,'当前工单快照');reason.closest('label').before(snapshotBox);const selected=chosen;
    async function read(){snapshotBox.replaceChildren(node('p','note','正在读取真实工单结构与状态，不会纳入或修改版本…'));save.disabled=true;
     try{const preview=await api('/api/versions/enrollment-preview',{method:'POST',body:{projectId:selected.projectId,versionId:selected.versionId}});if(chosen!==selected)return;
      snapshotBox.replaceChildren(node('h3',null,'当前工单快照'),node('p',null,preview.itemCount+' 张工单 · '+preview.coreRequirementCount+' 个核心需求'),node('p','note','待配置问题 '+preview.issues.length+' 张 · 读取时间 '+formatDate(preview.readAt)));
      for(const [key,label] of [['foundation','基础流程'],['detail','细节完整']])snapshotBox.append(node('p','note',label+'：'+(preview.resolvedRules?.[key]?.value?.join('、')||(key==='detail'?'无额外职能':'待确认'))));
      for(const item of preview.issues)snapshotBox.append(node('p','note',item.title+' · '+item.id+'：'+item.issues.join('、')));save.disabled=!people.length;
     }catch(e){if(chosen!==selected)return;snapshotBox.replaceChildren(node('p','error-box',e.message),button('重试读取快照',read));}
    }await read();
   }
   search.addEventListener('input',draw);draw();
   form.addEventListener('submit',async e=>{e.preventDefault();if(!chosen||!form.reportValidity())return;save.disabled=true;error.hidden=true;let saved;
    try{saved=await api('/api/versions',{method:'POST',body:{projectId:chosen.projectId,versionId:chosen.versionId,ownerId:owner.value,reason:reason.value}});}catch(e){error.hidden=false;error.textContent=e.message+'；输入已保留。请求中断时先刷新核对是否已纳入。';save.disabled=false;return;}
    dialog.close();await syncOne({id:saved.id,displayName:chosen.versionName},'首次纳入后获取当前工单结构与状态');try{await onChanged();await refresh();}catch(e){host.prepend(node('p','error-box','版本已纳入，页面刷新失败，请刷新核对；无需重复纳入。'));}
   });
  }catch(e){dialog.replaceChildren(node('p','error-box',e.message),button('重试',()=>{dialog.close();openEnrollment();}),button('关闭',()=>dialog.close()));}
 }
 return {refresh,openEnrollment};
}
