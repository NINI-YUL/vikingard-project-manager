const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
let chromium;
try { ({ chromium } = require('playwright')); }
catch { ({ chromium } = require(path.join(process.env.USERPROFILE, '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'))); }

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const url = pathToFileURL(path.join(__dirname, 'index.html')).href;
    await page.goto(url + '?page=history&historyPage=requirement&historyVersion=v24&historyRequirement=g');
    const view = page.frameLocator('#history-frame');
    await view.locator('[data-acceptance-count]').waitFor();
    assert.equal(await view.locator('[data-acceptance-count]').innerText(), '2');
    assert.equal(await view.locator('[data-defect-count]').innerText(), '3');
    assert.equal(await view.locator('.history-evidence-head .section-title').innerText(), '原始工作单明细');
    assert.equal(await view.locator('.history-evidence-head .history-child-summary').count(), 1);
    assert.equal(await view.locator('.workitem-detail-list th').count(), 6);
    assert.equal(await view.locator('.workitem-detail-list tbody tr').count(), 10);
    const rows = await view.locator('.workitem-detail-list tbody').innerText();
    assert(rows.includes('验收总单') && rows.includes('功能测试'));
    assert(!rows.includes('界面验收优化') && !rows.includes('结算显示缺陷'));
    const frame = page.frames().find(item => item.parentFrame());
    const hierarchy = await frame.evaluate(() => {
      const r = requirement();
      const original = historyEvidence(r);
      const timeline = timelineSnapshot();
      function timelineSnapshot() { return JSON.stringify(r.tasks); }
      historyChildFixtures.g.push(
        { ...task('nested-accept', '深层验收优化', 'accept-child', '', '', '', ''), parentTaskId: 'g5a' },
        { ...task('test-helper', '测试辅助', 'aux', '', '', '', ''), parentTaskId: 'g4' },
        { ...task('dev-child', '专业单子任务', 'dev', '', '', '', ''), parentTaskId: 'g1' }
      );
      const updated = historyEvidence(r);
      historyChildFixtures.g.splice(-3);
      return { acceptance: updated.acceptance, defects: updated.defects, direct: updated.direct.length, sameTimeline: timeline === timelineSnapshot(), original: original.direct.length };
    });
    assert.deepEqual(hierarchy, { acceptance: 3, defects: 3, direct: 10, sameTimeline: true, original: 10 });
    for (const width of [1440, 1100, 390]) {
      await page.setViewportSize({ width, height: 1100 });
      assert(!await page.evaluate(() => document.documentElement.scrollWidth > innerWidth));
      assert(!await frame.evaluate(() => document.documentElement.scrollWidth > innerWidth));
      assert.equal(await view.locator('.workitem-detail-list th').count(), 6);
    }
    await page.goto(url + '?page=history&historyPage=requirement&historyVersion=v26&historyRequirement=a');
    const emptySummary = page.frameLocator('#history-frame');
    await emptySummary.locator('[data-acceptance-count]').waitFor();
    assert.equal(await emptySummary.locator('[data-acceptance-count]').innerText(), '0');
    assert.equal(await emptySummary.locator('[data-defect-count]').innerText(), '0');
    assert.equal(await emptySummary.locator('.workitem-detail-list tbody tr').count(), 2);
    assert.deepEqual(errors, []);
    console.log('PASS: compact title summaries, counts and zero, descendants excluded, test/acceptance parents retained, six columns, unchanged timeline tasks, 1440/1100/390 and no page errors');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
