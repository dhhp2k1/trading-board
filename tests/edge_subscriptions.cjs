const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
(async () => {
  const browser = await chromium.launch({channel:'msedge'});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    const requests = [];
    let loseResponse = false;
    const endpoint = '**/api/portfolio/subscriptions';
    await page.route(endpoint, async route => {
      requests.push(route.request().postDataJSON());
      if (loseResponse) {
        loseResponse = false;
        const response = await route.fetch();
        assert.equal(response.status(), 200);
        return route.abort();
      }
      await route.continue();
    });
    await page.goto('http://127.0.0.1:' + process.argv[2] + '/portfolio/');
    async function buy(amount, lose = false, rate = '0') {
      loseResponse = lose;
      await page.waitForFunction(() => state.ready && !pendingWrite && !submittingOrder);
      await page.evaluate(() => openLedgerDrawer('tx'));
      await page.fill('#ltx-date','2026-12-16');
      await page.fill('#ltx-amount', amount);
      await page.fill('#ltx-rate', rate);
      await page.locator('#ltx-submit').evaluate(button => {button.click(); button.click();});
      await page.waitForFunction(() => !pendingWrite && !submittingOrder);
      if (!lose) await page.waitForFunction(() => state.ledgerDrawerTab === 'log');
    }
    await buy('200', true);
    await page.reload();
    await buy('200.00', false, '0.00');
    await buy('300');
    page.once('dialog', dialog => dialog.accept());
    await buy('200');
    assert.equal(requests.length, 4);
    assert.ok(requests[0].requestId);
    assert.equal(requests[0].requestId, requests[1].requestId);
    assert.equal(new Set(requests.map(r => r.requestId)).size, 3);
    assert.equal(await page.evaluate(() => state.holdings[0].shares), 1360);
    const log = page.locator('#drawer-ledger');
    assert.match(await log.innerText(), /账户甲/);
    await log.screenshot({path:path.join(process.argv[3],'independent.png')});
    page.once('dialog', dialog => dialog.accept());
    await log.getByText('扣款失败 · 撤销').first().click();
    await page.waitForFunction(() => !pendingWrite && state.holdings[0].shares === 1200);
    await log.screenshot({path:path.join(process.argv[3],'cancelled.png')});
    await buy('400', true, '0.10');
    await page.reload();
    await buy('400.00', false, '0.1');
    assert.equal(requests.at(-1).requestId, requests.at(-2).requestId);
    assert.equal(await page.evaluate(() => state.subscriptions.length), 4);
    await buy('500', true);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    const count = requests.length;
    let warning;
    page.once('dialog', dialog => { warning = dialog.message(); return dialog.dismiss(); });
    await buy('500.00');
    assert.match(warning, /账户甲.*500.*独立申购/);
    assert.equal(requests.length, count);
    assert.equal(await page.evaluate(() => state.subscriptions.length), 5);
    await log.screenshot({path:path.join(process.argv[3],'review-existing.png')});
    page.once('dialog', dialog => dialog.accept());
    await buy('500');
    assert.equal(await page.evaluate(() => state.subscriptions.length), 6);
    assert.notEqual(requests.at(-1).requestId, requests.at(-2).requestId);
    // Recreate the old browser key for an acknowledged-on-server, unconfirmed purchase.
    await buy('600.00', true, '0.100');
    await page.evaluate(async original => {
      delete original.revision;
      const id = original.requestId;
      delete original.requestId;
      localStorage.clear();
      localStorage.setItem(await orderKey(original), id);
    }, requests.at(-1));
    await page.reload();
    await buy('600', false, '0.1');
    assert.equal(requests.at(-1).requestId, requests.at(-2).requestId);
    assert.equal(await page.evaluate(() => state.subscriptions.length), 7);
    console.log(warning);
    console.log('PASS', requests.map(r => [r.amount, r.requestId]), await page.evaluate(() => state.holdings[0].shares));
  } finally {
    await browser.close();
  }
})().catch(e => {console.error(e); process.exitCode=1;});
