(()=>{
  const feedbackItems=[
    {id:"TB-2219",name:"服务端联调",requirement:"公会跨服战",role:"服务端",executor:"周岚",collection:"需要采集",collectionReason:"核心专业子单，执行者及映射已确认。",valid:null,latest:null,handling:"暂无有效反馈",risk:"未知",unknownReason:"暂无有效反馈。",category:"feedback",otherReasons:[],action:"feedback",sourceName:"服务端联调"},
    {id:"TB-2220",name:"客户端联调",requirement:"公会跨服战",role:"客户端",executor:"林舟",collection:"需要采集",collectionReason:"核心专业子单，执行者及映射已确认。",valid:{progress:45,summary:"联调进行中",at:"2026-12-10 16:40",help:"等待接口字段确认"},latest:{at:"2026-12-11 09:30",result:"执行者不一致，未采用"},handling:"有新提交待核对",risk:"未知",unknownReason:"提交待核对。",category:"review",otherReasons:["提交人和当前执行者不一致"],action:"review",sourceName:"客户端联调"},
    {id:"TB-2221",name:"公会大厅界面",requirement:"公会跨服战",role:"UI",executor:"秦悦",collection:"需要采集",collectionReason:"核心专业子单，执行者及映射已确认。",valid:{progress:60,summary:"进度正常",at:"2026-12-10 10:20"},latest:{at:"2026-12-10 10:20",result:"与最新有效反馈一致"},handling:"已有有效反馈",risk:"正常",unknownReason:"",category:null,otherReasons:[],action:"records",sourceName:"公会大厅界面"},
    {id:"TB-2224",name:"战场 HUD 接入",requirement:"公会跨服战",role:"KGUI",executor:"沈言",collection:"需要采集",collectionReason:"核心专业子单，执行者及映射已确认。",valid:{progress:68,summary:"功能接入中",at:"2026-12-10 18:05"},latest:{at:"2026-12-10 18:05",result:"与最新有效反馈一致"},handling:"数据不足，暂无法判断",risk:"未知",unknownReason:"计划时间缺失，无法计算计划进度。",category:"config",otherReasons:[],action:"plan",sourceName:"战场 HUD 接入"},
    {id:"TB-2226",name:"战斗开场特效",requirement:"公会跨服战",role:"动效",executor:"郑一",collection:"暂无法采集",collectionReason:"人员映射未确认。",valid:null,latest:{at:"2026-12-11 08:52",result:"人员映射未确认，未采用"},handling:"最近提交未采用",risk:"未知",unknownReason:"人员映射待核对。",category:"config",otherReasons:["最近提交未采用"],action:"people",sourceName:"战斗开场特效"},
    {id:"TB-2228",name:"赛季规则配置",requirement:"公会跨服战",role:"后台",executor:"待确认",collection:"暂无法采集",collectionReason:"缺少可信执行者。",valid:null,latest:null,handling:"数据不足，暂无法判断",risk:"未知",unknownReason:"执行者及人员映射缺失。",category:"config",otherReasons:[],action:"people",sourceName:"赛季规则配置"},
    {id:"TB-2230",name:"跨服压测方案",requirement:"公会跨服战",role:"辅助子单",executor:"周岚",collection:"无需采集",collectionReason:"不属于核心专业子单采集范围。",valid:null,latest:null,handling:"不适用",risk:"正常",unknownReason:"",category:null,otherReasons:[],action:"workitem",sourceName:"跨服压测方案"},
    {id:"TB-2232",name:"跨服战验收",requirement:"公会跨服战",role:"验收总单",executor:"陈策",collection:"无需采集",collectionReason:"不属于本期反馈采集范围。",valid:null,latest:null,handling:"不适用",risk:"正常",unknownReason:"",category:null,otherReasons:[],action:"workitem",sourceName:"跨服战验收"},
    {id:"TB-3102",name:"商城客户端重构",requirement:"商城重构",role:"客户端",executor:"林舟",collection:"需要采集",collectionReason:"核心专业子单，执行者及映射已确认。",valid:null,latest:null,handling:"暂无有效反馈",risk:"未知",unknownReason:"暂无有效反馈。",category:"feedback",otherReasons:[],action:"feedback",sourceName:"客户端联调"},
    {id:"TB-3105",name:"商城 UI 适配",requirement:"商城重构",role:"UI",executor:"秦悦",collection:"需要采集",collectionReason:"核心专业子单，执行者及映射已确认。",valid:null,latest:{at:"2026-12-11 11:15",result:"格式校验未通过，未采用"},handling:"最近提交未采用",risk:"未知",unknownReason:"提交未通过校验。",category:"review",otherReasons:[],action:"review",sourceName:"公会大厅界面"},
    {id:"TB-3107",name:"商城服务端接口",requirement:"商城重构",role:"服务端",executor:"周岚",collection:"需要采集",collectionReason:"核心专业子单，执行者及映射已确认。",valid:{progress:75,summary:"接口开发完成，联调中",at:"2026-12-09 17:50"},latest:{at:"2026-12-11 10:10",result:"内容冲突，待核对"},handling:"有新提交待核对",risk:"未知",unknownReason:"反馈内容冲突。",category:"review",otherReasons:["存在两条相同时间的提交"],action:"review",sourceName:"服务端联调"},
    {id:"TB-3110",name:"商城动效适配",requirement:"商城重构",role:"动效",executor:"郑一",collection:"需要采集",collectionReason:"核心专业子单，执行者及映射已确认。",valid:null,latest:null,handling:"暂无有效反馈",risk:"未知",unknownReason:"暂无有效反馈。",category:"feedback",otherReasons:[],action:"feedback",sourceName:"战斗开场特效"},
    {id:"TB-3114",name:"商城埋点配置",requirement:"商城重构",role:"后台",executor:"吴桐",collection:"暂无法采集",collectionReason:"状态语义未映射。",valid:{progress:40,summary:"埋点表已整理",at:"2026-12-10 14:30"},latest:{at:"2026-12-10 14:30",result:"与最新有效反馈一致"},handling:"数据不足，暂无法判断",risk:"未知",unknownReason:"状态映射缺失。",category:"config",otherReasons:[],action:"status",sourceName:"赛季规则配置"},
    {id:"TB-3118",name:"商城数据迁移",requirement:"商城重构",role:"数值",executor:"方程",collection:"需要采集",collectionReason:"核心专业子单，执行者及映射已确认。",valid:{progress:80,summary:"历史数据已完成预校验",at:"2026-12-10 15:20"},latest:{at:"2026-12-10 15:20",result:"与最新有效反馈一致"},handling:"已有有效反馈",risk:"正常",unknownReason:"",category:null,otherReasons:[],action:"records",sourceName:"战斗数值复核"}
  ];

  const previewState={requirementView:"overview",scope:"required",unknownFilter:"all",unknownOpen:false,focusId:null,lastUnknownTrigger:null};
  const categoryNames={all:"全部未知工单",feedback:"需要推进反馈",review:"需要核对提交",config:"需要处理配置或数据"};
  const esc=value=>String(value??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
  const currentRequirementItems=()=>feedbackItems.filter(item=>item.requirement==="公会跨服战");
  const unknownItems=()=>feedbackItems.filter(item=>item.risk==="未知");
  const badge=(text,type)=>`<span class="feedback-badge ${type}">${esc(text)}</span>`;
  const collectionType=value=>value==="需要采集"?"info":value==="暂无法采集"?"neutral":"muted";
  const riskType=value=>value==="高风险"?"critical":value==="需关注"?"warning":value==="正常"?"success":"unknown";
  const validFeedback=item=>item.valid?`<b>${item.valid.progress}% · ${esc(item.valid.summary)}</b><small>${esc(item.valid.at)} 提交${item.valid.help?` · ${esc(item.valid.help)}`:""}</small>`:`<span class="feedback-empty">暂无有效反馈</span>`;
  const latestSubmission=item=>item.latest?`<b>${esc(item.latest.at)} 提交</b><small>${esc(item.latest.result)}</small>`:`<span class="feedback-empty">暂无提交</span>`;

  function feedbackRows(){
    const items=currentRequirementItems().filter(item=>previewState.scope==="all"||item.collection==="需要采集");
    return items.map(item=>`<tr class="${previewState.focusId===item.id?'is-focused':''}" data-feedback-row="${esc(item.id)}">
      <td><button class="feedback-object" type="button" data-feedback-workitem="${esc(item.id)}"><b>${esc(item.id)}</b><span>${esc(item.name)}</span></button></td>
      <td>${esc(item.role)}</td><td>${esc(item.executor)}${item.executor==="待确认"?'<small>人员映射待处理</small>':''}</td>
      <td>${badge(item.collection,collectionType(item.collection))}<small>${esc(item.collectionReason)}</small></td>
      <td class="feedback-stack">${validFeedback(item)}</td><td class="feedback-stack">${latestSubmission(item)}</td>
      <td>${badge(item.handling,item.handling.includes("待核对")?"warning":item.handling==="已有有效反馈"?"success":"neutral")}</td>
      <td>${badge(item.risk,riskType(item.risk))}${item.unknownReason?`<small>${esc(item.unknownReason)}</small>`:""}</td>
      <td><div class="feedback-actions"><button class="link" type="button" data-feedback-records="${esc(item.id)}">查看反馈记录</button>${actionButton(item)}</div></td>
    </tr>`).join("");
  }

  function actionButton(item){
    const labels={feedback:"查看采集说明",review:"查看核对说明",people:"处理人员映射",status:"处理状态映射",plan:"补充计划时间",anomaly:"查看异常",workitem:"查看工作单",records:""};
    return labels[item.action]?`<button class="link" type="button" data-feedback-action="${esc(item.action)}" data-feedback-id="${esc(item.id)}">${labels[item.action]}</button>`:"";
  }

  function feedbackPanel(){return `<section class="card feedback-panel" aria-labelledby="feedback-panel-title">
    <div class="section-head feedback-panel-head"><div><div class="section-title" id="feedback-panel-title">子工单进度反馈</div><div class="note">采集资格、有效反馈、最近提交和未知原因均来自统一演示数据。</div></div><span class="tag">演示数据 · 非真实 TB 结果</span></div>
    <div class="feedback-toolbar" role="group" aria-label="反馈工单范围"><button type="button" class="feedback-filter ${previewState.scope==='required'?'active':''}" data-feedback-scope="required">需要采集</button><button type="button" class="feedback-filter ${previewState.scope==='all'?'active':''}" data-feedback-scope="all">全部子单</button><span>${previewState.scope==='required'?'仅显示当前需要采集的工单':'包含暂无法采集和无需采集的工单'}</span></div>
    <div class="feedback-table-scroll" tabindex="0" role="region" aria-label="进度反馈表格，可横向滚动"><table class="feedback-table"><thead><tr><th>工单</th><th>职能</th><th>实际执行者</th><th>采集状态</th><th>最新有效反馈</th><th>最近收到的提交</th><th>反馈处理情况</th><th>风险判断</th><th>操作</th></tr></thead><tbody>${feedbackRows()}</tbody></table></div>
  </section>`}

  function enhanceRequirement(){
    const main=document.querySelector(".detail-page");
    const overview=document.querySelector(".req-overview");
    if(!main||!overview||main.querySelector(".feedback-tabs"))return;
    main.classList.toggle("feedback-mode",previewState.requirementView==="feedback");
    overview.insertAdjacentHTML("afterend",`<div class="feedback-tabs" role="tablist" aria-label="需求详情视图"><button role="tab" aria-selected="${previewState.requirementView==='overview'}" class="${previewState.requirementView==='overview'?'active':''}" data-requirement-view="overview">需求概览</button><button role="tab" aria-selected="${previewState.requirementView==='feedback'}" class="${previewState.requirementView==='feedback'?'active':''}" data-requirement-view="feedback">进度反馈 <span>${currentRequirementItems().filter(item=>item.collection==='需要采集').length}</span></button></div>`);
    main.insertAdjacentHTML("beforeend",feedbackPanel());
    document.querySelectorAll("[data-requirement-view]").forEach(button=>button.onclick=()=>{previewState.requirementView=button.dataset.requirementView;render()});
    bindFeedbackPanel();
    if(previewState.focusId&&previewState.requirementView==="feedback")requestAnimationFrame(()=>document.querySelector(`[data-feedback-row="${previewState.focusId}"]`)?.scrollIntoView({block:"center"}));
  }

  function bindFeedbackPanel(){
    document.querySelectorAll("[data-feedback-scope]").forEach(button=>button.onclick=()=>{previewState.scope=button.dataset.feedbackScope;render()});
    document.querySelectorAll("[data-feedback-workitem]").forEach(button=>{button.onclick=()=>openWorkitem(button.dataset.feedbackWorkitem);button.onkeydown=event=>{if(event.key==="Enter"){event.preventDefault();button.click()}}});
    document.querySelectorAll("[data-feedback-records]").forEach(button=>button.onclick=()=>openFeedbackRecords(button.dataset.feedbackRecords));
    document.querySelectorAll("[data-feedback-action]").forEach(button=>button.onclick=()=>handleAction(button.dataset.feedbackAction,button.dataset.feedbackId));
  }

  function enhanceDashboard(){
    const head=document.querySelector("#risk-section .section-head");
    if(!head||document.querySelector("[data-unknown-open]"))return;
    document.querySelectorAll("#risk-section td").forEach(cell=>{if(cell.textContent.includes("本轮尚无有效反馈"))cell.textContent="暂无有效反馈；需要执行者更新"});
    const existing=head.lastElementChild;
    const actions=document.createElement("div");actions.className="unknown-head-actions";
    if(existing)actions.append(existing);
    const button=document.createElement("button");button.type="button";button.className="unknown-trigger";button.dataset.unknownOpen="true";button.innerHTML=`<b>${unknownItems().length} 张</b>工单风险未知`;
    button.onclick=()=>{previewState.lastUnknownTrigger=button;previewState.unknownOpen=true;openUnknownDrawer()};
    actions.append(button);head.append(actions);
    if(previewState.unknownOpen)openUnknownDrawer();
  }

  function unknownDrawerRows(items){
    const groups=[...new Set(items.map(item=>item.requirement))];
    return groups.map(requirement=>`<section class="unknown-group"><div class="unknown-group-head"><button type="button" data-open-requirement="${esc(requirement)}"><b>${esc(requirement)}</b></button><span>${items.filter(item=>item.requirement===requirement).length} 张</span></div><div class="unknown-table-scroll"><table><thead><tr><th>工单</th><th>职能 / 执行者</th><th>最新有效反馈</th><th>最近提交</th><th>未知原因</th><th>处理入口</th></tr></thead><tbody>${items.filter(item=>item.requirement===requirement).map(item=>`<tr><td><button class="feedback-object" type="button" data-feedback-workitem="${esc(item.id)}"><b>${esc(item.id)}</b><span>${esc(item.name)}</span></button></td><td>${esc(item.role)}<small>${esc(item.executor)}</small></td><td class="feedback-stack">${validFeedback(item)}</td><td class="feedback-stack">${latestSubmission(item)}</td><td><b>${esc(item.unknownReason)}</b>${item.otherReasons.length?`<small>其他原因：${esc(item.otherReasons.join("；"))}</small>`:""}</td><td><button class="link" type="button" data-feedback-action="${esc(item.action)}" data-feedback-id="${esc(item.id)}">${esc(({feedback:"查看采集说明",review:"查看核对说明",people:"处理人员映射",status:"处理状态映射",plan:"补充计划时间",anomaly:"查看异常"})[item.action]||"查看工作单")}</button></td></tr>`).join("")}</tbody></table></div></section>`).join("");
  }

  function openUnknownDrawer(){
    document.getElementById("drawer")?.remove();
    const items=unknownItems().filter(item=>previewState.unknownFilter==="all"||item.category===previewState.unknownFilter);
    document.body.insertAdjacentHTML("beforeend",`<div class="drawer-bg feedback-drawer-bg" id="drawer"><section class="drawer unknown-drawer" role="dialog" aria-modal="true" aria-labelledby="unknown-drawer-title"><button class="drawer-close" type="button" data-unknown-close aria-label="关闭风险未知工单">×</button><div class="crumbs">行动中心 / <b>风险未知工单</b></div><h2 id="unknown-drawer-title">风险未知工单</h2><p class="note">未知不等于未反馈，也不代表已经存在风险。分类由统一演示数据提供。</p><div class="unknown-filters" role="group" aria-label="风险未知工单筛选">${Object.entries(categoryNames).map(([key,label])=>`<button type="button" class="feedback-filter ${previewState.unknownFilter===key?'active':''}" data-unknown-filter="${key}">${label}<span>${key==='all'?unknownItems().length:unknownItems().filter(item=>item.category===key).length}</span></button>`).join("")}</div><div class="unknown-results"><div class="unknown-summary">当前显示 <b>${items.length}</b> 张；每张工单只归入一个主分类，其他原因保留在明细中。</div>${unknownDrawerRows(items)}</div></section></div>`);
    const bg=document.querySelector(".feedback-drawer-bg");
    bg.querySelector("[data-unknown-close]").onclick=closeUnknownDrawer;
    bg.addEventListener("click",event=>{if(event.target===bg)closeUnknownDrawer()});
    bg.addEventListener("keydown",drawerKeydown);
    bg.querySelectorAll("[data-unknown-filter]").forEach(button=>button.onclick=()=>{previewState.unknownFilter=button.dataset.unknownFilter;openUnknownDrawer()});
    bg.querySelectorAll("[data-open-requirement]").forEach(button=>button.onclick=()=>openRequirementFeedback(button.dataset.openRequirement));
    bg.querySelectorAll("[data-feedback-workitem]").forEach(button=>button.onclick=()=>openWorkitem(button.dataset.feedbackWorkitem));
    bg.querySelectorAll("[data-feedback-action]").forEach(button=>button.onclick=()=>handleAction(button.dataset.feedbackAction,button.dataset.feedbackId));
    bg.querySelector("[data-unknown-close]").focus();
  }

  function drawerKeydown(event){
    if(event.key==="Escape"){event.preventDefault();closeUnknownDrawer();return}
    if(event.key!=="Tab")return;
    const focusable=[...event.currentTarget.querySelectorAll("button,[href],select,[tabindex]:not([tabindex='-1'])")].filter(element=>!element.disabled);
    if(!focusable.length)return;
    const first=focusable[0],last=focusable.at(-1);
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}
  }

  function closeUnknownDrawer(){previewState.unknownOpen=false;document.getElementById("drawer")?.remove();document.querySelector("[data-unknown-open]")?.focus()}

  function openRequirementFeedback(requirement){
    if(requirement!=="公会跨服战")alert("独立预览仅演示“公会跨服战”需求详情，数据口径与其他需求一致。");
    previewState.unknownOpen=true;previewState.requirementView="feedback";previewState.scope="all";
    const first=unknownItems().find(item=>item.requirement===requirement);previewState.focusId=first?.id||null;
    document.getElementById("drawer")?.remove();state.page="detail";state.detailType="requirement";render();
  }

  function openWorkitem(id){
    const item=feedbackItems.find(candidate=>candidate.id===id);if(!item)return;
    const source=[...timelineItems,...otherDirectItems].find(candidate=>candidate.name===item.sourceName)||timelineItems[0];
    state.selectedWorkitem=source;state.page="detail";state.detailType="workitem";document.getElementById("drawer")?.remove();render();
  }

  function openFeedbackRecords(id){
    const item=feedbackItems.find(candidate=>candidate.id===id);if(!item)return;
    document.getElementById("drawer")?.remove();
    const valid=item.valid?`<div class="record-card accepted"><b>${item.valid.progress}% · ${esc(item.valid.summary)}</b><span>${esc(item.valid.at)} · ${esc(item.executor)} · 校验通过 · 已采用</span>${item.valid.help?`<p>${esc(item.valid.help)}</p>`:""}</div>`:`<div class="record-empty">暂无有效反馈</div>`;
    const latest=item.latest?`<div class="record-card ${item.latest.result.includes('一致')?'accepted':'rejected'}"><b>${esc(item.latest.at)} · ${esc(item.latest.result)}</b><span>提交人：${esc(item.executor)} · 原始提交已保留</span></div>`:`<div class="record-empty">暂无最近提交</div>`;
    document.body.insertAdjacentHTML("beforeend",`<div class="drawer-bg feedback-drawer-bg" id="drawer"><section class="drawer feedback-record-drawer" role="dialog" aria-modal="true" aria-labelledby="feedback-record-title"><button class="drawer-close" type="button" data-record-close aria-label="关闭反馈记录">×</button><div class="crumbs">${esc(item.id)} / <b>反馈记录</b></div><h2 id="feedback-record-title">${esc(item.name)} · 反馈记录</h2><p class="note">只读演示。原始提交保留，未采用提交不会覆盖有效反馈。</p><h3>最新有效反馈</h3>${valid}<h3>最近收到的提交</h3>${latest}<h3>历史有效反馈</h3>${item.valid?`<div class="record-card"><b>2026-12-08 17:30 · ${Math.max(10,item.valid.progress-20)}%</b><span>${esc(item.executor)} · 校验通过 · 已采用</span></div>`:'<div class="record-empty">暂无历史有效反馈</div>'}<h3>未采用提交</h3>${item.latest&&!item.latest.result.includes('一致')?`<div class="record-card rejected"><b>${esc(item.latest.at)} · 未采用</b><span>${esc(item.latest.result)} · 原始提交保留</span></div>`:'<div class="record-empty">暂无未采用提交</div>'}</section></div>`);
    const bg=document.querySelector(".feedback-drawer-bg");const close=()=>{bg.remove();document.querySelector(`[data-feedback-records="${id}"]`)?.focus()};bg.querySelector("[data-record-close]").onclick=close;bg.onclick=event=>{if(event.target===bg)close()};bg.onkeydown=event=>{if(event.key==="Escape")close()};bg.querySelector("[data-record-close]").focus();
  }

  function handleAction(action,id){
    if(["feedback","review"].includes(action)){openFeedbackRecords(id);return}
    if(action==="people"){cfgGo("people");state.page="config";document.getElementById("drawer")?.remove();render();return}
    if(action==="status"){cfgGo("status");state.page="config";document.getElementById("drawer")?.remove();render();return}
    if(action==="anomaly"){state.page="anomalies";document.getElementById("drawer")?.remove();render();return}
    openWorkitem(id);
  }

  function enhanceFeedbackPreview(){
    document.body.classList.toggle("feedback-preview",state.page==="dashboard"||state.page==="detail"&&state.detailType==="requirement");
    if(state.page==="dashboard"&&state.actionTab==="delivery")enhanceDashboard();
    if(state.page==="detail"&&state.detailType==="requirement")enhanceRequirement();
  }

  const baseRender=render;
  render=function(){baseRender();enhanceFeedbackPreview()};
  const baseSetActionTab=setActionTab;
  setActionTab=function(tab){baseSetActionTab(tab);enhanceFeedbackPreview()};
  new MutationObserver(()=>enhanceFeedbackPreview()).observe(document.getElementById("app"),{childList:true,subtree:true});
  enhanceFeedbackPreview();
})();
