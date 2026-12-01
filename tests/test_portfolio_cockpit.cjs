const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { createContext, runInContext } = require('node:vm');

const source = readFileSync(join(__dirname, '../static/portfolio/cockpit.js'), 'utf8');

function cockpit(search = '') {
  const nodes = new Map();
  const messages = [];
  const listeners = {};
  const origin = 'http://127.0.0.1:8765';
  const parent = { postMessage: (data, target) => messages.push({ data, target }) };
  const window = { parent, location: { origin, search }, addEventListener: (name, cb) => { listeners[name] = cb; } };
  const document = {
    documentElement: { dataset: {} },
    addEventListener() {},
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, { classList: { toggle() {} }, dataset: {}, setAttribute() {} });
      return nodes.get(id);
    }
  };
  const context = createContext({
    document,
    window,
    URLSearchParams,
    portfolioApi: { call: () => new Promise(() => {}) },
    setInterval() {}
  });
  runInContext(source, context);
  const run = code => runInContext(code, context);
  run.messages = messages;
  run.receive = (data, overrides = {}) => listeners.message({ data, origin, source: parent, ...overrides });
  return run;
}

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
  assert.equal(run.messages.at(-1).target, 'http://127.0.0.1:8765');
  assert.match(run("document.getElementById('holdings-tbody').innerHTML"), /看图/);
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
  assert.deepEqual(privateSummary.positions[0].navHistory, [['2026-11-30', 3]]);
  run('togglePrivacy()');
  assert.deepEqual(latest(), { type: 'portfolio-settings', privacy: false });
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
  run('useSnapshot({ ...initialLedger, preferences: { privacy: true } }, true); renderAll();');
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

test('replacing a ledger discards old valuation responses even when a holding ID is reused', async () => {
  const run = cockpit('?embed=1');
  await run(`
    const requests = [];
    const makeHolding = name => ({ id: 'same', code: '510300', name, channel: '场内', shares: 5, avgCost: 1 });
    state.ready = true;
    state.holdings = [makeHolding('旧标的')];
    state.valuations = { same: { intraday: { price: 4 } } };
    portfolioApi.call = path => path === '/import' ? Promise.resolve({ holdings: [makeHolding('新标的')] })
      : new Promise(resolve => requests.push(resolve));
    const oldRefresh = refreshValuations();
    persist('import', {});
  `);
  assert.equal(run('requests.length'), 2);
  assert.equal(run('getPortfolioSummary().covered'), 0);
  await run(`requests[0]({ valuations: { same: { intraday: { price: 4 } } } }); oldRefresh;`);
  assert.equal(run('getPortfolioSummary().covered'), 0);
  await run(`requests[1]({ valuations: { same: { intraday: { price: 2 } } } }); Promise.resolve();`);
  assert.equal(run('getPortfolioSummary().totalValue'), 10);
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
  assert.match(merged, /总持仓成本 ¥84\.00/);
  assert.match(merged, /\+¥30\.00/);
  assert.match(merged, /\+42\.86%/);
  assert.match(merged, /\+¥10\.00/);
  assert.match(merged, /text-faint mono">—<\/td>/);
  const kpis = run("document.getElementById('kpi-strip').innerHTML");
  assert.match(kpis, /估值覆盖 2\/3 · 2026-11-30 至 2026-12-01/);
  assert.match(kpis, /可比较 1\/3<\/span>\s*<span class="mono">2026-12-01/);

  run('state.valuations = {}; renderHoldingsTable(getPortfolioSummary());');
  const unpriced = run("document.getElementById('holdings-tbody').innerHTML");
  assert.match(unpriced, /估值覆盖 0\/3/);
  assert.match(unpriced, /可比较 0\/3/);
  assert.match(unpriced, /总持仓成本 ¥84\.00/);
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
      confirmed: { price: 1.2, date: '2026-11-30', method: 'nav', freshness: 'confirmed' },
      confirmed_nav_date: '2026-11-30',
      intraday: { price: 1.24, date: '2026-12-01', method: 'market' },
      etfMeta: {
        iopv: 1.23, source: '腾讯 IOPV', valuationTime: '2026-12-01 09:59:00+08:00',
        unitNav: 1.2, unitNavSource: '天天基金单位净值', unitNavDate: '2026-11-30', navPremium: 3.33
      }
    };
    renderValuationDetail(holding, getHoldingMetrics(holding));
  `);
  assert.match(detail, /确认净值日期 2026-11-30/);
  assert.match(detail, /单位净值 1\.2 · 天天基金单位净值 · 2026-11-30/);
  assert.match(detail, /IOPV 来源与时间 腾讯 IOPV · 2026-12-01 09:59:00\+08:00/);
  assert.match(detail, /净值折溢价 3\.33% · 市场价日期 2026-12-01/);

  const fallback = run(`
    state.valuationBasis = 'intraday';
    state.valuations.fund = {
      intraday: { price: 1.24, date: '2026-11-30', method: 'close', fallback: true },
      confirmed: null, etfMeta: {}
    };
    renderValuationDetail(holding, getHoldingMetrics(holding));
  `);
  assert.match(fallback, /确认收盘价 · 回退 · 2026-11-30/);
  assert.match(fallback, /场内行情缺失/);
  assert.match(fallback, /确认净值日期 —/);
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

test('018147 separates observed contributions from confirmed-NAV market value', () => {
  const run = cockpit();
  const detail = run(`
    const holding = { id: 'fund', code: '018147', channel: '场外', shares: 10, avgCost: 1 };
    state.valuations.fund = {
      confirmed_nav_date: '2026-11-30',
      intraday: { price: 1.2, date: '2026-11-30', method: 'nav', fallback: true },
      estimateDetails: {
        partial: true, observedAt: '2026-12-01T07:01:08+00:00', overnightStatus: 'overnight',
        price: 1.25, coverage: 0.1, baselinePrice: 1.2, baselineDate: '2026-11-30',
        contributions: [{
          symbol: 'TSM', kind: 'asset', weight: 0.1, contribution: 0.005,
          source: 'Alpaca 夜盘指示性报价', timestamp: '2026-12-01T07:01:03+00:00',
          fxTimestamp: '2026-12-01T07:01:05+00:00'
        }, {
          symbol: 'SOXZ26.CME', kind: 'futures', weight: 0.0724, contribution: 0.001,
          source: '雅虎行情', timestamp: '2026-12-01T07:01:00+00:00',
          baselineSource: 'Yahoo 小时收盘价替代基准', baselineTimestamp: '2026-11-27T17:30:00+00:00'
        }]
      }
    };
    const metrics = getHoldingMetrics(holding);
    renderValuationDetail(holding, metrics);
  `);
  assert.equal(run('metrics.value'), 12);
  assert.match(detail, /估算更新 2026-12-01 15:01:08（北京时间） · Alpaca 夜盘指示性报价可用/);
  assert.match(detail, /部分贡献对应净值 1\.2500/);
  assert.match(detail, /组合按已确认净值计价/);
  assert.match(detail, /Alpaca 夜盘指示性报价 2026-12-01T07:01:03\+00:00 · 汇率 2026-12-01T07:01:05\+00:00/);
  assert.match(detail, /权重覆盖 10\.00%/);
  assert.match(detail, /SOXZ26\.CME · 名义敞口 7\.24%/);
  assert.match(detail, /雅虎行情 2026-12-01T07:01:00\+00:00/);
  assert.match(detail, /Yahoo 小时收盘价替代基准 · 2026-11-27T17:30:00\+00:00/);

  const unconfigured = run(`
    state.valuations.fund.estimateDetails = { overnightStatus: 'unconfigured', coverage: 0, partial: true };
    renderValuationDetail(holding, getHoldingMetrics(holding));
  `);
  assert.match(unconfigured, /Alpaca 未配置/);
  assert.doesNotMatch(unconfigured, /估算更新/);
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
  assert.match(direct, /市值按确认净值 <span class="mono">1\.6270<\/span> · 2026-11-30/);
  assert.match(direct, /flex flex-wrap items-baseline gap-x-3">\s*<span class="font-semibold text-main">盘中参考净值 <span class="mono">1\.6392/);
  assert.match(direct, /盘中参考净值 <span class="mono">2\.0150/);
  assert.match(direct, /季报资产覆盖 69\.28%/);
  assert.match(direct, /夜盘计入 1 项/);
  assert.match(direct, /更新 12-01 15:01:08（北京时间）/);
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
  assert.doesNotMatch(collapsed, /盘中参考净值/);
  assert.match(collapsed, /部分估算 2\/2 · 季报覆盖 69\.28%/);
  assert.match(collapsed, /\+¥1\.37/);
  assert.match(collapsed, /\+0\.75%/);
  run("state.expandedGroups.add('新兴市场');");
  const expanded = table();
  assert.equal((expanded.match(/盘中参考净值/g) || []).length, 2);
  assert.match(expanded, /¥182\.70/);
  assert.match(expanded, /1\.6392/);

  run('state.privacy = true;');
  const privateRow = table();
  assert.match(privateRow, /1\.6392/);
  assert.doesNotMatch(privateRow, /¥162\.70|¥62\.70|¥182\.70/);
  run("state.privacy = false; state.valuationBasis = 'confirmed';");
  assert.doesNotMatch(table(), /盘中参考净值|夜盘计入|季报资产覆盖|市值按确认净值/);

  run(`
    state.valuationBasis = 'intraday';
    state.valuations['class-c'].estimateDetails = { partial: true, price: 0, overnightStatus: 'unconfigured' };
  `);
  const oneClassMissing = table();
  assert.match(oneClassMissing, /暂无盘中参考净值 · Alpaca 未配置/);
  assert.match(oneClassMissing, /部分估算 1\/2 · 季报覆盖 69\.28%/);
  assert.equal(run('getPortfolioSummary().comparable'), 1);
  assert.doesNotMatch(oneClassMissing, /1\.6392|0\.0000/);
  assert.equal((oneClassMissing.match(/夜盘计入/g) || []).length, 1);
  run("state.valuations['class-c'].estimateDetails = { partial: true, overnightStatus: 'refreshing' };");
  assert.match(table(), /盘中参考净值计算中/);
});
