const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../static/app.js'), 'utf8');
const fn = source.slice(source.indexOf('function tickerLayout('), source.indexOf('function setupTicker('));
const layout = vm.runInNewContext(fn + '\ntickerLayout');

test('short windows scroll and a single fitting row stays static', () => {
  const widths = Array(16).fill(180);
  assert.equal(layout(1126, 52, 26, widths).length, 0);
  assert.equal(layout(3200, 156, 26, widths).length, 0);
  assert.equal(layout(0, 200, 26, widths).length, 0);
  assert.equal(layout(1126, 78, 26, widths).length, 16);
});

test('expanded rows balance without squeezing long quotes', () => {
  const sizes = layout(600, 60, 30, [100, 280, 120, 130, 150]);
  assert.deepEqual(Array.from(sizes), [160, 280, 160, 300, 300]);
  assert.equal(layout(600, 59, 30, [100, 280, 120, 130, 150]).length, 0);
  assert.equal(layout(600, 100, 30, [620, 120]).length, 0);
});
