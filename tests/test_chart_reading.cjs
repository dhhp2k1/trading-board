const test = require('node:test');
const assert = require('node:assert/strict');
const { analyze, average, sessionAverages } = require('../static/chart-guide.js');
const bars = Array.from({length: 21}, (_, i) => ({
  time: 36000 + i * 60, close: 100 + i, high: 101 + i, low: 99 + i, volume: 10
}));
const latest = patch => [...bars.slice(0, -1), {...bars.at(-1), ...patch}];

test('day range excludes the live bar and distinguishes failed breakouts', () => {
  const rejected = analyze('day', latest({high: 125, close: 119}));
  assert.equal(rejected.hi, 120);
  assert.match(rejected.title, /回落/);
  assert.equal(rejected.level, 120);
  assert.match(analyze('day', latest({close:121})).title, /越过/);
  assert.match(analyze('day', latest({high:103, low:95, close:101})).title, /收回/);
  assert.match(analyze('day', latest({high:102, low:95, close:98})).title, /跌破/);
  assert.match(analyze('day', latest({high:125, low:95, close:101})).title, /上下/);
});

test('cursor never uses bars to its right', () => {
  for (const period of ['min','m1','m5','day','week','month']) {
    const future = [...bars, {...bars.at(-1),close:900, high:1000, low:1}];
    assert.deepEqual(analyze(period, future, 20), analyze(period, bars));
  }
});

test('intraday estimates reset at midnight and cannot use missing volume', () => {
  const sample = [...bars, {time:86400, value:20, volume:1}, {time:86460, value:40, volume:3}];
  assert.equal(sessionAverages(sample).at(-1).value, 35);
  assert.match(analyze('min',sample).parts[0], /估算均价 35/);
  assert.equal(sessionAverages([{time:0,value:10}])[0].value, undefined);
  assert.match(analyze('min',[{time:1, value:10, avg:11}, {time:61, value:12, avg:11}]).title, /上穿/);
});

test('minute reading tolerates partial timestamps but never bridges missing minutes', () => {
  const data = latest({time: bars.at(-1).time+13, volume:0});
  data[19] = {...data[19], volume:30};
  assert.match(analyze('m1', data).parts[1], /3.00 倍/);
  assert.match(analyze('m1', [...bars, {time:50000, close:200}]).title, /不足/);
  assert.match(analyze('m1', data.slice(-10)).parts[0], /前5分钟/);
  assert.doesNotMatch(analyze('m1', data.slice(-10)).parts[1], /倍/);
});

test('per-period averages use complete windows only', () => {
  for (const [p, n, expected] of [['m5',6,117.5],['day',20,110.5],['week',20,110.5],['month',12,114.5]]) {
    assert.equal(average(bars,n,20),expected);
    assert.ok(analyze(p,bars).parts[1].includes(expected.toFixed(2)));
    assert.match(analyze(p,bars.slice(0,3)).title,/不足/);
    assert.equal(average(bars,n,2),null);
  }
});
