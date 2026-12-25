export function setupQuestionnaire({api,node,button,link,formatDate}) {
  let opened=null;
  return function openQuestionnaire(item,trigger,review=null,afterReview=null) {
    if(opened?.open)return;
    const dialog=node('dialog','questionnaire-dialog v2-page');opened=dialog;dialog.setAttribute('aria-label','推送反馈问卷');
    const head=node('header','questionnaire-head'),body=node('div','questionnaire-body'),close=button('关闭',()=>dialog.close(),'button small');
    head.append(node('h2',null,'推送反馈问卷'),close);dialog.append(head,body);document.body.append(dialog);
    const error=node('p','error-box');error.hidden=true;error.setAttribute('role','alert');
    let poll;
    dialog.addEventListener('close',()=>clearTimeout(poll),{once:true});
    const changed=()=>dialog.close();window.addEventListener('hashchange',changed);
    dialog.addEventListener('close',()=>{window.removeEventListener('hashchange',changed);dialog.remove();opened=null;if(trigger?.isConnected)trigger.focus();},{once:true});
    dialog.showModal();let preview=null,busy=false;
    async function load(){body.replaceChildren(node('p','note','正在核对工单、收件人及最近发送结果…'));try{
      preview=await api('/api/notifications/questionnaire/preview',{method:'POST',body:{versionId:item.versionId,workItemId:item.workItemId}});
      if(dialog.open)render();
    }catch(e){if(dialog.open)body.replaceChildren(node('p','error-box',e.message),button('重新读取',load,'button small'));}}
    function showError(e){error.textContent=e.message;error.hidden=false;}
    function render(){
      const m=preview.message;body.replaceChildren();error.hidden=true;
      const facts=node('dl','questionnaire-facts');
      for(const [label,value] of [['工单',m.workItemNumber+' · '+m.workItemName],['需求 / 版本',m.requirementName+' / '+m.versionName],['实际收件人',m.recipientName],['发送身份',m.senderName],['消息标题',m.title]])facts.append(node('dt',null,label),node('dd',null,value));
      const formLink=link(m.buttonName,m.formUrl,'button small');formLink.target='_blank';formLink.rel='noopener noreferrer';
      body.append(facts,node('h3',null,'消息正文'),node('pre','questionnaire-message',m.body),formLink);
      body.append(node('p','note',m.hasValidFeedback?'已有有效反馈保持有效。只有新反馈通过校验并被采用后，才替换当前值。':'本次发送不修改采集规则或下一次采集时间。'),node('p','note',preview.receiptNote));
      const results=node('section','questionnaire-results');body.append(results);
      showResult(results,preview.lastResult);
      const actions=node('footer','questionnaire-actions'),send=button(preview.lastResult?.status==='failed'?'确认重试发送':'确认发送',async()=>{
        if(busy||!preview.canSend)return;busy=true;send.disabled=true;send.classList.add('is-sending');send.textContent='发送处理中…';error.hidden=true;
        try {const result=await api('/api/notifications/questionnaire/send',{method:'POST',body:{confirmationId:preview.confirmationId}});if(!dialog.open)return;preview.canSend=false;showResult(results,result);send.textContent='本次请求已处理';
          if(preview.receiptMode==='writeback'&&result.status==='accepted')watchResult(results,preview.confirmationId,result.attemptId,14);
        }
        catch(e){if(!dialog.open)return;showError(e);send.textContent='请先查询本次请求';const lookup=button('查询本次请求',async()=>{lookup.disabled=true;try{const data=await api('/api/notifications/questionnaire/status',{method:'POST',body:{confirmationId:preview.confirmationId}});if(data.result)showResult(results,data.result);else results.replaceChildren(node('p','note','尚未登记发送结果。关闭后重新打开确认窗口；本次查询不会发送消息。'));}catch(err){showError(err);}finally{lookup.disabled=false;}},'button small');results.append(lookup);}
        finally{busy=false;send.classList.remove('is-sending');}
      },'button button-primary');
      send.disabled=!preview.canSend;
      actions.append(button('取消',()=>dialog.close(),'button'),send);if(preview.blockingReason)body.append(node('p','note',preview.blockingReason));
      body.append(error,actions);
    }
    function watchResult(host,confirmationId,attemptId,remaining){
      const current=()=>dialog.open&&host.isConnected&&host.dataset.attempt===attemptId&&!host.querySelector('form');
      poll=setTimeout(async()=>{
        if(!current())return;
        try{
          const {result}=await api('/api/notifications/questionnaire/status',{method:'POST',body:{confirmationId}});
          if(!current())return;
          if(result&&result.attemptId!==attemptId){showResult(host,result);return;}
        }catch{if(current())showError(new Error('结果查询未完成，请核对原记录，勿重发'));return;}
        if(remaining>1)watchResult(host,confirmationId,attemptId,remaining-1);
      },10000);
    }
    function showResult(host,result){host.replaceChildren(node('h3',null,'最近发送结果'));
      host.dataset.attempt=result?.attemptId??'';
      if(result?.receiptAt)host.append(node('p','note','发送节点回写时间：'+formatDate(result.receiptAt)));
      if(!result){host.append(node('p','note','尚无发送记录'));return;}
      host.append(node('p',null,result.statusName),node('p','note',result.detail||'尚无详细结果'),node('p','note','请求时间：'+formatDate(result.createdAt)+' · 来源：'+(result.origin==='manual'?'手动':'既有通知计划')));
      if(result.recordId)host.append(node('p','note','中转记录 ID：'+result.recordId));
      if(result.executionId)host.append(node('p','note','执行记录 ID：'+result.executionId+' · 结果来源：管理员人工核对原始日志'));
      if((['sending','accepted','unknown'].includes(result.status)||result.status==='failed'&&!result.safeToRetry)&&(review||result.origin==='manual')){
        const check=button('只读核对中转记录',async()=>{check.disabled=true;error.hidden=true;try{const fresh=await api('/api/notifications/questionnaire/reconcile',{method:'POST',body:{jobId:result.id}});if(dialog.open)showResult(host,fresh);}catch(e){showError(e);}finally{check.disabled=false;}},'button small');host.append(check);
        if(result.recordId&&result.status!=='sending')host.append(button('核对平台执行结果',()=>verification(host,result),'button small'));
      }
      if(!review&&result.status==='failed'&&result.safeToRetry)host.append(button('重新核对后重试',load,'button small'));
      host.append(link('查看异常与审计','#/anomalies?version='+encodeURIComponent(item.versionId),'row-link'));
    }
    function verification(host,result){
      const form=node('form','questionnaire-verification');host.append(form);
      form.append(node('p','note','请在钉钉自动化执行记录中打开原始日志。核对该中转记录、收件人、工单、问卷链接和发送节点结果。不得仅凭任务名称、时间或流程整体状态认定成功。'));
      const field=(label,type='text')=>{const wrap=node('label','field'),input=node('input','input');input.type=type;input.required=true;wrap.append(node('span',null,label),input);form.append(wrap);return input;};
      const execution=field('平台执行记录 ID'),record=field('中转记录 ID');record.value=result.recordId;
      const outcome=node('select','input');outcome.setAttribute('aria-label','发送节点结果');for(const [value,title] of [['sent','发送节点成功'],['failed','发送节点失败']]){const option=node('option',null,title);option.value=value;outcome.append(option);}form.append(outcome);
      const confirmed=field('我已核对原始日志，该执行记录的输入与本条通知一致，发送节点结果明确','checkbox');
      const notSent=field('仅失败时：我另已确认该消息没有送出，允许重新确认后重试','checkbox');notSent.required=false;
      const save=node('button','button small','保存核对结果');save.type='submit';form.append(save);
      form.addEventListener('submit',async event=>{event.preventDefault();if(busy)return;busy=true;save.disabled=true;error.hidden=true;try{
        const value=await api('/api/notifications/questionnaire/result',{method:'POST',body:{jobId:result.id,expectedAttemptId:result.attemptId,recordId:record.value.trim(),executionId:execution.value.trim(),result:outcome.value,confirmed:confirmed.checked,nonDeliveryConfirmed:notSent.checked}});
        if(dialog.open)showResult(host,value);
      }catch(e){showError(e);}finally{busy=false;save.disabled=false;}});
    }
    if(review){
      head.querySelector('h2').textContent='核对'+(review.kind==='reminder'?'提醒':'问卷')+'发送结果';
      dialog.setAttribute('aria-label',head.querySelector('h2').textContent);
      const results=node('section','questionnaire-results');
      body.append(node('p',null,item.code+' · '+item.title+' · '+item.person),results,error);
      dialog.addEventListener('close',()=>afterReview?.(),{once:true});
      showResult(results,review);
    }else void load();
  };
}
