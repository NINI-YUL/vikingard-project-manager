const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const output=process.env.VIKINGPM_PERSONNEL_OUTPUT||fs.mkdtempSync(path.join(os.tmpdir(),'vpm-personnel-'));
fs.mkdirSync(output,{recursive:true});
const personId='11111111-1111-1111-1111-111111111111',otherId='22222222-2222-2222-2222-222222222222',versionId='33333333-3333-3333-3333-333333333333',secondVersion='44444444-4444-4444-4444-444444444444';
const versions=[{id:versionId,displayName:'验证版本',uniqueIdPrefix:'Viking'},{id:secondVersion,displayName:'另一版本',uniqueIdPrefix:'Viking'}];
const people=[{id:personId,name:'林舟',position:'测试',mappingStatus:'confirmed',metrics:{inHand:3,concurrency:3,overdue:1,dueSoon:2}},{id:otherId,name:'另一位执行者',position:null,mappingStatus:'confirmed',metrics:{inHand:1,concurrency:0,overdue:0,dueSoon:1}}];
const task=(id,extra={})=>({id,sourceTaskId:id,parentSourceTaskId:'root',kind:'professional',typeName:'子需求',key:'107055',title:'真实核心任务'+id,versionId,versionName:'v1.0.1_迭代测试（调试用保留版本）_长名称abcdefghijklmnopqrstuvwxyz',uniqueIdPrefix:'Viking',requirementId:'root-db',requirementTitle:'真实需求',executorSourceId:'source-person',rawStatus:'开发中',semantic:'developing',sourcePresence:'current',functionName:'客户端',plannedStartAt:'2026-11-20',plannedDueAt:'2026-12-03',due:{overdue:false,dueSoon:true},issues:[],timing:{development:{},test:{}},risk:{feedback:{progressPercent:70}},...extra});
const tasks=[task('overdue',{due:{overdue:true,dueSoon:false}}),task('soon',{functionName:'服务端'}),task('pending',{risk:{feedback:null}})];
const root={id:'root-db',sourceTaskId:'root',key:'107000',title:'真实需求',kind:'requirement'};
const changes=Array.from({length:5},(_,i)=>({id:'change'+i,at:'2026-12-01T02:0'+i+':00Z',text:'本人相关变化'+i,taskNumber:'107055',uniqueIdPrefix:'Viking',sourceTaskId:'overdue',kind:i?'feedback':'observation'}));
let browser,server;
(async()=>{try{
 const {createApplication}=await import(pathToFileURL(path.join(__dirname,'../app/server.mjs')).href);
 const config={origin:'http://127.0.0.1:0',loginEnabled:true};
 server=createApplication({query(){throw Error('No real database access in fixture test');}},config);
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=config.origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,channel:'chrome'});
 const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(10000);
 const errors=[],consoleErrors=[],expectedFailures=new Map();page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')consoleErrors.push({text:m.text(),url:m.location().url});});
 let mode='normal',delay=0;
 await page.route('**/api/**',async route=>{
  assert.equal(route.request().method(),'GET','personnel view never writes');const url=new URL(route.request().url());let data;
  const fail=(status,message)=>{if(!expectedFailures.has(url.href))expectedFailures.set(url.href,new Set());expectedFailures.get(url.href).add(status);return route.fulfill({status,json:{error:message}});};
  if(mode==='expired'&&url.pathname.startsWith('/api/personnel'))return fail(401,'测试登录失效');
  if(url.pathname==='/api/me')data={id:personId,role:'viewer',displayName:'查看者'};
  else if(url.pathname==='/api/status')data={actualTimeBatch:true};
  else if(url.pathname==='/api/versions')data=versions;
  else if(url.pathname==='/api/personnel'){
   if(delay)await new Promise(r=>setTimeout(r,delay));
   if(mode==='directory-error')return fail(503,'测试人员列表失败');
   data={people:mode==='empty'?[]:people};
  } else if(url.pathname==='/api/personnel/'+personId||url.pathname==='/api/personnel/'+otherId){
   if(delay)await new Promise(r=>setTimeout(r,delay));
   const other=url.pathname.endsWith(otherId);
   if(mode==='detail-error'&&!other)return fail(503,'测试详情失败');
   data={...(other?people[1]:people[0]),deliveryStatus:other?'unavailable':'failed',requirementCount:other?null:1,items:mode==='no-tasks'?[]:other?tasks.slice(1,2):tasks,metrics:mode==='missing-fields'?{}:mode==='no-tasks'?{inHand:0,concurrency:0,overdue:0,dueSoon:0}:(other?people[1].metrics:people[0].metrics),changes:mode==='no-changes'?[]:changes,changesError:mode==='changes-error'?'变化读取失败':null,notice:other&&mode==='unknown-identity'?'身份映射待确认，指标不填零':null,...(other&&mode==='unknown-identity'?{mappingStatus:'pending',items:[],metrics:{inHand:null,concurrency:null,overdue:null,dueSoon:null}}:{})};
  } else if(url.pathname==='/api/personnel/'+personId+'/history'||url.pathname==='/api/personnel/'+otherId+'/history'){if(mode==='history-error')return fail(503,'测试历史失败');if(mode==='history-delayed')await new Promise(r=>setTimeout(r,250));data={items:mode==='history-empty'?[]:changes,nextOffset:Number(url.searchParams.get('offset'))>0?null:50};}
  else if(url.pathname.startsWith('/api/management/versions/'))data={items:[root,...tasks],requirements:[],calendar:{},progress:{}};
  else if(url.pathname.includes('/history'))data={items:[],nextOffset:null};
  else return route.fulfill({json:[]});
  await route.fulfill({json:data});
 });
 await page.route('**/healthz',route=>route.fulfill({json:{loginEnabled:true,status:'ready'}}));
 await page.goto(origin+'#/people');await page.locator('.person-workitem-link').first().waitFor();
 assert.match(page.url(),new RegExp('person='+personId));
 assert.deepEqual(await page.locator('.person-kpi .note').allTextContents(),['在手核心子单','并发关注','已逾期','三日内到期']);
 assert.deepEqual(await page.locator('.person-metric').allTextContents(),['3','3','1','2']);
 assert.deepEqual(await page.locator('.person-tasks thead th').allTextContents(),['工作单','所属需求','版本','计划时间','当前状态','进度']);
 assert.equal(await page.locator('.person-tasks tbody tr').count(),3);
 assert.deepEqual(await page.locator('.person-tasks tbody td:last-child').allTextContents(),['70%','70%','待反馈']);
 assert.match(await page.locator('.person-sub').innerText(),/人员映射已确认.*消息投递失败/);
 assert.equal(await page.locator('.person-recent .person-change').count(),5);
 assert.deepEqual(await page.locator('.person-recent .person-change-task').allTextContents(),Array(5).fill('Viking-107055'));
 assert.equal(await page.locator('.person-heading .note').count(),0);
 assert.equal(await page.locator('.person-collapsed-name').count(),0);
 assert.equal(await page.locator('.person-recent').getByText('当前管理信号').count(),0);
 const dateColors=await page.locator('.person-tasks tbody td:nth-child(4)').evaluateAll(cells=>cells.map(e=>getComputedStyle(e).color));
 assert.deepEqual(dateColors,['rgb(169, 62, 88)','rgb(36, 116, 84)','rgb(36, 116, 84)']);
 assert.equal(await page.locator('.person-switch.active').count(),1,'one explicit position per person');
 assert.deepEqual(await page.locator('.person-group-title').allTextContents(),['测试','岗位待配置']);
 assert.match(await page.locator('.person-sub').innerText(),/^测试/);
 // Compare loaded V2 CSS, including its cascade; do not infer values from screenshots.
 const reference=await browser.newPage({viewport:{width:1440,height:1000}});
 const prototypeRoot=path.resolve(__dirname,'../docs/prototypes/total-prototype-v2');
 await reference.route('http://prototype.test/**',route=>{
  const file=path.resolve(prototypeRoot,'.'+new URL(route.request().url()).pathname);
  if(!file.startsWith(prototypeRoot+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:''});
  const types={'.html':'text/html','.css':'text/css','.js':'text/javascript','.ttf':'font/ttf','.woff2':'font/woff2','.svg':'image/svg+xml'};
  return route.fulfill({body:fs.readFileSync(file),contentType:types[path.extname(file)]||'application/octet-stream'});
 });
 await reference.goto('http://prototype.test/index.html');
 await reference.evaluate(()=>{state.page='detail';state.detailType='person';render();});
 await reference.locator('.personnel-style').waitFor();
 const stylePairs=[['.person-rail','.person-rail',['padding','borderRadius','borderColor','boxShadow']],['.person-switch.active','.person-switch.active',['backgroundColor','borderColor']],['.person-title','.detail-title',['fontSize','fontWeight','lineHeight','color']],['.person-kpi','.person-kpi',['padding','borderRadius','backgroundColor','boxShadow']],['.person-metric','.person-kpi .metric',['fontSize','lineHeight','fontWeight','color']],['.person-tasks th','.detail-table th',['fontSize','fontWeight','backgroundColor','padding']],['.person-tasks td','.detail-table td',['fontSize','lineHeight','padding']]];
 const differences=[];
 for(const width of [1440,1100,390]){
  await page.setViewportSize({width,height:1000});await reference.setViewportSize({width,height:1000});
  for(const [actualSelector,referenceSelector,properties]of stylePairs){
   const read=(target,selector)=>target.locator(selector).first().evaluate((e,props)=>Object.fromEntries(props.map(p=>[p,getComputedStyle(e)[p]])),properties);
   const actual=await read(page,actualSelector),expected=await read(reference,referenceSelector);
   for(const property of properties)if(actual[property]!==expected[property])differences.push({width,selector:actualSelector,property,actual:actual[property],expected:expected[property]});
  }
 }
 assert.deepEqual(differences,[],'loaded V2 colors, padding, typography, borders, shadows and table styles');
 await reference.close();await page.setViewportSize({width:1440,height:1000});

 await page.getByRole('button',{name:'收起人员列表',exact:true}).click();
 assert.equal(await page.locator('.person-rail-list').isVisible(),false);
 await page.reload();await page.locator('.person-workitem-link').first().waitFor();
 // Collapse is session state; reload resets it, while person navigation preserves it.
 await page.getByRole('button',{name:'收起人员列表',exact:true}).click();
 await page.goto(origin+'#/people?person='+otherId);await page.waitForFunction(()=>document.querySelector('.person-title')?.textContent==='另一位执行者');
 assert.equal(await page.locator('.person-rail-list').isVisible(),false);
 await page.getByRole('button',{name:'展开人员列表',exact:true}).click();
 const personButton=page.locator('.person-switch').filter({hasText:'林舟'}).first();await personButton.focus();await page.keyboard.press('Enter');
 await page.waitForFunction(()=>document.querySelector('.person-title')?.textContent==='林舟');await page.locator('.person-workitem-link').first().waitFor();
 for(const width of [1440,1100,1000,390]){
  await page.setViewportSize({width,height:1000});
  const state=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth>innerWidth,rail:getComputedStyle(document.querySelector('.person-rail')).position,columns:getComputedStyle(document.querySelector('.person-kpis')).gridTemplateColumns.split(' ').length,panes:getComputedStyle(document.querySelector('.person-detail-layout')).gridTemplateColumns.split(' ').length,railWidth:document.querySelector('.person-rail').getBoundingClientRect().width}));
  assert.equal(state.overflow,false,width+'px no page overflow');assert.equal(state.panes,width>1350?2:1);assert.equal(state.columns,width<=1050?2:4);assert.equal(state.rail,width<=760?'static':'sticky');if(width===1440)assert.equal(state.railWidth,164);
  const versionTextFits=await page.locator('.person-tasks tbody td:nth-child(3)').evaluateAll(cells=>cells.every(cell=>{const range=document.createRange();range.selectNodeContents(cell);const bounds=cell.getBoundingClientRect();return [...range.getClientRects()].every(r=>r.right<=bounds.right+1&&r.left>=bounds.left-1);}));assert.equal(versionTextFits,true,width+'px long version never overlaps plan column');
  const cardTops=await page.locator('.person-kpi').evaluateAll(elements=>elements.map(e=>e.getBoundingClientRect().top));assert.ok(Math.abs(cardTops[0]-cardTops[1])<1,'metric cards align');
  const scroll=page.getByRole('region',{name:'当前承担的核心专业子单明细',exact:true});assert.equal(await scroll.getAttribute('tabindex'),'0');
  if(width===390){await scroll.focus();await page.keyboard.press('ArrowRight');await page.waitForFunction(()=>document.querySelector('.person-tasks .table-wrap').scrollLeft>0);}
  const trigger=page.locator('.person-workitem-link').first();await trigger.focus();await page.keyboard.press('Enter');
  const drawer=page.getByRole('dialog',{name:'任务详情',exact:true});await drawer.waitFor();assert.match(await drawer.innerText(),/Viking-107055/);assert.match(page.url(),/#\/people/);
  await page.keyboard.press('Escape');await drawer.waitFor({state:'detached'});assert.equal(await trigger.evaluate(e=>document.activeElement===e),true);
  const historyOpen=page.locator('.person-recent').getByRole('button',{name:'查看完整历史',exact:true});await historyOpen.click();
  const modal=page.getByRole('dialog',{name:'人员变化历史',exact:true});await modal.getByRole('button',{name:'下一页',exact:true}).waitFor();
  assert.equal(await modal.evaluate(e=>e.scrollWidth<=e.clientWidth),true,width+'px history no horizontal overflow');
  await page.screenshot({path:path.join(output,'personnel-history-'+width+'.png'),fullPage:true});
  await page.mouse.click(4,4);await modal.waitFor({state:'detached'});assert.equal(await historyOpen.evaluate(e=>document.activeElement===e),true);
  await page.screenshot({path:path.join(output,'personnel-'+width+'.png'),fullPage:true});
 }
 await page.setViewportSize({width:1440,height:1000});
 assert.equal(await page.locator('#page-sub').textContent(),'');
 assert.equal(await page.locator('.person-no-rank,.person-actions').count(),0);
 assert.equal(await page.getByRole('link',{name:'查看有效配置',exact:true}).count(),0);
 const openHistory=page.locator('.person-recent').getByRole('button',{name:'查看完整历史',exact:true});
 const detailUrl=page.url();await openHistory.click();
 const historyDialog=page.getByRole('dialog',{name:'人员变化历史',exact:true});
 await historyDialog.getByRole('button',{name:'下一页',exact:true}).waitFor();assert.equal(page.url(),detailUrl);assert.equal(await historyDialog.locator('.person-change').count(),5);assert.equal(await historyDialog.locator('.person-change-task').first().innerText(),'Viking-107055');
 await historyDialog.getByRole('button',{name:'下一页',exact:true}).click();await historyDialog.getByRole('button',{name:'上一页',exact:true}).waitFor();
 await historyDialog.getByRole('button',{name:'上一页',exact:true}).click();await historyDialog.getByRole('button',{name:'下一页',exact:true}).waitFor();
 await historyDialog.locator('.person-change').first().click();assert.equal(await historyDialog.isVisible(),true,'dialog content click keeps history open');
 await page.mouse.click(4,4);await historyDialog.waitFor({state:'detached'});assert.equal(page.url(),detailUrl);assert.equal(await openHistory.evaluate(e=>document.activeElement===e),true);assert.equal(await page.locator('.person-tasks tbody tr').count(),3);
 await openHistory.click();await historyDialog.waitFor();await page.keyboard.press('Escape');await historyDialog.waitFor({state:'detached'});
 await openHistory.click();await historyDialog.getByRole('button',{name:'关闭',exact:true}).click();await historyDialog.waitFor({state:'detached'});
 for(const scenario of ['history-error','history-empty','history-delayed']){
  mode=scenario;await openHistory.click();
  if(scenario==='history-error'){await historyDialog.getByText(/测试历史失败/).waitFor();mode='normal';await historyDialog.getByRole('button',{name:'重试',exact:true}).click();await historyDialog.locator('.person-change').first().waitFor();}
  else if(scenario==='history-empty')await historyDialog.getByText('暂无相关变化记录',{exact:true}).waitFor();
  await page.keyboard.press('Escape');await historyDialog.waitFor({state:'detached'});
 }
 mode='normal';await page.goto(detailUrl+'&tab=history&offset=50');await historyDialog.getByRole('button',{name:'上一页',exact:true}).waitFor();assert.doesNotMatch(page.url(),/[?&]tab=history/);await page.keyboard.press('Escape');await historyDialog.waitFor({state:'detached'});assert.equal(await page.locator('.person-tasks tbody tr').count(),3);
 await page.locator('#version-select').selectOption(secondVersion);await page.waitForURL('**version='+secondVersion);await page.locator('.person-workitem-link').first().waitFor();assert.match(page.url(),new RegExp('person='+personId));
 for(const scenario of ['detail-error','missing-fields','no-tasks','no-changes','changes-error']){
  mode=scenario;await page.reload();await page.locator('.person-title').waitFor();
  if(scenario==='detail-error'){await page.getByText(/人员详情读取失败.*测试详情失败/).waitFor();assert.deepEqual(await page.locator('.person-metric').allTextContents(),['未知','未知','未知','未知']);mode='normal';await page.getByRole('button',{name:'重试',exact:true}).click();await page.locator('.person-workitem-link').first().waitFor();}
  else if(scenario==='missing-fields'){await page.waitForFunction(()=>document.querySelector('.person-metric')?.textContent==='未知');assert.deepEqual(await page.locator('.person-metric').allTextContents(),['未知','未知','未知','未知']);}
  else if(scenario==='no-tasks')await page.getByText('当前没有承担的核心专业子单',{exact:true}).waitFor();
  else if(scenario==='no-changes')await page.locator('.person-recent').getByText('暂无相关变化记录',{exact:true}).waitFor();
  else await page.getByText('变化读取失败',{exact:true}).waitFor();
 }
 mode='unknown-identity';await page.goto(origin+'#/people?person='+otherId);await page.waitForFunction(()=>document.querySelector('.person-title')?.textContent==='另一位执行者');await page.getByText(/身份映射待确认，指标不填零/).waitFor();assert.deepEqual(await page.locator('.person-metric').allTextContents(),['未知','未知','未知','未知']);
 mode='empty';await page.reload();await page.locator('.person-rail-list').getByText('暂无人员',{exact:true}).waitFor();
 mode='directory-error';await page.reload();await page.getByText(/人员列表读取失败.*测试人员列表失败/).waitFor();mode='normal';await page.getByRole('button',{name:'重试',exact:true}).click();await page.locator('.person-switch').first().waitFor();
 await page.locator('.person-workitem-link').first().waitFor();
 const personUrl=origin+'#/people?person='+personId;
 await page.goto(personUrl);await page.locator('.person-workitem-link').first().waitFor();
 await page.goto(origin+'#/participation');await page.getByText('人力参与度待后续批次接入',{exact:true}).waitFor();
 delay=800;mode='no-tasks';await page.goto(personUrl);
 await page.locator('.person-workitem-link').first().waitFor();
 assert.equal(await page.locator('#view .loading').count(),0,'cached return has no loading placeholders');
 assert.deepEqual(await page.locator('.person-metric').allTextContents(),['3','3','1','2']);
 await page.getByText('当前没有承担的核心专业子单',{exact:true}).waitFor();
 assert.deepEqual(await page.locator('.person-metric').allTextContents(),['0','0','0','0'],'background result replaces cached data');
 delay=0;mode='normal';await page.reload();await page.locator('.person-workitem-link').first().waitFor();
 await page.goto(origin+'#/participation');await page.getByText('人力参与度待后续批次接入',{exact:true}).waitFor();
 mode='detail-error';await page.goto(personUrl);await page.getByText(/人员详情更新失败.*上次成功读取/).waitFor();assert.equal(await page.locator('.person-tasks tbody tr').count(),3);
 mode='normal';await page.getByRole('button',{name:'重试',exact:true}).click();await page.getByText(/人员详情更新失败/).waitFor({state:'detached'});
 await page.goto(origin+'#/participation');await page.getByText('人力参与度待后续批次接入',{exact:true}).waitFor();
 mode='directory-error';await page.goto(personUrl);await page.getByText(/人员列表更新失败.*上次成功读取/).waitFor();assert.equal(await page.locator('.person-switch').count(),2);
 mode='normal';await page.getByRole('button',{name:'重试',exact:true}).click();await page.getByText(/人员列表更新失败/).waitFor({state:'detached'});
 await page.goto(origin+'#/participation');await page.getByText('人力参与度待后续批次接入',{exact:true}).waitFor();
 mode='empty';await page.goto(personUrl);await page.locator('.person-rail-list').getByText('暂无人员',{exact:true}).waitFor();assert.equal(await page.locator('.person-workitem-link').count(),0,'empty refresh removes stale tasks');
 mode='normal';delay=300;await page.reload();await page.getByText('正在加载人员…',{exact:true}).waitFor();
 await page.goto(origin+'#/participation');await page.getByText('人力参与度待后续批次接入',{exact:true}).waitFor();await new Promise(r=>setTimeout(r,400));assert.equal(await page.locator('.person-workspace').count(),0,'late data cannot overwrite another route');
 delay=0;mode='normal';await page.goto(personUrl);await page.locator('.person-workitem-link').first().waitFor();
 await page.goto(origin+'#/participation');await page.getByText('人力参与度待后续批次接入',{exact:true}).waitFor();
 mode='expired';await page.goto(personUrl);await page.locator('#login-view').waitFor();assert.equal(await page.locator('#app').isVisible(),false,'expired session hides cached content');
 mode='normal';delay=300;await page.reload();await page.getByText('正在加载人员…',{exact:true}).waitFor();await page.locator('.person-workitem-link').first().waitFor();
 assert.deepEqual(errors,[]);
 for(const error of consoleErrors){const codes=expectedFailures.get(error.url);assert.ok(codes&&[...codes].some(code=>error.text.includes('status of '+code)),JSON.stringify(error));}
 await page.evaluate(()=>document.fonts.ready);assert.equal(await page.evaluate(()=>document.fonts.check('600 13px "Plus Jakarta Sans"')),true);
 console.log('PASS personnel browser: configured directory, grouping, switch/collapse, backend metrics, six columns, drawer keyboard/focus, history, filters, cached return/background update/failure/retry/empty/session reset, missing/error/loading states, 1440/1100/1000/390px and console. Output: '+output);
}catch(error){console.error(error.stack);if(browser){const p=browser.contexts()[0]?.pages()[0];if(p){console.error((await p.locator('body').innerText()).slice(-2500));await p.screenshot({path:path.join(output,'failure.png'),fullPage:true});}}process.exitCode=1;}finally{await browser?.close();if(server)await new Promise(r=>server.close(r));}})();
