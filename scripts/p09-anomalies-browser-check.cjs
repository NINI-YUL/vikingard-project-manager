const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(__dirname,'..'),output=process.env.VIKINGPM_ANOMALY_OUTPUT||fs.mkdtempSync(path.join(os.tmpdir(),'vpm-anomalies-'));
fs.mkdirSync(output,{recursive:true});
const versionId='11111111-1111-1111-1111-111111111111',otherVersion='22222222-2222-2222-2222-222222222222';
const versions=[{id:versionId,displayName:'验收版本',uniqueIdPrefix:'Viking',syncStatus:'succeeded'},{id:otherVersion,displayName:'另一个版本',uniqueIdPrefix:'Viking',syncStatus:'succeeded'}];
const work={id:'item',projectId:'project',sourceTaskId:'task',versionId,versionName:'验收版本',number:'Viking-107541',title:'真实任务',sourcePresence:'current'};
const base={versionIds:[versionId],versionName:'验收版本',firstSeenAt:'2026-12-01T10:00:00+08:00',owner:'系统管理员',guide:'核实数据后重新同步，不能直接清除异常。',works:[work]};
const issues=[{...base,id:'1',number:'EX-000001',section:'task',kind:'状态映射与恢复',object:'开发中',impact:'相关判断暂停',configSection:'status'},{...base,id:'2',number:'EX-000002',section:'feedback',kind:'反馈校验失败',object:'真实任务',impact:'最新记录未通过校验',observedAt:'2026-12-01T10:05:00+08:00'},{...base,id:'3',number:'EX-000003',section:'notification',kind:'投递结果待核对',object:'真实任务',impact:'结果未知，不自动重发',observedAt:'2026-12-01T10:10:00+08:00'},{...base,id:'4',number:'EX-000004',section:'feedback',versionIds:[],versionName:'版本待确认',works:[],sourceRecordId:'feedback-source-004',feedbackRecord:'20261202004',submittedTaskNumber:'Viking-unknown',submittedTaskTitle:'原始反馈任务',submittedAt:'2026-11-26T16:10:00+08:00',kind:'工单归属待确认',object:'反馈记录归属待确认',impact:'工单编号不能唯一确认',unknownAffected:true},{...base,id:'5',number:'EX-000005',section:'feedback',kind:'反馈待人工复核',object:'真实任务',impact:'风险说明待复核',verdict:'review',validationId:'validation'}];
let server,browser;
(async()=>{try{
 const {createApplication}=await import(pathToFileURL(path.join(root,'app/server.mjs')).href);
 const config={origin:'http://127.0.0.1:0',loginEnabled:true};server=createApplication({query(){throw Error('no real database');}},config);await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=config.origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,channel:'chrome'});const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(10000);
 let role='owner',mode='normal',delay=0,approvalFailed=true;const errors=[],expectedErrors=[],writes=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')expectedErrors.push(m.text());});
 await page.route('**/healthz',r=>r.fulfill({json:{loginEnabled:true,status:'ready'}}));
 await page.route('**/api/**',async route=>{
  const request=route.request(),url=new URL(request.url());let data;
  if(request.method()!=='GET'){
   assert.equal(url.pathname,'/api/feedback/approve','no external sending or source writes');assert.equal(request.headers()['x-csrf-token'],'fake-csrf');writes.push(request.postDataJSON());
   if(approvalFailed)return route.fulfill({status:409,json:{error:'记录已变化，请重新读取'}});
   return route.fulfill({json:{saved:true}});
  }
  if(url.pathname==='/api/me')data={id:'test',role,displayName:'管理员',csrf:'fake-csrf'};
  else if(url.pathname==='/api/status')data={actualTimeBatch:true};
  else if(url.pathname==='/api/versions')data=versions;
  else if(url.pathname==='/api/anomalies'){
   if(delay)await new Promise(r=>setTimeout(r,delay));
   if(mode==='error')return route.fulfill({status:503,json:{error:'异常读取失败'}});
   let selected=mode==='empty'?[]:issues.filter(i=>approvalFailed||i.id!=='5');
   if(url.searchParams.get('version'))selected=selected.filter(i=>i.versionIds.includes(url.searchParams.get('version')));
   const scoped=selected; if(url.searchParams.get('kind'))selected=selected.filter(i=>i.kind===url.searchParams.get('kind'));
   data={items:selected,types:[...new Set(scoped.map(i=>i.kind))],metrics:{pending:scoped.length,affected:scoped.some(i=>i.unknownAffected)?null:scoped.length?1:0,knownAffected:scoped.length?1:0,pendingMappings:0},perVersion:[{versionId,affected:1,types:[['状态映射与恢复',1]]}],errors:mode==='partial'?[{versionId:otherVersion,message:'另一个版本读取失败，异常状态暂不变更'}]:[]};
   if(mode==='partial')data.metrics.pending=data.metrics.affected=null;
  }else if(url.pathname==='/api/anomalies/audit'){
   assert.notEqual(role,'viewer','viewer audit must not request admin data');
   data={types:['状态映射与恢复','配置与系统记录'],items:[{id:'event',issueNumber:'EX-000001',kind:'状态映射与恢复',object:'开发中',action:'校验确认恢复',result:'已恢复',actor:'系统',occurredAt:'2026-12-01T10:10:00+08:00'},{id:'config',kind:'配置与系统记录',action:'保存配置',object:'规则调整',actor:'管理员',result:'已记录',occurredAt:'2026-12-01T10:00:00+08:00',changes:{before:1,after:2}}],nextOffset:Number(url.searchParams.get('offset'))?null:50};
  }else if(url.pathname.startsWith('/api/management/versions/'))data={items:[{id:'item',sourceTaskId:'task',title:'真实任务',key:'107541',kind:'professional',sourcePresence:'current',issues:[],rawStatus:'开发中',timing:{development:{},test:{}}}],calendar:{},requirements:[],rules:{},progress:{}};
  else return route.fulfill({json:[]});
  return route.fulfill({json:data});
 });
 const reference=await browser.newPage({viewport:{width:1440,height:1000}}),prototypeRoot=path.join(root,'docs/prototypes/total-prototype-v2');
 await reference.route('http://prototype.test/**',route=>{const file=path.resolve(prototypeRoot,'.'+new URL(route.request().url()).pathname);if(!file.startsWith(prototypeRoot+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:''});return route.fulfill({body:fs.readFileSync(file),contentType:file.endsWith('.css')?'text/css':file.endsWith('.js')?'text/javascript':file.endsWith('.ttf')?'font/ttf':'text/html'});});
 await reference.goto('http://prototype.test/index.html');await reference.locator('.nav[data-page="anomalies"]').click();await reference.locator('.da-audit').waitFor();
 await page.goto(origin+'/#/anomalies');await page.getByRole('region',{name:'异常反馈与通知明细',exact:true}).waitFor();
 assert.deepEqual(await page.locator('.anomaly-section h2').allTextContents(),['异常工单明细','异常反馈与通知明细']);
 assert.deepEqual(await page.locator('.anomaly-metrics .metric-value').allTextContents(),['5','未知','0']);
 const styles=async(page,selector,keys)=>page.locator(selector).first().evaluate((element,keys)=>Object.fromEntries(keys.map(key=>[key,getComputedStyle(element)[key]])),keys);
 const pairs=[['.anomaly-page th','.da-audit th',['backgroundColor','color','fontSize','fontWeight','lineHeight','padding']],['.anomaly-metrics .metric-value','.da-stats strong',['fontSize','lineHeight']],['.anomaly-metrics','.da-stats',['borderRadius','backgroundColor','padding']]];
 const comparisons=[];for(const [actual,expected,keys] of pairs){const expectedStyle=await styles(reference,expected,keys),actualStyle=await styles(page,actual,keys);comparisons.push({actual,expected,actualStyle,expectedStyle});assert.deepEqual(actualStyle,expectedStyle,actual+' follows loaded V2 CSS');}
 fs.writeFileSync(path.join(output,'v2-style-comparison.json'),JSON.stringify(comparisons,null,2));await reference.close();
 const taskTable=page.getByRole('region',{name:'异常工单明细',exact:true}),feedbackTable=page.getByRole('region',{name:'异常反馈与通知明细',exact:true});
 assert.equal(await taskTable.locator('tbody tr').count(),1);assert.equal(await feedbackTable.locator('tbody tr').count(),4);
 assert.match(await feedbackTable.innerText(),/反馈记录：20261202004/);assert.doesNotMatch(await feedbackTable.innerText(),/来源反馈记录 ID：/);assert.match(await feedbackTable.innerText(),/表单工单编号（原始填写）：Viking-unknown/);assert.match(await feedbackTable.innerText(),/表单任务名称（原始填写）：原始反馈任务/);
 const unassignedRow=feedbackTable.locator('tr').filter({hasText:'EX-000004'});await unassignedRow.getByRole('button',{name:'查看详情',exact:true}).click();assert.match(await page.getByRole('dialog').innerText(),/来源反馈记录 ID：feedback-source-004/);assert.match(await page.getByRole('dialog').innerText(),/反馈记录：20261202004/);assert.match(await page.getByRole('dialog').innerText(),/反馈提交时间/);await page.getByRole('dialog').getByRole('button',{name:'关闭',exact:true}).click();
 assert.equal(await page.getByRole('button',{name:/重发|发送通知|已解决|清除异常/}).count(),0);
 const before=page.url();const taskTrigger=taskTable.getByRole('button',{name:'Viking-107541',exact:true});await taskTrigger.focus();await page.keyboard.press('Enter');const drawer=page.getByRole('dialog',{name:'任务详情',exact:true});await drawer.waitFor();assert.equal(page.url(),before);await page.keyboard.press('Escape');await drawer.waitFor({state:'detached'});assert.equal(await taskTrigger.evaluate(e=>e===document.activeElement),true);
 await taskTable.getByRole('button',{name:'查看详情',exact:true}).click();let detail=page.getByRole('dialog',{name:'异常事项详情',exact:true});await detail.waitFor();assert.match(await detail.innerText(),/EX-000001.*状态映射/s);await page.mouse.click(5,5);await detail.waitFor({state:'detached'});
 const review=feedbackTable.locator('tbody tr').filter({hasText:'反馈待人工复核'});await review.getByRole('button',{name:'查看详情',exact:true}).click();detail=page.getByRole('dialog',{name:'异常事项详情',exact:true});await detail.getByRole('button',{name:'确认风险说明',exact:true}).click();assert.equal(writes.length,0);await detail.getByLabel('复核依据',{exact:true}).fill('已核对风险说明');await detail.getByRole('checkbox').check();await detail.getByRole('button',{name:'确认风险说明',exact:true}).click();await detail.getByText(/记录已变化，请重新读取/).waitFor();assert.equal(await detail.getByLabel('复核依据',{exact:true}).inputValue(),'已核对风险说明');approvalFailed=false;await detail.getByRole('button',{name:'确认风险说明',exact:true}).click();await detail.waitFor({state:'detached'});await page.waitForFunction(()=>!document.querySelector('.anomaly-page').textContent.includes('反馈待人工复核'));
 await page.getByRole('combobox',{name:'异常类型',exact:true}).selectOption('投递结果待核对');await page.waitForURL('**kind=*');await page.getByRole('region',{name:'异常反馈与通知明细',exact:true}).waitFor();assert.match(await feedbackTable.innerText(),/不自动重发/);
 await page.locator('#version-select').selectOption(otherVersion);await page.waitForURL('**version='+otherVersion);await page.getByText('当前筛选范围内暂无此类异常。',{exact:true}).first().waitFor();assert.match(page.url(),/kind=/,'version switch keeps type filter');
 await page.goto(origin+'/#/anomalies');await feedbackTable.waitFor();
 for(const width of [1440,1100,768,390]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,width+'px has no page overflow');const size=await taskTable.locator('th').first().evaluate(e=>({color:getComputedStyle(e).color,size:getComputedStyle(e).fontSize,weight:getComputedStyle(e).fontWeight}));assert.deepEqual(size,{color:'rgb(104, 113, 133)',size:'10px',weight:'500'});await page.screenshot({path:path.join(output,'anomalies-'+width+'.png'),fullPage:true});}
 await page.setViewportSize({width:1440,height:1000});await page.getByRole('tab',{name:'审计记录',exact:true}).click();await page.getByRole('region',{name:'处理与变更记录',exact:true}).waitFor();assert.deepEqual(await page.locator('.anomaly-page thead th').allTextContents(),['时间','异常编号','操作','内容','操作人','当时结果']);await page.getByRole('button',{name:'下一页',exact:true}).click();await page.waitForURL('**offset=50');await page.getByRole('button',{name:'上一页',exact:true}).waitFor();await page.getByLabel('开始日期',{exact:true}).fill('2026-11-01');await page.waitForURL('**from=2026-11-01');assert.doesNotMatch(page.url(),/offset=/,'filter resets pagination');const auditLoaded=page.waitForResponse(response=>response.url().includes('/api/anomalies/audit')&&new URL(response.url()).searchParams.get('version')===versionId);await page.locator('#version-select').selectOption(versionId);await page.waitForURL('**version='+versionId);await auditLoaded;await page.getByRole('region',{name:'处理与变更记录',exact:true}).waitFor();assert.match(page.url(),/tab=audit/);assert.match(page.url(),/from=2026-11-01/);
 role='viewer';await page.reload();await page.getByText('审计记录仅系统管理员及所有者可查看。',{exact:true}).waitFor();await page.getByRole('tab',{name:'待处理异常',exact:true}).click();await feedbackTable.waitFor();assert.equal(await page.getByRole('button',{name:'确认风险说明',exact:true}).count(),0);
 mode='partial';await page.reload();await page.getByText('另一个版本读取失败，异常状态暂不变更',{exact:true}).waitFor();assert.deepEqual(await page.locator('.anomaly-metrics .metric-value').allTextContents(),['未知','未知','0']);
 mode='empty';await page.reload();await page.getByText('当前筛选范围内暂无此类异常。',{exact:true}).first().waitFor();assert.deepEqual(await page.locator('.anomaly-metrics .metric-value').allTextContents(),['0','0','0']);
 mode='error';await page.reload();await page.getByText(/503：异常读取失败/).waitFor();mode='normal';await page.getByRole('button',{name:'重试',exact:true}).click();await feedbackTable.waitFor();
 delay=350;await page.goto(origin+'/#/anomalies?version='+versionId);await page.goto(origin+'/#/participation');await page.getByText('人力参与度待后续批次接入',{exact:true}).waitFor();await new Promise(r=>setTimeout(r,450));assert.equal(await page.locator('.anomaly-page').count(),0,'late response cannot overwrite another page');
 assert.deepEqual(errors,[]);for(const message of expectedErrors)assert.match(message,/status of (409|503)/);await page.evaluate(()=>document.fonts.load('500 10px "Plus Jakarta Sans"'));await page.evaluate(()=>document.fonts.ready);assert.equal(await page.evaluate(()=>document.fonts.check('500 10px "Plus Jakarta Sans"')),true);
 console.log('PASS anomalies browser: separate sections, same-task counts, unknown/empty/error, filters/audit pagination, drawer/modal keyboard/outside close, existing review validation, viewer restrictions, late navigation, V2 table styles, 1440/1100/768/390px, fonts and console. Output: '+output);
}catch(error){console.error(error.stack);if(browser){const page=browser.contexts()[0]?.pages()[0];if(page){console.error((await page.locator('body').innerText()).slice(-2200));await page.screenshot({path:path.join(output,'failure.png'),fullPage:true});}}process.exitCode=1;}finally{await browser?.close();if(server)await new Promise(r=>server.close(r));}})();
