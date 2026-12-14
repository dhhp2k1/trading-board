const assert = require('node:assert/strict');
const { test } = require('node:test');
const { calculate } = require('../static/me-attribution.js');

const item = (id, marketValue, extra = {}) => ({
  id, account: '甲', channel: '场内', method: 'market', valid: true, marketValue, status: 'live',
  periodStartDate: '2026-12-11', periodEndDate: '2026-12-14', periodPnl: 42, ...extra
});
const at = Date.parse('2026-12-14T09:30:00+08:00');
const baseline = { at, revision: 1, fingerprint: 'batch', items: [item('a', 100), item('b', 200), item('c', 300)] };
const point = { at: at + 60_000, revision: 2, fingerprint: 'batch', items: [
  item('a', 90, { underlying: '沪深300' }), item('b', 205), item('c', 320, { account: '乙', underlying: '沪深300' })
] };

test('ME matches a shared ledger composition across preference revisions and reconciles signed contributions', () => {
  const result = calculate({ point, baseline });
  assert.ok(result.sample);
  assert.equal(result.net, 615 - 600);
  assert.equal(result.positive, 25);
  assert.equal(result.negative, -10);
  assert.equal(result.covered, 3);
  assert.deepEqual(result.rows.map(row => row.item.id), ['c', 'a', 'b']);
  for (const [group, expected] of [['account', [20, -5]], ['underlying', [10, 5]]]) {
    const grouped = calculate({ point, baseline }, { group });
    assert.deepEqual(grouped.rows.map(row => row.pnl), expected);
    assert.equal(grouped.net, result.net);
    assert.equal(grouped.negative, result.negative);
  }
});

test('ME refuses cross-day, reversed, same-minute timestamp and changed ledger comparisons', () => {
  for (const change of [{ at: at - 86400000 }, { at: point.at }, { at: point.at + 1 }, { fingerprint: 'other' }]) {
    const result = calculate({ point, baseline: { ...baseline, ...change } });
    assert.equal(result.sample, false);
    assert.equal(result.net, 126);
  }
});

test('ME excludes stale and unavailable endpoints and changed methods without turning missing values into zero', () => {
  const start = { ...baseline, items: [item('a', null, { valid: false, status: 'stale' }), ...baseline.items.slice(1)] };
  const end = { ...point, items: [item('a', 50), item('b', 10, { method: 'close' }),
    item('c', 800, { valid: false, status: 'delayed' }), item('d', 80)] };
  const result = calculate({ point: end, baseline: start });
  assert.equal(result.net, null);
  assert.equal(result.covered, 0);
  assert.equal(result.total, 4);
  assert.deepEqual(result.excluded.map(row => row.reason), ['起点报价滞后', '估值方式变化', '延时报价', '起点未持有']);
  assert.equal(calculate({ point: { ...point, items: baseline.items }, baseline }).net, 0);
});

test('ME separates date and valuation cohorts and honors explicit period selection over a sample baseline', () => {
  const end = { ...point, items: [
    item('a', 90, { periodPnl: -9 }),
    item('b', 100, { periodStartDate: '2026-12-10' }),
    item('c', 120, { channel: '场外', method: 'etf-proxy', periodPnl: 10 }),
    item('d', 130, { channel: '场外', method: 'public-estimate', periodPnl: 20 }),
    item('e', 140, { periodReason: 'ledgerDiscontinuity' })
  ] };
  const first = calculate({ point: end });
  assert.equal(first.periods.length, 3);
  const period = first.periods.find(key => key.startsWith('场外估算'));
  const result = calculate({ point: end, baseline }, { mode: 'period', period });
  assert.equal(result.net, 30);
  assert.equal(result.covered, 2);
  assert.equal(result.excluded[2].reason, '期间有校准或归档');
  assert.equal(result.sample, false);
});

test('ME produces no attribution data while private or empty', () => {
  assert.equal(calculate({ point, baseline, privacy: true }), null);
  assert.equal(calculate({ point, baseline: { ...baseline, privacy: true } }), null);
  assert.equal(calculate({ point: { items: [] } }), null);
});
