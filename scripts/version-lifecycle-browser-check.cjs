const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');const {pathToFileURL}=require('node:url');const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(__dirname,'..'),output=path.join(root,'artifacts/version-lifecycle');fs.mkdirSync(output,{recursive:true});
const id='11111111-1111-1111-1111-111111111111',owner='22222222-2222-2222-2222-222222222222';
let server,browser;
(async()=>{try{
 const {createApplication}=await import(pathToFileURL(path.join(root,'app/server.mjs')).href);const config={origin:'http://127.0.0.1:0',loginEnabled:true};server=createApplication({query(){throw Error('no live database');}},config);await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=config.origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(10000);const errors=[],consoleErrors=[],writes=[];let failSave=true,lifecycleSupported=true,candidateReads=0;
 const versions=[{id,displayName:'V1.8.0',sourceVersionId:'b'.repeat(24),projectId:'a'.repeat(24),lifecycle:'enrolled',sourceMetadata:{startDate:'2026-08-20',dueDate:'2026-09-30',status:'已结束'},ownerName:'负责人',ownerConfirmed:true,hasManagementData:true,syncStatus:'succeeded',syncStartAt:'2026-08-20T02:00:00Z'}];
 const records={closures:[{managed_version_id:'33333333-3333-3333-3333-333333333333',display_name:'V1.7.5',outcome:'release',actual_release_day:'2026-08-01',archive_selected:true,closed_at:'2026-08-02T02:00:00Z',evidence:{legacy:[],risks:[],critical:[],anomalies:[],reason:'已确认实际上线'}}],events:[{managed_version_id:id,display_name:'V1.8.0',action:'stop',occurred_at:'2026-07-01T10:00:00Z',reason:'历史停止记录',details:{trackingStart:'2026-06-01T02:00:00Z'}}]};
 const preview={token:'token',trustworthy:true,hasManagementData:true,version:{id,display_name:'V1.8.0',owner_id:owner,project_name:'项目',last_status:'succeeded',unique_id_prefix:'Viking'},legacy:[{id:'one',title:'服务端联调',key:'2219'},{id:'two',title:'商城埋点补充'},{id:'three',title:'跨服压测方案'}],critical:[{id:'critical',title:'版本范围与未完成工单清单完整性待核对',problem:'须核实来源'}],risks:[{id:'risk',title:'服务端联调阻塞'}],anomalies:[{id:'gap',title:'历史开发历时缺口',problem:'相关历史历时不可计算'}]};
 page.on('console',m=>{if(m.type()==='error'&&!m.text().includes('409 (Conflict)'))consoleErrors.push(m.text());});
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/healthz',r=>r.fulfill({json:{status:'ready',loginEnabled:true}}));
 await page.route('**/api/**',async route=>{const req=route.request(),url=new URL(req.url());let data;
  if(url.pathname==='/api/versions/enrollment-preview')return route.fulfill({json:{itemCount:34,coreRequirementCount:3,issues:[],resolvedRules:{foundation:{value:['UI界面']},detail:{value:['动效']}},readAt:'2026-12-02T02:00:00Z'}});
  if(url.pathname.endsWith('/resume-preview'))return route.fulfill({json:{...preview,restoreToken:'restore',currentSnapshot:{count:3,issues:[]},rules:[],resolvedRules:{foundation:{value:['UI界面']},detail:{value:['动效']}}}});
  if(req.method()!=='GET'){writes.push(req.postDataJSON());assert.equal(req.headers()['x-csrf-token'],'test');if(failSave)return route.fulfill({status:409,json:{error:'保存失败测试'}});return route.fulfill({json:{saved:true}});}
  if(url.pathname==='/api/me')data={id:owner,displayName:'管理员',role:'owner',csrf:'test'};
  else if(url.pathname==='/api/versions')data=versions;
  else if(['/api/access','/api/audit','/api/identities'].includes(url.pathname))data=[];
  else if(url.pathname==='/api/status')data={versionLifecycle:lifecycleSupported,pollingEnabled:false};
  else if(url.pathname==='/api/version-lifecycle')data=records;
  else if(url.pathname.endsWith('/lifecycle'))data=preview;
  else if(url.pathname==='/api/version-people')data=[{id:owner,displayName:'负责人'}];
  else if(url.pathname==='/api/source-candidates')data=(candidateReads++,Array.from({length:12},(_,i)=>({projectId:'a'.repeat(24),versionId:'c'.repeat(23)+i.toString(16),projectName:'维京项目完整名称',versionName:i===0?'V1.9.0':'候选版本'+i,startDate:'2026-10-01',dueDate:'2026-11-15'})));
  else if(url.pathname==='/api/management')data={revision:1,functions:['UI界面'],semantics:{developing:'开发中'},markers:[],defaults:{foundation:['UI界面'],detail:[],schedules:[{day:2,time:'10:00'}],concurrency:3},rules:[],calendar:{},mappings:[],projects:[],versions:versions.map(v=>({id:v.id,name:v.displayName,lifecycle:v.lifecycle})),requirements:[]};
  else if(url.pathname.startsWith('/api/management/versions/'))data={versionId:id,items:[],requirements:[],calendar:{},progress:{foundation:{completed:0,total:0,percent:0,unknown:0},detail:{completed:0,total:0,percent:0,unknown:0},test:{completed:0,total:0,percent:0,unknown:0},optimization:{total:0,stateComplete:0}},optimizations:[],concurrency:{attention:[]}};
  else throw Error('unmocked '+url.pathname);await route.fulfill({json:data});});
 await page.goto(origin+'/#/config');await page.locator('.version-scope-panel').waitFor();await page.getByRole('button',{name:'结束管理',exact:true}).waitFor();
 const prototype=await browser.newPage({viewport:{width:1440,height:1000}});await prototype.goto(pathToFileURL(path.join(root,'docs/prototypes/total-prototype-v2/index.html')).href);
 const proto=async(mode)=>prototype.evaluate(m=>{state.page='config';state.cfg.space='version';state.cfg.tab='scope';state.cfg.modal=m?'end':null;state.cfg.endVersion='V1.8.0';state.cfg.endMode=m;render()},mode);
 const checks=[],styleChecks=[];
 for(const width of [1440,1100,390]){
  await page.setViewportSize({width,height:1000});await prototype.setViewportSize({width,height:1000});await proto(null);await page.screenshot({path:path.join(output,'implementation-main-'+width+'.png'),fullPage:true});await prototype.screenshot({path:path.join(output,'prototype-main-'+width+'.png'),fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'page overflow '+width);
  await page.getByRole('button',{name:'结束管理',exact:true}).click();await page.locator('.lifecycle-modes').waitFor();assert.equal(await page.evaluate(()=>devicePixelRatio),1);
  const dialogSize=await page.locator('.lifecycle-dialog').boundingBox();
  for(const [mode,label,protoMode] of [['release','已上线并结束','release'],['terminate','未上线，终止管理','terminate'],['stop','误选，停止纳入','mistake']]){
   await page.locator('.lifecycle-modes').getByRole('button',{name:label,exact:true}).click();await proto(protoMode);
   const footer=await page.locator('.lifecycle-actions').boundingBox();const frame=await page.locator('.lifecycle-dialog').boundingBox();assert.ok(footer.y+footer.height<=frame.y+frame.height&&footer.y+footer.height>=frame.y+frame.height-4,'footer at dialog bottom '+mode+' '+width);
   const switchedSize=await page.locator('.lifecycle-dialog').boundingBox();assert.equal(switchedSize.width,dialogSize.width,'stable dialog width '+mode+' '+width);assert.equal(switchedSize.height,dialogSize.height,'stable dialog height '+mode+' '+width);
   if(mode==='release'){
    assert.equal(await page.getByRole('button',{name:'确认',exact:true}).count(),1);
    const styles=el=>{const s=getComputedStyle(el);return {fontSize:s.fontSize,fontWeight:s.fontWeight,height:s.height,borderRadius:s.borderRadius,padding:s.padding};};
    const expected=await prototype.locator('dialog input[type=date]').evaluate(styles),actual=await page.locator('.lifecycle-dialog input[type=date]').evaluate(styles);assert.deepEqual(actual,expected,'V2 actual date input '+width);styleChecks.push({width,dateInput:{prototype:expected,implementation:actual}});
   }
assert.equal(await page.locator('.lifecycle-dialog').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true,'dialog overflow '+mode+' '+width);await page.screenshot({path:path.join(output,'implementation-'+mode+'-'+width+'.png')});await prototype.screenshot({path:path.join(output,'prototype-'+mode+'-'+width+'.png')});
  }
  await page.locator('.lifecycle-modes').getByRole('button',{name:'已上线并结束',exact:true}).click();
  await page.locator('.lifecycle-scroll').evaluate(e=>{e.scrollTop=e.scrollHeight});const closeBox=await page.locator('.lifecycle-head').getByRole('button',{name:'关闭',exact:true}).boundingBox();assert.ok(closeBox.y>=0&&closeBox.y+closeBox.height<=1000,'close remains visible');await page.screenshot({path:path.join(output,'implementation-dialog-scrolled-'+width+'.png')});
  await page.keyboard.press('Escape');assert.equal(await page.locator('.lifecycle-dialog').evaluate(e=>e.open),false);checks.push({width,overflow:false});
 }
 await page.setViewportSize({width:1440,height:1000});await page.getByRole('button',{name:'结束管理',exact:true}).click();await page.locator('.lifecycle-modes').getByRole('button',{name:'误选，停止纳入'}).click();await page.getByRole('textbox',{name:'误选原因',exact:true}).fill('保留输入验收');await page.getByRole('button',{name:'确认停止纳入',exact:true}).click();await page.getByText('保存失败测试',{exact:false}).waitFor();assert.equal(await page.getByRole('textbox',{name:'误选原因',exact:true}).inputValue(),'保留输入验收');await page.keyboard.press('Escape');assert.equal(await page.getByRole('button',{name:'结束管理',exact:true}).evaluate(e=>e===document.activeElement),true);
 await page.getByRole('button',{name:'选择版本',exact:true}).click();await page.getByRole('searchbox',{name:'搜索 Teambition 版本'}).waitFor();await page.getByRole('button',{name:'V1.9.0',exact:false}).click();await page.screenshot({path:path.join(output,'implementation-enrollment.png')});await page.getByRole('button',{name:'取消',exact:true}).click();

 for(const width of [1440,1100,390]){
  await page.setViewportSize({width,height:1000});await prototype.setViewportSize({width,height:1000});
  await page.getByRole('button',{name:'选择版本',exact:true}).click();await page.locator('.lifecycle-candidate').first().waitFor();assert.equal(candidateReads,1,'reopening reuses recent candidates');assert.equal(await page.locator('.lifecycle-candidate').evaluateAll(items=>items.every(e=>e.scrollHeight<=e.clientHeight+1)),true,'candidate content fully visible '+width);await page.getByRole('button',{name:'V1.9.0',exact:false}).click();await page.screenshot({path:path.join(output,'implementation-enrollment-'+width+'.png')});await page.keyboard.press('Escape');
  await prototype.evaluate(()=>{state.cfg.modal='select';state.cfg.candidate='V1.9.0';render()});await prototype.screenshot({path:path.join(output,'prototype-enrollment-'+width+'.png')});
  versions[0].lifecycle='stopped';await page.getByRole('button',{name:'刷新配置',exact:true}).click();await page.getByRole('button',{name:'恢复纳入',exact:true}).click();await page.getByRole('textbox',{name:'当前快照、范围与规则复核依据'}).waitFor();await page.screenshot({path:path.join(output,'implementation-resume-'+width+'.png')});await page.keyboard.press('Escape');
  await prototype.evaluate(()=>{state.cfg.modal=null;state.cfg.endVersion='V1.8.0';state.cfg.endMode='mistake';state.cfg.modal='end';render()});await prototype.locator('textarea').fill('历史停止记录');await prototype.getByRole('button',{name:'确认停止纳入',exact:true}).click();await prototype.getByRole('button',{name:'恢复纳入',exact:true}).click();await prototype.screenshot({path:path.join(output,'prototype-resume-'+width+'.png')});
  // Restore the prototype fixture for the next viewport without modifying source files.
  await prototype.evaluate(()=>{const v=state.cfg.stoppedVersions.find(v=>v.name==='V1.8.0');state.cfg.activeVersions.push({name:'V1.8.0',syncStart:'2026-08-20 10:00',snapshot:'已补齐当前工单',hasManagementData:true,tbStatus:'已结束'});state.cfg.stoppedVersions=state.cfg.stoppedVersions.filter(v=>v.name!=='V1.8.0');state.cfg.modal=null;render()});
  versions[0].lifecycle='enrolled';versions[0].hasManagementData=false;preview.hasManagementData=false;await page.getByRole('button',{name:'刷新配置',exact:true}).click();await page.getByRole('button',{name:'移除',exact:true}).click();await page.getByRole('textbox',{name:'移除原因'}).waitFor();await page.screenshot({path:path.join(output,'implementation-remove-'+width+'.png')});await page.keyboard.press('Escape');
  await prototype.evaluate(()=>{state.cfg.modal='remove';state.cfg.removeVersion='V1.8.0';state.cfg.activeVersions.find(v=>v.name==='V1.8.0').hasManagementData=false;render()});await prototype.screenshot({path:path.join(output,'prototype-remove-'+width+'.png')});await prototype.evaluate(()=>{state.cfg.modal=null;state.cfg.activeVersions.find(v=>v.name==='V1.8.0').hasManagementData=true;render()});versions[0].hasManagementData=true;preview.hasManagementData=true;
 }
 lifecycleSupported=false;await page.route('**/version-lifecycle-ui.js',route=>{throw Error('旧服务不应请求新模块');});await page.reload();await page.getByText('版本管理更新尚未启用，当前可查看版本并同步。',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'选择版本',exact:true}).count(),0);
 assert.deepEqual(errors,[]);assert.deepEqual(consoleErrors,[]);await page.evaluate(()=>document.fonts.ready);assert.equal(await page.evaluate(()=>document.fonts.check('12px "Plus Jakarta Sans"')),true);
 fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({checks,styleChecks,errors,consoleErrors,writes,fonts:true,fixtureOnly:true,previousServerCompatible:true},null,2));console.log(JSON.stringify({passed:true,output,checks,errors}));
 }finally{await browser?.close();await new Promise(r=>server?server.close(r):r());}})().catch(e=>{console.error(e.stack);process.exitCode=1});
