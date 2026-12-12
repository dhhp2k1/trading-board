const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const source = readFileSync(path.join(__dirname, '../static/app.js'), 'utf8');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a);
  return source.slice(a, b);
}
const now = Date.parse('2026-12-10T10:00:00+08:00');
const A = 'sh600519', B = 'sh510300', HK = 'hk00700', US = 'yf:AAPL';
const point = (price, patch) => ({ price, asOf: now, source: '腾讯', session: 'open', ...patch });
const settle = () => new Promise(resolve => setImmediate(resolve));

function setup() {
  const status = {}, events = [], requests = [], timers = new Map(), storage = new Map();
  const state = { selected: A, group: 'a', groups: { a: [A], b: [A, B] }, ticker: [], interval: 3000 };
  const clock = { now };
  let next = 0, tick;
  const context = vm.createContext({
    state, clock, AbortController, Intl,
    document: { hidden: false, addEventListener() {}, body: { classList: { contains: () => false } } },
    window: { addEventListener() {}, dispatchEvent(event) { events.push(event); } },
    localStorage: { getItem: key => storage.get(key), setItem: (key, data) => storage.set(key, data) },
    setTimeout(fn, ms) { timers.set(++next, { fn, ms }); return next; },
    clearTimeout(id) { timers.delete(id); },
    setInterval(fn) { tick = fn; }, clearInterval() {},
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init.detail; } },
    fetch(url, options) {
      const symbols = new URL(url, 'http://localhost').searchParams.get('s').split(',');
      return new Promise((resolve, reject) => {
        requests.push({ symbols, options, reject, reply(data, status = 200) {
          resolve({ ok: status === 200, status, json: async () => data });
        } });
      });
    },
    $: () => status,
  });
  const run = code => vm.runInContext(code, context);
  run(`
    const Date = { now: () => clock.now };
    const noop = () => {}, save = noop, renderWatch = noop, renderTicker = noop, renderDetail = noop,
      renderOvChips = noop, patchLastBar = noop, showEventOnChart = noop, normSymbol = s => s,
      tickerItems = () => state.ticker, displayCode = s => s;
    let MINI = false;
    ${section('let quotes =', 'function load()')}
    ${section('let holdingSymbols =', '/* ---------- 美股时段判断')}
    ${section('function select(s,', 'const QUOTE_PERIODS')}
    startTimer();
  `);
  return { board: context.window.board, run, state, clock, events, status, requests, timers, storage, tick };
}

test('primary holdings keep polling while Hong Kong and overseas requests stall; no duplicate inflight work', async () => {
  const { board, state, requests, events, run, tick } = setup();
  state.ticker = [[US], [HK], [A]];
  board.setHoldingSymbols([B]);
  board.setHoldingSymbols([B, B]);
  assert.equal(requests.length, 1);
  const started = run('refresh()');
  tick();
  assert.equal(requests.length, 4);
  assert.deepEqual(requests.map(r => r.options.priority), ['high', 'high', 'low', 'low']);
  assert.deepEqual(requests.map(r => r.symbols), [[B], [A], [HK], [US]]);
  requests[0].reply({ [B]: point(2) });
  requests[1].reply({ [A]: point(101) });
  await settle();
  assert.equal(board.quote().price, 101);
  assert.equal(board.quote(B).price, 2);
  assert.equal(events.length, 2);
  board.setHoldingSymbols([B]);
  assert.equal(requests.length, 4);
  tick();
  assert.deepEqual(requests[4].symbols, [A, B]);
  requests[4].reply({ [A]: point(102), [B]: point(3) });
  requests[2].reply({ [HK]: point(42, { delayed: true }) });
  requests[3].reply({ [US]: point(99, { session: 'closed', source: '雅虎' }) });
  await started;
  assert.equal(board.quote(A).price, 102);
  assert.equal(board.quoteHealth(HK).state, 'delayed');
  assert.equal(board.quoteHealth(US).state, 'closed');
});

test('source timestamps and response order are checked independently for each symbol', () => {
  const { board, run, events } = setup();
  run(`applyQuoteBatch(['${A}'], 3, ${JSON.stringify({ [A]: point(100) })})`);
  run(`applyQuoteBatch(['${A}', '${B}'], 2, ${JSON.stringify({ [A]: point(99), [B]: point(2) })})`);
  assert.equal(board.quote(A).price, 100);
  assert.equal(board.quote(B).price, 2);
  assert.deepEqual([...events.at(-1).detail.symbols], [B]);
  run(`applyQuoteBatch(['${A}'], 4, ${JSON.stringify({ [A]: point(98, { asOf: now - 1000 }) })})`);
  assert.equal(board.quote(A).price, 100);
  assert.equal(board.quoteHealth().state, 'stale');
  run(`applyQuoteBatch(['${A}'], 5, { '${A}': { price: 90 } })`);
  assert.equal(board.quote(A).price, 100);
  assert.equal(board.quoteHealth().asOf, now);
});

test('an explicit null asOf overrides legacy seconds and equal-time recovery clears stale flags', () => {
  const { board, run } = setup();
  const reply = (id, patch) => run(`applyQuoteBatch(['${A}'], ${id}, ${JSON.stringify({ [A]: point(5, patch) })})`);
  reply(1, { asOf: null, timestamp: now / 1000, stale: true });
  assert.equal(board.quoteHealth().asOf, null);
  assert.equal(board.quoteHealth().state, 'stale');
  reply(2, { asOf: now + 15000, stale: true });
  assert.equal(board.quoteHealth().asOf, now + 15000);
  reply(3, { asOf: now + 15000, source: '东方财富' });
  assert.equal(board.quoteHealth().state, 'ok');
  assert.equal(board.quoteHealth().source, '东方财富');
  reply(4, { asOf: now + 31000 });
  assert.equal(board.quoteHealth().asOf, now + 15000);
  assert.equal(board.quoteHealth().state, 'stale');
});

test('large overseas watchlists rotate within a fixed budget, promote selection and drop obsolete work', async () => {
  const { board, state, requests, run, tick } = setup();
  const overseas = Array.from({ length: 80 }, (_, i) => 'yf:SYM' + i);
  state.groups.a = overseas;
  tick();
  assert.equal(requests.length, 3);
  assert.equal(requests[1].symbols.length, 12);
  assert.equal(requests[2].symbols.length, 12);
  tick();
  assert.equal(requests.length, 3);
  requests[0].reply({ [A]: point(100) });
  requests[1].reply({});
  await settle();
  tick();
  assert.equal(requests[4].symbols[0], overseas[24]);
  state.selected = overseas[77];
  run('refresh({ selectedOnly: true })');
  assert.deepEqual(requests[5].symbols, [overseas[77]]);
  assert.equal(requests[5].options.priority, 'high');
  state.group = 'b';
  state.selected = A;
  tick();
  for (const index of [2, 4, 5]) {
    assert.equal(requests[index].options.signal.aborted, true);
    requests[index].reply({ [overseas[77]]: point(30) });
  }
  await settle();
  assert.equal(board.quote(overseas[77]), undefined);
  assert.deepEqual(requests.at(-1).symbols, [B]);
});

test('partial, invalid and non-success JSON responses preserve prior prices with explicit per-symbol issues', async () => {
  const { board, run, requests, state, events, status } = setup();
  state.group = 'b';
  board.setHoldingSymbols([A, B]);
  requests[0].reply({ [A]: point(100), [B]: point(2) });
  await settle();
  const respond = async (data, code) => {
    const job = run('refresh()');
    requests.at(-1).reply(data, code);
    await job;
    assert.deepEqual([...events.at(-1).detail.symbols], [A, B]);
  };
  await respond({ [A]: point(101) });
  assert.equal(board.quote(B).price, 2);
  assert.equal(board.quoteHealth(B).state, 'missing');
  assert.match(status.textContent, /正常 1 · 缺报 1/);
  await respond({ [A]: point(0), [B]: { error: '行情源超时' } });
  assert.equal(board.quoteHealth(A).state, 'missing');
  assert.equal(board.quoteHealth(B).state, 'error');
  await respond({ [A]: point(900), error: '上游失败' }, 502);
  assert.equal(board.quote(A).price, 101);
  assert.match(board.quoteHealth(A).reason, /502/);
  assert.match(status.textContent, /失败 2/);
  await respond({ [A]: point(102), [B]: point(3) });
  assert.equal(board.quoteHealth().state, 'ok');
  assert.match(status.textContent, /正常 2/);
});

test('a hung fetch releases the next poll even if the transport ignores abort', async () => {
  const { board, run, requests, timers, events } = setup();
  const first = run('refresh()');
  [...timers.values()].find(t => t.ms > 5000).fn();
  await first;
  assert.equal(requests[0].options.signal.aborted, true);
  assert.equal(board.quoteHealth().state, 'error');
  assert.deepEqual([...events.at(-1).detail.symbols], [A]);
  const retry = run('refresh()');
  requests[1].reply({ [A]: point(105) });
  await retry;
  requests[0].reply({ [A]: point(33) });
  await settle();
  assert.equal(board.quote().price, 105);
  assert.equal(board.quoteHealth().state, 'ok');
});

test('cache age is per quote; warm prices are never fresh until verified against a source', async () => {
  const { board, run, storage, state, requests } = setup();
  state.group = 'b';
  storage.set('board.cache.quotes.v1', JSON.stringify({ ts: now,
    quotes: { [A]: point(99), [B]: point(4, { asOf: now - 8 * 86400000 }) } }));
  run('hydrateQuotesCache()');
  assert.equal(board.quote().price, 99);
  assert.equal(board.quoteHealth().state, 'stale');
  assert.equal(board.quote(B), undefined);
  const job = run('refresh()');
  requests[0].reply({ [A]: { price: 100, timestamp: now / 1000, source: '腾讯' } });
  requests[1].reply({ [B]: point(2, { stale: true }) });
  await job;
  assert.equal(board.quoteHealth().asOf, now);
  assert.equal(board.quoteHealth().state, 'ok');
  assert.equal(board.quoteHealth(B).state, 'stale');
});

test('open-session staleness uses the source clock; lunch and closed markets do not age during breaks', () => {
  const { board, run, clock } = setup();
  const data = { [A]: point(12), [B]: point(3, { session: 'break' }),
    [US]: point(4), [HK]: point(99, { session: 'closed' }) };
  run(`applyQuoteBatch(${JSON.stringify(Object.keys(data))}, 1, ${JSON.stringify(data)})`);
  clock.now += 61000;
  assert.equal(board.quoteHealth(A).state, 'stale');
  assert.equal(board.quoteHealth(US).state, 'ok');
  clock.now += 120000;
  assert.equal(board.quoteHealth(US).state, 'stale');
  assert.equal(board.quoteHealth(B).state, 'closed');
  assert.equal(board.quoteHealth(HK).state, 'closed');
});
