// Version management uses normal DOM components; prototype scripts are not loaded here.
export function setupVersionLifecycle({api,node,button,buildTable,formatDate,host,forms,editable,onChanged,syncOne}){
 const dialog=node('dialog','config-v2-dialog lifecycle-dialog');dialog.setAttribute('aria-label','版本管理');forms.append(dialog);
 let opener=null;host.tabIndex=-1;
 dialog.addEventListener('close',()=>{if(opener?.isConnected)opener.focus();else host.focus({preventScroll:true});});
 dialog.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();}});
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
 async function refresh(){
  try{
   const [versions,records]=await Promise.all([api('/api/versions'),api('/api/version-lifecycle')]);

   const rows=versions.filter(v=>v.lifecycle==='enrolled').map(v=>{const row=node('tr'),name=node('td'),meta=v.sourceMetadata??{};name.append(node('strong',null,v.displayName),node('div','note','同步起点 '+formatDate(v.syncStartAt)),node('div','note',(v.ownerName||'负责人待确认')+' · '+({never:'待首次同步',running:'正在同步',succeeded:'同步成功',failed:'同步失败，已有数据保留'}[v.syncStatus]||'同步状态未知')));const actions=node('td','config-row-actions');if(editable){actions.append(button(v.resumePending?'重试恢复同步':v.syncStatus==='never'?'首次同步':v.syncStatus==='failed'?'重试同步':'同步',()=>syncOne(v)));if(!v.resumePending)actions.append(button('结束管理',e=>open(v,'release',e)));const remove=button('移除',e=>open(v,'remove',e));remove.disabled=v.hasManagementData!==false||v.resumePending;remove.title=remove.disabled?'已有管理数据，不可移除；误选请停止纳入':'尚无管理数据，可以移除';actions.append(remove);}row.append(name,node('td',null,day(meta.startDate)+' → '+day(meta.dueDate)),node('td',null,meta.status||'未知'),(()=>{const cell=node('td'),label=v.resumePending?'待恢复同步':v.syncStatus==='succeeded'?(meta.status==='closed'||meta.status==='已结束'?'待确认上线':'活跃'):'待同步核对';cell.append(node('span','pill '+(label==='活跃'?'green':'amber'),label));return cell;})(),actions);return row;});
   const table=buildTable('版本管理',['TB 版本','计划起止','TB 状态','本系统状态','操作'],rows,'暂无活跃版本');table.classList.add('lifecycle-table');table.querySelectorAll('th')[2].title='Teambition 中的版本状态，不代表已确认实际上线，也不会自动结束本系统管理。';
   const closed=node('section','lifecycle-records');closed.append(node('h2',null,'完结版本'));closed.append(buildTable('完结版本',['TB 版本','结束结果','实际上线时间','历史统计','留存处理'],records.closures.map(c=>{const row=node('tr'),archive=node('td');archive.append(node('span',null,c.archive_selected?'已纳入历史留档':'未纳入历史留档'));if(editable&&c.outcome==='release'){archive.append(document.createTextNode(' '),button('调整',e=>open({id:c.managed_version_id},'archive',e)));}const retained=node('td');retained.append(node('div',null,c.outcome==='release'?'遗留 '+(c.evidence?.legacy?.length??'未知')+' 张已逐项确认':'风险与异常：'+(c.evidence?.riskDisposition||'已留存')+'；遗留：'+(c.evidence?.legacyDisposition||'已留存')));for(const kind of ['legacy','risks','critical','anomalies'])for(const entry of c.evidence?.[kind]??[])retained.append(node('div','note',(entry.title||entry.id)+'：'+(kind==='critical'?entry.evidence:[entry.owner,entry.plan,entry.impact,kind==='anomalies'?'受影响历史指标不可计算':''].filter(Boolean).join(' · '))));if(c.evidence?.reason)retained.append(node('p','note','原因：'+c.evidence.reason));retained.append(node('p','note','确认时间：'+formatDate(c.closed_at)));row.append(node('td',null,c.display_name),node('td',null,c.outcome==='release'?'已上线结束':'未上线终止'),node('td',null,c.actual_release_day?day(c.actual_release_day):'不适用'),archive,retained);return row;}),'暂无完结版本'));
   const stopped=node('section','lifecycle-records');stopped.append(node('h2',null,'停止纳入记录'));stopped.append(buildTable('停止纳入记录',['TB 版本','处理结果','时间','原因及留存','操作'],records.events.filter(e=>e.action==='stop').map(e=>{const row=node('tr'),v=versions.find(v=>v.id===e.managed_version_id),resume=records.events.find(r=>r.action==='resume'&&r.managed_version_id===e.managed_version_id&&r.occurred_at>e.occurred_at),actions=node('td'),detail=node('td');detail.append(node('div',null,e.reason),node('p','note','原跟踪起点：'+formatDate(e.details?.trackingStart)),node('p','note','已采集数据与操作记录保留；中断期间不补造过程。'));if(resume)detail.append(node('p','note','恢复时间：'+formatDate(resume.occurred_at)+' · 复核：'+(resume.details?.reviewSummary||'已保存')));if(editable&&v?.lifecycle==='stopped'&&!resume)actions.append(button('恢复纳入',ev=>open(v,'resume',ev)));else actions.textContent=resume?'已恢复':'—';row.append(node('td',null,e.display_name),node('td',null,resume?'已恢复纳入':'误选，停止纳入'),node('td',null,formatDate(e.occurred_at)),detail,actions);return row;}),'暂无停止纳入记录'));
   host.replaceChildren(table,node('p','note','误选且尚无管理数据可移除；已有数据的误选版本在结束管理中选择停止纳入。TB 状态或计划截止不自动结束管理。'),closed,...(records.events.some(e=>e.action==='stop')?[stopped]:[]));
  }catch(e){host.replaceChildren(node('p','error-box',e.message),button('重试',refresh));}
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
