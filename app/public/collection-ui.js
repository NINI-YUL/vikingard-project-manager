import {setupQuestionnaire} from './questionnaire-ui.js';

const roundName=x=>x.roundNo?'第'+x.roundNo+'轮':'未发起';
const canResend=x=>!!(x.retryJobId||x.skippedDecisionId);
const done=x=>x.feedback==='本轮已反馈';
const quickFilters={
  '全部任务':()=>true,
  '待发送':x=>x.future&&x.delivery==='待发送',
  '暂缓发送':x=>x.delivery==='暂缓发送',
  '可补发':canResend,
  '发送异常':x=>['发送失败','结果未知','已跳过'].includes(x.delivery)||x.review?.kind==='reminder',
  '未收到反馈':x=>!x.future&&!done(x),
  '已提醒仍未反馈':x=>x.reminded&&!done(x),
  '待跟进':x=>x.follow,
  '已完成反馈':done
};
const labels={delivery:'全部发送结果',feedback:'全部反馈状态',person:'全部执行者',req:'全部需求',reminder:'全部提醒状态',mode:'全部发送方式'};
const bj=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',dateStyle:'short'});
const stamp=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const time=value=>value?bj.format(new Date(value)).slice(5).replace('-','/')+' '+stamp.format(new Date(value)):'–';

export async function renderCollection({page,api,node,button,link,formatDate,live,escalationReview,version}){
  page.append(document.getElementById('collection-template').content.cloneNode(true));
  const $=id=>page.querySelector('#'+id);
  const openReview=setupQuestionnaire({api,node,button,link,formatDate});
  const status=node('div','note');
  status.setAttribute('role','status');
  $('collection').before(status);
  const selected=new Set();
  let loadWarning='',records=[],followUps=[],scope=[],reviews=[],quick='全部任务',index=1,revision=0;
  const plain=(text,fn)=>button(text,fn,'plain');
  const checkbox=label=>{
    const box=node('input');box.type='checkbox';box.setAttribute('aria-label',label);return box;
  };
  const pill=text=>{
    const style=['发送成功','本轮已反馈'].includes(text)?'good':text==='发送失败'?'bad':
      ['暂缓发送','结果未知','未反馈','本轮反馈未更新','已跳过'].includes(text)?'warn':'blue';
    return node('span','tag '+style,text);
  };
  function clear(){
    for(const key in labels)$(key).value='';
    $('query').value='';quick='全部任务';
  }
  function change(){index=1;selected.clear();paint();}
  function reset(){
    page.querySelector('[name=roundRange][value=latest]').checked=true;
    clear();$('advanced').hidden=true;$('period').value='今日';load();
  }
  async function load(){
    const request=++revision,custom=$('period').value==='自定义';
    $('dates').hidden=!custom;
    const params=new URLSearchParams();
    if(version)params.set('version',version);
    if(custom){
      params.set('from',$('from').value);params.set('to',$('to').value);
    }else if($('period').value==='本周'){
      const date=new Date(bj.format(new Date())+'T00:00:00Z');
      date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7);
      params.set('from',date.toISOString().slice(0,10));
      date.setUTCDate(date.getUTCDate()+6);
      params.set('to',date.toISOString().slice(0,10));
    }
    selected.clear();$('bulk').hidden=true;
    status.textContent='正在读取反馈采集记录…';
    $('list').replaceChildren();$('tiles').replaceChildren();$('quick').replaceChildren();$('foot').hidden=true;
    records=[];scope=[];
    try{
      const [report,pending]=await Promise.all([api('/api/notifications/collection?'+params),api('/api/notifications/escalations').catch(()=>null)]);
      if(!live()||request!==revision)return;
      records=report.rows;followUps=report.followUps;reviews=pending??[];
      if(!custom)$('from').value=$('to').value=report.today;
      loadWarning=pending?'':'管理员汇总核对记录加载失败，请刷新。';
      $('foot').hidden=false;
      applyRange();
    }catch(e){
      if(live()&&request===revision)status.replaceChildren(node('span','bad',e.message),plain('重试',load));
    }
  }
  function allRounds(){return page.querySelector('[name=roundRange]:checked').value==='all';}
  function applyRange(){
    // Rows arrive newest first. A future plan must not hide an existing round.
    const latest=new Map();
    for(const row of records){
      if(row.future)continue;
      const prior=latest.get(row.workItemId);
      if(!prior||!prior.skippedDecisionId&&!prior.roundNo&&row.roundNo)latest.set(row.workItemId,row);
    }
    scope=allRounds()?records:records.filter(row=>row.future||latest.get(row.workItemId)===row);
    for(const [k,label] of Object.entries(labels)){
        const select=$(k),previous=select.value;
        select.replaceChildren(new Option(label,''));
        for(const value of new Set([...scope,...followUps].map(x=>x[k])))select.add(new Option(value,value));
        select.value=previous;if(select.selectedIndex<0)select.selectedIndex=0;
      }
    change();
  }
  function paint(){
    const due=scope.filter(x=>!x.future),n=due.length,received=due.filter(done).length;
    const metrics=[[allRounds()?'应反馈次数':'应反馈工单',n,''],...['发送成功','发送失败','结果未知'].map((s,i)=>[s,scope.filter(x=>x.delivery===s).length,['','bad','warn'][i]]),
      ['已反馈',received,'good'],['未收到反馈',n-received,''],['回收率',n?(received*100/n).toFixed(1)+'%':'–','blue']];
    $('tiles').replaceChildren(...metrics.map(([label,value,style],i)=>{
      const b=button('',()=>{
        clear();
        if(i>=1&&i<=3){
          if(![...$('delivery').options].some(o=>o.value===label))$('delivery').add(new Option(label,label));
          $('delivery').value=label;
        }
        if(i===4||i===6)quick='已完成反馈';
        if(i===5)quick='未收到反馈';
        change();$('tiles').children[i].focus({preventScroll:true});
      },style);
      b.append(node('span',null,label),node('strong',null,String(value)));return b;
    }));
    const extra=['req','reminder','mode'].filter(k=>$(k).value).length;
    $('more').textContent=($('advanced').hidden?'更多筛选':'收起筛选')+(extra?' ('+extra+')':'');
    $('more').setAttribute('aria-expanded',String(!$('advanced').hidden));
    const query=$('query').value.trim().toLowerCase();
    const filter=list=>list.filter(x=>Object.keys(labels).every(k=>!$(k).value||x[k]===$(k).value)&&(x.code+x.title).toLowerCase().includes(query));
    const following=quick==='待跟进';
    $('period').disabled=following;
    $('tiles').hidden=following;
    $('note').hidden=following;
    status.textContent=loadWarning+(following?'待跟进 · 不限首发日期，每张工单显示最近一次待跟进的轮次。':'');
    $('dates').hidden=following||$('period').value!=='自定义';
    for(const radio of page.querySelectorAll('[name=roundRange]'))radio.disabled=following;
    const filtered=filter(scope),pending=filter(followUps);
    $('quick').replaceChildren(...Object.entries(quickFilters).map(([name,test],i)=>{
      const b=button(name,()=>{if(name==='待跟进')clear();quick=name;change();$('quick').children[i].focus({preventScroll:true});},'');
      b.setAttribute('aria-pressed',String(name===quick));b.append(node('small',null,String(name==='待跟进'?followUps.length:filtered.filter(test).length)));return b;
    }));
    const rows=following?pending:filtered.filter(quickFilters[quick]),size=Number($('pageSize').value),total=Math.max(1,Math.ceil(rows.length/size));
    index=Math.min(index,total);
    const visible=rows.slice((index-1)*size,index*size),eligible=visible.filter(canResend);
    const table=node('table','grid'),head=table.createTHead().insertRow(),body=table.createTBody();
    const all=checkbox('选择本页可补发工单');
    function bulk(){
      const count=eligible.filter(x=>selected.has(x)).length;
      all.disabled=!eligible.length;all.indeterminate=count>0&&count<eligible.length;all.checked=!!count&&count===eligible.length;
      $('bulk').hidden=!selected.size;
      const actions=node('div','flow');
      actions.append(plain('取消选择',()=>{selected.clear();paint();}),button('批量补发',resend,'button button-primary'));
      $('bulk').replaceChildren(node('span',null,'已选 '+selected.size+' 张 · 均已确认未送出'),actions);
    }
    all.onchange=()=>{for(const x of eligible)all.checked?selected.add(x):selected.delete(x);paint();};
    const first=node('th');first.append(all);head.append(first);
    for(const text of ['工单 / 版本','执行者','采集轮次','首发时间','最近发送时间','发送结果','反馈状态','反馈时间','提醒状态','操作'])head.append(node('th',null,text));
    for(const x of visible){
      const tr=body.insertRow(),pick=checkbox('选择 '+x.code);
      pick.checked=selected.has(x);pick.disabled=!canResend(x);
      pick.onchange=()=>{pick.checked?selected.add(x):selected.delete(x);bulk();};
      tr.insertCell().append(pick);
      tr.insertCell().append(button(x.title,()=>details(x),'plain name'),node('span','meta',x.code+' · '+x.version));
      tr.insertCell().textContent=x.person;
      tr.insertCell().textContent=roundName(x);
      tr.insertCell().append(time(x.time||x.at),node('span','meta',x.time?x.mode:'预计发送'));
      tr.insertCell().append(time(x.latestTime),node('span','meta',x.latestKind||''));
      const result=tr.insertCell();
      result.append(pill(x.delivery));
      if(x.blockReason)result.append(node('span','meta',x.blockReason));
      tr.insertCell().append(pill(x.feedback));
      tr.insertCell().textContent=time(x.answer?.[0]);tr.insertCell().append(x.follow?pill('待跟进'):x.reminder);
      const review=reviews.some(e=>x.summaryIds.includes(e.id));
      tr.insertCell().append(plain(review?'核对汇总':x.review?'核对结果':['发送失败','已跳过','暂缓发送'].includes(x.delivery)?'查看原因':'详情',()=>details(x)));
    }
    $('list').replaceChildren(rows.length?table:node('div','inset',following&&!followUps.length?'暂无待跟进工单':following||scope.length?'没有符合条件的工单':'所选范围内没有采集任务'));
    $('count').textContent=(following?'待跟进 · 不限首发日期 · ':'')+'共 '+rows.length+' 条';
    function step(delta){
      const b=button(delta<0?'上一页':'下一页',()=>{index+=delta;paint();$('quick').scrollIntoView({block:'center'});},'button');
      b.disabled=index+delta<1||index+delta>total;return b;
    }
    $('pager').replaceChildren(step(-1),index+' / '+total,step(1));
    $('note').textContent=(allRounds()?'全部轮次':'仅最新一轮')+' · 回收率 = 有效反馈 '+received+' 份 ÷ 应反馈 '+n+' 份。发送失败计入应反馈，未来计划和取消采集不计入。';
    bulk();
  }

  function dialog(title,drawer=false){
    const dlg=node('dialog','pop'),header=node('div','belt');
    if(drawer)dlg.id='drawer';
    dlg.setAttribute('aria-label',title);
    header.append(node('h2',null,title),plain('关闭',()=>dlg.close()));
    dlg.append(header);page.append(dlg);
    dlg.onclose=()=>dlg.remove();
    dlg.showModal();return dlg;
  }
  function details(x){
    const dlg=dialog('工单采集详情',true);
    const section=title=>{
      const block=node('section','block');block.append(node('h3',null,title));dlg.append(block);return block;
    };
    section(x.title).append(node('p',null,[x.code,x.version,x.req,x.person].join(' · ')));
    const send=section(roundName(x)+' · '+x.mode);
    send.append(node('p',null,x.time?'首发时间　'+formatDate(x.time):'计划时间　'+formatDate(x.at)));
    if(x.latestTime)send.append(node('p',null,'最近发送时间　'+formatDate(x.latestTime)+' · '+x.latestKind));
    send.append(pill(x.delivery),node('p',null,x.blockReason||x.reminder));
    if(x.review)send.append(button('核对'+(x.review.kind==='reminder'?'提醒':'问卷')+'发送结果',event=>{
      dlg.close();openReview(x,event.currentTarget,x.review,load);
    }));
    const feedback=section('反馈记录');
    feedback.append(pill(x.feedback));
    for(const [label,entry] of [['本轮反馈',x.answer],['历史有效反馈',x.history]]){
      feedback.append(node('p',null,label+'　'+(entry?[formatDate(entry[0]),entry[1],entry[2]].filter(Boolean).join(' · '):'暂无')));
    }
    const logs=section('采集记录 · 北京时间');
    for(const [at,label,detail] of x.logs){
      const row=node('div','log');
      row.append(node('time',null,time(at)),node('span',null,[label,detail].filter(Boolean).join(' · ')));
      logs.append(row);
    }
    for(const entry of reviews.filter(e=>x.summaryIds.includes(e.id)))section('管理员汇总').append(escalationReview(entry));
  }
  async function resend(){
    const dlg=dialog('确认批量补发'),body=node('div','block'),summary=node('p','note','正在逐张复核…');
    dlg.append(body);body.append(summary);
    const batch=[];
    for(const x of selected){
      if(!dlg.open||!live())return;
      const row=node('div','block');row.append(node('h3',null,x.code+' · '+x.title+(x.skippedDecisionId?' · 超时跳过，补发将开启新一轮':'')));body.append(row);
      try{
        const preview=await api('/api/notifications/questionnaire/preview',{method:'POST',body:{
          versionId:x.versionId,workItemId:x.workItemId,retryJobId:x.retryJobId??undefined,skippedDecisionId:x.skippedDecisionId}});
        if(!preview.canSend)throw new Error(preview.blockingReason);
        const m=preview.message,result=node('p','note','等待确认');
        row.append(node('p',null,'发送身份　'+m.senderName+'　收件人　'+m.recipientName),node('p',null,m.title),node('pre',null,m.body),result);
        batch.push({confirmationId:preview.confirmationId,result});
      }catch(e){row.append(node('p','bad','已跳过 · '+e.message));}
    }
    summary.textContent='已选 '+selected.size+' 张，可补发 '+batch.length+' 份。';
    if(!batch.length)return;
    const confirm=button('确认补发 '+batch.length+' 份',async()=>{
      if(confirm.disabled)return;
      confirm.disabled=true;
      let processed=0,accepted=0;
      for(const {confirmationId,result} of batch){
        if(!live()||!dlg.open)break;
        confirm.textContent='正在提交 '+(++processed)+' / '+batch.length;
        result.textContent='正在提交…';
        try{
          const value=await api('/api/notifications/questionnaire/send',{method:'POST',body:{confirmationId}});
          if(value.status==='accepted')accepted++;
          result.textContent=value.status==='accepted'?'提交时已受理，最终结果见反馈采集列表':value.statusName;
        }catch(e){
          result.textContent='提交未确认，请先核对。'+e.message;
          break;
        }
      }
      if(live()){
        for(const {result} of batch.slice(processed))result.textContent='未提交';
        dlg.querySelector('h2').textContent='批量补发结果';
        dlg.setAttribute('aria-label','批量补发结果');
        summary.textContent='本次处理已结束。已处理 '+processed+' 份，其中 '+accepted+' 份提交时已受理。';
        const doneButton=button('完成',()=>{dlg.close();clear();load();},'button button-primary');
        const note=node('p','note',summary.textContent+' 无需等待，发送结果请在反馈采集列表查看。');
        note.setAttribute('role','status');
        confirm.replaceWith(note,doneButton);
        if(dlg.open)doneButton.focus();
        await load();
      }
    },'button button-primary');
    body.append(confirm);
  }
  for(const key in labels)$(key).onchange=change;
  for(const radio of page.querySelectorAll('[name=roundRange]'))radio.onchange=applyRange;
  $('query').oninput=change;
  $('period').onchange=$('from').onchange=$('to').onchange=load;
  $('more').onclick=()=>{$('advanced').hidden=!$('advanced').hidden;paint();};
  $('clear').onclick=reset;
  const timer=setInterval(async()=>{
    if(!live()){clearInterval(timer);return;}
    const idle=()=>!document.hidden&&!page.querySelector('dialog[open]')&&!selected.size&&!$('foot').hidden;
    if(!idle())return;
    const current=revision,params=new URLSearchParams({follow:'only'});
    if(version)params.set('version',version);
    const report=await api('/api/notifications/collection?'+params).catch(()=>null);
    if(!live()||current!==revision||!idle())return;
    if(!report){status.textContent='待跟进列表未能刷新，保留上次结果。';return;}
    if(JSON.stringify(report.followUps)===JSON.stringify(followUps))return;
    followUps=report.followUps;
    if(quick==='待跟进')applyRange();
    else paint();
  },60000);
  $('pageSize').onchange=()=>{index=1;paint();$('quick').scrollIntoView({block:'center'});};
  await load();
}
