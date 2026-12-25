const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),{pathToFileURL}=require('node:url');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
(async()=>{
 const root=path.resolve(__dirname,'..'),out=path.join(root,'artifacts/manual-notifications');fs.mkdirSync(out,{recursive:true});
 const {manualFixture}=await import(pathToFileURL(path.join(root,'tests/manual-notifications-fixture.mjs')));
 const {createApplication}=await import(pathToFileURL(path.join(root,'app/server.mjs'))),{establishSession}=await import(pathToFileURL(path.join(root,'app/security.mjs')));
 const serving=process.argv.includes('--serve'),f=await manualFixture();let server,browser;
 try{
 await f.ingest();const before=(await f.pool.query('SELECT * FROM current_feedback ORDER BY work_item_id')).rows;
 const config={host:'127.0.0.1',port:0,origin:'http://127.0.0.1',loginEnabled:true,dingtalk:{corpId:'fake'}};
 server=createApplication(f.pool,config,{notificationProvider:f.provider});await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(serving?4321:0,'127.0.0.1',resolve);});config.origin='http://127.0.0.1:'+server.address().port;
 const rootId=(await f.pool.query("SELECT id FROM work_items WHERE type_name='需求'")).rows[0].id;
 const route='/#/requirements?version='+f.version.id+'&requirement='+rootId+'&tab=feedback';
 if(serving){
   const handler=server.listeners('request')[0],normal=f.provider.send;let finish;const done=new Promise(resolve=>finish=resolve);
   server.removeAllListeners('request');server.on('request',async(req,res)=>{
     if(req.headers.host!==new URL(config.origin).host){res.writeHead(400);return res.end();}
     if(req.method==='GET'&&req.url==='/demo'){
       res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>单工单通知隔离验收</title><h1>隔离验收：虚构数据、模拟渠道，不发送钉钉</h1><p><a href="/demo/owner">以管理员查看正常受理流程</a></p><p><a href="/demo/viewer">以查看者检查权限</a></p><p><a href="/demo/unknown">以管理员检查提交超时</a></p><p>若已有待核对记录，先在正常入口人工核对。演示执行记录ID可填写 isolated_execution_1；全部结果只作用于隔离库。</p><form method="post" action="/demo/stop"><button>结束隔离验收并清理测试数据</button></form></html>');
     }
     if(req.method==='POST'&&req.url==='/demo/stop'&&req.headers.origin===config.origin){res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8'});res.end('隔离验收已结束；4310业务服务未改动。');finish();return;}
     if(req.method==='GET'&&['/demo/owner','/demo/viewer','/demo/unknown'].includes(req.url)){
       const who=req.url==='/demo/viewer'?'viewer':'owner';f.provider.send=req.url==='/demo/unknown'?async()=>{throw Error('isolated timeout');}:normal;
       const session=await establishSession(f.pool,{corpId:'fake',unionId:who});res.writeHead(303,{Location:route,'Set-Cookie':'vpm_session='+session.token+'; HttpOnly; SameSite=Lax; Path=/; Max-Age=28800'});return res.end();
     }
     if(req.method==='GET'&&req.url==='/'){
       res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
       return res.end(fs.readFileSync(path.join(root,'app/public/index.html'),'utf8').replaceAll('版本协同中心','隔离验收（模拟渠道）'));
     }
     return handler(req,res);
   });
   console.log('READY isolated questionnaire preview http://127.0.0.1:4321/demo — synthetic PostgreSQL schema and simulated provider only');
   process.once('SIGINT',finish);process.once('SIGTERM',finish);await done;return;
 }
 browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 const context=await browser.newContext({viewport:{width:1440,height:1000}}),session=await establishSession(f.pool,{corpId:'fake',unionId:'owner',displayName:'隔离所有者'});
 await context.addCookies([{name:'vpm_session',value:session.token,url:config.origin}]);
 const page=await context.newPage(),errors=[],external=[];page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{if(!route.request().url().startsWith(config.origin)){external.push(route.request().url().split('?')[0]);return route.abort();}return route.continue();});
 await f.pool.query(`INSERT INTO collection_requests(id,work_item_id,person_id,executor_source_id,started_at,sent_at,remind_at,escalate_at)
   VALUES(gen_random_uuid(),$1,$2,'tb-worker',now(),now(),now(),now()+interval '1 day')`,[f.target.workItemId,f.people.worker.id]);
 await f.pool.query(`INSERT INTO collection_escalations(id,person_id,request_ids,snapshot,status,created_at,updated_at)
   SELECT gen_random_uuid(),$1,ARRAY[id],$2,'unknown',now(),now() FROM collection_requests`,[f.owner.id,JSON.stringify([{number:'vkt-2',title:'隔离客户端联调'}])]);
 await page.goto(config.origin+'/#/anomalies');
 const review=page.locator('details').filter({hasText:'管理员汇总待核对'});
 await review.locator('summary').click();
 for(const width of [1440,1280,768,390]){
   await page.setViewportSize({width,height:1000});
   assert(await review.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
   await page.screenshot({path:path.join(out,'review-'+width+'.png')});
 }
 await review.getByLabel('执行结果').selectOption('sent');
 await review.getByLabel('执行记录编号').fill('isolated_review_1');
 await review.getByLabel('核对依据').fill('隔离核对模拟记录');
 await review.getByRole('checkbox').check();
 await review.getByRole('button',{name:'登记结果'}).click();
 await review.waitFor({state:'detached'});
 assert.equal((await f.pool.query('SELECT status FROM collection_escalations')).rows[0].status,'sent');
 assert.equal(f.calls().sendCalls,0);
 await page.goto(config.origin+route);
 const status=page.getByText('本轮反馈未更新',{exact:true});
 for(const width of [1440,1280,768,390]){
   await page.setViewportSize({width,height:1000});await status.scrollIntoViewIfNeeded();
   assert(await status.evaluate(e=>e.scrollWidth<=e.clientWidth+1&&e.getBoundingClientRect().height>0));
   await page.screenshot({path:path.join(out,'collection-'+width+'.png')});
 }
 await page.setViewportSize({width:1440,height:1000});
 const push=page.getByRole('button',{name:'推送反馈问卷',exact:true});await push.waitFor();assert.equal(await push.count(),1);
 await page.screenshot({path:path.join(out,'requirement-1440.png')});await push.click();const dialog=page.getByRole('dialog',{name:'推送反馈问卷',exact:true});await dialog.getByRole('button',{name:'确认发送',exact:true}).waitFor();
 assert.match(await dialog.innerText(),/隔离执行者/);assert.match(await dialog.innerText(),/已有有效反馈保持有效/);assert.match(await dialog.innerText(),/尚无发送记录/);
 for(const width of [1440,768,390]){await page.setViewportSize({width,height:1000});assert(await dialog.evaluate(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight;}));assert(await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth+1));await page.screenshot({path:path.join(out,'confirmation-'+width+'.png')});}
 await page.setViewportSize({width:1440,height:1000});await page.keyboard.press('Escape');assert(await push.evaluate(e=>e===document.activeElement));
 await push.click();await dialog.getByRole('button',{name:'确认发送',exact:true}).waitFor();
 let release,started;const gate=new Promise(r=>release=r),entered=new Promise(r=>started=r),original=f.provider.send;
 f.provider.send=async job=>{started();await gate;return original(job);};
 await dialog.getByRole('button',{name:'确认发送',exact:true}).click();await entered;assert(await dialog.getByRole('button',{name:'发送处理中…',exact:true}).isDisabled());release();
 await dialog.getByText('接口已受理，等待核对平台结果',{exact:true}).waitFor();assert.equal(f.calls().sendCalls,1);assert.equal(await dialog.getByRole('button',{name:'确认发送',exact:true}).count(),0);
 await page.screenshot({path:path.join(out,'accepted-1440.png')});
 await page.keyboard.press('Escape');await push.click();await dialog.getByRole('button',{name:'确认发送',exact:true}).waitFor();const blockedSend=dialog.getByRole('button',{name:'确认发送',exact:true});assert(await blockedSend.isDisabled());assert.equal(await blockedSend.evaluate(button=>getComputedStyle(button).cursor),'default');
 const reconcile=dialog.getByRole('button',{name:'只读核对中转记录',exact:true});
 const priorCheck=await reconcile.elementHandle();
 await reconcile.click();
 await priorCheck.waitForElementState('hidden');
 await dialog.getByRole('button',{name:'核对平台执行结果',exact:true}).click();
 await dialog.getByLabel('平台执行记录 ID',{exact:true}).fill('isolated_execution_1');await dialog.getByRole('checkbox').first().check();
 await page.screenshot({path:path.join(out,'operator-verification-1440.png')});await dialog.getByRole('button',{name:'保存核对结果',exact:true}).click();await dialog.getByText('平台执行成功（人工核对）',{exact:true}).waitFor();
 assert.equal((await f.pool.query("SELECT 1 FROM notification_jobs WHERE status='sent' AND provider_execution_id='isolated_execution_1'")).rowCount,1);
 assert.deepEqual((await f.pool.query('SELECT * FROM current_feedback ORDER BY work_item_id')).rows,before);
 await page.keyboard.press('Escape');
 f.binding.receiptWriteback=true;
 const {reconcilePendingReceipts}=await import(pathToFileURL(path.join(root,'app/manual-notifications.mjs')));
 f.provider.reconcile=async job=>({status:'sent',source:'workflow_writeback',recordId:job.provider_record_id,receiptAt:new Date().toISOString()});
 await push.click();await dialog.getByRole('button',{name:'确认发送',exact:true}).click();
 await dialog.getByText('接口已受理，等待核对平台结果',{exact:true}).waitFor();
 assert.equal(await reconcilePendingReceipts(f.pool,f.provider,'fake'),1);
 await dialog.getByText('平台执行成功（自动回写）',{exact:true}).waitFor({timeout:20000});
 await page.screenshot({path:path.join(out,'writeback-1440.png')});
 assert.deepEqual((await f.pool.query('SELECT * FROM current_feedback ORDER BY work_item_id')).rows,before);
 await page.keyboard.press('Escape');f.provider.send=async()=>{throw Error('isolated timeout');};await push.click();await dialog.getByRole('button',{name:'确认发送',exact:true}).click();await dialog.getByText('结果未知，禁止重发',{exact:true}).waitFor();await page.screenshot({path:path.join(out,'unknown-1440.png')});await page.keyboard.press('Escape');
 await page.goto(config.origin+'/#/anomalies?version='+f.version.id);await page.getByRole('heading',{name:'异常反馈与通知明细',exact:true}).waitFor();await page.locator('.anomaly-number').filter({hasText:'投递结果待核对'}).first().waitFor();await page.screenshot({path:path.join(out,'notification-anomaly-1440.png')});
 const viewerContext=await browser.newContext(),viewer=await establishSession(f.pool,{corpId:'fake',unionId:'viewer',displayName:'隔离查看者'});await viewerContext.addCookies([{name:'vpm_session',value:viewer.token,url:config.origin}]);const viewerPage=await viewerContext.newPage();await viewerPage.goto(config.origin+route);await viewerPage.getByRole('button',{name:'查看反馈记录',exact:true}).waitFor();assert.equal(await viewerPage.getByRole('button',{name:'推送反馈问卷',exact:true}).count(),0);
 const {seedReport,seedPriorRound}=await import(pathToFileURL(path.join(root,'tests/collection-report-fixture.mjs')));
 await seedReport(f);
 await seedPriorRound(f);
 await page.getByRole('tab',{name:'反馈采集'}).click();
 const list=page.locator('#collection #list');
 await list.locator('tbody tr').first().waitFor();
 assert.equal(await page.locator('#pageSize').inputValue(),'20');
 assert.equal(await list.locator('tbody tr').count(),20);
 await page.getByRole('button',{name:'下一页',exact:true}).click();
 assert.equal(await list.locator('tbody tr').count(),2);
 await page.locator('#pageSize').selectOption('50');
 assert.equal(await list.locator('tbody tr').count(),22);
 const range=page.getByRole('group',{name:'采集轮次范围'});
 assert(await range.getByLabel('仅最新一轮').isChecked());
 const sample=list.locator('tbody tr').filter({hasText:'战斗逻辑调整'});
 assert.equal(await sample.count(),1);
 assert.match(await sample.innerText(),/第2轮/);
 assert.match(await sample.innerText(),/自动提醒/);
 await range.getByText('全部轮次').click();
 assert.equal(await list.locator('tbody tr').count(),23);
 assert.equal(await sample.count(),2);
 assert.match(await sample.last().innerText(),/第1轮/);
 assert.equal(await page.locator('#tiles strong').first().textContent(),'23');
 await range.getByText('仅最新一轮').click();
 assert.equal(await page.locator('#tiles strong').first().textContent(),'22');
 await page.evaluate(()=>window.scrollTo(0,0));
 for(const width of [1440,1280,768,390]){
   await page.setViewportSize({width,height:1000});
   await page.screenshot({path:path.join(out,'report-'+width+'.png'),fullPage:true});
   assert(await list.evaluate(e=>e.scrollWidth<=e.clientWidth+1),'report width failed '+width);
 }
 await page.setViewportSize({width:1440,height:1000});
 const period=page.locator('#period');
 const weekly=page.waitForResponse(r=>r.url().includes('/api/notifications/collection?')&&r.url().includes('to='));
 await period.selectOption('本周');
 const weekParams=new URL((await weekly).url()).searchParams;
 const monday=new Date(weekParams.get('from')),sunday=new Date(weekParams.get('to'));
 assert.equal(monday.getUTCDay(),1);
 assert.equal(sunday-monday,6*86400000);
 await list.locator('tbody tr').first().waitFor();
 await period.selectOption('自定义');
 await list.locator('tbody tr').first().waitFor();
 const futureDate=new Date(sunday.getTime()+2*86400000).toISOString().slice(0,10);
 await page.locator('#to').fill(futureDate);
 await list.getByText('未到采集时间',{exact:true}).first().waitFor();
 assert.equal(await page.locator('#tiles strong').first().textContent(),'22');
 await page.locator('#from').fill(futureDate);
 await list.getByText('未到采集时间',{exact:true}).first().waitFor();
 assert.equal(await page.locator('#tiles strong').first().textContent(),'0');
 assert.equal(await page.locator('#tiles strong').last().textContent(),'–');
 await page.locator('#quick').getByRole('button',{name:/暂缓发送/}).click();
 await list.getByText(/上次通知结果未知/).first().waitFor();
 assert.equal(await list.locator('tbody input:enabled').count(),0);
 for(const width of [1440,1280,768,390]){
   await page.setViewportSize({width,height:1000});
   assert(await list.evaluate(e=>e.scrollWidth<=e.clientWidth+1),'plan width failed '+width);
   await page.screenshot({path:path.join(out,'plans-'+width+'.png'),fullPage:true});
 }
 await page.setViewportSize({width:1440,height:1000});
 await page.locator('#quick').getByRole('button',{name:/全部任务/}).click();
 await period.selectOption('今日');
 await list.locator('tbody tr').first().waitFor();
 await page.locator('#tiles').getByText('发送失败').click();
 assert.equal(await list.locator('tbody tr').count(),2);
 await list.locator('thead input').check();
 await page.getByRole('button',{name:'批量补发'}).click();
 const calls=f.calls().sendCalls;
 f.provider.send=original;
 await page.getByRole('button',{name:'确认补发 2 份'}).click();
 const finished=page.getByRole('dialog',{name:'批量补发结果'});
 await finished.getByRole('status').waitFor();
 assert.equal(await finished.getByRole('button',{name:/确认补发/}).count(),0);
 assert.equal(f.calls().sendCalls,calls+2);
 await finished.getByRole('button',{name:'完成',exact:true}).click();
 await page.locator('#tiles').getByText('应反馈工单').click();
 const retried=list.locator('tbody tr').filter({hasText:/活动页面调整|更新登录提示/});
 await retried.getByText('人工补发',{exact:true}).first().waitFor();
 assert.equal(await retried.getByText('人工补发',{exact:true}).count(),2);
 await page.locator('#tiles').getByText('结果未知').click();
 assert.equal(await list.locator('tbody input:enabled').count(),0);
 await list.getByRole('button',{name:'核对结果'}).first().click();
 await page.locator('#drawer').getByRole('button',{name:'核对问卷发送结果'}).click();
 const check=page.getByRole('dialog',{name:'核对问卷发送结果'});
 await check.getByText('只读核对中转记录').waitFor();
 assert.equal(await check.getByText('确认发送').count(),0);
 await page.keyboard.press('Escape');
 await viewerPage.goto(config.origin+'/#/anomalies?tab=collection');
 await viewerPage.getByRole('tab',{name:'待处理异常'}).waitFor();
 assert.equal(await viewerPage.getByRole('tab',{name:'反馈采集'}).count(),0);
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('PASS manual questionnaire: real isolated PostgreSQL + HTTP, admin/viewer, confirm snapshot, double-click guard, acceptance, pending re-entry, read-only reconcile, audited operator result, timeout anomaly, preserved valid feedback, 1440/768/390, focus return, no external requests');
 }finally{if(browser)await browser.close();if(server)await new Promise(r=>server.close(r));await f.cleanup();}
})().catch(e=>{console.error(e);process.exitCode=1;});
