import {setupQuestionnaire} from './questionnaire-ui.js';
export function formatNextCollection(at){
  if(!at||!Number.isFinite(new Date(at).getTime()))return '暂无法确定';
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(at)).map(p=>[p.type,p.value]));
  const day=parts.year+'-'+parts.month+'-'+parts.day,weekday=new Date(day+'T00:00:00Z').getUTCDay();
  return day+' '+parts.hour+':'+parts.minute+'（'+['日','一','二','三','四','五','六'][weekday]+'）';
}
// Both entry points render the same server projection; no qualification or risk rules live here.
export function setupProgressFeedback({api,node,button,link,buildTable,formatDate,openTask,navigate,requirementsHash}) {
  const pushQuestionnaire=setupQuestionnaire({api,node,button,link,formatDate});
  const query=()=>new URLSearchParams(location.hash.split('?')[1]||'');
  const currentHash=()=>location.hash;
  const setQuery=(key,value)=>{const parts=location.hash.split('?'),p=new URLSearchParams(parts[1]||'');if(value==null)p.delete(key);else p.set(key,value);history.replaceState(null,'',parts[0]+(p.size?'?'+p:''));};
  function drawer(title,kind,trigger,onClose=()=>{}) {
    const dialog=node('dialog','progress-feedback-drawer '+kind);dialog.setAttribute('aria-label',title);
    const head=node('div','feedback-drawer-head'),close=button('×',()=>dialog.close(),'feedback-drawer-close');close.setAttribute('aria-label','关闭'+title);head.append(node('div','breadcrumbs',kind==='unknown-drawer'?'行动中心 / 风险未知工单':kind.includes('collection-time')?'需求 / 进度反馈':'工作单 / 反馈记录'),close);
    const body=node('div');dialog.append(head,node('h2',null,title),body);document.body.append(dialog);
    const closeOnNavigate=()=>dialog.close();window.addEventListener('hashchange',closeOnNavigate);
    dialog.addEventListener('click',e=>{const b=dialog.getBoundingClientRect();if(e.target===dialog&&(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom))dialog.close();});
    dialog.addEventListener('close',()=>{window.removeEventListener('hashchange',closeOnNavigate);dialog.remove();onClose();if(trigger?.isConnected)trigger.focus({preventScroll:true});},{once:true});
    dialog.showModal();return {dialog,body};
  }
  const empty=text=>node('span','feedback-empty',text);
  function validFeedback(value) {
    const cell=node('div','feedback-stack');
    if(!value)return empty('暂无有效反馈');
    cell.append(node('b',null,(value.progressPercent==null?'进度未知':value.progressPercent+'%')+' · '+(value.situation||'当前情况未知')),node('small',null,formatDate(value.submittedAt)+' 提交'+(value.help?' · '+value.help:'')));
    return cell;
  }
  function latestFeedback(item) {
    const value=item.latestSubmission;if(!value)return empty('暂无提交');
    const cell=node('div','feedback-stack');cell.append(node('b',null,formatDate(value.submittedAt)+' 提交'),node('small',null,value.id===item.latestValidFeedback?.id?'与最新有效反馈一致':[value.validationResult,...value.reasons].filter(Boolean).join('；')));return cell;
  }
  function workitem(item) {
    const open=button('',event=>openTask(item,event.currentTarget),'feedback-object');open.append(node('b',null,item.workItemNumber),node('span',null,item.workItemName||'名称未知'));return open;
  }
  function feedbackRecord(value,adoptionLabel=null) {
    if(!value)return node('p','record-empty','暂无记录');
    const card=node('article','record-card '+(value.adopted?'accepted':'rejected'));
    card.append(node('b',null,value.progressPercent==null?'提交进度：'+(value.submittedProgress||'未知'):value.progressPercent+'% · '+(value.situation||'情况未知')),node('span',null,formatDate(value.submittedAt)+' · 提交人：'+value.submitterName+' · '+value.validationResult+' · '+(adoptionLabel||(value.adopted?'曾采用':'未采用'))),node('p',null,value.note||'未提供补充内容'));
    if(value.submittedTaskNumber||value.submittedTaskName)card.append(node('p',null,'表单工单：'+(value.submittedTaskNumber||'未提供')+' · '+(value.submittedTaskName||'未提供')));
    if(value.feedbackRecord)card.append(node('p',null,'反馈记录：'+value.feedbackRecord));
    if(value.reasons?.length)card.append(node('p',null,'校验说明：'+value.reasons.join('；')));
    return card;
  }
  function records(item,trigger) {
    const {dialog,body}=drawer(item.workItemName+' · 反馈记录','feedback-record-drawer',trigger);
    const load=async()=>{body.replaceChildren(node('p','note','正在读取反馈记录…'));try{const data=await api('/api/progress-feedback/'+item.versionId+'/items/'+item.workItemId);if(!dialog.open)return;
      body.replaceChildren(node('p','note','只读展示已保存的提交及采用记录；未采用提交不会覆盖有效反馈。'));
      for(const [title,values] of [['最新有效反馈',[data.latestValidFeedback]],['最近收到的提交',[data.latestSubmission]],['历史有效反馈',data.history],['未采用提交',data.unadopted]]) {
        body.append(node('h3',null,title));if(!values?.length)body.append(node('p','record-empty','暂无记录'));else for(const value of values)body.append(feedbackRecord(value,title==='最新有效反馈'?'当前采用':null));
      }
    }catch(error){if(dialog.open)body.replaceChildren(node('p','error-box','反馈记录读取失败：'+error.message),button('重试',load,'button small'));}};void load();
  }
  function actions(item,compact=false) {
    const cell=node('div','feedback-actions');if(!compact)cell.append(button('查看工作单',event=>openTask(item,event.currentTarget),'row-link'));cell.append(button('查看反馈记录',event=>records(item,event.currentTarget),'row-link'));
    if(!compact&&item.canPushQuestionnaire)cell.append(button('推送反馈问卷',event=>pushQuestionnaire(item,event.currentTarget),'row-link'));
    const names={people:'处理人员映射',status:'处理状态映射',plan:'补充计划时间',review:'核对提交',feedback:'查看采集说明',anomaly:'查看异常'};
    const type=item.suggestedActionType;
    if(item.actionTarget)cell.append(link(names[type]||'查看异常',item.actionTarget,'row-link'));
    else if(type==='review')cell.append(button('核对提交',()=>navigate('#/anomalies?version='+encodeURIComponent(item.versionId)),'row-link'));
    else if(type==='plan'){const disabled=button('补充计划时间',()=>{},'row-link');disabled.disabled=true;cell.append(disabled,node('small',null,'请在 Teambition 原工单补充后同步'));
    }else if(type==='people'||type==='status')cell.append(node('small',null,'请联系管理员处理'+(type==='people'?'人员映射':'状态映射')));
    return cell;
  }
  function risk(item) {const cell=node('div');cell.append(node('span','feedback-badge '+({高风险:'critical',需关注:'warning',正常:'success',待开始:'muted',未知:'unknown'}[item.riskLevel]||'unknown'),item.riskApplicable===false?'不适用':item.riskLevel));if(item.riskUnknownReason)cell.append(node('small',null,item.riskUnknownReason));return cell;}
  function collectionInfo(item,trigger){
    const {body}=drawer('下一次采集时间说明','feedback-record-drawer collection-time-drawer',trigger);
    body.append(node('p','note','按当前采集规则和工作日历预计，使用北京时间；不代表已发送通知或已执行采集。'));
    if(!item)return;
    const value=item.nextCollection;
    body.append(node('p',null,'下一次采集时间：'+formatNextCollection(value?.at)));
    const source={system:'系统默认',version:'继承版本配置',requirement:'使用本需求配置'}[value?.ruleSource]||'待确认';
    body.append(node('p',null,'规则来源：'+source));
    if(Array.isArray(value?.schedules))body.append(node('p',null,'采集规则：'+value.schedules.map(s=>'周'+['','一','二','三','四','五','六','日'][s.day]+' '+s.time).join('、')));
    if(value?.reason)body.append(node('p','note',value.reason));
  }
  function requirementTab({wrap,overview,version,requirement,current}) {
    const original=[...wrap.children].filter(child=>child!==overview&& !child.classList.contains('requirement-header'));
    const tabs=node('div','feedback-tabs');tabs.setAttribute('role','group');tabs.setAttribute('aria-label','需求详情视图');
    const panel=node('section','card feedback-panel');panel.setAttribute('aria-label','进度反馈');
    let mode=current.tab==='feedback'?'feedback':'overview',scope=query().get('scope')==='all'?'all':'needed',data=null,loading=false;
    let refreshTimer,timeCells=new Map();
    const focusId=query().get('focus');
    const openOverview=button('需求概览',()=>switchMode('overview'));
    const openFeedback=button('进度反馈',()=>switchMode('feedback'));
    tabs.append(openOverview,openFeedback);overview.after(tabs);wrap.append(panel);
    const back=query().get('fromAction');
    if(back?.startsWith('#/action'))tabs.before(button('返回行动中心',()=>navigate(back),'button small feedback-back'));
    function collectionCell(item){
      const cell=node('div','next-collection-cell');timeCells.set(item.workItemId,cell);updateCollectionCell(cell,item);return cell;
    }
    function updateCollectionCell(cell,item){
      const time=button(formatNextCollection(item.nextCollection?.at),event=>collectionInfo(item,event.currentTarget),'row-link next-collection-time');
      time.title='查看采集规则与来源';cell.replaceChildren(time);
      if(item.nextCollection?.refreshFailed)cell.append(button('重试',()=>{void refreshTimes();},'row-link'));
    }
    function scheduleRefresh(){
      clearTimeout(refreshTimer);
      if(!panel.isConnected||mode!=='feedback'||scope!=='needed'||!data)return;
      const stamps=data.items.filter(i=>i.requirementId===requirement.id&&i.collectionStatus==='需要采集').map(i=>Date.parse(i.nextCollection?.at)).filter(Number.isFinite);
      const base=Date.parse(data.calculatedAt),next=stamps.length?Math.min(...stamps)-base:60000;
      const delay=Number.isFinite(next)?Math.min(60000,Math.max(250,next+250)):60000;
      refreshTimer=setTimeout(()=>{if(!panel.isConnected||mode!=='feedback'||scope!=='needed')return;if(document.hidden){scheduleRefresh();return;}void refreshTimes();},delay);
    }
    async function refreshTimes(){
      if(loading||!panel.isConnected||mode!=='feedback'||scope!=='needed')return;
      loading=true;
      try{
        const fresh=await api('/api/progress-feedback/'+version.id);
        if(!panel.isConnected||mode!=='feedback'||scope!=='needed')return;
        const items=fresh.items.filter(i=>i.requirementId===requirement.id&&i.collectionStatus==='需要采集');
        const sameRows=items.length===timeCells.size&&items.every(i=>{
          const old=data.items.find(o=>o.workItemId===i.workItemId);
          return timeCells.has(i.workItemId)&&old?.followUp===i.followUp&&old.latestValidFeedback?.id===i.latestValidFeedback?.id&&old.latestSubmission?.id===i.latestSubmission?.id;
        });data=fresh;
        if(sameRows){for(const item of items)updateCollectionCell(timeCells.get(item.workItemId),item);}else draw();
      }catch(error){
        if(!panel.isConnected||mode!=='feedback'||scope!=='needed')return;
        for(const item of data.items){const cell=timeCells.get(item.workItemId);if(cell){item.nextCollection={at:null,refreshFailed:true,reason:'时间更新失败：'+error.message};updateCollectionCell(cell,item);}}
        data.calculatedAt=new Date().toISOString();
      }finally{loading=false;scheduleRefresh();}
    }
    function draw(){
      clearTimeout(refreshTimer);timeCells=new Map();
      panel.replaceChildren(node('div','section-title','子工单进度反馈'));
      const toolbar=node('div','feedback-toolbar');
      for(const [key,label] of [['needed','需要采集'],['all','全部子单']]){const b=button(label,()=>{scope=key;setQuery('scope',key==='all'?'all':null);draw();},'feedback-filter'+(scope===key?' active':''));b.setAttribute('aria-pressed',String(scope===key));toolbar.append(b);}
      toolbar.append(node('span','note','全部子单包含待开始、暂无法采集和无需采集的工单'));panel.append(toolbar);
      if(!data){panel.append(node('p','note','正在读取反馈情况…'));return;}
      const items=data.items.filter(i=>i.requirementId===requirement.id&&(scope==='all'||i.collectionStatus==='需要采集'));
      const rows=items.map(item=>{const row=node('tr');row.dataset.feedbackRow=item.workItemId;if(item.workItemId===focusId)row.classList.add('is-focused');
        const cells=[workitem(item),node('span',null,item.functionName),node('span',null,item.actualExecutorName)];
        const collection=node('div');collection.append(node('span','feedback-badge '+(item.collectionStatus==='需要采集'?'info':item.collectionStatus==='暂无法采集'?'warning':'muted'),item.collectionStatus),node('small',null,item.collectionStatusReason));
        if(item.followUp)collection.append(node('small',null,item.followUp));
        cells.push(collection);if(scope==='needed')cells.push(collectionCell(item));
        cells.push(validFeedback(item.latestValidFeedback),latestFeedback(item),node('span',null,item.feedbackHandlingStatus),risk(item),actions(item));
        for(const content of cells){const cell=node('td');cell.append(content);row.append(cell);}return row;});
      const columns=['工单','职能','实际执行者','采集状态',...(scope==='needed'?['下一次采集时间']:[]),'最新有效反馈','最近收到的提交','反馈处理情况','风险判断','操作'];
      const table=buildTable('子工单进度反馈',columns,rows,scope==='needed'?'暂无需要采集的工单':'暂无子工单');table.classList.add('feedback-table-scroll');table.querySelector('table').classList.add('feedback-table');
      if(scope==='needed'){
        table.querySelector('table').classList.add('with-collection-time');
      }
      panel.append(table);scheduleRefresh();
      if(focusId)requestAnimationFrame(()=>{const target=[...panel.querySelectorAll('[data-feedback-row]')].find(r=>r.dataset.feedbackRow===focusId);if(target){target.scrollIntoView({block:'center',inline:'nearest'});target.querySelector('button')?.focus({preventScroll:true});}});
    }
    async function load(){if(loading)return;loading=true;try{data=await api('/api/progress-feedback/'+version.id);if(panel.isConnected)draw();}catch(error){if(panel.isConnected)panel.replaceChildren(node('p','error-box','反馈情况读取失败：'+error.message),button('重试',()=>{void load();},'button small'));}finally{loading=false;}}
    function switchMode(value){mode=value;setQuery('tab',mode==='feedback'?'feedback':null);apply();}
    function apply(){clearTimeout(refreshTimer);openOverview.classList.toggle('active',mode==='overview');openFeedback.classList.toggle('active',mode==='feedback');openOverview.setAttribute('aria-pressed',String(mode==='overview'));openFeedback.setAttribute('aria-pressed',String(mode==='feedback'));for(const child of original)child.hidden=mode==='feedback';panel.hidden=mode!=='feedback';if(mode==='feedback'){draw();if(!data)void load();}}
    apply();
  }
  function unknownEntry({head,contexts,current,functions=[]}) {
    const holder=node('div','unknown-head-actions');holder.append(head.lastElementChild);head.append(holder);
    const trigger=button('风险未知工单',()=>open(),'unknown-trigger');holder.append(trigger);
    let data=[],error=null,loaded=false,inFlight=null,unknownDialog=null;
    const read=()=>{if(inFlight)return inFlight;inFlight=(async()=>{const results=await Promise.allSettled(contexts.map(c=>api('/api/progress-feedback/'+c.version.id)));loaded=true;
      data=results.flatMap(r=>r.status==='fulfilled'?r.value.items:[]).filter(i=>i.riskApplicable!==false&&i.riskLevel==='未知'&&(!functions.length||functions.includes(i.functionName)));
      error=results.some(r=>r.status==='rejected')?'部分版本反馈数据读取失败，未知总数无法确认':null;
      trigger.textContent=error?'风险未知工单（读取失败）':data.length+' 张工单风险未知';
    })().finally(()=>{inFlight=null;});return inFlight;};
    function open(){
      if(unknownDialog?.open)return;
      let filter=query().get('unknown')||'all';if(!['all','need_feedback','review_submission','config_or_data'].includes(filter))filter='all';
      setQuery('unknown',filter);
      const {dialog,body}=drawer('风险未知工单','unknown-drawer',trigger,()=>{unknownDialog=null;if(location.hash.startsWith('#/action'))setQuery('unknown',null);});
      unknownDialog=dialog;
      function goRequirement(item){const back=currentHash(),target=requirementsHash(item.versionId,item.requirementId),p=new URLSearchParams(target.split('?')[1]);p.set('tab','feedback');p.set('scope','all');p.set('focus',item.workItemId);p.set('fromAction',back);navigate('#/requirements?'+p);}
      function draw(){if(!loaded){body.replaceChildren(node('p','note','正在读取风险未知工单…'));return;}body.replaceChildren(node('p','note','未知不等于未反馈，也不代表已经存在风险。分类来自后端当前资格和反馈证据。'));
        const filters=node('div','unknown-filters');filters.setAttribute('role','group');filters.setAttribute('aria-label','风险未知工单筛选');
        for(const [key,label] of [['all','全部未知工单'],['need_feedback','需要推进反馈'],['review_submission','需要核对提交'],['config_or_data','需要处理配置或数据']]){const b=button(label+' '+data.filter(i=>key==='all'||i.primaryUnknownCategory===key).length,()=>{filter=key;setQuery('unknown',filter);draw();},'feedback-filter'+(filter===key?' active':''));b.setAttribute('aria-pressed',String(filter===key));filters.append(b);}body.append(filters);
        if(error)body.append(node('p','error-box',error),button('重试',async()=>{await read();if(dialog.open)draw();},'button small'));
        const items=data.filter(i=>filter==='all'||i.primaryUnknownCategory===filter);
        const groups=new Map();for(const i of items){const key=i.versionId+'/'+i.requirementId;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(i);}
        for(const group of groups.values()){
          const section=node('section','unknown-group'),header=node('div','unknown-group-head');header.append(button(group[0].requirementName,()=>goRequirement(group[0]),'row-link'),node('span',null,group[0].versionName+' · '+group.length+' 张'));section.append(header);
          const rows=group.map(item=>{const row=node('tr');row.dataset.unknownRow=item.workItemId;
            const executor=node('div');executor.append(node('span',null,item.functionName),node('small',null,item.actualExecutorName));const reason=node('div');reason.append(node('b',null,item.riskUnknownReason||'原因待核对'));if(item.additionalUnknownReasons.length)reason.append(node('small',null,'其他原因：'+item.additionalUnknownReasons.join('；')));
            const operations=actions(item,true);operations.append(button('查看需求反馈',()=>goRequirement(item),'row-link'));
            for(const content of [workitem(item),executor,validFeedback(item.latestValidFeedback),latestFeedback(item),reason,operations]){const cell=node('td');cell.append(content);row.append(cell);}return row;});
          const table=buildTable('风险未知工单明细',['工单','职能 / 执行者','最新有效反馈','最近提交','未知原因','处理入口'],rows,'暂无工单');table.classList.add('unknown-table-scroll');section.append(table);body.append(section);
        }
        if(!items.length&&!error)body.append(node('p','record-empty','当前筛选下暂无风险未知工单'));
      }
      draw();if(!loaded)void read().then(()=>{if(dialog.open)draw();});
    }
    void read().then(()=>{if(query().has('unknown')&&location.hash.startsWith('#/action')&&trigger.isConnected)open();});
    return trigger;
  }
  return {requirementTab,unknownEntry};
}
