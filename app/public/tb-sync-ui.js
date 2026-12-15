export function setupTbSyncProgress({api,node,button,host,control,versionSelect,onDataChanged,showMessage,editable}){
 const panel=node('section','tb-sync-progress');panel.setAttribute('aria-label','TB同步进度');panel.setAttribute('aria-live','polite');panel.hidden=true;host.after(panel);
 const controls=node('div','tb-sync-controls');control.before(controls);controls.append(control);
 const toggle=button('展开同步进度',()=>{collapsed=!collapsed;updateVisibility();},'tb-sync-toggle');
 toggle.setAttribute('data-sync-toggle','');toggle.setAttribute('aria-controls','tb-sync-progress');controls.append(toggle);panel.id='tb-sync-progress';
 let jobs=[],timer,busy=false,stopped=false,loaded=false,readFailed=false,revision=0,collapsed=true;
 function updateVisibility(available=!toggle.hidden){toggle.hidden=!available;panel.hidden=collapsed||!available;toggle.textContent=collapsed?'展开同步进度':'收起同步进度';toggle.setAttribute('aria-expanded',String(!panel.hidden));}
 updateVisibility(false);
 const active=j=>['queued','current','history'].includes(j.status);
 const scoped=()=>{
  const ids=new Set(Array.from(versionSelect.options,o=>o.value));
  return jobs.filter(j=>j.status!=='cancelled'&&ids.has(j.managed_version_id));
 };
 const signature=list=>JSON.stringify(list.map(j=>[j.id,j.current_status,j.completed,j.failed,j.status]));
 function render(){
  if(readFailed)return;
  const focused=panel.contains(document.activeElement)?{toggle:document.activeElement.hasAttribute('data-sync-toggle'),text:document.activeElement.textContent,job:document.activeElement.closest('[data-job]')?.dataset.job}:null;
  panel.replaceChildren();const visible=scoped().filter(j=>!versionSelect.value||j.managed_version_id===versionSelect.value);
  updateVisibility(visible.length>0);
  if(!visible.length){control.disabled=busy;control.textContent='获取最新TB';return;}
  const details=node('div','tb-sync-progress-details');details.id='tb-sync-progress-details';
  const summary=visible.some(active)?'同步中':visible.some(j=>j.status==='failed')?'同步未完成':visible.every(j=>j.status==='completed')?'获取完成':'已停止';
  const head=node('div','tb-sync-progress-head');head.append(node('strong',null,'TB 同步进度'),node('span',null,summary),button('刷新进度',()=>poll(true),'button small'));panel.append(head,details);
  for(const job of visible){
   const row=node('div','tb-sync-progress-row');row.dataset.job=job.id;row.append(node('strong',null,job.versionName));
   const current={pending:'等待获取',running:'正在获取',completed:'已更新',failed:'获取失败'}[job.current_status]||'未知';
   const history=job.status==='cancelled'?'已停止':job.current_status!=='completed'?'等待当前数据，数量待确认':job.status==='completed'?'已完成 '+job.completed+' / '+job.total+' 张工单':'已完成 '+job.completed+' / '+job.total+' 张工单'+(job.failed?'，'+job.failed+' 张失败':job.running?'，正在读取':'，等待继续');
   row.append(node('span',null,'当前工单数据：'+current),node('span',null,'历史动态：'+history));
   if(job.status==='completed')row.append(node('span','sync-complete','获取完成 · '+new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit',timeZone:'Asia/Shanghai'}).format(new Date(job.finished_at))));
   if(active(job))row.append(node('span','note','已用 '+Math.max(0,Math.floor((Date.now()-new Date(job.requested_at))/1000))+' 秒；完整读取后更新，不预估完成时刻。'));
   if(job.skipped)row.append(node('span','note',job.skipped+' 张工单已移出范围，本轮不再读取其历史。'));
   if(job.error_detail)row.append(node('span','error-box',job.error_detail));
   if(job.status==='failed'&&editable)row.append(button('重试失败项',async()=>{try{await api('/api/tb-sync/'+job.id+'/retry',{method:'POST',body:{}});await poll(true);}catch(e){showMessage(e.message,'error');}},'button small'));
   for(const failure of job.failures??[])row.append(node('span','note',(failure.key||failure.sourceTaskId)+' '+failure.title+'：'+failure.detail));
   details.append(row);
  }
  if(focused){const target=focused.toggle?toggle:[...panel.querySelectorAll('button')].find(b=>b.textContent===focused.text&&b.closest('[data-job]')?.dataset.job===focused.job);(target??panel.querySelector('button'))?.focus({preventScroll:true});}
  control.disabled=busy||visible.some(active);control.textContent=visible.some(active)?'同步中…':'获取最新TB';
 }
 async function poll(force=false){
  clearTimeout(timer);if(stopped)return;const request=++revision;
  try{const data=await api('/api/tb-sync');if(request!==revision)return;
   const previous=scoped();jobs=data.jobs;const current=scoped();
   const changed=loaded&&signature(previous)!==signature(current);loaded=true;readFailed=false;render();
   if(changed&&current.length&&current.every(j=>j.status==='completed')){await onDataChanged({automatic:true});showMessage('当前工单数据和历史动态均已同步，获取完成。','success');}
  }catch(e){if(request!==revision)return;readFailed=true;updateVisibility(true);panel.replaceChildren(node('p','error-box','同步进度读取失败：'+e.message+'；任务不会因此取消。'),button('重试读取进度',()=>poll(true),'button small'));if(e.status===401){stopped=true;control.disabled=true;}}
  finally{if(!stopped&&request===revision)timer=setTimeout(()=>poll(),scoped().some(active)?3000:15000);}
 }
 versionSelect.addEventListener('change',render);
 new MutationObserver(render).observe(versionSelect,{childList:true});
 return {refresh:poll,async start(versionIds){busy=true;control.disabled=true;try{await api('/api/tb-sync',{method:'POST',body:{versionIds}});showMessage('已安排同步；可展开同步进度查看当前数据和历史动态。','info');}catch(e){showMessage('同步请求结果待核对：'+e.message+'。先查看进度，避免重复操作。','error');}finally{busy=false;await poll(true);}}};
}
