const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
async function checkDetails(p){
  const segment=p.locator('.segment').filter({hasText:'13张'});
  await segment.evaluate(n=>n.closest('.month-table-frame').scrollLeft=n.offsetLeft);
  await segment.click({position:{x:18,y:12}});
  const dialog=p.locator('.stage-detail[open]'),menus=dialog.locator('.ticket-menu');
  const initial=await dialog.boundingBox();
  const rows=dialog.locator('.ticket-row');
  async function verify(count){
    assert.equal(await rows.count(),count);
    assert.equal(await dialog.locator('.ticket-amount').innerText(),'当前显示 '+count+' / 13 张');
    assert.deepEqual(await dialog.boundingBox(),initial);
  }
  await verify(13);
  assert.ok(await dialog.locator('.ticket-box').evaluate(n=>n.scrollHeight>n.clientHeight&&n.scrollWidth===n.clientWidth));
  assert.deepEqual(await dialog.locator('.ticket-kind').allTextContents(),
    ['版本优化','版本优化','核心需求','核心需求','验收优化','缺陷','缺陷','版本优化','版本优化','核心需求','验收优化','缺陷','缺陷']);
  assert.equal(await dialog.locator('.ticket-id').first().innerText(),'vkt-108201');
  await dialog.locator('.ticket-box summary').first().click();
  assert.equal(await dialog.locator('.ticket-row:visible').count(),6);
  await verify(13);
  const versions=menus.first(),types=menus.last();
  await versions.locator('summary').click();
  await versions.locator('input').last().uncheck();
  assert.ok(await versions.locator('input').first().evaluate(n=>n.indeterminate));
  await verify(7);
  await types.locator('summary').click();
  assert.equal(await versions.locator('input').first().isVisible(),false);
  await types.locator('input').first().uncheck();
  await verify(0);
  assert.ok(await dialog.locator('.ticket-empty').isVisible());
  await types.getByLabel('版本优化').check();
  await verify(2);
  assert.deepEqual(await rows.locator('.ticket-kind').allTextContents(),['版本优化','版本优化']);
  await types.getByLabel('版本优化').uncheck();
  await types.getByLabel('验收优化').check();
  await types.getByLabel('缺陷').check();
  await verify(3);
  await versions.locator('summary').click();
  await versions.locator('input').last().check();
  await verify(6);
  await p.keyboard.press('Escape');
  await verify(6);
  await p.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  await segment.press('Enter');
  await verify(13);
  await dialog.getByRole('button',{name:'关闭'}).click();
}
(async()=>{
  const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  try{
    const p=await browser.newPage();
    p.setDefaultTimeout(5000);
    let errors=0;
    let reads=0;
    p.on('request',req=>{if(new URL(req.url()).pathname==='/api/participation')reads++;});
    p.on('pageerror',()=>errors++);
    await p.goto('http://127.0.0.8:4394/viewer');
    const annual=p.locator('.year-row'),monthly=p.locator('.month-row');
    const input=p.locator('.part-page input'),position=p.locator('.filters select').last(),year=p.locator('.filters select').first();
    await annual.first().waitFor();
    assert.equal(await annual.count(),6);
    assert.ok(!(await p.locator('.panel').innerText()).includes('张'));
    for(const width of [1440,1100,390]){
      await p.setViewportSize({width,height:900});
      for(const mode of ['year','month']){
        await p.locator('[data-view='+mode+']').click();
        const box=p.locator(mode==='year'?'.part-page .scroll':'.month-table-frame');
        const sticky=p.locator(mode==='year'?'.year-row .person':'.month-row .month-name').first();
        await sticky.waitFor();
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
        const x=(await sticky.boundingBox()).x;
        await box.evaluate(n=>n.scrollLeft=n.scrollWidth);
        assert.equal((await sticky.boundingBox()).x,x);
        if(mode==='month'){
          const columns=await p.evaluate(()=>[...document.querySelectorAll('.dates .date')].every((n,i)=>n.offsetWidth===40&&n.getBoundingClientRect().x===document.querySelector('.day-grid').children[i].getBoundingClientRect().x));
          assert.ok(columns);
          const b=p.locator('.segment').last();
          await b.focus();await b.press('Enter');
          await p.locator('dialog[open]').waitFor();
          assert.match(await p.locator('dialog').innerText(),/至/);
          await p.keyboard.press('Escape');
          await checkDetails(p);
        }
      }
    }
    await p.locator('[data-month="2"]').click();
    await p.locator('[data-month="2"].active').waitFor();
    await position.selectOption('测试');
    await p.waitForFunction(()=>document.querySelectorAll('.month-row').length===1);
    await input.check();
    await p.waitForURL(/all=1/);
    assert.equal(reads,1);
    await p.reload();
    await p.locator('[data-month="2"].active').waitFor();
    assert.equal(await position.inputValue(),'测试');
    assert.ok(await input.isChecked());
    await position.selectOption('PM');
    await p.locator('.part-page .empty').waitFor();
    await p.goBack();
    await monthly.first().waitFor();
    await p.goForward();
    await p.locator('.part-page .empty').waitFor();
    await position.selectOption('');
    await p.waitForFunction(()=>document.querySelectorAll('.month-row').length===8);
    assert.equal(reads,2);
    await year.selectOption({index:1});
    await p.locator('.panel-head h2').filter({hasText:'2025'}).waitFor();
    assert.equal(reads,3);
    await p.route('**/api/participation*',r=>r.fulfill({status:500,json:{}}),{times:1});
    await p.reload();
    await p.getByText('重试',{exact:true}).click();
    await monthly.first().waitFor();
    await p.route('**/api/participation*',async r=>{
      const response=await r.fetch();
      await r.fulfill({json:{...await response.json(),people:[]}});
    },{times:1});
    await p.reload();
    await p.getByText('人员配置中暂无人员').waitFor();
    assert.equal(errors,0);
    console.log('participation browser passed');
  }finally{await browser.close()}
})().catch(e=>{console.error(e.name,e.stack.split('\n').filter(l=>l.includes('participation-browser')).at(-1));process.exitCode=1});
