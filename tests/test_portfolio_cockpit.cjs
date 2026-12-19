const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { createContext, runInContext } = require('node:vm');

const source = readFileSync(join(__dirname, '../static/portfolio/cockpit.js'), 'utf8');

function cockpit(search = '', { hidden = false, call = () => new Promise(() => {}) } = {}) {
  const nodes = new Map();
  const messages = [];
  const listeners = {};
  const origin = 'http://127.0.0.1:8765';
  const parent = { postMessage: (data, target) => messages.push({ data, target }) };
  const window = { parent, location: { origin, search }, addEventListener: (name, cb) => { listeners[name] = cb; } };
  const document = {
    hidden,
    documentElement: { dataset: {} },
    addEventListener() {},
    querySelectorAll() { return []; },
    getElementById(id) {
      if (!nodes.has(id)) {
        const attrs = new Map();
        nodes.set(id, {
          classList: { toggle() {} }, dataset: {}, rows: [], children: [],
          closest() { return null; },
          setAttribute(name, value) { attrs.set(name, value); },
          getAttribute(name) { return attrs.get(name) ?? null; }
        });
      }
      return nodes.get(id);
    }
  };
  const context = createContext({
    document,
    window,
    URLSearchParams,
    portfolioApi: { call },
    setInterval(callback) { listeners.tick = callback; }
  });
  runInContext(source, context);
  const run = code => runInContext(code, context);
  run.messages = messages;
  run.receive = (data, overrides = {}) => listeners.message({ data, origin, source: parent, ...overrides });
  run.tick = () => listeners.tick();
  return run;
}

test('holding groups survive an exposure module without indexOfHolding', () => {
  for (const search of ['', '?embed=1']) {
    const run = cockpit(search);
    assert.equal(run("globalThis.portfolioExposure = {}; holdingGroupKey({id:'a', underlying:'A'})"), 'A');
    assert.equal(run("holdingGroupKey({id:'b'})"), 'b');
  }
});

test('embedded portfolio reports independently scoped amounts, coverage, sort fields and NAV history', () => {
  const run = cockpit('?embed=1&theme=dark&color=intl&privacy=0');
  run(`
    useSnapshot({}, true);
    state.holdings = [
      { id: 'a', code: '018147', name: '场外标的', channel: '场外', shares: 10, avgCost: 2 },
      { id: 'b', code: '510300', symbol: 'sh510300', name: '场内标的', channel: '场内', shares: 5, avgCost: 10 },
      { id: 'c', code: '000001', name: '无行情', channel: '场内', shares: 1, avgCost: 1 }
    ];
    state.valuations = {
      a: { intraday: { price: 3, previous: 2 }, confirmed: { navHistory: [['2026-11-30', 3], ['bad', null]] } },
      b: { intraday: { price: 4, previous: 3, fallback: true } }
    };
    renderAll();
  `);
  const latest = () => JSON.parse(JSON.stringify(run.messages.at(-1).data));
  const summary = latest();
  assert.equal(summary.type, 'portfolio-summary');
  assert.equal(summary.value, 50);
  assert.equal(summary.pnl, -20);
  assert.equal(summary.floatingPnl, -20);
  assert.equal(summary.covered, 2);
  assert.equal(summary.total, 3);
  assert.equal(summary.dailyPnl, 10);
  assert.equal(summary.comparable, 1);
  assert.equal(summary.basis, 'intraday');
  assert.deepEqual(summary.positions.map(h => [h.id, h.weight, h.pnl, h.value]), [
    ['a', 60, 10, 30], ['b', 40, -30, 20], ['c', null, null, null]
  ]);
  assert.deepEqual(summary.positions[0].navHistory, [['2026-11-30', 3]]);
  assert.equal(summary.positions[1].navHistory, undefined);
  assert.equal(summary.positions[0].dailyPnl, 10);
  assert.equal(summary.positions[1].dailyPnl, null);
  assert.equal(summary.positions[0].changePct, 50);
  assert.equal(summary.positions[1].changePct, null);
  assert.equal(run.messages.at(-1).target, 'http://127.0.0.1:8765');
  const rows = run("document.getElementById('holdings-tbody').innerHTML");
  assert.match(rows, /class="holding-name[^"]*" title="[^"]*查看行情"\s+onclick="selectPortfolioHolding/);
  assert.match(rows, /class="holding-more"[^>]+onclick="openHoldingDrawer[^"]*'advanced'/);
  assert.doesNotMatch(rows, />(?:看图|看净值|记一笔)</);
  run("selectPortfolioHolding('a')");
  assert.deepEqual(latest(), { type: 'portfolio-select', id: 'a', code: '018147', name: '场外标的', channel: '场外', symbol: '018147' });
  run(`
    state.holdings.push({ ...state.holdings[1], id: 'second-account' });
    selectPortfolioHolding('second-account');
    state.holdings.pop();
  `);
  assert.deepEqual(latest(), { type: 'portfolio-select', id: 'second-account', code: '510300', name: '场内标的', channel: '场内', symbol: 'sh510300' });
  run.receive({ type: 'portfolio-settings', privacy: true }, { origin: 'https://example.org' });
  run.receive({ type: 'portfolio-settings', privacy: true }, { source: {} });
  assert.equal(run('state.privacy'), false);
  run.receive({ type: 'portfolio-settings', theme: 'light', color: 'cn', privacy: true });
  assert.equal(run('document.documentElement.dataset.theme'), 'light');
  assert.equal(run('document.documentElement.dataset.color'), 'cn');
  const privateSummary = latest();
  assert.equal(privateSummary.pnl, null);
  assert.equal(privateSummary.value, null);
  assert.equal(privateSummary.dailyPnl, null);
  assert.equal(privateSummary.positions[0].weight, null);
  assert.equal(privateSummary.positions[0].dailyBaseline, null);
  assert.equal(privateSummary.positions[0].changePct, 50);
  assert.deepEqual(privateSummary.positions[0].navHistory, [['2026-11-30', 3]]);
  run('togglePrivacy()');
  assert.deepEqual(latest(), { type: 'portfolio-settings', privacy: false });
});

test('shared views synchronize filters and drill-down, keep accounts separate, and rank within periods', () => {
  const run = cockpit('?embed=1&privacy=0');
  const rows = () => run("document.getElementById('holdings-tbody').innerHTML");
  const change = { type: 'portfolio-view', channel: 'all', view: 'account' };
  run.receive(change, { origin: 'https://example.org' });
  assert.equal(run('holdingView()'), 'underlying');
  run.receive(change);
  run(`
    useSnapshot({preferences: {mergeUnderlying: true}}, true);
    for (const [id, account, pnl, start] of [
        ['a', '<账户>', -2, '2026-12-01'], ['b', '<账户>', 3, '2026-12-01'],
        ['c', '乙', 20, '2026-11-30'], ['d', '', null, null]]) {
      state.holdings.push({id, account, name: id, code: id, channel: '场内', shares: 10, avgCost: 1, underlying: '指数'});
      state.valuations[id] = {intraday: {method: 'market', price: 2, marketValue: 20, periodComparable: pnl !== null,
          periodPnl: pnl, periodStartDate: start, periodEndDate: '2026-12-02'}};
    }
    state.dcaPlans = [{holdingId: 'c', active: true, amount: 1, freq: '每周'}];
    renderAll();
  `);
  assert.equal(run('holdingView()'), 'account');
  assert.match(rows(), /&lt;账户&gt;/);
  assert.match(rows(), /未指定账户/);
  assert.doesNotMatch(rows(), /<账户>|holding:a/);
  run.receive({ type: 'portfolio-group', key: 'account:<账户>', toggled: true });
  assert.match(rows(), /holding:a/);
  run("toggleGroupExpand('account:<账户>')");
  assert.equal(run.messages.at(-1).data.toggled, false);
  assert.doesNotMatch(rows(), /holding:a/);
  run("setHoldingView('contribution')");
  assert.equal(run.messages.at(-1).data.view, 'contribution');
  assert.match(rows(), /holding:b[\s\S]+holding:a[\s\S]+holding:c[\s\S]+未纳入排名/);
  assert.doesNotMatch(rows(), /holding:d/);
  run("setFilterChannel('dca')");
  assert.equal(run.messages.at(-1).data.channel, 'dca');
  assert.match(rows(), /holding:c/);
  assert.doesNotMatch(rows(), /holding:[abd]/);
  run.receive({ ...change, view: 'product' });
  assert.match(rows(), /holding:d/);
  assert.doesNotMatch(rows(), /data-holding-group/);
});

test('embedded portfolio bridges OTC public metadata and estimate while keeping privacy intact', () => {
  const run = cockpit('?embed=1&theme=dark&color=cn&privacy=0');
  run(`
    useSnapshot({}, true);
    state.holdings = [
      { id: 'otc1', code: '021778', name: '广发纳指100ETF联接(QDII)人民币F', channel: '场外', shares: 100, avgCost: 6.5 }
    ];
    state.valuations = {
      otc1: {
        qdii: true,
        underlying: '纳斯达克100',
        referenceSymbol: 'sz159941',
        confirmed: {
          price: 7.5026,
          previous: 7.4385,
          date: '2026-12-03',
          source: '天天基金单位净值',
          freshness: 'qdii_lag',
          accNav: 7.5026,
          purchaseStatus: '限制大额申购',
          redeemStatus: '开放赎回',
          navHistory: [['2026-12-02', 7.4385], ['2026-12-03', 7.5026]],
        },
        intraday: {
          price: 7.5401,
          date: '2026-12-07',
          timestamp: '2026-12-07 13:35:00+08:00',
          source: '目标 ETF 估算',
          method: 'etf-proxy',
          baselineDate: '2026-12-03',
          baselinePrice: 7.5026,
          referenceSymbol: 'sz159941',
          stale: false,
          incomplete: false,
        },
      }
    };
    renderAll();
  `);
  const otcPos = JSON.parse(JSON.stringify(run.messages.at(-1).data)).positions[0];
  assert.equal(otcPos.qdii, true);
  assert.equal(otcPos.groupKey, '纳斯达克100');
  assert.equal(otcPos.groupName, '纳斯达克100');
  assert.ok(Math.abs(otcPos.confirmedChangePct - (7.5026 / 7.4385 - 1) * 100) < 1e-9);
  assert.equal(otcPos.navFreshness, 'qdii_lag');
  assert.equal(otcPos.accNav, 7.5026);
  assert.equal(otcPos.purchaseStatus, '限制大额申购');
  assert.equal(otcPos.redeemStatus, '开放赎回');
  assert.equal(otcPos.underlying, '纳斯达克100');
  assert.equal(otcPos.referenceSymbol, 'sz159941');
  assert.equal(otcPos.estimate.price, 7.5401);
  assert.ok(Math.abs(otcPos.estimate.pct - (7.5401 / 7.5026 - 1) * 100) < 1e-9);
  assert.equal(otcPos.estimate.referenceSymbol, 'sz159941');
  assert.equal(otcPos.estimate.source, '目标 ETF 估算');

  run('state.privacy = true; renderAll();');
  const privateOtc = JSON.parse(JSON.stringify(run.messages.at(-1).data)).positions[0];
  assert.equal(privateOtc.value, null);
  assert.equal(privateOtc.pnl, null);
  assert.equal(privateOtc.shares, null);
  assert.equal(privateOtc.accNav, 7.5026);
  assert.equal(privateOtc.groupKey, '纳斯达克100');
  assert.equal(privateOtc.groupName, '纳斯达克100');
  assert.equal(privateOtc.purchaseStatus, '限制大额申购');
  assert.equal(privateOtc.estimate.price, 7.5401);
  assert.ok(Math.abs(privateOtc.confirmedChangePct - (7.5026 / 7.4385 - 1) * 100) < 1e-9);
});

test('contribution ranks positions only within the same dated valuation method', () => {
  const run = cockpit('?embed=1');
  run(`
    useSnapshot({}, true);
    const rows = [
      ['a', '甲', '场内', 'market', '2026-11-30', 12],
      ['b', '乙', '场内', 'market', '2026-11-30', -5],
      ['c', '丙', '场内', 'close', '2026-11-30', 30],
      ['d', '丁', '场外', 'nav', '2026-11-30', 20],
      ['e', '戊', '场外', 'public-estimate', '2026-11-30', -80],
      ['f', '己', '场内', 'market', '2026-11-27', 90],
      ['g', '庚', '场内', 'market', null, 500],
      ['h', '辛', '场外', 'special-provider', '2026-11-30', null]
    ];
    for (const [id, name, channel, method, start, pnl] of rows) {
      state.holdings.push({ id, name, channel, shares: 1, avgCost: 1 });
      state.valuations[id] = { intraday: {
        method, price: 2, marketValue: 2, periodComparable: pnl !== null,
        periodStartDate: start, periodEndDate: '2026-12-01', periodPnl: pnl
      } };
    }
    renderContributions();
    document.getElementById('contribution-period').value = '场内行情/2026-11-30/2026-12-01';
    renderContributions(true);
  `);
  const html = id => run(`document.getElementById('${id}').innerHTML`);
  assert.equal(run('getContributionPeriods().periods.length'), 5);
  assert.equal(run("document.getElementById('contribution-coverage').textContent"), '可比较 6/8');
  assert.match(html('contribution-summary'), /\+¥7\.00/);
  assert.match(html('contribution-summary'), /甲.*\+¥12\.00/);
  assert.match(html('contribution-summary'), /乙.*-¥5\.00/);
  assert.doesNotMatch(html('contribution-list'), /丙|丁|戊|己|庚|辛/);
  assert.match(html('contribution-list'), /onclick="selectPortfolioHolding/);
  const rankedBeforeRefresh = html('contribution-list');
  run(`
    const contributionControls = ['a', 'b'].map(id => ({
      dataset: { contributionId: id }, lastElementChild: {}
    }));
    let contributionInteracting = true;
    document.getElementById('contribution-period').closest = () => ({ matches: () => contributionInteracting });
    document.getElementById('contribution-list').querySelectorAll = () => contributionControls;
    document.getElementById('contribution-summary').querySelector = () => null;
    state.valuations.a.intraday.periodPnl = 1;
    state.valuations.b.intraday.periodPnl = 18;
    renderContributions(false, true);
  `);
  assert.equal(html('contribution-list'), rankedBeforeRefresh);
  assert.equal(run('contributionControls[1].lastElementChild.textContent'), '+¥18.00');
  run('contributionInteracting = false; renderContributions(false, true);');
  const rankedAfterRefresh = html('contribution-list');
  assert.ok(rankedAfterRefresh.indexOf('data-contribution-id="b"') < rankedAfterRefresh.indexOf('data-contribution-id="a"'));
  run('state.privacy = true; renderContributions();');
  assert.match(html('contribution-summary'), /••••••/);
  assert.doesNotMatch(html('contribution-summary') + html('contribution-list'), /¥|text-(?:up|down)|最大/);
  run("state.valuationBasis = 'confirmed'; renderContributions();");
  assert.match(html('contribution-summary'), /暂无可比期间/);
  assert.equal(html('contribution-list'), '');
});

test('embedded boot masks amounts while loading and defaults to ledger privacy', async () => {
  const run = cockpit('?embed=1');
  assert.equal(run('state.privacy'), true);
  assert.equal(run("document.getElementById('btn-privacy').disabled"), true);
  run(`
    const writes = [];
    portfolioApi.call = (path, payload) => { writes.push({ path, payload }); return Promise.resolve(); };
    const initialLedger = {
      holdings: [{ id: 'private', code: '000001', name: '持仓', shares: 10, avgCost: 2 }]
    };
    useSnapshot({
      ...initialLedger, preferences: { privacy: false }
    }, true);
    state.valuations.private = { intraday: { price: 5, previous: 4 } };
    renderAll();
  `);
  const summaries = () => run.messages.filter(({ data }) => data.type === 'portfolio-summary').map(({ data }) => data);
  assert.equal(summaries()[0].value, null);
  assert.equal(summaries().at(-1).value, 50);
  assert.equal(summaries().at(-1).positions[0].shares, 10);
  assert.match(run("document.getElementById('holdings-tbody').innerHTML"), /¥50\.00/);
  run('switchWorkspaceMode()');
  assert.equal(run('state.demo'), false);
  await run('togglePrivacy(); preferenceWrites;');
  assert.equal(summaries().at(-1).value, null);
  assert.deepEqual(JSON.parse(run('JSON.stringify(writes)')), [
    { path: '/preferences', payload: { privacy: true } }
  ]);
  run.receive({ type: 'portfolio-settings', color: 'intl' });
  assert.equal(summaries().at(-1).value, null);
  run('useSnapshot({ ...initialLedger, valuations: state.valuations, preferences: { privacy: true } }, true); renderAll();');
  assert.equal(summaries().at(-1).value, null);
  run.receive({ type: 'portfolio-settings', privacy: false });
  assert.equal(summaries().at(-1).value, 50);
  run.receive({ type: 'portfolio-settings', privacy: true });
  assert.equal(summaries().at(-1).value, null);
  assert.equal(run('writes.length'), 1);
});

test('an explicit parent privacy override received before the ledger is applied after loading', () => {
  const run = cockpit('?embed=1');
  run.receive({ type: 'portfolio-settings', privacy: false });
  assert.equal(run('state.privacy'), true);
  run('useSnapshot({ preferences: { privacy: true } }, true);');
  assert.equal(run('state.privacy'), false);
});

test('a write only publishes a complete snapshot and rejects earlier reads with a reused holding ID', async () => {
  const run = cockpit('?embed=1&privacy=0');
  run(`
    const requests = [];
    const makeHolding = name => ({ id: 'same', code: '510300', name, channel: '场内', shares: 5, avgCost: 1 });
    const snapshot = (revision, name, price) => ({
      revision, valuedAt: '2026-12-02T10:00:00+08:00',
      holdings: [makeHolding(name)],
      valuations: { same: { intraday: { price }, confirmed: { price: 3 } } }
    });
    useSnapshot(snapshot(1, '旧标的', 4), true);
    renderAll();
    snapshotRequest = null;
    portfolioApi.call = path => {
      if (path === '/import') return Promise.resolve({ revision: 2, holdings: [makeHolding('新标的')] });
      if (path === '/snapshot') return new Promise(resolve => requests.push(resolve));
      if (path === '/preferences') return new Promise(() => {});
      throw new Error('unexpected route ' + path);
    };
    const oldRefresh = refreshValuations();
    const write = persist('import', {});
  `);
  await Promise.resolve();
  assert.equal(run('requests.length'), 2);
  const latest = () => run.messages.filter(({ data }) => data.type === 'portfolio-summary').at(-1).data;
  await run(`requests[0](snapshot(1, '过时标的', 5)); oldRefresh;`);
  assert.equal(latest().revision, 1);
  assert.equal(latest().positions[0].name, '旧标的');
  assert.equal(latest().value, 20);
  assert.equal(run("document.getElementById('refresh-valuations').getAttribute('aria-disabled')"), "true");
  await run(`
    setValuationBasis('confirmed');
    requests[1]({ ...snapshot(2, '新标的', 2), preferences: { valuationBasis: 'intraday' } });
    write;
  `);
  assert.equal(latest().revision, 2);
  assert.equal(latest().positions[0].name, '新标的');
  assert.equal(latest().basis, 'confirmed');
  assert.equal(latest().value, 15);
});

test('a hidden iframe reads once, uses server periods and switches basis without fetching separate quotes', async () => {
  const dates = ['2026-11-27', '2026-11-30', '2026-12-01'];
  const valuedAt = '2026-12-02T10:00:00.000+08:00';
  const holding = (id) => ({ id, code: id, name: id, channel: '场内', shares: 5, avgCost: 1.6, totalCost: 8 });
  const comparable = (start, end, pnl) => ({
    price: 2, previous: 1, date: end, marketValue: 10, changePct: 100,
    periodPnl: pnl, periodStartValue: 5, periodStartDate: start, periodEndDate: end, periodComparable: true
  });
  const periods = [
    { startDate: dates[0], endDate: dates[1], count: 1, pnl: 2 },
    { startDate: dates[1], endDate: dates[2], count: 1, pnl: 3 }
  ];
  const coverage = { covered: 2, total: 2, coveredCost: 16, totalCost: 16, fallbackIds: [], dates: dates.slice(1) };
  const response = {
    revision: 7, valuedAt, holdings: [holding('a'), holding('b')],
    valuations: {
      a: { intraday: comparable(...dates.slice(0, 2), 2), confirmed: comparable(...dates.slice(1), 4) },
      b: { intraday: comparable(...dates.slice(1), 3),
        confirmed: { price: 2, date: dates[2], marketValue: 10, periodComparable: false, periodReason: 'fallback' } }
    },
    summary: {
      intraday: { marketValue: 20, coverage, periodComparable: 2, periodPnl: null, periods },
      confirmed: { marketValue: 20, coverage: { ...coverage, dates: dates.slice(2), fallbackIds: ['b'] },
        periodComparable: 1, periodPnl: 4, periods: [{ ...periods[1], pnl: 4 }] }
    }
  };
  const requests = [];
  const run = cockpit('?embed=1&privacy=0', { hidden: true, call: path => {
    return new Promise(resolve => requests.push({ path, resolve }));
  } });
  run.tick();
  assert.deepEqual(requests.map(({ path }) => path), ['/snapshot']);
  requests[0].resolve(response);
  await run('snapshotRequest.promise');
  const latest = () => JSON.parse(JSON.stringify(run.messages.at(-1).data));
  assert.equal(latest().valuedAt, valuedAt);
  assert.equal(latest().revision, 7);
  assert.equal(latest().period, '多个可比期间');
  assert.equal(latest().valuationPeriod, '2026-11-30 至 2026-12-01');
  assert.equal(latest().dailyPnl, null);
  assert.deepEqual(latest().periods, periods);
  assert.deepEqual(latest().positions.map(row => [row.changePct, row.dailyPnl]), [[100, 2], [100, 3]]);
  assert.match(run("document.getElementById('kpi-strip').innerHTML"), /估值覆盖 2\/2.*估值日期 2026-11-30 至 2026-12-01/);
  assert.match(run("document.getElementById('kpi-strip').innerHTML"), /可比较 2\/2/);
  assert.match(run("document.getElementById('portfolio-status').textContent"), /估值覆盖 2\/2.*估值日期 2026-11-30 至 2026-12-01.*可比较 2\/2/);

  run.tick();
  run("setValuationBasis('confirmed')");
  assert.equal(latest().dailyPnl, 4);
  assert.equal(latest().dailyPct, 80);
  assert.equal(latest().comparable, 1);
  assert.equal(latest().fallbackCount, 1);
  assert.equal(latest().positions[1].changePct, null);
  await Promise.resolve();
  assert.deepEqual(requests.map(({ path }) => path), ['/snapshot', '/snapshot', '/preferences']);
  requests[1].resolve(response);
  await run('snapshotRequest.promise');
  assert.equal(latest().basis, 'confirmed');
  run.receive({ type: 'portfolio-active-holding', id: 'b' });
  assert.match(run("document.getElementById('holdings-tbody').innerHTML"), /aria-current="true"/);
});

test('quote ticks publish one coherent market snapshot, protect edits and mask cost distribution', async () => {
  let calls = 0;
  const price = { price: 2, marketValue: 20, changePct: 2, method: 'market', status: 'live',
    source: '腾讯', asOf: 1796608800000, periodComparable: true, periodPnl: 2, periodStartValue: 18 };
  const data = {
    revision: 1, valuedAt: '2026-12-07T10:00:01+08:00',
    holdings: ['a', 'b'].map(id => ({ id, channel: '场内', code: id, name: id, shares: 10, avgCost: 1.5 })),
    valuations: {
      a: { intraday: price, etfMeta: { premium: 0.2 }, confirmed: { ...price, price: 1.9, status: 'confirmed', method: 'nav' } },
      b: { intraday: { ...price, status: 'stale', stale: true, periodReason: 'stale', periodComparable: false, changePct: null } }
    },
    summary: { intraday: { coverage: { covered: 2, total: 2, totalCost: 30, coveredCost: 30,
      fallbackIds: [], dates: ['2026-12-07'], statusCounts: { live: 1, stale: 1 }, statusCosts: { live: 15, stale: 15 } },
      marketValue: 40, periodComparable: 1, periodPnl: 2, periods: [] } }
  };
  const run = cockpit('?embed=1&privacy=0', { hidden: true, call: async () => { calls++; return structuredClone(data); } });
  await run('snapshotRequest.promise');
  const last = () => run.messages.at(-1).data;
  assert.match(last().coverageText, /全仓成本 · 行情 50% · 滞后 50%/);
  assert.equal(last().positions[0].snapshotQuote.premium, 0.2);
  assert.equal(last().positions[1].dailyPnl, null);
  assert.equal(last().positions[1].snapshotQuote.warning, '滞后');
  assert.match(run("document.getElementById('kpi-strip').innerHTML"), /可比部分/);
  const tick = { type: 'portfolio-quotes' };
  run.receive(tick, { origin: 'https://elsewhere.example' });
  run('state.inlineCalibrate = true');
  run.receive(tick);
  assert.equal(calls, 1);
  run('state.inlineCalibrate = false');
  data.valuations.a.intraday.price = 2.3;
  data.valuedAt = '2026-12-07T10:00:04+08:00';
  run.receive(tick);
  run.receive(tick);
  await run('snapshotRequest.promise');
  assert.equal(calls, 2);
  assert.equal(last().positions[0].snapshotQuote.price, 2.3);
  data.valuedAt = '2026-12-07T10:00:00+08:00';
  data.valuations.a.intraday.price = 1.7;
  run.receive(tick);
  await run('snapshotRequest.promise');
  assert.match(last().error, /估值时间倒退/);
  assert.equal(last().positions[0].snapshotQuote.price, 2.3);
  run.receive({ type: 'portfolio-settings', privacy: true });
  assert.match(last().coverageText, /行情 1项 · 滞后 1项/);
  assert.doesNotMatch(last().coverageText, /%/);
  run("state.valuationBasis = 'confirmed'; renderAll()");
  assert.equal(last().positions[0].snapshotQuote.premium, null);
  run.receive(tick);
  assert.equal(calls, 3);
});

test('standalone boots a snapshot and preserves the last complete result on a stale refresh', async () => {
  const run = cockpit('', { call: async () => ({
    holdings: [], valuations: {}, revision: 3, valuedAt: '2026-12-02T11:00:00+08:00',
    preferences: { valuationBasis: 'confirmed' }
  }) });
  await run('snapshotRequest.promise');
  assert.equal(run('state.valuationBasis'), 'confirmed');
  assert.equal(run('state.revision'), 3);
  await run(`
    portfolioApi.call = async () => ({ holdings: [], valuations: {}, revision: 2, valuedAt: '2026-12-02T11:00:00+08:00' });
    refreshValuations();
  `);
  assert.equal(run('state.revision'), 3);
  assert.match(run('state.valuationError'), /修订过旧/);
  assert.deepEqual(run.messages, []);
});

test('an acknowledged write with a failed refresh retains the coherent snapshot and recovers on retry', async () => {
  const run = cockpit('?embed=1&privacy=0');
  await run(`
    const routes = [];
    const snapshot = (revision, shares) => ({
      revision, valuedAt: '2026-12-02T10:00:00+08:00',
      holdings: [{ id: 'a', shares, avgCost: 1 }],
      valuations: { a: { intraday: { price: 4 } } }
    });
    useSnapshot(snapshot(1, 5), true);
    renderAll();
    let reads = 0;
    portfolioApi.call = async path => {
      routes.push(path);
      if (path === '/transactions') return { revision: 2, holdings: snapshot(2, 10).holdings };
      if (++reads === 1) throw new Error('market offline');
      return snapshot(2, 10);
    };
    persist('transactions', {});
  `);
  const latest = () => run.messages.filter(({ data }) => data.type === 'portfolio-summary').at(-1).data;
  assert.equal(latest().revision, 1);
  assert.equal(latest().value, 20);
  assert.match(latest().error, /market offline/);
  run.tick();
  await run('snapshotRequest.promise');
  assert.equal(latest().revision, 2);
  assert.equal(latest().value, 40);
  assert.equal(latest().error, '');
  assert.equal(run('JSON.stringify(routes)'), '["/transactions","/snapshot","/snapshot"]');
});

test('a slow import preview cannot overwrite the most recently selected file', async () => {
  const run = cockpit();
  const flow = run(`
    state.ready = true;
    const requests = new Map();
    portfolioApi.call = (path, payload) => new Promise(resolve => requests.set(payload.data.name, resolve));
    const dialog = document.getElementById('import-dialog');
    dialog.showModal = () => { dialog.open = true; };
    function preview(name) {
      return previewLedgerImport({ files: [{ text: async () => JSON.stringify({ name }) }] });
    }
    (async () => {
      const older = preview('older');
      await Promise.resolve();
      await Promise.resolve();
      const newer = preview('newer');
      await Promise.resolve();
      await Promise.resolve();
      requests.get('newer')({ revision: 2, holdings: [{}] });
      await newer;
      requests.get('older')({ revision: 1, holdings: [{}, {}] });
      await older;
    })();
  `);
  await flow;
  assert.equal(run('pendingImport.revision'), 2);
  assert.equal(run('pendingImport.data.name'), 'newer');
  assert.match(run("document.getElementById('import-summary').textContent"), /^1 项持仓/);
});

test('ledger transactions only offer matching DCA plans and clear them for snapshots', () => {
  const run = cockpit();
  run(`
    state.dcaPlans = [{ id: 'one', holdingId: 'a' }, { id: 'two', holdingId: 'b' }];
    document.getElementById('ltx-holding').value = 'a';
    document.getElementById('ltx-dca').value = 'two';
    updateLedgerAction('买入');
  `);
  const plan = run("document.getElementById('ltx-dca')");
  assert.match(plan.innerHTML, /value="one"/);
  assert.doesNotMatch(plan.innerHTML, /value="two"/);
  assert.equal(plan.value, '');
  run("updateLedgerAction('snapshot')");
  assert.equal(plan.disabled, true);
  assert.equal(run("document.getElementById('ltx-fee').disabled"), true);
});

test('merged holdings use separate valuation and daily coverage', () => {
  const run = cockpit();
  run(`
    state.holdings = [
      { id: 'live', shares: 10, avgCost: 3.01, totalCost: 30 },
      { id: 'fallback', shares: 5, avgCost: 8 },
      { id: 'missing', shares: 7, avgCost: 2 }
    ].map(h => ({ channel: '场内', assetClass: '股票', underlying: '同一标的', ...h }));
    state.valuations = {
      live: { intraday: { price: 5, previous: 4, date: '2026-12-01' } },
      fallback: { intraday: { price: 10, previous: 9, date: '2026-11-30', fallback: true } }
    };
    const summary = getPortfolioSummary();
    renderHoldingsTable(summary);
    renderKpis(summary);
  `);
  const merged = run("document.getElementById('holdings-tbody').innerHTML");
  assert.match(merged, /¥100\.00/);
  assert.match(merged, /估值覆盖 2\/3/);
  assert.match(merged, /浮盈覆盖 2\/3/);
  assert.match(merged, /可比较 1\/3/);
  assert.match(merged, /title="总持仓成本">¥84\.00/);
  assert.match(merged, /\+¥30\.00/);
  assert.match(merged, /\+42\.86%/);
  assert.match(merged, /\+¥10\.00/);
  assert.match(merged, /<div class="mono">—<\/div>/);
  const kpis = run("document.getElementById('kpi-strip').innerHTML");
  assert.match(kpis, /估值覆盖 2\/3 · 估值日期 2026-11-30 至 2026-12-01/);
  assert.match(kpis, /可比较 1\/3<\/span>\s*<span class="mono">2026-12-01/);

  run('state.valuations = {}; renderHoldingsTable(getPortfolioSummary());');
  const unpriced = run("document.getElementById('holdings-tbody').innerHTML");
  assert.match(unpriced, /估值覆盖 0\/3/);
  assert.match(unpriced, /可比较 0\/3/);
  assert.match(unpriced, /title="总持仓成本">¥84\.00/);
  assert.doesNotMatch(unpriced, /NaN|¥0\.00|0\.00%/);

  run(`
    state.valuations = Object.fromEntries(state.holdings.map(h =>
      [h.id, { intraday: { price: 5, previous: 5, date: '2026-12-01' } }]));
    renderHoldingsTable(getPortfolioSummary());
  `);
  const complete = run("document.getElementById('holdings-tbody').innerHTML");
  assert.doesNotMatch(complete, /估值覆盖|浮盈覆盖|可比较/);
  assert.match(complete, /¥0\.00/);
});

test('listed fund details distinguish NAV dates, IOPV times and cross-date market prices', () => {
  const run = cockpit();
  const detail = run(`
    const holding = { id: 'fund', channel: '场内', shares: 1, avgCost: 1 };
    state.valuationBasis = 'confirmed';
    state.valuations.fund = {
      confirmed: { price: 1.21, date: '2026-11-30', method: 'close', freshness: 'confirmed' },
      confirmed_nav_date: null,
      intraday: { price: 1.24, date: '2026-12-01', method: 'market' },
      etfMeta: {
        iopv: 1.23, premium: 0.81, source: '腾讯 IOPV', valuationTime: '2026-12-01 09:59:00+08:00',
        unitNav: 1.2, unitNavSource: '天天基金单位净值', unitNavDate: '2026-11-30', navPremium: 3.33
      }
    };
    renderValuationDetail(holding, getHoldingMetrics(holding));
  `);
  assert.match(detail, /确认收盘价日期 2026-11-30/);
  assert.match(detail, /单位净值 1\.2 · 天天基金单位净值 · 2026-11-30/);
  assert.match(detail, /IOPV 来源与时间 腾讯 IOPV · 2026-12-01 09:59:00\+08:00/);
  assert.match(detail, /IOPV 1\.23 · 折溢价 0\.81%/);
  assert.match(detail, /净值折溢价 3\.33% · 市场价日期 2026-12-01/);

  const fallback = run(`
    state.valuationBasis = 'intraday';
    state.valuations.fund = {
      intraday: { price: 1.24, date: '2026-11-30', method: 'close', fallback: true },
      confirmed: null, etfMeta: { expectedCloseDate: '2026-12-01', premium: 106.90, navPremium: 650 }
    };
    renderValuationDetail(holding, getHoldingMetrics(holding));
  `);
  assert.match(fallback, /确认收盘价 · 回退 · 2026-11-30/);
  assert.match(fallback, /场内行情缺失/);
  assert.match(fallback, /折溢价 —/);
  assert.doesNotMatch(fallback, /106\.9|650%/);
  assert.match(fallback, /缺少收盘价 2026-12-01/);
  assert.match(fallback, /暂无有日期的单位净值/);

  const stock = run(`
    state.valuationBasis = 'confirmed';
    state.valuations.fund = {
      confirmed: { price: 6, date: '2026-12-01', method: 'close' }, etfMeta: null
    };
    renderValuationDetail(holding, getHoldingMetrics(holding));
  `);
  assert.match(stock, /确认收盘价日期 2026-12-01/);
});

test('018147 snapshot keeps partial reference coverage and contributions when the period is incomparable', async () => {
  const navDate = '2026-11-30';
  const confirmed = { price: 1.2, date: navDate, method: 'nav', freshness: 'qdii_lag' };
  const snapshot = {
    revision: 4, valuedAt: '2026-12-01T15:01:08.000+08:00',
    holdings: [{ id: 'fund', code: '018147', name: '建信新兴市场混合 C', channel: '场外', shares: 10, avgCost: 1, totalCost: 10 }],
    valuations: {
      fund: {
        confirmed, confirmed_nav_date: navDate,
        intraday: {
          ...confirmed, previous: null, fallback: true, incomplete: true, marketValue: 12,
          periodComparable: false, periodReason: 'fallback', periodPnl: null, changePct: null,
          periodStartValue: null, periodStartDate: null, periodEndDate: navDate
        },
        estimateDetails: {
          partial: true, observedAt: '2026-12-01T07:01:08+00:00', overnightStatus: 'overnight',
          reportDate: '2026-09-30', price: 1.2072, coverage: 0.0977, baselinePrice: 1.2, baselineDate: navDate,
          contributions: [{
            symbol: 'TSM', kind: 'asset', weight: 0.0977, contribution: 0.005,
            source: 'Alpaca 夜盘指示性报价', timestamp: '2026-12-01T07:01:03+00:00',
            fxTimestamp: '2026-12-01T07:01:05+00:00'
          }, {
            symbol: 'SOXZ26.CME', kind: 'futures', weight: 0.0724, contribution: 0.001,
            source: '雅虎行情', timestamp: '2026-12-01T07:01:00+00:00',
            baselineSource: 'Yahoo 小时收盘价替代基准', baselineTimestamp: '2026-11-27T17:30:00+00:00'
          }]
        }
      }
    },
    summary: {
      intraday: {
        marketValue: 12, periodComparable: 0, periodPnl: null, periods: [],
        coverage: { covered: 1, total: 1, coveredCost: 10, totalCost: 10, missingIds: [], fallbackIds: ['fund'], dates: [navDate] }
      }
    }
  };
  const run = cockpit('?embed=1&privacy=0', { call: async path => {
    assert.equal(path, '/snapshot');
    return snapshot;
  } });
  assert.equal(await run('snapshotRequest.promise'), true);
  const row = run("document.getElementById('holdings-tbody').innerHTML");
  assert.match(row, /title="市值按确认净值 1\.2000/);
  assert.match(row, /盘中参考 <span class="mono font-medium text-main">1\.2072/);
  assert.match(row, /季报资产覆盖 9\.77%/);
  assert.match(row, /夜盘计入 1 项/);
  const summary = run.messages.at(-1).data;
  assert.equal(summary.value, 12);
  assert.equal(summary.comparable, 0);
  assert.equal(summary.dailyPnl, null);
  assert.equal(summary.positions[0].comparable, false);
  assert.equal(summary.positions[0].dailyPnl, null);
  assert.equal(summary.positions[0].changePct, null);

  const detail = run(`
    const [holding] = state.holdings;
    const metrics = getHoldingMetrics(holding);
    renderValuationDetail(holding, metrics);
  `);
  assert.match(detail, /估算更新 2026-12-01 15:01:08（北京时间） · Alpaca 夜盘指示性报价可用/);
  assert.match(detail, /部分贡献对应净值 1\.2072/);
  assert.match(detail, /组合按已确认净值计价/);
  assert.match(detail, /Alpaca 夜盘指示性报价 2026-12-01T07:01:03\+00:00 · 汇率 2026-12-01T07:01:05\+00:00/);
  assert.match(detail, /权重覆盖 9\.77% · 部分覆盖/);
  assert.match(detail, /TSM · 权重 9\.77% · 贡献 \+0\.50%/);
  assert.match(detail, /SOXZ26\.CME · 名义敞口 7\.24% · 贡献 \+0\.10%/);
  assert.match(detail, /雅虎行情 2026-12-01T07:01:00\+00:00/);
  assert.match(detail, /Yahoo 小时收盘价替代基准 · 2026-11-27T17:30:00\+00:00/);

  const unconfigured = run(`
    state.valuations.fund.estimateDetails = { overnightStatus: 'unconfigured', coverage: 0, partial: true };
    renderValuationDetail(holding, getHoldingMetrics(holding));
  `);
  assert.match(unconfigured, /Alpaca 未配置/);
  assert.doesNotMatch(unconfigured, /估算更新/);
});

test('account and channel subtotals exclude unpriced costs and separate nonmatching return windows', () => {
  const run = cockpit();
  run(`
    state.demo = false;
    state.valuationBasis = 'confirmed';
    state.holdings = ['a','b','c'].map((id,i)=>({id, shares:100, totalCost:100,
      account:i===1?'甲':'乙',channel:i===0?'场内':'场外',assetClass:'股票'}));
    const point={price:2,marketValue:200,periodComparable:true,periodPnl:5,periodStartValue:195,
      date:'2026-12-15',periodStartDate:'2026-12-14',periodEndDate:'2026-12-15'};
    state.valuations={a:{confirmed:point},b:{confirmed:{...point,periodStartDate:'2026-12-11'}}};
  `);
  const summary = run('getPortfolioSummary()');
  assert.equal(summary.totalValue,400);
  assert.equal(summary.covered,2);
  assert.equal(summary.totalPnl,200);
  assert.equal(summary.periods.length,2);
  assert.ok(Number.isNaN(summary.dailyPnl));
  for (const key of ['account','channel']) {
    const parts = run(`[...new Set(state.holdings.map(h=>h.${key}))].map(k=>
      getPortfolioSummary(state.holdings.filter(h=>h.${key}===k)))`);
    assert.equal(parts.reduce((n,x)=>n+x.totalValue,0),400);
    assert.equal(parts.reduce((n,x)=>n+x.totalPnl,0),200);
  }
  assert.equal(run("state.valuations.b.confirmed.periodStartDate='2026-12-14';getPortfolioSummary().dailyPnl"),10);
});

test('建信 A/C holdings rows show split-anchored references without changing confirmed NAV amounts', () => {
  const run = cockpit();
  run(`
    const fund = { id: 'class-c', code: '018147', name: '建信新兴市场混合 C', channel: '场外',
      shares: 100, avgCost: 1, underlyingId: '新兴市场', assetClass: '股票' };
    state.holdings = [fund, { ...fund, id: 'class-a', code: '539002', name: '建信新兴市场混合 A', shares: 10 }];
    const confirmed = { price: 1.627, previous: 1.6, date: '2026-11-30', method: 'nav', freshness: 'confirmed' };
    const reference = {
      partial: true, price: 1.6392, coverage: 0.6928, observedAt: '2026-12-01T07:01:08+00:00',
      overnightStatus: 'overnight', baselineDate: '2026-11-30', baselinePrice: 1.627,
      contributions: [
        { kind: 'asset', source: 'Alpaca 夜盘指示性报价' },
        { kind: 'asset', source: '雅虎行情' },
        { kind: 'futures', source: '雅虎行情' }
      ]
    };
    state.valuations['class-c'] = {
      confirmed, intraday: { ...confirmed, previous: null, fallback: true }, estimateDetails: reference
    };
    state.valuations['class-a'] = {
      confirmed: { ...confirmed, price: 2 }, intraday: { ...confirmed, price: 2, previous: null, fallback: true },
      estimateDetails: { ...reference, price: 2.015, baselinePrice: 2 }
    };
    state.mergeUnderlying = false;
    function renderTable() {
      renderHoldingsTable(getPortfolioSummary());
      return document.getElementById('holdings-tbody').innerHTML;
    }
  `);
  const table = () => run('renderTable()');
  const direct = table();
  assert.match(direct, /title="市值按确认净值 1\.6270[^"]*2026-11-30/);
  assert.match(direct, /盘中参考 <span class="mono font-medium text-main">1\.6392/);
  assert.match(direct, /盘中参考 <span class="mono font-medium text-main">2\.0150/);
  assert.match(direct, /季报资产覆盖 69\.28%/);
  assert.match(direct, /夜盘计入 1 项/);
  assert.match(direct, /更新 2026-12-01 15:01:08（北京时间）/);
  assert.match(direct, /¥162\.70/);
  assert.match(direct, /\+¥62\.70/);
  assert.doesNotMatch(direct, /9\.8765|¥163\.92/);
  const summary = run('getPortfolioSummary()');
  assert.equal(summary.totalValue, 182.7);
  assert.equal(summary.comparable, 2);
  assert.equal(summary.partialComparable, 2);
  assert.equal(summary.partialCoverage, 0.6928);
  assert.ok(Math.abs(summary.dailyPnl - 1.37) < 1e-12);
  assert.ok(Math.abs(summary.dailyPct - 0.7498631636562671) < 1e-12, String(summary.dailyPct));
  const staleBaseline = run(`
    state.valuations['class-a'].estimateDetails.baselinePrice = 1.9;
    const stale = getPortfolioSummary();
    state.valuations['class-a'].estimateDetails.baselinePrice = 2;
    stale;
  `);
  assert.equal(staleBaseline.comparable, 1);
  assert.equal(staleBaseline.partialComparable, 1);

  run('state.mergeUnderlying = true;');
  const collapsed = table();
  assert.doesNotMatch(collapsed, /盘中参考/);
  assert.match(collapsed, /部分估算 2\/2 · 季报覆盖 69\.28%/);
  assert.match(collapsed, /\+¥1\.37/);
  assert.match(collapsed, /\+0\.75%/);
  run("state.expandedGroups.add('新兴市场');");
  const expanded = table();
  assert.equal((expanded.match(/盘中参考/g) || []).length, 2);
  assert.match(expanded, /¥182\.70/);
  assert.match(expanded, /1\.6392/);

  run('state.privacy = true;');
  const privateRow = table();
  assert.match(privateRow, /1\.6392/);
  assert.doesNotMatch(privateRow, /¥162\.70|¥62\.70|¥182\.70/);
  run("state.privacy = false; state.valuationBasis = 'confirmed';");
  assert.doesNotMatch(table(), /盘中参考|夜盘计入|季报资产覆盖|市值按确认净值/);

  run(`
    state.valuationBasis = 'intraday';
    state.valuations['class-c'].estimateDetails = { partial: true, price: 0, overnightStatus: 'unconfigured' };
  `);
  const oneClassMissing = table();
  assert.match(oneClassMissing, /title="Alpaca 未配置">暂无参考净值/);
  assert.match(oneClassMissing, /部分估算 1\/2 · 季报覆盖 69\.28%/);
  assert.equal(run('getPortfolioSummary().comparable'), 1);
  assert.doesNotMatch(oneClassMissing, /1\.6392|0\.0000/);
  assert.equal((oneClassMissing.match(/夜盘计入/g) || []).length, 1);
  run("state.valuations['class-c'].estimateDetails = { partial: true, overnightStatus: 'refreshing' };");
  assert.match(table(), /参考净值计算中/);
});

test('grouping falls back when exposure has no index helper', () => {
  const run = cockpit();
  assert.equal(run("const portfolioExposure = {}; holdingGroupKey({id:'h', underlyingId:'fund'})"), 'fund');
});

test('OTC purchases explicitly separate independent adds and linked plans', () => {
  const run = cockpit();
  run(`state.holdings=[{id:'h', channel:'场外'}];
       state.dcaPlans=[{id:'p', holdingId:'h', amount:100, freq:'每周', dayLabel:'周三'}];
       document.getElementById('ltx-holding').value='h';
       updateLedgerAction('买入');`);
  const select = run("document.getElementById('ltx-dca')");
  assert.match(select.innerHTML, /独立加仓/);
  assert.match(select.innerHTML, /value="p"/);
  assert.equal(select.disabled, false);
});
