const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { createContext, runInContext } = require('node:vm');

const source = readFileSync(join(__dirname, '../static/portfolio/cockpit.js'), 'utf8');

function cockpit() {
  const nodes = new Map();
  const document = {
    addEventListener() {},
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, {});
      return nodes.get(id);
    }
  };
  const context = createContext({
    document,
    portfolioApi: { call: () => new Promise(() => {}) },
    setInterval() {}
  });
  runInContext(source, context);
  return code => runInContext(code, context);
}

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
  assert.match(merged, /收益覆盖 2\/3/);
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
  assert.doesNotMatch(complete, /估值覆盖|收益覆盖|可比较/);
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
