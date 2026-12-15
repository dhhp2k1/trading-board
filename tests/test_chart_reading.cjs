const test = require('node:test');
const assert = require('node:assert/strict');
const { explain, computeGuide } = require('../static/chart-guide.js');
const bars = Array.from({ length: 21 }, (_, i) => ({
  time: 36000 + i * 60, close: 100 + i, high: 101 + i, low: 99 + i, volume: i === 20 ? 30 : 10
}));

test('intraday reading uses only this session and does not invent an average', () => {
  const today = { time: 86400 + 36000, value: 90, avg: 100 };
  assert.equal(explain('min', [...bars, today]), '比当日均价 100.00 低 10.00% · 当日区间 90.00 – 90.00');
  assert.doesNotMatch(explain('min', bars), /均价/);
});

test('minute volume excludes the current bar, and gaps suppress the comparison', () => {
  assert.match(explain('m1', bars), /4.35%.*3.00 倍/);
  assert.match(explain('m1', [...bars, { time: 50000, close: 120 }]), /不足/);
  assert.doesNotMatch(explain('m1', bars.map(b => ({ ...b, volume: 0 }))), /倍/);
});

test('each period reading matches its plotted moving average', () => {
  for (const [p, label, avg] of [['m5', '近6根', 117.5], ['day', '20日', 110.5],
    ['week', '20周', 110.5], ['month', '12个月', 114.5]]) {
    assert.equal(computeGuide(p, bars).costValue, avg);
    assert.ok(explain(p, bars).includes(label + '均线 ' + avg.toFixed(2)));
    assert.match(explain(p, bars), /上移/);
    assert.match(explain(p, bars.slice(0, 4)), /不足/);
    assert.equal(computeGuide(p, bars.slice(0, 4)).costValue, null);
  }
});
