const test = require('node:test');
const assert = require('node:assert/strict');
const { analyze, average, sessionAverages } = require('../static/chart-guide.js');
const bars = Array.from({length: 21}, (_, i) => ({
  time: 36000 + i * 60, close: 100 + i, high: 101 + i, low: 99 + i, volume: 10
}));
const latest = patch => [...bars.slice(0, -1), {...bars.at(-1), ...patch}];

test('m60 hydration, fetch and persistence compare the completed prefix through close', async () => {
  const source = require('node:fs').readFileSync(require.resolve('../static/app.js'), 'utf8');
  const cache = source.slice(source.indexOf('const klineCache ='), source.indexOf('let shownKey ='));
  const key = 'sh600519|m60';
  const series = (times, forming = false) => ({bars: times.map(time => ({time})), forming});
  const yesterday = 15 * 3600, previous = 86400 + 10.5 * 3600, end = previous + 3600;
  for (const initial of [yesterday, previous]) {
    let stored = JSON.stringify({ts: Date.now(), items: {[key]: series([initial])}});
    let incoming;
    const api = require('node:vm').runInNewContext(cache + '\n({fetchKline,saveKlineCache})', {
      state: {selected: 'sh600519'},
      localStorage: {getItem: () => stored, setItem: (_, value) => { stored = value; }},
      fetch: async () => ({json: () => incoming})
    });
    const persisted = () => JSON.parse(stored).items[key];
    const fetchNext = data => {
      incoming = data;
      return api.fetchKline('sh600519', 'm60');
    };
    const live = series([previous, end], true);
    assert.equal(await fetchNext(live), live);
    assert.deepEqual(persisted(), live);
    for (const old of [series([end], true), series([yesterday, end], true), series([yesterday])]) {
      api.saveKlineCache('sh600519', 'm60', old);
      assert.deepEqual(persisted().bars, live.bars);
      assert.match((await fetchNext(old)).minuteWarning, /较旧/);
    }
    const done = series([previous, end]);
    assert.equal(await fetchNext(done), done);
    assert.deepEqual(persisted(), done);
  }
});

test('mainland daily and aggregate bars cannot be patched across trading dates', () => {
  const source = require('node:fs').readFileSync(require.resolve('../static/main-chart.js'), 'utf8');
  const issue = require('node:vm').runInNewContext(source + '\nmainlandBarIssue');
  const health = {state:'ok', asOf:Date.parse('2026-12-15T10:00:00+08:00')};
  assert.equal(issue('sh600519', '2026-12-15', {}, health), '');
  assert.match(issue('sh600519', '2026-12-14', {}, health), /交易日/);
  assert.ok(issue('sz000001', '2026-12-15', {}, {...health,state:'stale'}));
  assert.equal(issue('yf:AAPL', '2026-12-14', {}, health), '');
  const closed = {...health, state:'closed', session:'closed'};
  assert.match(issue('sh510300', '2026-12-15', {price:4.065}, closed, 4.07), /收盘价/);
  assert.equal(issue('sh000001', '2026-12-15', {price:3627.56}, closed, 3627.564), '');
});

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

test('intraday guide pauses for delayed bars and resumes after recovery', () => {
  const { pauseReason } = require('../static/chart-guide.js');
  const check = (period, time, quote, state = 'ok') => pauseReason(period,
    {time, volume:0}, {state, asOf:(quote-28800)*1000}, 'sh600519', '雅虎');
  for (const period of ['m1','m5']) {
    assert.match(check(period,1797344728,1797345625), /滞后.*14:40/);
    assert.match(check(period,1797344728,1797344730), /成交量/);
    assert.equal(check(period,1797345600,1797345625), '');
    assert.equal(check(period,41400,46830), '');
    assert.match(check(period,41400,47700), /滞后/);
  }
  assert.ok(check('min',41400,41400,'stale'));
  assert.equal(check('min',41400,41400,'closed'), '');
  assert.equal(check('m1',54000,56700,'closed'), '');
  assert.match(check('m5',53100,56700,'closed'), /滞后/);
});
