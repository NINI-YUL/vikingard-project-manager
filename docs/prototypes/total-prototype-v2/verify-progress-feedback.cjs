const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
let chromium;
try { ({ chromium } = require('playwright')); }
catch { ({ chromium } = require(path.join(process.env.USERPROFILE, '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'))); }

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const url = pathToFileURL(path.join(__dirname, 'index.html')).href + '?variant=A';
    await page.goto(url);

    const unknown = page.locator('[data-unknown-open]');
    await unknown.waitFor();
    assert.equal((await unknown.innerText()).replace(/\s+/g, ' ').trim(), '10 张 工单风险未知');
    await unknown.click();
    assert.equal(await page.locator('.unknown-drawer tbody tr').count(), 10);
    for (const [key, count] of [['feedback', 3], ['review', 3], ['config', 4]]) {
      await page.locator(`[data-unknown-filter="${key}"]`).click();
      assert.equal(await page.locator('.unknown-drawer tbody tr').count(), count);
    }
    await page.locator('[data-unknown-filter="review"]').click();
    await page.locator('[data-open-requirement="公会跨服战"]').click();
    assert(await page.locator('.detail-page').evaluate(element => element.classList.contains('feedback-mode')));
    assert.equal(await page.locator('.feedback-table tbody tr').count(), 8);
    await page.locator('[data-back-dashboard]').first().click();
    assert(await page.locator('.unknown-drawer').isVisible());
    assert.equal((await page.locator('[data-unknown-filter].active').innerText()).replace(/\s+/g, ' ').trim(), '需要核对提交 3');
    await page.locator('[data-unknown-close]').click();
    assert(await page.evaluate(() => document.activeElement?.hasAttribute('data-unknown-open')));

    await page.goto(url);
    await page.locator('[data-drill="requirement"]').first().click();
    await page.locator('[data-requirement-view="feedback"]').click();
    assert.equal(await page.locator('.feedback-table tbody tr').count(), 4);
    await page.locator('[data-feedback-scope="all"]').click();
    assert.equal(await page.locator('.feedback-table tbody tr').count(), 8);
    const bodyText = await page.locator('body').innerText();
    assert(!bodyText.includes('本轮未反馈'));
    assert(!bodyText.includes('反馈超时'));
    assert(!await page.locator('.feedback-table td').evaluateAll(cells => cells.some(cell => cell.textContent.trim() === '0%')));
    await page.locator('[data-feedback-records="TB-2220"]').click();
    assert.deepEqual(await page.locator('.feedback-record-drawer h3').allTextContents(), ['最新有效反馈', '最近收到的提交', '历史有效反馈', '未采用提交']);
    await page.locator('[data-record-close]').click();

    for (const width of [1440, 1100, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      assert(!await page.evaluate(() => document.documentElement.scrollWidth > innerWidth));
      assert(await page.locator('.feedback-table-scroll').evaluate(element => element.scrollWidth >= element.clientWidth));
    }
    assert.deepEqual(errors, []);
    console.log('PASS: shared feedback data, 10 unknown items, 3/3/4 filters, requirement scope, valid/latest separation, preserved drawer state, focus return, 1440/1100/390 and no page errors');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
