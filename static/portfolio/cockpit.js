// ------------------------------------------------------------------------
// 1. INITIAL REALISTIC DATASET
// ------------------------------------------------------------------------
const DEFAULT_HOLDINGS = [
  {
    id: 'h-513180',
    code: '513180',
    name: '恒生科技ETF',
    channel: '场内',
    assetClass: '权益成长',
    underlying: '恒生科技',
    freshness: '● 实时',
    freshnessType: 'live',
    shares: 78000,
    avgCost: 0.5620,
    priceIntraday: 0.6180,
    prevClose: 0.6090,
    navConfirmed: 0.6090,
    prevConfirmed: 0.6040,
    etfMeta: { premium: '+0.14%', turnover: '32.8亿', spread: '0.001' }
  },
  {
    id: 'h-013403',
    code: '013403',
    name: '华夏恒生科技联接C',
    channel: '场外',
    assetClass: '权益成长',
    underlying: '恒生科技',
    freshness: '◐ 盘中估',
    freshnessType: 'est',
    shares: 36500,
    avgCost: 0.7150,
    priceIntraday: 0.7840,
    prevClose: 0.7730,
    navConfirmed: 0.7730,
    prevConfirmed: 0.7670,
    otcMeta: { holdDays: 24, freeDays: 7, confirmRule: 'T+1 确认份额', feeRate: '0申购费 · 0.30%/年销售服务费' }
  },
  {
    id: 'h-159201',
    code: '159201',
    name: '自由现金流ETF',
    channel: '场内',
    assetClass: '红利价值',
    underlying: '自由现金流',
    freshness: '● 实时',
    freshnessType: 'live',
    shares: 45000,
    avgCost: 1.0120,
    priceIntraday: 1.0860,
    prevClose: 1.0910,
    navConfirmed: 1.0910,
    prevConfirmed: 1.0840,
    etfMeta: { premium: '-0.06%', turnover: '6.4亿', spread: '0.001' }
  },
  {
    id: 'h-518880',
    code: '518880',
    name: '黄金ETF',
    channel: '场内',
    assetClass: '黄金避险',
    underlying: '现货黄金',
    freshness: '● 实时',
    freshnessType: 'live',
    shares: 6500,
    avgCost: 5.4200,
    priceIntraday: 6.1850,
    prevClose: 6.1420,
    navConfirmed: 6.1420,
    prevConfirmed: 6.1100,
    etfMeta: { premium: '+0.08%', turnover: '18.2亿', spread: '0.002' }
  },
  {
    id: 'h-002611',
    code: '002611',
    name: '博时黄金联接C',
    channel: '场外',
    assetClass: '黄金避险',
    underlying: '现货黄金',
    freshness: '◐ 盘中估',
    freshnessType: 'est',
    shares: 8400,
    avgCost: 2.0850,
    priceIntraday: 2.3820,
    prevClose: 2.3660,
    navConfirmed: 2.3660,
    prevConfirmed: 2.3540,
    otcMeta: { holdDays: 18, freeDays: 30, confirmRule: 'T+1 确认份额', feeRate: '0申购费 · 持有≥30天免赎回费' }
  },
  {
    id: 'h-006479',
    code: '006479',
    name: '广发纳指100ETF联接C',
    channel: '场外',
    assetClass: '海外权益',
    underlying: '纳斯达克100',
    freshness: '○ T-2 QDII',
    freshnessType: 'lag',
    shares: 15800,
    avgCost: 2.4100,
    priceIntraday: 2.9450,
    prevClose: 2.9210,
    navConfirmed: 2.9210,
    prevConfirmed: 2.9050,
    otcMeta: { holdDays: 65, freeDays: 7, confirmRule: 'T+2 QDII 确认', feeRate: '0申购费 · 持有≥7天免赎回费' }
  },
  {
    id: 'h-070009',
    code: '070009',
    name: '嘉实超短债C',
    channel: '场外',
    assetClass: '固收防御',
    underlying: '国内短债',
    freshness: '○ T-1 净值',
    freshnessType: 'lag',
    shares: 38000,
    avgCost: 1.0720,
    priceIntraday: 1.0985,
    prevClose: 1.0982,
    navConfirmed: 1.0982,
    prevConfirmed: 1.0979,
    otcMeta: { holdDays: 112, freeDays: 7, confirmRule: 'T+1 确认份额', feeRate: '0申购费 · 持有≥7天免赎回费' }
  }
];

const DEFAULT_TARGETS = {
  '权益成长': 28,
  '红利价值': 20,
  '海外权益': 18,
  '黄金避险': 18,
  '固收防御': 16
};

const DEFAULT_DCA_PLANS = [
  {
    id: 'dca-1',
    holdingId: 'h-013403',
    freq: '每周',
    dayLabel: '周四',
    amount: 500,
    strategy: '低估加码 +30%',
    active: true,
    skipped: false,
    nextDate: '2026-12-03 15:00'
  },
  {
    id: 'dca-2',
    holdingId: 'h-002611',
    freq: '每周',
    dayLabel: '周一',
    amount: 400,
    strategy: '普通定额',
    active: true,
    skipped: false,
    nextDate: '2026-12-07 15:00'
  },
  {
    id: 'dca-3',
    holdingId: 'h-006479',
    freq: '每月',
    dayLabel: '1日 / 15日',
    amount: 1000,
    strategy: '普通定额',
    active: true,
    skipped: false,
    nextDate: '2026-12-01 15:00'
  }
];

const DEFAULT_TRANSACTIONS = [
  { id: 'tx-1', date: '2026-11-28', holdingId: 'h-013403', action: '买入', shares: 646.83, price: 0.7730, amount: 500.00, fee: 0, note: '周四定投自动扣款' },
  { id: 'tx-2', date: '2026-11-25', holdingId: 'h-002611', action: '买入', shares: 169.06, price: 2.3660, amount: 400.00, fee: 0, note: '周一定投自动扣款' },
  { id: 'tx-3', date: '2026-11-20', holdingId: 'h-159201', action: '买入', shares: 5000, price: 1.0720, amount: 5360.00, fee: 1.50, note: '场内逢低补仓' },
  { id: 'tx-4', date: '2026-11-15', holdingId: 'h-006479', action: '买入', shares: 342.35, price: 2.9210, amount: 1000.00, fee: 0, note: '半月定投' },
  { id: 'tx-5', date: '2026-11-10', holdingId: 'h-518880', action: '卖出', shares: 1000, price: 6.1900, amount: 6190.00, fee: 1.80, note: '超配止盈再平衡' }
];

// ------------------------------------------------------------------------
// 2. REACTIVE STATE
// ------------------------------------------------------------------------
let state = {
  theme: 'light',
  colorMode: 'cn',
  privacy: false,
  valuationBasis: 'intraday', // 'intraday' | 'confirmed'
  filterChannel: 'all', // 'all' | '场内' | '场外' | 'dca'
  searchQuery: '',
  mergeUnderlying: true,
  specialView: null,
  expandedGroups: new Set(),
  inlineCalibrate: false,
  editingTargets: false,
  tempTargets: { ...DEFAULT_TARGETS },
  holdings: [],
  targetWeights: {},
  dcaPlans: [],
  dcaExecutedMonth: 0,
  transactions: [],
  // Active Drawer state
  activeDrawer: null, // 'holding' | 'dca' | 'ledger' | null
  selectedHoldingId: null,
  holdingDrawerTab: 'overview', // 'overview' | 'dca' | 'ledger'
  ledgerDrawerTab: 'tx', // 'tx' | 'log'
  ledgerLogFilter: 'all',
  showNewDcaForm: false,
  editingDcaId: null,
  ledgerAddNewAsset: false,
  valuations: {},
  snapshotSummary: {},
  revision: null,
  valuedAt: null,
  valuationError: '',
  ready: false,
  demo: false
};


const preferenceDefaults = { theme: 'light', colorMode: 'cn', privacy: false, valuationBasis: 'intraday', mergeUnderlying: true };
const embedParams = new URLSearchParams(window.location.search);
const embed = embedParams.get('embed') === '1';
const parentOrigin = window.location.origin;
const embeddedPreferences = embed ? { theme: 'dark' } : {};
let lastPublishedSummary = '';
let modeSequence = 0;
let pendingWrite = false;
let pendingImport;
let importSequence = 0;
let preferenceWrites = Promise.resolve();
let snapshotRequest;
let minimumRevision = 0;
let importPreferenceOverrides = null;
let activeTerminalHoldingId = null;
let lastDcaFeedMarkup;

function postToTerminal(data) {
  if (embed && window.parent !== window) window.parent.postMessage(data, parentOrigin);
}

function selectPortfolioHolding(id) {
  const holding = state.holdings.find(h => h.id === id);
  if (!holding) return;
  const { code, name, channel, symbol } = holding;
  postToTerminal({ type: 'portfolio-select', id, code, name, channel, symbol: symbol || code });
}

function syncEmbeddedPreferences(data) {
  if (['slate', 'linen', 'bloomberg', 'midnight', 'graphite', 'matrix'].includes(data.boardTheme)) {
    const root = document.documentElement;
    root.dataset.boardTheme = data.boardTheme;
    const tokens = {
      'bg-canvas': 'bg', 'bg-card': 'panel', 'bg-subtle': 'input', 'bg-hover': 'hl',
      border: 'line', 'border-strong': 'border2', 'text-main': 'text', 'text-muted': 'white',
      'text-faint': 'axis', accent: 'accent', 'accent-soft': 'sel', 'ink-btn': 'head',
      'ink-btn-text': 'head-text', 'bar-track': 'input', 'bar-fill': 'axis', up: 'up', down: 'down'
    };
    for (const [target, source] of Object.entries(tokens)) {
      const color = data.palette?.[source];
      if (typeof color === 'string' && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(color)) {
        root.style.setProperty('--' + target, color);
      }
    }
  }
  const changes = {};
  if (['light', 'dark'].includes(data.theme)) changes.theme = data.theme;
  if (['cn', 'intl'].includes(data.color)) changes.colorMode = data.color;
  if (typeof data.privacy === 'boolean') changes.privacy = data.privacy;
  Object.assign(embeddedPreferences, changes);
  if (!state.ready) delete changes.privacy;
  const changed = Object.entries(changes).some(([key, value]) => state[key] !== value);
  if (!changed) return;
  Object.assign(state, changes);
  refreshControls();
  renderAll(true, Object.hasOwn(changes, 'privacy'));
}

// A displayed price, its premium and return must all come from one ledger snapshot.
const statusNames = {
  live: '行情', estimated: '估算', confirmed: '已确认', closed: '休市',
  delayed: '延时', stale: '滞后', missing: '缺价', fallback: '回退', unknown: '时间未知'
};
const unavailableReasons = {
  ledgerDiscontinuity: '期内有校准或归档，盈亏不可比',
  missingBaseline: '缺少可比基准', incompleteEstimate: '估算覆盖不足',
  noExposure: '期内无持仓', delayed: '延时报价', stale: '数据滞后', fallback: '使用回退价'
};

function supportsPremium(point, meta) {
  return point?.method === 'market' && !point.fallback && !point.stale && !point.delayed
    && !['stale', 'delayed', 'missing', 'fallback'].includes(point.status)
    && (!meta?.expectedMarketDate || point.date === meta.expectedMarketDate);
}

function snapshotQuote(point, record) {
  const status = !point ? 'missing' : point.status;
  const time = Number.isFinite(point?.asOf) ? new Date(point.asOf).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai', hour12: false, month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  }) : point?.timestamp || point?.date;
  const warning = ['stale', 'delayed', 'missing', 'fallback', 'unknown'].includes(status)
    ? statusNames[status] : point?.periodReason === 'ledgerDiscontinuity' ? '不可比' : '';
  const label = point?.session === 'break' && status === 'closed' ? '午休' : statusNames[status];
  const reason = unavailableReasons[point?.periodReason];
  const premium = state.valuationBasis === 'intraday' && supportsPremium(point, record?.etfMeta) ? record?.etfMeta?.premium : null;
  return {
    price: point?.price ?? null, premium: Number.isFinite(premium) ? premium : null,
    asOf: point?.asOf ?? null, status, warning, label,
    info: [label, point?.source, time, point?.reason, reason].filter(Boolean).join(' · ')
  };
}

function coverageText(coverage) {
  if (!coverage?.statusCounts || !coverage.total) return '';
  const { statusCounts, statusCosts, totalCost } = coverage;
  const keys = Object.keys(statusNames).filter(key => statusCounts[key] > 0);
  const weighted = !state.privacy && totalCost > 0 && keys.length
    && keys.every(key => Number.isFinite(statusCosts?.[key]) && statusCosts[key] >= 0)
    && Math.abs(keys.reduce((sum, key) => sum + statusCosts[key], 0) - totalCost) < 0.01;
  const parts = keys.map(key => {
    const pct = weighted && statusCosts[key] / totalCost * 100;
    const value = !weighted ? statusCounts[key] + '项'
      : pct > 0 && pct < 0.1 ? '<0.1%' : Number(pct.toFixed(1)) + '%';
    return statusNames[key] + ' ' + value;
  });
  return parts.length ? (weighted ? '全仓成本' : '全仓') + ' · ' + parts.join(' · ') : '';
}

function publishPortfolioSummary(summary) {
  if (!embed) return;
  const contributions = contributionGroups();
  const visibleAmount = amount => state.ready && !state.demo && !state.privacy && Number.isFinite(amount) ? amount : null;
  const positions = state.ready && !state.demo ? state.holdings.filter(h => h.shares > 0).map(h => {
    const { id, code, name, channel } = h;
    const { value, totalPnl, dailyPnl, dailyPct, dailyBaseline, dailyQuality, dailyDate, periodStartDate, quote, record } = getHoldingMetrics(h);
    const weight = summary.totalValue > 0 ? Math.min(100, Math.max(0, value / summary.totalValue * 100)) : NaN;
    const otc = channel === '场外';
    const navHistory = otc ? asArray(record?.confirmed?.navHistory)
      .filter(point => Array.isArray(point) && typeof point[0] === 'string'
        && Number.isFinite(point[1]) && point[1] > 0)
      .map(([date, price]) => [date, price]) : [];
    const confirmed = otc ? record?.confirmed : null;
    const confirmedChangePct = Number.isFinite(confirmed?.price) && confirmed.price > 0
      && Number.isFinite(confirmed?.previous) && confirmed.previous > 0
      ? (confirmed.price / confirmed.previous - 1) * 100 : null;
    const intraday = otc && record?.intraday && !record.intraday.fallback && record.intraday.method !== 'nav' ? record.intraday : null;
    const estBase = Number.isFinite(intraday?.baselinePrice) && intraday.baselinePrice > 0
      ? intraday.baselinePrice
      : (Number.isFinite(confirmed?.price) && confirmed.price > 0 ? confirmed.price : null);
    const estPct = intraday && Number.isFinite(intraday.price) && intraday.price > 0 && estBase
      ? (intraday.price / estBase - 1) * 100 : null;
    const estimate = intraday && Number.isFinite(intraday.price) && intraday.price > 0 ? {
      price: intraday.price,
      pct: estPct,
      date: intraday.date ?? null,
      timestamp: intraday.timestamp ?? null,
      source: intraday.source ?? null,
      method: intraday.method ?? null,
      stale: intraday.stale === true,
      incomplete: intraday.incomplete === true,
      baselineDate: intraday.baselineDate ?? null,
      referenceSymbol: intraday.referenceSymbol ?? null,
    } : null;
    return { id, code, name, channel, symbol: h.symbol, account: h.account,
      hasDca: !!getDcaForHolding(id), contribution: contributions.get(id),
      weight: visibleAmount(weight), pnl: visibleAmount(totalPnl), dailyPnl: visibleAmount(dailyPnl),
      value: visibleAmount(value), shares: visibleAmount(h.shares), dailyBaseline: visibleAmount(dailyBaseline),
      snapshotQuote: snapshotQuote(quote, record),
      changePct: Number.isFinite(dailyPct) ? dailyPct : null,
      covered: Number.isFinite(value),
      comparable: Number.isFinite(dailyPnl),
      period: periodStartDate || Number.isFinite(dailyPnl) ? periodLabel(periodStartDate, dailyDate) : '—',
      periodStartDate,
      periodEndDate: dailyDate,
      periodReason: quote?.periodReason ?? null,
      dailyQuality,
      valuationDate: quote?.date ?? null,
      fallback: quote?.fallback === true,
      groupKey: holdingGroupKey(h),
      groupName: holdingGroupName(h),
      nav: otc ? confirmed?.price : undefined,
      navDate: otc ? confirmed?.date : undefined,
      navSource: otc ? confirmed?.source : undefined,
      ...(otc ? {
        confirmedChangePct,
        navFreshness: confirmed?.freshness ?? null,
        accNav: Number.isFinite(confirmed?.accNav) && confirmed.accNav > 0 ? confirmed.accNav : null,
        purchaseStatus: typeof confirmed?.purchaseStatus === 'string' && confirmed.purchaseStatus ? confirmed.purchaseStatus : null,
        redeemStatus: typeof confirmed?.redeemStatus === 'string' && confirmed.redeemStatus ? confirmed.redeemStatus : null,
        qdii: record?.qdii === true,
        underlying: typeof record?.underlying === 'string' && record.underlying ? record.underlying : null,
        referenceSymbol: intraday?.referenceSymbol || record?.referenceSymbol || null,
        estimate,
      } : {}),
      ...(navHistory.length ? { navHistory } : {}) };
  }) : [];
  const data = {
    type: 'portfolio-summary',
    value: visibleAmount(summary.totalValue),
    pnl: visibleAmount(summary.totalPnl),
    floatingPnl: visibleAmount(summary.totalPnl),
    covered: state.demo ? 0 : summary.covered,
    total: state.demo ? 0 : summary.holdings,
    basis: state.valuationBasis,
    revision: state.revision,
    valuedAt: state.valuedAt,
    valuationPeriod: dateLabel(summary.dates),
    fallbackCount: summary.fallbackCount,
    dailyPnl: visibleAmount(summary.dailyPnl),
    dailyPct: visibleAmount(summary.dailyPct),
    period: summaryPeriodLabel(summary),
    periods: summary.periods.map(({ startDate, endDate, count, pnl }) => ({
      startDate, endDate, count, pnl: visibleAmount(pnl)
    })),
    ready: state.ready,
    error: state.valuationError,
    comparable: state.demo ? 0 : summary.comparable,
    coverageText: summary.coverageText,
    partialComparable: state.demo ? 0 : summary.partialComparable,
    partialCoverage: !state.demo && Number.isFinite(summary.partialCoverage) ? summary.partialCoverage : null,
    positions
  };
  const serialized = JSON.stringify(data);
  if (serialized === lastPublishedSummary) return;
  lastPublishedSummary = serialized;
  postToTerminal(data);
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function asRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function unwrapSnapshot(value) {
  const response = asRecord(value);
  const snapshot = asRecord(response.snapshot);
  return Object.keys(snapshot).length ? snapshot : response;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function eventArg(value) {
  return escapeHtml(JSON.stringify(value));
}

function accountSuffix(holding) {
  return new Set(state.holdings.map(h => h.account).filter(Boolean)).size > 1 && holding.account
    ? ' · ' + escapeHtml(holding.account) : '';
}

function today() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
}

function refreshControls() {
  document.documentElement.dataset.theme = state.theme;
  document.documentElement.dataset.color = state.colorMode;
  document.documentElement.dataset.privacy = state.privacy;
  document.getElementById('ico-moon').classList.toggle('hidden', state.theme === 'dark');
  document.getElementById('ico-sun').classList.toggle('hidden', state.theme === 'light');
  document.getElementById('ico-eye').classList.toggle('hidden', state.privacy);
  document.getElementById('ico-eye-off').classList.toggle('hidden', !state.privacy);
  document.getElementById('btn-privacy').disabled = embed && !state.ready;
  document.getElementById('lbl-color-mode').textContent = state.colorMode === 'cn' ? '红涨绿跌' : '绿涨红跌';
  document.getElementById('holding-view').value = holdingView();
  for (const basis of ['intraday', 'confirmed']) {
    for (const id of ['val-' + basis, 'val-' + basis + '-m']) {
      const btn = document.getElementById(id);
      btn.classList.toggle('seg-active', basis === state.valuationBasis);
      btn.classList.toggle('text-muted', basis !== state.valuationBasis);
      btn.setAttribute('aria-pressed', basis === state.valuationBasis);
    }
  }
}

function useSnapshot(data, loadPreferences = false, keepForms = false) {
  const snapshot = unwrapSnapshot(data);
  Object.assign(state, {
    holdings: asArray(snapshot.holdings),
    transactions: asArray(snapshot.transactions),
    dcaPlans: asArray(snapshot.dcaPlans),
    subscriptions: asArray(snapshot.subscriptions),
    targetWeights: asRecord(snapshot.targetWeights),
    dcaExecutedMonth: snapshot.dcaExecutedMonth ?? 0,
    valuations: asRecord(snapshot.valuations),
    snapshotSummary: asRecord(snapshot.summary),
    series: snapshot.series,
    revision: snapshot.revision ?? null,
    valuedAt: snapshot.valuedAt ?? null
  });
  if (loadPreferences) Object.assign(state, preferenceDefaults, asRecord(snapshot.preferences), embeddedPreferences);
  state.ready = true;
  if (!keepForms) state.ledgerAddNewAsset = state.holdings.length === 0;
  refreshControls();
}

function refreshSnapshot({ manual = false, writePath } = {}) {
  if (state.demo || (pendingWrite && !writePath)) return;
  if (snapshotRequest && !writePath) return snapshotRequest.promise;
  const refreshButton = document.getElementById('refresh-valuations');
  const request = {};
  snapshotRequest = request;
  refreshButton.setAttribute('aria-disabled', 'true');
  request.promise = (async () => {
    try {
      const snapshot = unwrapSnapshot(await portfolioApi.call('/snapshot'));
      if (snapshotRequest !== request || (pendingWrite && !writePath)) return false;
      if (!Array.isArray(snapshot.holdings) || !Number.isInteger(snapshot.revision)
          || typeof snapshot.valuedAt !== 'string' || !snapshot.valuations) {
        throw new Error('接口返回的组合快照不完整');
      }
      if (snapshot.revision < Math.max(minimumRevision, state.revision ?? 0)) {
        throw new Error('接口返回的账本修订过旧');
      }
      if (state.ready && snapshot.revision === state.revision && Date.parse(snapshot.valuedAt) < Date.parse(state.valuedAt)) {
        throw new Error('估值时间倒退，保留上一版快照');
      }
      const keepForms = state.ready && !writePath;
      if (importPreferenceOverrides) {
        snapshot.preferences = { ...asRecord(snapshot.preferences), ...importPreferenceOverrides };
      }
      useSnapshot(snapshot, !state.ready || importPreferenceOverrides !== null, keepForms);
      importPreferenceOverrides = null;
      state.valuationError = '';
      renderAll(keepForms, false, keepForms);
      if (manual) showToast(coverageText(state.snapshotSummary[state.valuationBasis]?.coverage) || '组合快照已读取');
      return true;
    } catch (error) {
      if (snapshotRequest !== request) return false;
      state.valuationError = '组合快照加载失败 · ' + error.message;
      renderAll(true, false, true);
      return false;
    } finally {
      if (snapshotRequest === request) {
        snapshotRequest = null;
        refreshButton.setAttribute('aria-disabled', 'false');
      }
    }
  })();
  return request.promise;
}

function refreshValuations(manual = false) {
  return refreshSnapshot({ manual });
}

function updatePreference(key, value) {
  state[key] = value;
  if (importPreferenceOverrides) importPreferenceOverrides[key] = value;
  refreshControls();
  renderAll(true, key === 'privacy');
  if (embed && ['theme', 'colorMode', 'privacy'].includes(key)) {
    if (key === 'privacy') delete embeddedPreferences.privacy;
    else embeddedPreferences[key] = value;
    postToTerminal({ type: 'portfolio-settings', [key === 'colorMode' ? 'color' : key]: value });
    if (key !== 'privacy') return;
  }
  if (state.demo) return;
  preferenceWrites = preferenceWrites.then(async () => {
    const response = await portfolioApi.call('/preferences', { [key]: value });
    minimumRevision = Math.max(minimumRevision, unwrapSnapshot(response).revision ?? 0);
    if (!state.demo && !pendingWrite && state.revision < minimumRevision) {
      snapshotRequest = null;
      refreshSnapshot();
    }
  }).catch(error => {
    showToast('偏好保存失败 · ' + error.message);
  });
}

async function persist(path, payload, message, after) {
  if (!state.ready || state.demo) return false;
  if (pendingWrite) {
    showToast('账本正在保存，请稍候');
    return false;
  }
  pendingWrite = true;
  if (path === 'import') importPreferenceOverrides = {};
  try {
    const response = await portfolioApi.call('/' + path, payload);
    minimumRevision = Math.max(minimumRevision, unwrapSnapshot(response).revision ?? 0);
    const refreshed = await refreshSnapshot({ writePath: path });
    if (after) after();
    renderAll();
    if (message) showToast(refreshed ? message : '写入已保存 · 等待组合快照刷新');
  } catch (error) {
    if (path === 'import') importPreferenceOverrides = null;
    if (path === 'import' && error.status === 409) {
      pendingImport = null;
      document.getElementById('import-dialog').close();
      showToast('账本已更新，请重新选择文件并预览');
    } else showToast(error.message);
    return false;
  } finally {
    pendingWrite = false;
  }
  return true;
}

function switchWorkspaceMode() {
  if (embed || pendingWrite) return;
  closeAllDrawers();
  ++modeSequence;
  snapshotRequest = null;
  document.getElementById('refresh-valuations').setAttribute('aria-disabled', 'false');
  state.valuations = {};
  state.snapshotSummary = {};
  state.revision = null;
  state.valuedAt = null;
  state.valuationError = '';
  state.demo = !state.demo;
  state.inlineCalibrate = false;
  state.editingTargets = false;
  state.showNewDcaForm = false;
  state.searchQuery = '';
  document.getElementById('search-input').value = '';
  document.getElementById('lbl-inline-calibrate').textContent = '快速校准';
  document.getElementById('calibrate-banner').classList.add('hidden');
  document.getElementById('btn-inline-calibrate').classList.remove('border-[var(--accent)]', 'text-accent');
  if (state.demo) {
    Object.assign(state, preferenceDefaults, embeddedPreferences);
    state.dcaExecutedMonth = 3500;
    state.ready = true;
    state.ledgerAddNewAsset = false;
    resetDemoData();
  } else {
    Object.assign(state, { ready: false, holdings: [], transactions: [], dcaPlans: [], targetWeights: {}, dcaExecutedMonth: 0 });
    renderAll();
    refreshSnapshot();
  }
  refreshControls();
  syncHoldingControls('all', holdingView());
  renderAll();
}

// ------------------------------------------------------------------------
// 3. FORMATTERS & COMPUTED METRICS
// ------------------------------------------------------------------------
function fmtMoney(n, showSign = false) {
  if (!Number.isFinite(n)) return '—';
  if (state.privacy) return '••••••';
  const abs = Math.abs(n).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (showSign) return (n > 0 ? '+¥' : n < 0 ? '-¥' : '¥') + abs;
  return (n < 0 ? '-¥' : '¥') + abs;
}

function fmtMoneyInt(n) {
  if (!Number.isFinite(n)) return '—';
  if (state.privacy) return '••••';
  return '¥' + Math.round(Math.abs(n)).toLocaleString('zh-CN');
}

function fmtShares(n) {
  if (state.privacy) return '••••';
  return Number(n).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

function fmtPct(n, showSign = true) {
  if (!Number.isFinite(n)) return '—';
  const s = showSign && n > 0 ? '+' : '';
  return s + n.toFixed(2) + '%';
}

function signClass(n) {
  if (n > 0.0001) return 'text-up';
  if (n < -0.0001) return 'text-down';
  return 'text-muted';
}

function signBgClass(n) {
  if (n > 0.0001) return 'bg-up';
  if (n < -0.0001) return 'bg-down';
  return 'subtle-bg text-muted';
}

const DISCLOSED_ESTIMATE_CODES = new Set(['018147', '539002']);

function getHoldingMetrics(h) {
  const record = state.valuations[h.id];
  const intraday = state.valuationBasis === 'intraday';
  const quote = state.demo ? {
    price: intraday ? h.priceIntraday : h.navConfirmed,
    previous: intraday ? h.prevClose : h.prevConfirmed,
    date: '2026-11-30',
    freshness: intraday ? (h.channel === '场内' ? 'realtime' : 'estimated') : 'confirmed'
  } : record?.[state.valuationBasis];
  const price = Number.isFinite(quote?.price) && quote.price > 0 ? quote.price : NaN;
  const cost = Number.isFinite(h.totalCost) ? h.totalCost : h.shares * h.avgCost;
  if (Object.hasOwn(quote ?? {}, 'periodComparable')) {
    const value = quote.marketValue ?? NaN;
    const totalPnl = value - cost;
    return {
      quote, record, price, prev: quote.previous ?? NaN, value, cost, totalPnl,
      totalPct: cost > 0 ? totalPnl / cost * 100 : NaN,
      dailyPnl: quote.periodComparable ? quote.periodPnl ?? NaN : NaN,
      dailyPct: quote.changePct ?? NaN,
      dailyBaseline: quote.periodStartValue ?? NaN,
      dailyQuality: quote.periodComparable ? 'complete' : 'missing',
      periodStartDate: quote.periodStartDate ?? null,
      dailyDate: quote.periodEndDate ?? null
    };
  }
  const details = record?.estimateDetails;
  const completePrevious = Number.isFinite(quote?.previous) && quote.previous > 0
    && !quote.fallback && !quote.incomplete;
  const detailsMatchConfirmed = Number.isFinite(record?.confirmed?.price)
    && Number.isFinite(details?.baselinePrice)
    && Math.abs(details.baselinePrice - record.confirmed.price) < 1e-10
    && details.baselineDate === record.confirmed.date;
  const partialDaily = intraday && !state.demo && details?.partial === true
    && Number.isFinite(details.price) && details.price > 0
    && details.baselinePrice > 0 && detailsMatchConfirmed;
  const prev = completePrevious ? quote.previous : NaN;
  const dailyPrice = partialDaily ? details.price : completePrevious ? price : NaN;
  const dailyPrev = partialDaily ? details.baselinePrice : completePrevious ? prev : NaN;
  const dailyQuality = partialDaily ? 'partial' : completePrevious ? 'complete' : 'missing';
  const dailyCoverage = partialDaily && Number.isFinite(details.coverage) ? details.coverage : NaN;
  const dailyDate = partialDaily ? details.baselineDate || quote?.date || null : completePrevious ? quote.date || null : null;
  const value = h.shares * price;
  const dailyPnl = h.shares * (dailyPrice - dailyPrev);
  const dailyPct = (dailyPrice - dailyPrev) / dailyPrev * 100;
  const totalPnl = value - cost;
  const totalPct = cost > 0 ? (totalPnl / cost) * 100 : NaN;
  return {
    quote, record, price, prev, value, cost, dailyPnl, dailyPct, totalPnl, totalPct,
    dailyPrice, dailyPrev, dailyQuality, dailyCoverage, dailyDate,
    dailyBaseline: h.shares * dailyPrev, periodStartDate: null
  };
}

function getPortfolioSummary(positions = state.holdings) {
  let value = 0, totalCost = 0, coveredCost = 0, daily = 0, baseline = 0, onExchangeVal = 0, offExchangeVal = 0;
  let holdings = 0, covered = 0, comparable = 0, partialComparable = 0, partialCoverage = NaN;
  const byClass = Object.create(null);
  const dates = new Set();
  const dailyDates = new Set();
  const cohorts = new Map();

  positions.filter(h => h.shares > 0).forEach(h => {
    holdings++;
    const m = getHoldingMetrics(h);
    totalCost += m.cost;
    if (!Number.isFinite(m.value)) return;
    covered++;
    value += m.value;
    coveredCost += m.cost;
    if (m.quote.date) dates.add(m.quote.date);
    if (h.channel === '场内') onExchangeVal += m.value;
    else offExchangeVal += m.value;
    byClass[h.assetClass] = (byClass[h.assetClass] || 0) + m.value;
    if (!Number.isFinite(m.dailyPnl)) return;
    comparable++;
    if (m.dailyQuality === 'partial') {
      partialComparable++;
      if (Number.isFinite(m.dailyCoverage)) {
        partialCoverage = Number.isFinite(partialCoverage)
          ? Math.min(partialCoverage, m.dailyCoverage) : m.dailyCoverage;
      }
    }
    daily += m.dailyPnl;
    baseline += m.dailyBaseline;
    if (m.dailyDate) dailyDates.add(m.dailyDate);
    if (m.periodStartDate && m.dailyDate) {
      const key = m.periodStartDate + '/' + m.dailyDate;
      const period = cohorts.get(key) ?? { startDate: m.periodStartDate, endDate: m.dailyDate, count: 0, pnl: 0 };
      period.count++;
      period.pnl += m.dailyPnl;
      cohorts.set(key, period);
    }
  });

  const backend = positions === state.holdings ? state.snapshotSummary[state.valuationBasis] : undefined;
  const periods = backend ? asArray(backend.periods) : [...cohorts.values()].sort((a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate));
  if (backend) {
    ({ covered, total: holdings, totalCost, coveredCost } = backend.coverage);
    comparable = backend.periodComparable;
  }
  const totalValue = backend ? backend.marketValue ?? NaN : covered ? value : NaN;
  const totalPnl = covered ? totalValue - coveredCost : NaN;
  const totalPct = coveredCost > 0 ? totalPnl / coveredCost * 100 : NaN;
  const dailyPnl = backend ? backend.periodPnl ?? NaN : comparable && periods.length <= 1 ? daily : NaN;
  const dailyPct = baseline > 0 ? dailyPnl / baseline * 100 : NaN;
  const onPct = value > 0 ? onExchangeVal / value * 100 : 0;
  const offPct = value > 0 ? offExchangeVal / value * 100 : 0;
  return {
    totalValue, totalCost, coveredCost, totalPnl, totalPct, dailyPnl, dailyPct, onPct, offPct,
    byClass, holdings, covered, comparable, partialComparable, partialCoverage,
    dates: backend ? backend.coverage.dates : dates, dailyDates, periods,
    fallbackCount: backend ? backend.coverage.fallbackIds.length : 0,
    coverageText: coverageText(backend?.coverage)
  };
}

function dailyCoverageLabel(s) {
  if (!s.partialComparable) {
    return s.comparable === s.holdings ? '' : `可比较 ${s.comparable}/${s.holdings}`;
  }
  const parts = [];
  if (s.comparable > s.partialComparable) parts.push(`可比较 ${s.comparable}/${s.holdings}`);
  if (s.partialComparable) {
    parts.push(`部分估算 ${s.partialComparable}/${s.holdings}`);
    if (Number.isFinite(s.partialCoverage)) parts.push(`季报覆盖 ${fmtPct(s.partialCoverage * 100, false)}`);
  }
  return parts.join(' · ');
}

function dateLabel(dates) {
  const list = (dates instanceof Set ? [...dates] : asArray(dates)).filter(Boolean).sort();
  if (!list.length) return '—';
  return list.length === 1 ? list[0] : list[0] + ' 至 ' + list.at(-1);
}

function periodLabel(start, end) {
  if (start && end && start !== end) return start + ' 至 ' + end;
  return end || '—';
}

function summaryPeriodLabel(summary) {
  if (summary.periods.length > 1) return '多个可比期间';
  const period = summary.periods[0];
  return period ? periodLabel(period.startDate, period.endDate) : dateLabel(summary.dailyDates);
}

function getContributionPeriods() {
  const groups = new Map();
  let total = 0;
  let comparable = 0;
  for (const holding of state.holdings) {
    if (holding.shares <= 0) continue;
    total++;
    const { quote, dailyPnl, dailyQuality, periodStartDate, dailyDate } = getHoldingMetrics(holding);
    const start = state.demo ? '2026-11-27' : periodStartDate;
    if (dailyQuality !== 'complete' || !Number.isFinite(dailyPnl) || !start || !dailyDate || start >= dailyDate) continue;

    const market = holding.channel === '场内';
    const kind = {
      market: '场内行情', close: '场内收盘', nav: market ? '场内基金净值' : '场外确认净值',
      'etf-proxy': '场外估算', 'public-estimate': '场外估算', 'special-provider': '场外估算'
    }[quote?.method] ?? (state.demo ? {
      realtime: '场内行情', estimated: '场外估算', confirmed: market ? '场内收盘' : '场外确认净值'
    }[quote?.freshness] : null);
    if (!kind) continue;
    const id = `${kind}/${start}/${dailyDate}`;
    if (!groups.has(id)) groups.set(id, { id, kind, start, end: dailyDate, entries: [], pnl: 0 });
    const group = groups.get(id);
    group.entries.push({ holding, pnl: dailyPnl });
    group.pnl += dailyPnl;
    comparable++;
  }
  const periods = [...groups.values()].sort((a, b) => b.end.localeCompare(a.end)
    || b.start.localeCompare(a.start) || a.kind.localeCompare(b.kind, 'zh-CN'));
  return { periods, total, comparable };
}

// The two surfaces use exactly the same comparable periods and exclusion rules.
function contributionGroups() {
  const byId = new Map();
  getContributionPeriods().periods.forEach(({ id, kind, start, end, entries }, order) => {
    const group = { key: 'period:' + id, name: kind + ' · ' + periodLabel(start, end), order };
    for (const { holding } of entries) byId.set(holding.id, group);
  });
  return byId;
}

function contributionAmountClass(pnl) {
  return `mono ${state.privacy ? 'text-muted' : signClass(pnl)}`;
}

function contributionEntry({ holding, pnl }) {
  const name = escapeHtml(holding.name);
  const label = `${name}${accountSuffix(holding)}`;
  const amount = `<span class="${contributionAmountClass(pnl)}">${fmtMoney(pnl, true)}</span>`;
  const action = embed ? `selectPortfolioHolding(${eventArg(holding.id)})` : `openHoldingDrawer(${eventArg(holding.id)})`;
  if (embed || state.demo) {
    return `<button type="button" class="contribution-entry" data-contribution-id="${escapeHtml(holding.id)}" onclick="${action}" title="${label}"><span>${label}</span>${amount}</button>`;
  }
  return `<a class="contribution-entry" data-contribution-id="${escapeHtml(holding.id)}" href="/?portfolioHolding=${encodeURIComponent(holding.id)}" title="${label}"><span>${label}</span>${amount}</a>`;
}

const contributionMarkup = new WeakMap();
let contributionRefreshPending = false;

function setContributionMarkup(element, markup) {
  if (contributionMarkup.get(element) === markup) return;
  contributionMarkup.set(element, markup);
  element.innerHTML = markup;
}

function renderContributions(periodChanged = false, liveRefresh = false) {
  const { periods, total, comparable } = getContributionPeriods();
  const select = document.getElementById('contribution-period');
  const summary = document.getElementById('contribution-summary');
  const details = document.getElementById('contribution-details');
  const list = document.getElementById('contribution-list');
  const previous = select.value;
  const group = periods.find(period => period.id === previous) ?? periods[0];
  const card = select.closest('.contribution-card');
  if (liveRefresh && card?.matches(':hover, :focus-within')) {
    contributionRefreshPending = true;
    if (group && group.id === previous) {
      const amounts = new Map(group.entries.map(entry => [entry.holding.id, entry.pnl]));
      for (const control of list.querySelectorAll('[data-contribution-id]')) {
        const amount = control.lastElementChild;
        const value = amounts.get(control.dataset.contributionId);
        amount.className = contributionAmountClass(value);
        amount.textContent = fmtMoney(value, true);
      }
      contributionMarkup.delete(list);
      const net = summary.querySelector('.contribution-net strong');
      if (net) {
        net.className = contributionAmountClass(group.pnl);
        net.textContent = fmtMoney(group.pnl, true);
        contributionMarkup.delete(summary);
      }
    }
    return;
  }
  contributionRefreshPending = false;
  if (!periodChanged) {
    const options = periods.map(period => `<option value="${escapeHtml(period.id)}">${period.kind} · ${escapeHtml(periodLabel(period.start, period.end))}</option>`).join('');
    setContributionMarkup(select, options);
    select.value = group?.id ?? '';
  }
  select.hidden = !group;
  document.getElementById('contribution-coverage').textContent = total ? `可比较 ${comparable}/${total}` : '';
  details.hidden = !group;
  if (!group) {
    contributionMarkup.delete(summary);
    summary.innerHTML = `<span class="text-muted">${!state.ready ? '等待组合快照' : total ? '暂无可比期间' : '暂无持仓'}</span>`;
    details.open = false;
    setContributionMarkup(list, '');
    return;
  }
  const entries = [...group.entries].sort((a, b) => (state.privacy ? 0 : b.pnl - a.pnl)
    || a.holding.name.localeCompare(b.holding.name, 'zh-CN') || a.holding.id.localeCompare(b.holding.id));
  const net = `<div class="contribution-net"><span class="text-muted">净贡献</span><strong class="mono ${state.privacy ? 'text-muted' : signClass(group.pnl)}">${fmtMoney(group.pnl, true)}</strong></div>`;
  let summaryContent = net;
  if (!state.privacy) {
    const best = entries.find(entry => entry.pnl > 0);
    const worst = [...entries].reverse().find(entry => entry.pnl < 0);
    summaryContent += [best, worst].map((entry, i) => `<div class="contribution-extreme"><span class="text-muted">${i ? '最大拖累' : '最大贡献'}</span>${entry ? contributionEntry(entry) : '<span class="text-muted">无</span>'}</div>`).join('');
  }
  setContributionMarkup(summary, summaryContent);
  const listContent = entries.map(entry => `<li>${contributionEntry(entry)}</li>`).join('');
  setContributionMarkup(list, listContent);
}

function priceLabel(price, form = false) {
  return Number.isFinite(price) ? price.toFixed(4) : form ? '' : '—';
}

function quoteLabel(quote) {
  if (!quote) return '暂无估值';
  const label = {
    realtime: '场内行情', estimated: '盘中估算', confirmed: '确认净值',
    qdii_lag: 'QDII 净值滞后', market: '场内行情', close: '收盘价'
  }[quote.freshness] || '估值';
  return [quote.method === 'close' ? '确认收盘价' : label, quote.fallback && '回退', quote.incomplete && '覆盖不足', quote.delayed && '延时', quote.stale && '滞后', quote.date]
    .filter(Boolean).map(escapeHtml).join(' · ');
}

function overnightStatusLabel(status) {
  const labels = {
    unconfigured: 'Alpaca 未配置',
    boats: 'Alpaca BOATS 报价可用',
    overnight: 'Alpaca 夜盘指示性报价可用',
    no_fresh_quotes: 'Alpaca 暂无新鲜有效报价',
    unavailable: 'Alpaca 报价暂不可用',
    refreshing: '夜盘行情刷新中'
  };
  return Object.hasOwn(labels, status) ? labels[status] : '';
}

function beijingObservationTime(timestamp) {
  const date = new Date(Date.parse(timestamp));
  return Number.isFinite(date.getTime()) ? date.toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }) : '';
}

function renderIntradayReference(details) {
  const status = overnightStatusLabel(details?.overnightStatus);
  if (!details?.partial || !Number.isFinite(details.price) || details.price <= 0) {
    const referenceStatus = details?.overnightStatus === 'refreshing' ? '参考净值计算中' : '暂无参考净值';
    return `<div class="holding-reference" title="${escapeHtml(status)}">${referenceStatus}</div>`;
  }

  const overnightCount = asArray(details.contributions).filter(row =>
    row?.kind === 'asset' && ['Alpaca BOATS', 'Alpaca 夜盘指示性报价'].includes(row.source)).length;
  const observation = beijingObservationTime(details.observedAt);
  const coverage = Number.isFinite(details.coverage) ? details.coverage * 100 : NaN;
  const referenceInfo = [`季报资产覆盖 ${fmtPct(coverage, false)}`, `夜盘计入 ${overnightCount} 项`,
    observation && `更新 ${observation}（北京时间）`, status].filter(Boolean).join(' · ');
  return `<div class="holding-reference" title="${escapeHtml(referenceInfo)}">
    <span>盘中参考 <span class="mono font-medium text-main">${priceLabel(details.price)}</span></span>
    <span>· ${fmtPct(coverage, false)}</span>
  </div>`;
}

function renderValuationDetail(h, m) {
  const etf = m.record?.etfMeta;
  const confirmed = m.record?.confirmed;
  const confirmsClose = h.channel === '场内' && m.record && (!etf || etf.expectedCloseDate || confirmed?.method === 'close');
  const confirmedDate = confirmsClose ? confirmed?.date : m.record?.confirmed_nav_date || confirmed?.date;
  const marketQuote = m.record?.intraday;
  const missingMarket = h.channel === '场内' && m.record && (!marketQuote || marketQuote.fallback);
  const details = m.record?.estimateDetails;
  const numbers = (value, suffix = '') => Number.isFinite(value) ? escapeHtml(value) + suffix : '—';
  let extra = '';
  if (etf) {
    const iopvProvenance = [etf.source, etf.valuationTime].filter(Boolean).map(escapeHtml).join(' · ');
    const navProvenance = [etf.unitNavSource, etf.unitNavDate].filter(Boolean).map(escapeHtml).join(' · ');
    const marketDate = supportsPremium(marketQuote, etf) ? marketQuote.date : null;
    const crossDatePremium = Number.isFinite(etf.navPremium) && marketDate && marketDate !== etf.unitNavDate;
    extra = `<div class="p-3 rounded-lg subtle-bg space-y-2">
      <div class="font-semibold">场内基金${etf.index ? ' · ' + escapeHtml(etf.index) : ''}</div>
      <div>IOPV ${numbers(etf.iopv)} · 折溢价 ${numbers(marketDate ? etf.premium : null, '%')} · 买卖价差 ${numbers(etf.spreadBps, ' bp')}</div>
      ${iopvProvenance ? `<div class="text-faint">IOPV 来源与时间 ${iopvProvenance}</div>` : ''}
      <div>单位净值 ${numbers(etf.unitNav)} · ${navProvenance || '—'}</div>
      <div>净值折溢价 ${numbers(marketDate ? etf.navPremium : null, '%')}${crossDatePremium ? ' · 市场价日期 ' + escapeHtml(marketDate) : ''}</div>
    </div>`;
  }
  if (details) {
    const isSpecialFund = DISCLOSED_ESTIMATE_CODES.has(h.code);
    const observationTime = beijingObservationTime(details.observedAt);
    const observation = [observationTime && `估算更新 ${observationTime}（北京时间）`, overnightStatusLabel(details.overnightStatus)]
      .filter(Boolean).join(' · ');
    const list = asArray(details.contributions).map(c => `<li class="p-2">
      <div>${escapeHtml(c.symbol)} · ${c.kind === 'futures' ? '名义敞口' : '权重'} ${fmtPct(c.weight * 100, false)} · 贡献 ${fmtPct(c.contribution * 100)}</div>
      <div class="text-faint">${escapeHtml(c.source)} ${escapeHtml(c.timestamp)}${c.fxTimestamp ? ' · 汇率 ' + escapeHtml(c.fxTimestamp) : ''}</div>
      ${c.baselineSource && c.baselineTimestamp ? `<div class="text-faint">${escapeHtml(c.baselineSource)} · ${escapeHtml(c.baselineTimestamp)}</div>` : ''}
    </li>`).join('');
    const missing = asArray(details.missing).map(v => escapeHtml(typeof v === 'string' ? v : v.symbol)).join('、');
    extra += `<div class="p-3 rounded-lg subtle-bg space-y-2">
      <div class="font-semibold">持仓穿透估算</div>
      <div>报告日期 ${escapeHtml(details.reportDate || '—')} · 权重覆盖 ${fmtPct(details.coverage * 100, false)} ${details.partial ? '· 部分覆盖' : ''}</div>
      ${isSpecialFund && observation ? `<div class="text-muted">${escapeHtml(observation)}</div>` : ''}
      <div>${isSpecialFund ? '部分贡献对应净值' : '观察估值'} ${priceLabel(details.price)} · 基准 ${escapeHtml(details.baselineDate || '—')} ${priceLabel(details.baselinePrice)}</div>
      ${isSpecialFund ? '<div class="text-muted">组合按已确认净值计价</div>' : ''}
      ${list ? '<ul>' + list + '</ul>' : ''}
      ${missing ? '<div class="text-muted">缺失成分 ' + missing + '</div>' : ''}
    </div>`;
  }
  if (h.channel === '场外') {
    extra += `<div class="p-3 rounded-lg subtle-bg space-y-2">
      <div class="font-semibold">免赎回费持有进度</div>
      <div>免赎回门槛 ${Number.isFinite(h.freeDays) ? h.freeDays + ' 天' : '待确认'}</div>
      <div>已满足门槛 ${fmtShares(h.freeShares ?? 0)} 份 · ${Number.isFinite(h.freeRatio) ? fmtPct(h.freeRatio * 100, false) : '比例待确认'}</div>
      ${Number.isFinite(h.freeRatio) ? `<div class="h-2 rounded-full overflow-hidden" style="background: var(--bar-track);">
        <div class="h-full bg-emerald-500" style="width:${Math.max(0, Math.min(100, h.freeRatio * 100))}%"></div>
      </div>` : ''}
    </div>`;
  }
  const provenance = [m.quote?.source, m.quote?.timestamp, m.quote?.baselineDate && '基准 ' + m.quote.baselineDate]
    .filter(Boolean).map(escapeHtml).join(' · ');
  return `<div class="valuation-detail space-y-3 text-xs">
    <div class="p-3 rounded-lg border border-hair space-y-2">
      <div class="font-semibold">${quoteLabel(m.quote)}</div>
      <div class="text-muted">${provenance}</div>
      <div class="text-muted">${confirmsClose ? '确认收盘价日期' : h.channel === '场内' && !etf ? '确认估值日期' : '确认净值日期'} ${escapeHtml(confirmedDate || '—')}</div>
      ${missingMarket ? '<div class="text-muted">场内行情缺失</div>' : ''}
      ${etf?.expectedCloseDate && !confirmedDate ? `<div class="text-muted">缺少收盘价 ${escapeHtml(etf.expectedCloseDate)}</div>` : ''}
      ${etf?.expectedMarketDate && missingMarket ? `<div class="text-muted">缺少成交价 ${escapeHtml(etf.expectedMarketDate)}</div>` : ''}
      ${m.quote?.missingBaselineDate ? `<div class="text-muted">缺少可核对的前收价 ${escapeHtml(m.quote.missingBaselineDate)}</div>` : ''}
      ${etf && !etf.unitNavDate ? '<div class="text-muted">暂无有日期的单位净值</div>' : ''}
    </div>
    ${extra}
  </div>`;
}

function getMonthlyDcaCommitment() {
  return state.dcaPlans.filter(p => p.active).reduce((sum, p) => {
    if (p.freq === '每周') return sum + p.amount * 4;
    if (p.freq === '每两周') return sum + p.amount * 2;
    if (p.freq === '每月') return sum + (p.dayLabel.includes('/') ? p.amount * 2 : p.amount);
    return sum + p.amount;
  }, 0);
}

function getDcaForHolding(holdingId) {
  return state.dcaPlans.find(p => p.holdingId === holdingId && p.active);
}

// ------------------------------------------------------------------------
// 4. MASTER RENDER PIPELINE
// ------------------------------------------------------------------------
function renderAll(keepForms = false, privacyChanged = false, liveRefresh = false) {
  const summary = getPortfolioSummary();
  renderTopBar(summary);
  renderKpis(summary);
  renderContributions(false, liveRefresh);
  if (!keepForms || !state.inlineCalibrate || privacyChanged) renderHoldingsTable(summary, liveRefresh);
  if (!keepForms || !state.editingTargets) renderRebalanceCard(summary);
  renderUpcomingDcaFeed();

  // Re-render open drawer if any
  if (state.activeDrawer === 'holding' && state.selectedHoldingId && (!keepForms || privacyChanged || state.holdingDrawerTab === 'overview')) renderHoldingDrawer(liveRefresh);
  if ((!keepForms || privacyChanged) && state.activeDrawer === 'dca') renderDcaDrawer();
  if ((!keepForms || privacyChanged) && state.activeDrawer === 'ledger') renderLedgerDrawer();
  publishPortfolioSummary(summary);
  window.reviewPanel?.sync();
  window.mePanel?.refresh();
}

function renderTopBar(summary) {
  const activeDcaCount = state.dcaPlans.filter(p => p.active).length;
  document.getElementById('top-dca-badge').textContent = activeDcaCount;
  document.getElementById('mode-switch').textContent = state.demo ? '返回真实账本' : '查看示例';
  document.getElementById('refresh-valuations').hidden = state.demo;
  const pnlHeader = document.getElementById('holding-pnl-label');
  pnlHeader.textContent = state.valuationBasis === 'intraday' ? '估算盈亏' : '确认盈亏';
  pnlHeader.title = state.valuationBasis === 'intraday' ? '估算期盈亏' : '确认期盈亏';
  const coverage = `估值覆盖 ${summary.covered}/${summary.holdings} · 估值日期 ${dateLabel(summary.dates)}`;
  const status = state.ready ? embed ? coverage + ` · 可比较 ${summary.comparable}/${summary.holdings}` : '本地真实账本'
    : '正在读取本地账本…';
  document.getElementById('portfolio-status').textContent = state.demo ? '示例预览 · 修改仅在本次预览保留'
    : state.valuationError || [status, summary.coverageText].filter(Boolean).join(' · ');
}

// ------------------------------------------------------------------------
// 5. KPI STRIP (4 Equal Cards)
// ------------------------------------------------------------------------
function renderKpis(s) {
  const monthlyTarget = getMonthlyDcaCommitment();
  const dcaPct = monthlyTarget ? Math.min(100, Math.round((state.dcaExecutedMonth / monthlyTarget) * 100)) : 0;
  const nextPlan = state.dcaPlans.filter(p => p.active && !p.skipped).sort((a, b) => a.nextDate.localeCompare(b.nextDate))[0];
  const nextHolding = nextPlan ? state.holdings.find(h => h.id === nextPlan.holdingId) : null;
  const basisLabel = (s.comparable < s.holdings ? '可比部分 · ' : '') +
    (state.valuationBasis === 'intraday' ? '估算期内盈亏' : '确认期内盈亏');

  document.getElementById('kpi-strip').innerHTML = `
    <!-- 持仓市值 -->
    <div class="portfolio-summary-card card rounded-xl p-4 flex flex-col justify-between">
      <div class="flex items-center justify-between text-xs text-muted">
        <span>${s.covered < s.holdings ? '已估值持仓市值' : '持仓市值'} (CNY)</span>
        <span class="mono text-[11px] text-faint">${state.valuationBasis === 'intraday' ? '盘中口径' : '确认口径'}</span>
      </div>
      <div class="mono text-2xl font-semibold tracking-tight mt-2">${fmtMoney(s.totalValue)}</div>
      <div class="mt-3 space-y-1.5">
        <div class="text-[11px] text-faint">估值覆盖 ${s.covered}/${s.holdings} · 估值日期 ${escapeHtml(dateLabel(s.dates))}${s.fallbackCount ? ` · 回退 ${s.fallbackCount}` : ''}</div>
        <div class="h-1.5 w-full rounded-full overflow-hidden flex" style="background: var(--bar-track);">
          <div class="h-full bg-slate-800 dark:bg-slate-200 transition-all" style="width:${s.onPct.toFixed(1)}%"></div>
          <div class="h-full bg-blue-600/70 dark:bg-blue-400/70 transition-all" style="width:${s.offPct.toFixed(1)}%"></div>
        </div>
        <div class="flex items-center justify-between text-[11px] text-muted mono">
          <span class="flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full bg-slate-800 dark:bg-slate-200"></span>场内 ${s.onPct.toFixed(1)}%</span>
          <span class="flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full bg-blue-600/70 dark:bg-blue-400/70"></span>场外 ${s.offPct.toFixed(1)}%</span>
        </div>
      </div>
    </div>

    <!-- Card 2: 今日盈亏 -->
    <div class="portfolio-summary-card card rounded-xl p-4 flex flex-col justify-between">
      <div class="flex items-center justify-between text-xs text-muted">
        <span>${basisLabel}</span>
        <span class="mono text-[11px] px-1.5 py-0.5 rounded font-medium ${signBgClass(s.dailyPct)}">${fmtPct(s.dailyPct)}</span>
      </div>
      <div class="mono text-2xl font-semibold tracking-tight mt-2 ${signClass(s.dailyPnl)}">${fmtMoney(s.dailyPnl, true)}</div>
      <div class="mt-3 text-[11px] text-faint flex items-center justify-between">
        <span>可比较 ${s.comparable}/${s.holdings}${s.partialComparable ? ` · 部分 ${s.partialComparable}` : ''}</span>
        <span class="mono">${escapeHtml(summaryPeriodLabel(s))}</span>
      </div>
      ${s.periods.length > 1 ? s.periods.map(period => `
        <div class="mt-1 text-[11px] text-faint flex items-center justify-between">
          <span>${escapeHtml(periodLabel(period.startDate, period.endDate))} · ${period.count} 项</span>
          <span class="mono ${signClass(period.pnl)}">${fmtMoney(period.pnl, true)}</span>
        </div>`).join('') : ''}
    </div>

    <!-- 持仓浮盈 -->
    <div class="portfolio-summary-card card rounded-xl p-4 flex flex-col justify-between">
      <div class="flex items-center justify-between text-xs text-muted">
        <span>${s.covered < s.holdings ? '已估值持仓浮盈' : '持仓浮盈'}</span>
        <span class="mono text-[11px] px-1.5 py-0.5 rounded font-medium ${signBgClass(s.totalPct)}">${fmtPct(s.totalPct)}</span>
      </div>
      <div class="mono text-2xl font-semibold tracking-tight mt-2 ${signClass(s.totalPnl)}">${fmtMoney(s.totalPnl, true)}</div>
      <div class="mt-3 text-[11px] text-muted flex items-center justify-between">
        <span>总持仓成本</span>
        <span class="mono font-medium">${fmtMoney(s.totalCost)}</span>
      </div>
      ${s.covered < s.holdings ? `<div class="text-[11px] text-faint">浮盈计算成本 ${s.covered ? fmtMoney(s.coveredCost) : '—'}</div>` : ''}
    </div>

    <!-- Card 4: 本月定投进度 (Interactive DCA Pulse Card) -->
    <div onclick="openDcaDrawer()" class="card rounded-xl p-4 flex flex-col justify-between cursor-pointer hover:border-[var(--accent)] transition-colors group">
      <div class="flex items-center justify-between text-xs text-muted">
        <span class="flex items-center gap-1.5 font-medium text-main">
          <span>本月定投进度</span>
        </span>
        <span class="mono text-[11px] text-accent group-hover:underline">管理 →</span>
      </div>
      <div class="mt-2 flex items-baseline justify-between gap-2">
        <div class="mono text-lg font-semibold">${fmtMoneyInt(state.dcaExecutedMonth)} <span class="text-xs font-normal text-faint">/ ${fmtMoneyInt(monthlyTarget)}</span></div>
        <span class="mono text-xs font-medium text-muted">${monthlyTarget ? dcaPct + '%' : '—'}</span>
      </div>
      <div class="mt-2.5 space-y-1.5">
        <div class="h-1.5 w-full rounded-full overflow-hidden" style="background: var(--bar-track);">
          <div class="h-full rounded-full transition-all" style="width:${dcaPct}%; background: var(--accent);"></div>
        </div>
        <div class="text-[11px] text-muted truncate">
          ${nextPlan && nextHolding
            ? `下次：<span class="mono">${escapeHtml(nextPlan.nextDate || nextPlan.dayLabel || '—')}</span> · ${escapeHtml(nextHolding.name)}`
            : '暂无待执行定投计划'}
        </div>
      </div>
    </div>
  `;
}

// ------------------------------------------------------------------------
// 6. UNIFIED HOLDINGS TABLE (Merge Underlying + Inline Calibration)
// ------------------------------------------------------------------------
function holdingView() {
  return state.specialView || (state.mergeUnderlying ? 'underlying' : 'product');
}

function holdingGroup(h, contributions) {
  if (holdingView() === 'account') {
    return { key: 'account:' + (h.account || ''), name: h.account || '未指定账户' };
  }
  if (holdingView() === 'contribution') {
    return contributions.get(h.id) || { key: 'unranked', name: '未纳入排名', order: Infinity };
  }
  return { key: holdingGroupKey(h), name: holdingGroupName(h) };
}

function renderHoldingsTable(summary, liveRefresh = false) {
  const view = holdingView();
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.holdings.filter(h => {
    if (h.shares <= 0 && !state.inlineCalibrate) return false;
    if (state.filterChannel === '场内' && h.channel !== '场内') return false;
    if (state.filterChannel === '场外' && h.channel !== '场外') return false;
    if (state.filterChannel === 'dca' && !getDcaForHolding(h.id)) return false;
    if (q && ![h.name, h.code, h.underlying, h.account, state.valuations[h.id]?.underlying].some(value => String(value || '').toLowerCase().includes(q))) return false;
    return true;
  });

  document.getElementById('holdings-count-pill').textContent = `${filtered.length} 项`;
  const tbody = document.getElementById('holdings-tbody');

  if (!filtered.length) {
    const message = state.holdings.some(h => h.shares > 0) ? '没有匹配的持仓记录' : '暂无持仓。可记一笔、录入持仓快照或导入账本。';
    tbody.innerHTML = `<tr><td colspan="5" class="py-10 text-center text-muted text-xs">${message}</td></tr>`;
    return;
  }

  if (view === 'product') {
    updateHoldingRows(tbody, filtered.map(h => renderLeafRow(h, summary.totalValue, false)).join(''), liveRefresh);
    return;
  }

  const contributions = view === 'contribution' ? contributionGroups() : null;
  const groups = new Map();
  filtered.forEach(h => {
    const group = holdingGroup(h, contributions);
    if (!groups.has(group.key)) groups.set(group.key, { ...group, items: [] });
    groups.get(group.key).items.push(h);
  });

  let html = '';
  const ordered = [...groups.values()];
  if (contributions) ordered.sort((a, b) => a.order - b.order);
  const hoveredOrder = contributions && liveRefresh && tbody.matches?.(':hover, :focus-within')
    ? new Map(Array.from(tbody.rows, (row, index) => [row.dataset.rowKey, index])) : null;
  ordered.forEach(({ items, key: underlying, name: underlyingName }) => {
    if (items.length === 1 && view === 'underlying') {
      html += renderLeafRow(items[0], summary.totalValue, false);
    } else {
      const ranked = contributions && underlying !== 'unranked';
      // Ranked groups start open. Explicit toggles are remembered on refresh.
      const isExpanded = Boolean(ranked) !== state.expandedGroups.has(underlying);
      if (ranked && !state.privacy) {
        const order = new Map(items.map(h => [h.id, hoveredOrder
          ? hoveredOrder.get('holding:' + h.id) ?? Infinity : -getHoldingMetrics(h).dailyPnl]));
        items.sort((a, b) => order.get(a.id) - order.get(b.id));
      }
      const group = getPortfolioSummary(items);
      if (contributions && !ranked) group.dailyPnl = group.dailyPct = NaN;
      const { totalValue: gVal, totalCost: gCost, totalPnl: gTotalPnl, totalPct: gTotalPct,
        dailyPnl: gDaily, dailyPct: gDailyPct, covered, holdings } = group;
      const dailyCoverage = contributions && !ranked ? '口径或期间不完整'
        : group.periods.length > 1 ? '多个期间' : dailyCoverageLabel(group);
      const gWeight = summary.totalValue > 0 ? (gVal / summary.totalValue) * 100 : NaN;

      html += `
        <tr class="subtle-bg" data-row-key="group:${escapeHtml(underlying)}"${!isExpanded && items.some(h => h.id === activeTerminalHoldingId) ? ' aria-current="true"' : ''}>
          <td class="pl-4 pr-2">
            <div class="holding-identity">
              <button type="button" class="holding-name font-semibold text-main" data-holding-group="${escapeHtml(underlying)}"
                aria-expanded="${isExpanded}" title="${escapeHtml(underlyingName)}"
                onclick="toggleGroupExpand(${eventArg(underlying)}, this)">
                <span aria-hidden="true">${isExpanded ? '▾' : '▸'}</span> ${escapeHtml(underlyingName)}
              </button>
              <span class="text-[11px] text-faint whitespace-nowrap">${items.length} 项</span>
            </div>
          </td>
          <td class="py-3 px-2 text-right">
            <div class="mono font-semibold">${fmtMoney(gVal)}</div>
            <div class="mono text-[11px] text-faint">${fmtPct(gWeight, false)}</div>
            ${covered < holdings ? `<div class="text-[11px] text-faint">估值覆盖 ${covered}/${holdings}</div>` : ''}
          </td>
          <td class="px-2 text-right text-faint">
            <div class="mono">—</div>
            <div class="mono text-[11px]" title="总持仓成本">${fmtMoney(gCost)}</div>
          </td>
          <td class="py-3 px-2 text-right">
            <div class="mono font-medium ${signClass(gDaily)}">${fmtMoney(gDaily, true)}</div>
            <div class="mono text-[11px] ${signClass(gDailyPct)}">${fmtPct(gDailyPct)}</div>
            ${dailyCoverage ? `<div class="text-[11px] text-faint">${escapeHtml(dailyCoverage)}</div>` : ''}
          </td>
          <td class="pl-2 pr-4 text-right">
            <div class="mono font-medium ${signClass(gTotalPnl)}">${fmtMoney(gTotalPnl, true)}</div>
            <div class="mono text-[11px] ${signClass(gTotalPct)}">${fmtPct(gTotalPct)}</div>
            ${covered < holdings ? `<div class="text-[11px] text-faint">浮盈覆盖 ${covered}/${holdings}</div>` : ''}
          </td>
        </tr>
      `;

      if (isExpanded) {
        items.forEach(h => {
          html += renderLeafRow(h, summary.totalValue, true);
        });
      }
    }
  });

  updateHoldingRows(tbody, html, liveRefresh);
}

function updateHoldingRows(tbody, html, liveRefresh) {
  if (!liveRefresh || !tbody.rows.length || !tbody.firstElementChild.dataset.rowKey) {
    tbody.innerHTML = html;
    return;
  }
  const next = tbody.cloneNode();
  next.innerHTML = html;
  const existing = new Map(Array.from(tbody.rows, row => [row.dataset.rowKey, row]));
  const scroll = tbody.closest('.overflow-x-auto');
  const scrollLeft = scroll.scrollLeft;
  const focused = tbody.contains(document.activeElement) ? document.activeElement : null;
  const action = focused?.getAttribute('onclick');
  let cursor = tbody.firstElementChild;
  for (const replacement of Array.from(next.rows)) {
    const key = replacement.dataset.rowKey;
    const row = existing.get(key);
    if (!row) {
      tbody.insertBefore(replacement, cursor);
      continue;
    }
    existing.delete(key);
    if (cursor !== row) tbody.insertBefore(row, cursor);
    cursor = row.nextElementSibling;
    for (const [index, cell] of Array.from(row.cells).entries()) {
      const updated = replacement.cells[index];
      if (cell.className !== updated.className) cell.className = updated.className;
      if (cell.title !== updated.title) cell.title = updated.title;
      if (cell.innerHTML === updated.innerHTML) continue;
      // Refresh quote details without replacing the holding buttons above them.
      const reference = index === 0 && cell.querySelector('.holding-reference');
      const newReference = reference && updated.querySelector('.holding-reference');
      if (newReference) reference.outerHTML = newReference.outerHTML;
      if (cell.innerHTML !== updated.innerHTML) cell.innerHTML = updated.innerHTML;
    }
  }
  for (const row of existing.values()) row.remove();
  if (focused && document.activeElement !== focused) {
    const control = focused.isConnected ? focused : Array.from(tbody.querySelectorAll('button[onclick]'))
      .find(button => button.getAttribute('onclick') === action);
    control?.focus({ preventScroll: true });
  }
  scroll.scrollLeft = scrollLeft;
}

function holdingGroupName(h) {
  const key=holdingGroupKey(h);
  if (key==='纳斯达克100' || key==='标普500') return key;
  return state.valuations[h.id]?.underlying || h.underlying || h.name || h.code;
}

function holdingGroupKey(h) {
  const r=state.valuations[h.id];
  const index=typeof portfolioExposure!=='undefined' && portfolioExposure.indexOfHolding?.({...h,underlying:r?.underlying||h.underlying});
  if (index==='QQQ') return '纳斯达克100';
  if (index==='SPY') return '标普500';
  return r?.underlying || r?.underlyingId || h.underlyingId || h.underlying || h.id;
}

function renderLeafRow(h, totalValue, isChild) {
  const m = getHoldingMetrics(h);
  const showReference = DISCLOSED_ESTIMATE_CODES.has(h.code) && state.valuationBasis === 'intraday' && !state.demo;
  const usesConfirmedNav = showReference && m.quote?.fallback && m.quote?.method === 'nav' && Number.isFinite(m.price);
  const weight = totalValue > 0 ? (m.value / totalValue) * 100 : NaN;
  const dca = getDcaForHolding(h.id);
  const name = escapeHtml(h.name);
  const nameAction = embed ? (h.channel === '场外' ? '查看净值' : '查看行情') : '查看详情';
  const selectHolding = embed ? `selectPortfolioHolding(${eventArg(h.id)})` : `openHoldingDrawer(${eventArg(h.id)}, 'overview')`;
  const quality = snapshotQuote(m.quote, m.record);
  const valuationInfo = [
    usesConfirmedNav ? `市值按确认净值 ${priceLabel(m.price)}` : `估值 ${priceLabel(m.price)}`,
    quality.info
  ].filter(Boolean).map(escapeHtml).join(' · ');

  const sharesCell = state.inlineCalibrate && !state.privacy
    ? `
      <div class="flex flex-col items-end gap-1">
        <input type="number" step="any" value="${h.shares}" onchange="inlineUpdateHolding(${eventArg(h.id)}, 'shares', this.value)"
          class="field-input mono text-right text-[11px] w-24 px-1.5 py-0.5 rounded" title="修改持有份额" />
        <input type="number" step="0.0001" value="${h.avgCost.toFixed(4)}" onchange="inlineUpdateHolding(${eventArg(h.id)}, 'avgCost', this.value)"
          class="field-input mono text-right text-[11px] w-24 px-1.5 py-0.5 rounded text-muted" title="修改持仓成本价" />
      </div>
    `
    : `
      <div class="mono text-main">${fmtShares(h.shares)}</div>
      <div class="mono text-[11px] text-faint">成本 ${state.privacy ? '••••' : h.avgCost.toFixed(4)}</div>
    `;

  return `
    <tr data-row-key="holding:${escapeHtml(h.id)}" class="row-hover transition-colors${h.id === activeTerminalHoldingId ? ' subtle-bg' : ''}"${h.id === activeTerminalHoldingId ? ' aria-current="true"' : ''}>
      <td class="${isChild ? 'pl-8' : 'pl-4'} pr-2">
        <div class="holding-identity">
          <button type="button" class="holding-name font-medium text-main" title="${name} · ${nameAction}"
            onclick="${selectHolding}">${name}</button>
          <button type="button" class="holding-more" aria-label="${name}的高级编辑" title="高级编辑"
            onclick="openHoldingDrawer(${eventArg(h.id)}, 'advanced')">⋯</button>
        </div>
        <div class="text-[11px] text-faint">
          <span class="mono" title="${escapeHtml(h.channel)}">${escapeHtml(h.code)}${accountSuffix(h)}</span>
          ${dca ? `<button type="button" class="ml-1 hover:underline" onclick="openHoldingDrawer(${eventArg(h.id)}, 'dca')"
            title="${escapeHtml(dca.freq)}${escapeHtml(dca.dayLabel)} · ${fmtMoneyInt(dca.amount)}">定投</button>` : ''}
        </div>
        ${showReference ? renderIntradayReference(m.record?.estimateDetails) : ''}
      </td>
      <td class="px-2 text-right" title="${valuationInfo}">
        <div class="mono font-medium">${fmtMoney(m.value)}</div>
        <div class="mono text-[11px] text-faint">${fmtPct(weight, false)}</div>
      </td>
      <td class="py-3 px-2 text-right">${sharesCell}</td>
      <td class="py-3 px-2 text-right">
        <div class="mono font-medium ${signClass(m.dailyPnl)}">${fmtMoney(m.dailyPnl, true)}</div>
        <div class="mono text-[11px] ${signClass(m.dailyPct)}">${fmtPct(m.dailyPct)}</div>
        ${quality.warning ? `<div class="text-[11px] text-accent" title="${escapeHtml(quality.info)}">${escapeHtml(quality.warning)}</div>` : ''}
      </td>
      <td class="pl-2 pr-4 text-right">
        <div class="mono font-medium ${signClass(m.totalPnl)}">${fmtMoney(m.totalPnl, true)}</div>
        <div class="mono text-[11px] ${signClass(m.totalPct)}">${fmtPct(m.totalPct)}</div>
      </td>
    </tr>
  `;
}

// ------------------------------------------------------------------------
// 7. RIGHT COLUMN: REBALANCE CARD & UPCOMING DCA FEED
// ------------------------------------------------------------------------
function renderRebalanceCard(summary) {
  const container = document.getElementById('rebalance-container');
  const btn = document.getElementById('btn-edit-targets');
  btn.textContent = state.editingTargets ? '取消' : '调整目标比例';

  const classes = [...new Set([...Object.keys(state.targetWeights), ...state.holdings.map(h => h.assetClass)])];
  btn.disabled = !classes.length;
  if (!classes.length) {
    container.innerHTML = '<p class="text-xs text-muted">录入持仓后可设置目标比例。</p>';
    return;
  }
  const completeAllocation = summary.covered === summary.holdings && summary.holdings > 0;
  const hasTargets = Object.keys(state.targetWeights).length > 0;

  if (state.editingTargets) {
    const sum = Object.values(state.tempTargets).reduce((a, b) => a + Number(b || 0), 0);
    const valid = validTargets(state.tempTargets, sum);
    container.innerHTML = `
      <div class="space-y-2.5">
        ${classes.map(c => `
          <div class="flex items-center justify-between text-xs">
            <span class="text-muted">${escapeHtml(c)}</span>
            <div class="flex items-center gap-1.5">
              <input type="number" min="0" max="100" step="0.01" value="${state.tempTargets[c] ?? 0}"
                oninput="updateTempTarget(${eventArg(c)}, this.value)"
                class="field-input mono w-16 text-right px-2 py-1 rounded text-xs" />
              <span class="mono text-faint">%</span>
            </div>
          </div>
        `).join('')}
        <div class="pt-2.5 border-t border-hair flex items-center justify-between text-xs">
          <span class="text-muted">合计权重</span>
          <span id="target-sum" class="mono font-semibold ${valid ? 'text-emerald-600 dark:text-emerald-400' : 'text-up'}">${sum}% ${valid ? '✓' : '(需等于 100%)'}</span>
        </div>
        <button id="target-save" onclick="saveTargetWeights()" ${valid ? '' : 'disabled'}
          class="w-full py-1.5 rounded-lg text-xs font-medium btn-ink disabled:opacity-40">
          保存目标配置
        </button>
      </div>
    `;
    return;
  }

  container.innerHTML = classes.map(c => {
    const val = summary.byClass[c] || 0;
    const actualPct = summary.totalValue > 0 ? (val / summary.totalValue) * 100 : 0;
    const targetPct = Object.hasOwn(state.targetWeights, c) ? state.targetWeights[c] : 0;
    const drift = actualPct - targetPct;
    const diffRmb = (targetPct / 100) * summary.totalValue - val;
    const needsAction = hasTargets && completeAllocation && Math.abs(drift) > 2.5;
    const maxBar = Math.max(40, targetPct + 12, actualPct + 5);
    const actualW = completeAllocation ? Math.min(100, (actualPct / maxBar) * 100) : 0;
    const targetPos = Math.min(98, (targetPct / maxBar) * 100);

    return `
      <div class="space-y-1.5">
        <div class="flex items-center justify-between text-xs">
          <span class="font-medium">${escapeHtml(c)}</span>
          <div class="mono text-[11px] flex items-center gap-2">
            <span class="text-main font-medium">${completeAllocation ? fmtPct(actualPct, false) : '—'}</span>
            <span class="text-faint">/ 目标 ${hasTargets ? fmtPct(targetPct, false) : '—'}</span>
          </div>
        </div>
        <div class="relative h-2 rounded-full overflow-visible" style="background: var(--bar-track);">
          <div class="h-full rounded-full transition-all" style="width:${actualW}%; background: ${needsAction ? 'var(--accent)' : 'var(--bar-fill)'};"></div>
          <div class="absolute -top-1 h-4 w-0.5 bg-slate-900 dark:bg-white rounded-full" style="left:${targetPos}%" title="目标 ${targetPct}%"></div>
        </div>
        <div class="flex items-center justify-between text-[11px]">
          <span class="mono ${needsAction ? 'text-accent font-medium' : 'text-faint'}">
            偏离 ${hasTargets && completeAllocation ? `${drift >= 0 ? '+' : ''}${drift.toFixed(2)} 个百分点` : '—'}
          </span>
          ${needsAction
            ? `<span class="mono px-1.5 py-0.2 rounded bg-accent-soft font-medium">${diffRmb > 0 ? '建议补仓 ' + fmtMoneyInt(diffRmb) : '建议减仓 ' + fmtMoneyInt(diffRmb)}</span>`
            : `<span class="text-faint">${!hasTargets ? '待设置目标' : completeAllocation ? '均衡区间' : '估值覆盖不足'}</span>`
          }
        </div>
      </div>
    `;
  }).join('');
}

function renderUpcomingDcaFeed() {
  const feed = document.getElementById('upcoming-dca-feed');
  const activePlans = state.dcaPlans
    .filter(p => p.active)
    .sort((a, b) => a.nextDate.localeCompare(b.nextDate));

  if (!activePlans.length) {
    lastDcaFeedMarkup = undefined;
    feed.innerHTML = `<div class="text-xs text-faint py-4 text-center">暂无启用的定投计划</div>`;
    return;
  }

  const markup = activePlans.map(p => {
    const h = state.holdings.find(x => x.id === p.holdingId);
    if (!h) return '';
    return `
      <div class="p-2.5 rounded-lg border border-hair subtle-bg/50 flex items-center justify-between gap-2 ${p.skipped ? 'opacity-55' : ''}">
        <div class="min-w-0">
          <div class="flex items-center gap-1.5">
            <span class="text-xs font-medium truncate ${p.skipped ? 'line-through' : ''}">${escapeHtml(h.name)}</span>
          </div>
          <div class="mono text-[11px] text-faint mt-0.5">${escapeHtml(p.nextDate)} · ${escapeHtml(p.freq)}${escapeHtml(p.dayLabel)}</div>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <span class="mono text-xs font-semibold">${fmtMoneyInt(p.amount)}</span>
          <button onclick="toggleSkipDca(${eventArg(p.id)})" class="text-[11px] px-2 py-1 rounded border border-hair btn-outline">
            ${p.skipped ? '已跳过' : '跳过本期'}
          </button>
        </div>
      </div>
    `;
  }).join('');
  if (lastDcaFeedMarkup !== markup) {
    lastDcaFeedMarkup = markup;
    feed.innerHTML = markup;
  }
}

// ------------------------------------------------------------------------
// 8. DRAWER 1: 持仓详情与快捷配置抽屉 (概览 / 定投设置 / 账本与校准)
// ------------------------------------------------------------------------
function openHoldingDrawer(holdingId, tab = 'overview', planId = null) {
  state.editingDcaId = planId;
  state.selectedHoldingId = holdingId;
  state.holdingDrawerTab = tab;
  openDrawer('holding');
  renderHoldingDrawer();
}

function renderHoldingDrawer(liveRefresh = false) {
  const h = state.holdings.find(x => x.id === state.selectedHoldingId);
  if (!h) return;
  const m = getHoldingMetrics(h);
  const dca = state.dcaPlans.find(p => p.holdingId === h.id && (!state.editingDcaId || p.id === state.editingDcaId));
  const txs = state.transactions.filter(t => t.holdingId === h.id);

  let tabBody = '';

  if (state.holdingDrawerTab === 'overview') {
    if (!state.demo) {
      tabBody = renderValuationDetail(h, m);
    } else if (h.channel === '场内') {
      const meta = h.etfMeta || { premium: '+0.05%', turnover: '12.4亿', spread: '0.001' };
      tabBody = `
        <div class="space-y-4">
          <div class="grid grid-cols-3 gap-2.5">
            <div class="p-3 rounded-lg subtle-bg">
              <div class="text-[11px] text-faint">实时折溢价</div>
              <div class="mono text-sm font-semibold mt-1">${escapeHtml(meta.premium)}</div>
            </div>
            <div class="p-3 rounded-lg subtle-bg">
              <div class="text-[11px] text-faint">日均成交额</div>
              <div class="mono text-sm font-semibold mt-1">${escapeHtml(meta.turnover)}</div>
            </div>
            <div class="p-3 rounded-lg subtle-bg">
              <div class="text-[11px] text-faint">盘口价差</div>
              <div class="mono text-sm font-semibold mt-1">${escapeHtml(meta.spread)}</div>
            </div>
          </div>
          <div class="p-3.5 rounded-lg border border-hair text-xs space-y-2">
            <div class="font-medium">场内 ETF 交易提示</div>
            <p class="text-muted leading-relaxed">该标的在二级市场实时撮合交易，支持 T+0/T+1 盘中波段或再平衡调仓。若溢价率超过 +0.50%，建议优先考虑同底层场外联接基金申购。</p>
          </div>
        </div>
      `;
    } else {
      const meta = h.otcMeta || { holdDays: 14, freeDays: 7, confirmRule: 'T+1 确认份额', feeRate: '0申购费' };
      const pct = Math.min(100, Math.round((meta.holdDays / meta.freeDays) * 100));
      const isFree = meta.holdDays >= meta.freeDays;
      tabBody = `
        <div class="space-y-4">
          <div class="p-3.5 rounded-lg border border-hair space-y-2.5">
            <div class="flex items-center justify-between text-xs">
              <span class="font-medium">免赎回费持有进度</span>
              <span class="mono text-[11px] ${isFree ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-amber-600'}">
                ${isFree ? '已满足免赎回费 ✓' : `还差 ${meta.freeDays - meta.holdDays} 天`}
              </span>
            </div>
            <div class="h-2 rounded-full overflow-hidden" style="background: var(--bar-track);">
              <div class="h-full rounded-full ${isFree ? 'bg-emerald-500' : 'bg-amber-500'}" style="width:${pct}%"></div>
            </div>
            <div class="flex justify-between text-[11px] text-faint mono">
              <span>已持有 ${meta.holdDays} 天</span>
              <span>免赎回门槛 ${meta.freeDays} 天</span>
            </div>
          </div>
          <div class="p-3.5 rounded-lg subtle-bg text-xs space-y-2">
            <div class="flex justify-between"><span class="text-muted">确认规则</span><span class="mono font-medium">${escapeHtml(meta.confirmRule)}</span></div>
            <div class="flex justify-between"><span class="text-muted">费率结构</span><span class="text-main">${escapeHtml(meta.feeRate)}</span></div>
          </div>
        </div>
      `;
    }
  } else if (state.holdingDrawerTab === 'dca') {
    const active = dca ? dca.active : false;
    const freq = dca ? dca.freq : '每周';
    const dayLabel = dca ? dca.dayLabel : '周四';
    const amount = dca ? dca.amount : 500;
    const strategy = dca ? dca.strategy : '普通定额';
    tabBody = `
      <form onsubmit="saveHoldingDca(event, ${eventArg(h.id)})" class="space-y-4 text-xs">
        <div class="flex items-center justify-between p-3 rounded-lg subtle-bg">
          <div>
            <div class="font-medium">启用该标的定投计划</div>
            <div class="text-[11px] text-faint mt-0.5">暂停后保留已发生的记录</div>
          </div>
          <input id="hdca-active" type="checkbox" ${active ? 'checked' : ''} class="w-4 h-4 accent-[var(--accent)]" />
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-muted mb-1">扣款频率</label>
            <select id="hdca-freq" class="field-input w-full rounded-lg px-3 py-2">
              <option value="每周" ${freq === '每周' ? 'selected' : ''}>每周</option>
              <option value="每两周" ${freq === '每两周' ? 'selected' : ''}>每两周</option>
              <option value="每月" ${freq === '每月' ? 'selected' : ''}>每月</option>
            </select>
          </div>
          <div>
            <label class="block text-muted mb-1">扣款日</label>
            <input id="hdca-day" type="text" value="${escapeHtml(dayLabel)}" class="field-input w-full rounded-lg px-3 py-2" placeholder="如 周四 / 1日" />
          </div>
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-muted mb-1">单期基准金额 (CNY)</label>
            <input id="hdca-amount" type="number" min="0.01" step="any" required value="${amount}" class="field-input mono w-full rounded-lg px-3 py-2" />
          </div>
          <div>
            <label class="block text-muted mb-1">智能调额策略</label>
            <select id="hdca-strategy" class="field-input w-full rounded-lg px-3 py-2">
              <option value="普通定额" ${strategy === '普通定额' ? 'selected' : ''}>普通定额</option>
              <option value="低估加码 +30%" ${strategy === '低估加码 +30%' ? 'selected' : ''}>低估加码 +30%</option>
              <option value="均线偏离调额" ${strategy === '均线偏离调额' ? 'selected' : ''}>均线偏离调额</option>
            </select>
          </div>
        </div>
        ${state.demo ? '' : `${bookingFields('hdca', dca)}<label class="block text-muted">计划起始日期和时间（北京）
          <input id="hdca-next" type="datetime-local" required class="field-input w-full rounded-lg px-3 py-2" value="${escapeHtml(dca?.anchorDate && dca?.planTime ? dca.anchorDate + 'T' + dca.planTime : (dca?.nextDate || '').replace(' ', 'T'))}">
        </label>`}
        <button type="submit" class="w-full py-2 rounded-lg font-medium btn-ink">保存定投设置</button>
      </form>
    `;
  } else if (state.holdingDrawerTab === 'advanced') {
    const classes = [...new Set([...Object.keys(DEFAULT_TARGETS), ...Object.keys(state.targetWeights), ...state.holdings.map(item => item.assetClass)])];
    tabBody = `
      <form onsubmit="editHolding(event, ${eventArg(h.id)}, ${state.revision})" class="space-y-3 text-xs">
        <label class="block text-muted">资产类型
          <input name="assetClass" required list="holding-asset-classes" value="${escapeHtml(h.assetClass)}"
            class="field-input w-full rounded-lg px-3 py-2 mt-1" />
        </label>
        <datalist id="holding-asset-classes">
          ${classes.map(value => `<option value="${escapeHtml(value)}"></option>`).join('')}
        </datalist>
        <label class="block text-muted">成本价
          <input name="avgCost" type="number" min="0" step="any" inputmode="decimal"
            ${state.privacy ? '' : `required value="${h.avgCost}"`}
            class="field-input mono w-full rounded-lg px-3 py-2 mt-1" />
        </label>
        <button type="submit" class="w-full py-2 rounded-lg font-medium btn-ink">保存</button>
      </form>
    `;
  } else {
    tabBody = `
      <div class="space-y-5 text-xs">
        <!-- Quick Transaction for this holding -->
        <form onsubmit="quickAddHoldingTx(event, ${eventArg(h.id)})" class="p-3.5 rounded-lg border border-hair space-y-3">
          <div class="font-semibold">快捷记一笔 (${escapeHtml(h.name)})</div>
          <div class="grid grid-cols-3 gap-2">
            <select id="qtx-action" class="field-input rounded-lg px-2 py-1.5">
              <option value="买入">买入</option>
              <option value="卖出">卖出</option>
              <option value="分红再投">分红再投</option>
            </select>
            <input id="qtx-shares" type="number" step="any" required placeholder="份额" class="field-input mono rounded-lg px-2 py-1.5" />
            <input id="qtx-price" type="number" step="0.0001" required value="${priceLabel(m.price, true)}" placeholder="成交价" class="field-input mono rounded-lg px-2 py-1.5" />
          </div>
          <button type="submit" class="w-full py-1.5 rounded-lg font-medium btn-ink">确认入账并重算成本</button>
        </form>

        <!-- Direct Calibration -->
        <form onsubmit="calibrateSingleHolding(event, ${eventArg(h.id)})" class="p-3.5 rounded-lg subtle-bg space-y-3">
          <div class="font-semibold">直接盘点校准 (覆盖快照)</div>
          <div class="grid grid-cols-2 gap-2.5">
            <div>
              <label class="block text-faint mb-1">最新持有份额</label>
              <input id="cal-shares" type="number" step="any" value="${h.shares}" class="field-input mono w-full rounded-lg px-2.5 py-1.5" />
            </div>
            <div>
              <label class="block text-faint mb-1">最新持仓成本价</label>
              <input id="cal-cost" type="number" step="0.0001" value="${h.avgCost.toFixed(4)}" class="field-input mono w-full rounded-lg px-2.5 py-1.5" />
            </div>
          </div>
          <button type="submit" class="w-full py-1.5 rounded-lg font-medium btn-outline">应用校准快照</button>
        </form>

        <!-- Recent History -->
        <div>
          <div class="font-semibold mb-2">近期流水 (${txs.length})</div>
          <div class="space-y-1.5">
            ${txs.length ? txs.map(t => `
              <div class="flex items-center justify-between p-2 rounded border border-hair">
                <div>
                  <span class="font-medium">${escapeHtml(t.action)}</span>
                  <span class="mono text-faint ml-2">${escapeHtml(t.date)}</span>
                </div>
                <div class="mono text-right">
                  <span>${fmtShares(t.shares)} 份</span>
                  <span class="text-faint ml-1">@${state.privacy ? '••••' : priceLabel(t.price)}</span>
                </div>
              </div>
            `).join('') : '<div class="text-faint py-2">暂无该标的交易记录</div>'}
          </div>
        </div>
      </div>
    `;
  }

  const drawer = document.getElementById('drawer-holding-content');
  if (liveRefresh && state.holdingDrawerTab === 'overview' && drawer.children.length) {
    const quote = drawer.querySelector('[data-holding-drawer-quote]');
    quote.innerHTML = `<span class="mono font-medium">${priceLabel(m.price)}</span>
      <span class="mono ${signClass(m.dailyPct)}">${fmtPct(m.dailyPct)}</span>`;
    const content = drawer.lastElementChild;
    const top = content.scrollTop;
    content.innerHTML = tabBody;
    content.scrollTop = top;
    return;
  }
  drawer.innerHTML = `
    <div class="p-4 border-b border-hair flex items-start justify-between gap-3">
      <div>
        <div class="flex items-center gap-2">
          <h3 class="text-base font-semibold">${escapeHtml(h.name)}</h3>
            <span class="mono text-xs text-faint">${escapeHtml(h.code)}${accountSuffix(h)}</span>
        </div>
        <div class="flex items-center gap-2 mt-1 text-xs">
          <span class="px-1.5 py-0.2 rounded subtle-bg text-muted">${escapeHtml(h.channel)}</span>
          <span class="text-faint">${escapeHtml(h.assetClass)}</span>
          <span data-holding-drawer-quote>
            <span class="mono font-medium">${priceLabel(m.price)}</span>
            <span class="mono ${signClass(m.dailyPct)}">${fmtPct(m.dailyPct)}</span>
          </span>
        </div>
      </div>
      <button onclick="closeAllDrawers()" class="btn-outline p-1.5 rounded-lg text-xs">✕</button>
    </div>

    <div class="px-4 pt-3">
      <div class="seg-wrap rounded-lg p-0.5 grid grid-cols-4 text-xs">
        <button onclick="switchHoldingTab('overview')" class="py-1.5 rounded-md font-medium ${state.holdingDrawerTab === 'overview' ? 'seg-active' : 'text-muted'}">概览</button>
        <button onclick="switchHoldingTab('dca')" class="py-1.5 rounded-md font-medium ${state.holdingDrawerTab === 'dca' ? 'seg-active' : 'text-muted'}">定投设置</button>
        <button onclick="switchHoldingTab('ledger')" class="py-1.5 rounded-md font-medium ${state.holdingDrawerTab === 'ledger' ? 'seg-active' : 'text-muted'}">账本与校准</button>
        <button onclick="switchHoldingTab('advanced')" class="py-1.5 rounded-md font-medium ${state.holdingDrawerTab === 'advanced' ? 'seg-active' : 'text-muted'}">高级编辑</button>
      </div>
    </div>

    <div class="p-4 flex-1 overflow-y-auto">${tabBody}</div>
  `;
}

// ------------------------------------------------------------------------
// 9. DRAWER 2: 定投计划抽屉
// ------------------------------------------------------------------------
function openDcaDrawer() {
  openDrawer('dca');
  renderDcaDrawer();
}

function renderDcaDrawer() {
  const monthlyTotal = getMonthlyDcaCommitment();
  const activeCount = state.dcaPlans.filter(p => p.active).length;

  // Inflow breakdown by asset class
  const byClass = Object.create(null);
  state.dcaPlans.filter(p => p.active).forEach(p => {
    const h = state.holdings.find(x => x.id === p.holdingId);
    if (!h) return;
    const mult = p.freq === '每周' ? 4 : (p.freq === '每两周' || p.dayLabel.includes('/') ? 2 : 1);
    byClass[h.assetClass] = (byClass[h.assetClass] || 0) + p.amount * mult;
  });
  const colors = ['#1D4ED8', '#059669', '#D97706', '#7C3AED', '#4B5563'];

  document.getElementById('drawer-dca-content').innerHTML = `
    <div class="p-4 border-b border-hair flex items-center justify-between">
      <div>
        <h3 class="text-base font-semibold">定投计划</h3>
        <p class="text-xs text-faint mt-0.5">场内仅提醒，场外可开启本地模拟记账</p>
      </div>
      <button onclick="closeAllDrawers()" class="btn-outline p-1.5 rounded-lg text-xs">✕</button>
    </div>

    <div class="p-4 flex-1 overflow-y-auto space-y-4">
      <!-- Summary Header -->
      <div class="p-3.5 rounded-xl subtle-bg space-y-2.5">
        <div class="flex items-baseline justify-between">
          <span class="text-xs text-muted">预估月度定投总额</span>
          <span class="mono text-lg font-semibold">${fmtMoneyInt(monthlyTotal)} <span class="text-xs font-normal text-faint">/ 月 · ${activeCount} 个运行中</span></span>
        </div>
        <div class="h-2 w-full rounded-full overflow-hidden flex" style="background: var(--bar-track);">
          ${Object.entries(byClass).map(([cls, amt], i) => `
            <div style="width:${monthlyTotal > 0 ? (amt / monthlyTotal) * 100 : 0}%; background:${colors[i % colors.length]}" title="${escapeHtml(cls)}: ${fmtMoneyInt(amt)}"></div>
          `).join('')}
        </div>
        <div class="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
          ${Object.entries(byClass).map(([cls, amt], i) => `
            <span class="flex items-center gap-1">
              <span class="w-2 h-2 rounded-full" style="background:${colors[i % colors.length]}"></span>
              ${escapeHtml(cls)} <span class="mono">${monthlyTotal > 0 ? Math.round((amt / monthlyTotal) * 100) : 0}%</span>
            </span>
          `).join('')}
        </div>
      </div>

      <!-- New DCA Collapsible Trigger -->
      <div class="flex items-center justify-between">
        <span class="text-xs font-semibold">全部计划 (${state.dcaPlans.length})</span>
        <button onclick="toggleNewDcaForm()" class="btn-ink px-2.5 py-1 rounded-lg text-xs font-medium">
          ${state.showNewDcaForm ? '收起表单' : '+ 新建定投计划'}
        </button>
      </div>

      ${state.showNewDcaForm ? `
        <form onsubmit="createDcaPlan(event)" class="p-3.5 rounded-xl border border-hair space-y-3 text-xs">
          <div>
            <label class="block text-muted mb-1">选择持仓标的</label>
            <select id="ndca-holding" class="field-input w-full rounded-lg px-2.5 py-2">
              ${state.holdings.map(h => `<option value="${escapeHtml(h.id)}">${escapeHtml(h.name)} (${escapeHtml(h.code)} · ${escapeHtml(h.channel)}${accountSuffix(h)})</option>`).join('')}
            </select>
          </div>
          <div class="grid grid-cols-3 gap-2">
            <div>
              <label class="block text-muted mb-1">频率</label>
              <select id="ndca-freq" class="field-input w-full rounded-lg px-2 py-1.5">
                <option value="每周">每周</option>
                <option value="每两周">每两周</option>
                <option value="每月">每月</option>
              </select>
            </div>
            <div>
              <label class="block text-muted mb-1">扣款日</label>
              <input id="ndca-day" type="text" value="周三" required class="field-input w-full rounded-lg px-2 py-1.5" />
            </div>
            <div>
              <label class="block text-muted mb-1">金额 (CNY)</label>
              <input id="ndca-amount" type="number" min="0.01" step="any" value="500" required class="field-input mono w-full rounded-lg px-2 py-1.5" />
            </div>
          </div>
          <div>
            <label class="block text-muted mb-1">策略模式</label>
            <select id="ndca-strategy" class="field-input w-full rounded-lg px-2.5 py-1.5">
              <option value="普通定额">普通定额</option>
              <option value="低估加码 +30%">低估加码 +30%</option>
            </select>
          </div>
          ${state.demo ? '' : `${bookingFields('ndca', null)}<label class="block text-muted">计划起始日期和时间（北京）
            <input id="ndca-next" type="datetime-local" required class="field-input w-full rounded-lg px-3 py-2">
          </label>`}
          <button type="submit" class="w-full py-2 rounded-lg font-medium btn-ink">创建并启用</button>
        </form>
      ` : ''}

      ${subscriptionLog()}
      <!-- Plans List -->
      <div class="space-y-2.5">
        ${state.dcaPlans.map(p => {
          const h = state.holdings.find(x => x.id === p.holdingId);
          if (!h) return '';
          return `
            <div class="p-3.5 rounded-xl border border-hair space-y-2.5 ${p.active ? '' : 'opacity-60'}">
              <div class="flex items-start justify-between gap-2">
                <div>
                  <div class="flex items-center gap-1.5">
                    <span class="text-xs font-semibold">${escapeHtml(h.name)}</span>
                    <span class="mono text-[11px] text-faint">${escapeHtml(h.code)}</span>
                  </div>
                  <div class="flex items-center gap-2 mt-1 text-[11px] text-muted">
                    <span class="mono font-medium text-main">${escapeHtml(p.freq)}${escapeHtml(p.dayLabel)} · ${fmtMoneyInt(p.amount)}</span>
                    <span class="px-1.5 py-0.2 rounded bg-accent-soft text-[10px]">${escapeHtml(p.strategy)}</span>
                  </div>
                </div>
                <button type="button" onclick="toggleDcaActive(${eventArg(p.id)})" data-on="${p.active}" class="switch-track relative inline-flex h-4 w-8 rounded-full p-0.5 shrink-0">
                  <span class="switch-thumb inline-block h-3 w-3 rounded-full"></span>
                </button>
              </div>
              <div class="flex items-center justify-between pt-2 border-t border-hair text-[11px]">
                <span class="mono text-faint">${p.autoBook ? "自动模拟" : "仅提醒"} · ${escapeHtml(p.nextDate)}</span>
                <div class="flex items-center gap-2">
                  <button onclick="openHoldingDrawer(${eventArg(h.id)}, 'dca', ${eventArg(p.id)})" class="text-accent hover:underline">编辑</button>
                  ${p.active ? `<button onclick="toggleSkipDca(${eventArg(p.id)})">${p.skipped ? '恢复本期' : '跳过本期'}</button>` : ''}
                  <button onclick="deleteDcaPlan(${eventArg(p.id)})" class="text-faint hover:text-up">删除</button>
                </div>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

// ------------------------------------------------------------------------
// 10. DRAWER 3: 记一笔与账本校准抽屉
// ------------------------------------------------------------------------
function openLedgerDrawer(tab = 'tx') {
  state.ledgerDrawerTab = tab;
  openDrawer('ledger');
  renderLedgerDrawer();
}

function renderLedgerDrawer() {
  let body = '';
  if (state.ledgerDrawerTab === 'tx') {
    body = `
      <form onsubmit="submitLedgerTx(event)" class="space-y-4 text-xs">
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-muted mb-1">交易类型</label>
            <select id="ltx-action" onchange="updateLedgerAction(this.value)" class="field-input w-full rounded-lg px-3 py-2">
              <option value="买入">买入 / 申购</option>
              <option value="卖出">卖出 / 赎回</option>
              <option value="分红再投">分红再投</option>
              ${state.demo ? '<option value="现金分红">现金分红</option>' : '<option value="snapshot">持仓快照</option>'}
            </select>
          </div>
          <div>
            <label id="ltx-date-label" class="block text-muted mb-1">交易日期</label>
            <input id="ltx-date" type="date" value="${today()}" required class="field-input mono w-full rounded-lg px-3 py-2" />
          </div>
        </div>

        <div>
          <div class="flex items-center justify-between mb-1">
            <label class="text-muted">标的</label>
            <button type="button" onclick="toggleLedgerNewAsset()" ${state.holdings.length ? '' : 'hidden'} class="text-accent hover:underline">
              ${state.ledgerAddNewAsset ? '选择已有标的' : '+ 新增标的'}
            </button>
          </div>
          ${!state.ledgerAddNewAsset ? `
            <select id="ltx-holding" onchange="updateLedgerAction(document.getElementById('ltx-action').value)" class="field-input w-full rounded-lg px-3 py-2">
              ${state.holdings.map(h => `<option value="${escapeHtml(h.id)}">${escapeHtml(h.name)} (${escapeHtml(h.code)} · ${escapeHtml(h.channel)}${accountSuffix(h)})</option>`).join('')}
            </select>
          ` : `
            <div class="p-3 rounded-lg subtle-bg space-y-2.5">
              <div class="grid grid-cols-2 gap-2">
                <input id="new-code" type="text" required placeholder="6位代码 (如 510300)" class="field-input mono rounded-lg px-2.5 py-1.5" />
                <input id="new-name" type="text" required placeholder="标的名称 (如 沪深300ETF)" class="field-input rounded-lg px-2.5 py-1.5" />
              </div>
              <div class="grid grid-cols-3 gap-2">
                <select id="new-channel" onchange="updateLedgerAction(document.getElementById('ltx-action').value); document.getElementById('new-free-days')?.toggleAttribute('hidden', this.value !== '场外')" class="field-input rounded-lg px-2 py-1.5">
                  <option value="场内">场内 ETF</option>
                  <option value="场外">场外基金</option>
                </select>
                <input id="new-underlying" type="text" placeholder="底层资产名" class="field-input rounded-lg px-2 py-1.5" />
                <input id="new-class" type="text" required list="asset-class-options" placeholder="资产类别" class="field-input rounded-lg px-2 py-1.5">
                <datalist id="asset-class-options">
                  ${[...new Set([...Object.keys(DEFAULT_TARGETS), ...Object.keys(state.targetWeights), ...state.holdings.map(h => h.assetClass)])].map(c => `<option value="${escapeHtml(c)}">`).join('')}
                </datalist>
              </div>
              ${state.demo ? '' : `<div class="grid grid-cols-2 gap-2">
                <input id="new-account" type="text" placeholder="账户别名（选填）" class="field-input w-full rounded-lg px-2 py-1.5">
                <input id="new-free-days" type="number" min="0" step="1" placeholder="免赎回门槛天数（选填）" class="field-input w-full rounded-lg px-2 py-1.5" hidden>
              </div>`}
            </div>
          `}
        </div>

        <div id="amount-box" hidden>
          <div class="grid grid-cols-2 gap-3">
            <label>含费申购金额（元）<input id="ltx-amount" type="number" min="0.01" step="0.01" class="field-input w-full rounded-lg px-3 py-2"></label>
            <label>申购费率 %<input id="ltx-rate" type="number" min="0" step="any" value="0" class="field-input w-full rounded-lg px-3 py-2"></label>
          </div>
          <p class="text-muted mt-2">按实际申购日填写。等待该份额净值期间不计入持仓，仅本地记账。</p>
        </div>
        <div id="trade-box" class="grid grid-cols-3 gap-2.5">
          <div>
            <label class="block text-muted mb-1">份额</label>
            <input id="ltx-shares" type="number" step="any" required placeholder="1000" class="field-input mono w-full rounded-lg px-2.5 py-2" />
          </div>
          <div>
            <label id="ltx-price-label" class="block text-muted mb-1">成交价 / 净值</label>
            <input id="ltx-price" type="number" step="0.0001" required placeholder="1.0000" class="field-input mono w-full rounded-lg px-2.5 py-2" />
          </div>
          <div>
            <label class="block text-muted mb-1">手续费 (CNY)</label>
            <input id="ltx-fee" type="number" step="0.01" value="0" class="field-input mono w-full rounded-lg px-2.5 py-2" />
          </div>
        </div>

        <div>
          <label class="block text-muted mb-1">备注 (可选)</label>
          <input id="ltx-note" type="text" placeholder="如：盘中补仓 / 调仓止盈" class="field-input w-full rounded-lg px-3 py-2" />
        </div>

        ${state.demo ? '' : `<div class="space-y-2">
          <label id="ltx-dca-label" class="block text-muted" hidden>交易归属
            <select id="ltx-dca" class="field-input w-full rounded-lg px-2 py-1.5">
            </select>
          </label>
          <label id="ltx-fee-free-label" class="text-muted" hidden><input type="checkbox" id="ltx-fee-free"> 份额已满足免赎回要求</label>
          <label id="ltx-lot-date-label" class="block text-muted" hidden>实际购入日期（选填）
            <input id="ltx-lot-date" type="date" class="field-input w-full rounded-lg px-2 py-1.5">
          </label>
        </div>`}
        <button id="ltx-submit" type="submit" class="w-full py-2.5 rounded-lg font-medium btn-ink">确认入账并更新持仓</button>
      </form>
    `;
  } else {
    const filteredTxs = state.transactions.filter(t => state.ledgerLogFilter === 'all' || t.action === state.ledgerLogFilter);
    body = `
      <div class="space-y-4 text-xs">
        <div class="p-3 rounded-lg bg-accent-soft leading-relaxed">
          <strong>盘点校准提示：</strong>若长期未逐笔记账，可直接在主表右上角开启「快速校准」行内修改份额与成本，或在持仓详情抽屉中覆盖最新快照。
        </div>

        <div class="flex items-center justify-between">
          <div class="flex items-center gap-1">
            ${['all', '买入', '卖出', '分红再投'].map(f => `
              <button onclick="setLedgerLogFilter('${f}')" class="px-2 py-1 rounded ${state.ledgerLogFilter === f ? 'seg-active font-medium' : 'text-muted'}">
                ${f === 'all' ? '全部' : f}
              </button>
            `).join('')}
          </div>
          <span class="mono text-faint">${filteredTxs.length} 条</span>
        </div>

        <div class="space-y-2">
          ${filteredTxs.map(t => {
            const h = state.holdings.find(x => x.id === t.holdingId);
            return `
              <div class="p-3 rounded-lg border border-hair flex items-center justify-between gap-2">
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5">
                    <span class="px-1.5 py-0.2 rounded subtle-bg font-medium text-[10px]">${escapeHtml(t.action)}</span>
                    <span class="font-medium truncate">${h ? escapeHtml(h.name) : '已删除标的'}</span>
                  </div>
                  <div class="mono text-[11px] text-faint mt-1">${escapeHtml(t.date)} · ${fmtShares(t.shares)} 份 @ ${state.privacy ? '••••' : priceLabel(t.price)}</div>
                  ${Number.isFinite(t.realizedPnl) ? `<div class="mono text-[11px] ${signClass(t.realizedPnl)}">已实现 ${fmtMoney(t.realizedPnl, true)}</div>` : ''}
                </div>
                <div class="flex items-center gap-3 shrink-0">
                  <div class="mono text-right font-medium">${fmtMoney(t.amount)}</div>
                  ${state.subscriptions?.some(o => o.id === t.id) ? '' : `<button onclick="deleteTransaction(${eventArg(t.id)})" class="text-faint hover:text-up text-[11px]">删除</button>`}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  document.getElementById('drawer-ledger-content').innerHTML = `
    <div class="p-4 border-b border-hair flex items-center justify-between">
      <div>
        <h3 class="text-base font-semibold">记一笔</h3>
        <p class="text-xs text-faint mt-0.5">场内按成交记账，场外按申购金额等待净值</p>
      </div>
      <button onclick="closeAllDrawers()" class="btn-outline p-1.5 rounded-lg text-xs">✕</button>
    </div>

    <div class="px-4 pt-3">
      <div class="seg-wrap rounded-lg p-0.5 grid grid-cols-2 text-xs">
        <button onclick="switchLedgerTab('tx')" class="py-1.5 rounded-md font-medium ${state.ledgerDrawerTab === 'tx' ? 'seg-active' : 'text-muted'}">记一笔 / 新增持仓</button>
        <button onclick="switchLedgerTab('log')" class="py-1.5 rounded-md font-medium ${state.ledgerDrawerTab === 'log' ? 'seg-active' : 'text-muted'}">盘点校准 & 流水</button>
      </div>
    </div>

    <div class="p-4 flex-1 overflow-y-auto">${state.ledgerDrawerTab === 'log' ? subscriptionLog() : ''}${body}</div>

    <div class="p-3.5 border-t border-hair subtle-bg/60 flex items-center justify-between gap-2 text-xs">
      <button onclick="exportLedgerJson()" class="btn-outline px-3 py-1.5 rounded-lg font-medium">导出账本 JSON</button>
      ${state.demo ? `<button onclick="resetDemoData()" class="text-muted hover:text-up px-2 py-1.5">重置示例数据</button>` :
        `<button type="button" onclick="document.getElementById('portfolio-import').click()" class="btn-outline px-3 py-1.5 rounded-lg font-medium">导入账本 JSON</button>`}
    </div>
  `;
  if (state.ledgerDrawerTab === 'tx') updateLedgerAction('买入');
}

// ------------------------------------------------------------------------
// 11. INTERACTION HANDLERS & MUTATIONS
// ------------------------------------------------------------------------
function setValuationBasis(basis) {
  updatePreference('valuationBasis', basis);
}

function toggleTheme() {
  updatePreference('theme', state.theme === 'light' ? 'dark' : 'light');
}

function toggleColorMode() {
  updatePreference('colorMode', state.colorMode === 'cn' ? 'intl' : 'cn');
}

function togglePrivacy() {
  if (embed && !state.ready) return;
  updatePreference('privacy', !state.privacy);
}

function syncHoldingControls(ch, view) {
  state.filterChannel = ch;
  state.specialView = ['account', 'contribution'].includes(view) ? view : null;
  state.mergeUnderlying = view === 'underlying';
  if (embed) embeddedPreferences.mergeUnderlying = state.mergeUnderlying;
  document.getElementById('holding-view').value = view;
  document.querySelectorAll('#filter-pills button').forEach(btn => {
    const active = btn.dataset.f === ch;
    btn.className = `px-2.5 py-1 rounded-md font-medium ${active ? 'seg-active' : 'text-muted hover:text-main'}`;
    btn.setAttribute('aria-pressed', String(active));
  });
}

function setHoldingView(view) {
  syncHoldingControls(state.filterChannel, view);
  renderHoldingsTable(getPortfolioSummary());
  postToTerminal({ type: 'portfolio-view', channel: state.filterChannel, view });
  if (!embed && !state.specialView) updatePreference('mergeUnderlying', state.mergeUnderlying);
}

function setFilterChannel(ch) {
  syncHoldingControls(ch, holdingView());
  renderHoldingsTable(getPortfolioSummary());
  postToTerminal({ type: 'portfolio-view', channel: ch, view: holdingView() });
}

function setSearchQuery(q) {
  state.searchQuery = q;
  renderHoldingsTable(getPortfolioSummary());
}

function toggleGroupExpand(underlying, control) {
  const restoreFocus = control && control === document.activeElement;
  if (state.expandedGroups.has(underlying)) state.expandedGroups.delete(underlying);
  else state.expandedGroups.add(underlying);
  postToTerminal({ type: 'portfolio-group', key: underlying, toggled: state.expandedGroups.has(underlying) });
  renderHoldingsTable(getPortfolioSummary());
  if (restoreFocus) {
    const controls = document.querySelectorAll('[data-holding-group]');
    Array.from(controls).find(button => button.dataset.holdingGroup === underlying)?.focus();
  }
}

function toggleInlineCalibrate() {
  state.inlineCalibrate = !state.inlineCalibrate;
  const btn = document.getElementById('btn-inline-calibrate');
  const lbl = document.getElementById('lbl-inline-calibrate');
  const banner = document.getElementById('calibrate-banner');
  lbl.textContent = state.inlineCalibrate ? '退出校准' : '快速校准';
  btn.classList.toggle('border-[var(--accent)]', state.inlineCalibrate);
  btn.classList.toggle('text-accent', state.inlineCalibrate);
  banner.classList.toggle('hidden', !state.inlineCalibrate);
  renderAll();
}

function inlineUpdateHolding(id, field, val) {
  const num = parseFloat(val);
  if (isNaN(num) || num < 0) return;
  const h = state.holdings.find(x => x.id === id);
  if (!h) return;
  if (!state.demo) {
    persist('calibrations', { holdingId: id, date: today(), [field]: num, ...(field === 'shares' ? { avgCost: h.avgCost } : {}) }, '持仓校准已保存');
    return;
  }
  h[field] = num;
  renderAll();
  showToast(`已校准 ${escapeHtml(h.name)} 的${field === 'shares' ? '持有份额' : '成本价'}`);
}

function toggleEditTargets() {
  state.editingTargets = !state.editingTargets;
  if (state.editingTargets) state.tempTargets = Object.assign(Object.create(null), state.targetWeights);
  renderAll();
}

function validTargets(targets, sum) {
  return Math.abs(sum - 100) < 1e-8 && Object.values(targets).every(weight => weight >= 0 && weight <= 100);
}

function updateTempTarget(cls, val) {
  state.tempTargets[cls] = Number(val || 0);
  const sum = Object.values(state.tempTargets).reduce((a, b) => a + b, 0);
  const valid = validTargets(state.tempTargets, sum);
  const label = document.getElementById('target-sum');
  label.textContent = sum + (valid ? '% ✓' : '%（需等于 100%）');
  label.classList.toggle('text-up', !valid);
  label.classList.toggle('text-emerald-600', valid);
  label.classList.toggle('dark:text-emerald-400', valid);
  document.getElementById('target-save').disabled = !valid;
}

function saveTargetWeights() {
  const sum = Object.values(state.tempTargets).reduce((total, weight) => total + weight, 0);
  if (!validTargets(state.tempTargets, sum)) return;
  if (!state.demo) {
    persist('targets', { targetWeights: state.tempTargets }, '目标配置比例已更新', () => { state.editingTargets = false; });
    return;
  }
  state.targetWeights = { ...state.tempTargets };
  state.editingTargets = false;
  renderAll();
  showToast('目标配置比例已更新');
}

function toggleSkipDca(id) {
  const p = state.dcaPlans.find(x => x.id === id);
  if (!p) return;
  if (!state.demo) {
    persist('dca', { id, skipped: !p.skipped, skipFor: p.nextDate }, p.skipped ? '已恢复本期' : '已跳过本期');
    return;
  }
  p.skipped = !p.skipped;
  renderAll();
  showToast(p.skipped ? '已跳过本期扣款' : '已恢复本期扣款');
}

// Drawer Controls
function openDrawer(type) {
  closeAllDrawers(false);
  state.activeDrawer = type;
  document.getElementById('drawer-backdrop').classList.add('open');
  document.getElementById(`drawer-${type}`).classList.add('open');
}

function closeAllDrawers(clearState = true) {
  document.getElementById('drawer-backdrop').classList.remove('open');
  ['holding', 'dca', 'ledger'].forEach(t => document.getElementById(`drawer-${t}`).classList.remove('open'));
  if (clearState) state.activeDrawer = null;
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && state.activeDrawer) closeAllDrawers();
});

function switchHoldingTab(tab) {
  state.holdingDrawerTab = tab;
  renderHoldingDrawer();
}

function saveHoldingDca(e, holdingId) {
  e.preventDefault();
  const active = document.getElementById('hdca-active').checked;
  const freq = document.getElementById('hdca-freq').value;
  const dayLabel = document.getElementById('hdca-day').value.trim() || (freq === '每月' ? '1日' : '周四');
  const amount = Number(document.getElementById('hdca-amount').value);
  const strategy = document.getElementById('hdca-strategy').value;

  let existing = state.dcaPlans.find(p => p.holdingId === holdingId && (!state.editingDcaId || p.id === state.editingDcaId));
  if (!state.demo) {
    const nextDate = document.getElementById('hdca-next').value;
    persist('dca', { id: existing?.id, holdingId, freq, dayLabel, amount, strategy, active, nextDate, ...bookingValues('hdca') }, '定投计划已保存');
    return;
  }
  if (existing) {
    Object.assign(existing, { active, freq, dayLabel, amount, strategy });
  } else {
    state.dcaPlans.push({
      id: 'dca-' + Date.now(),
      holdingId, freq, dayLabel, amount, strategy, active, skipped: false, nextDate: '2026-12-04 15:00'
    });
  }
  renderAll();
  showToast('定投计划已同步更新');
}

function quickAddHoldingTx(e, holdingId) {
  e.preventDefault();
  const action = document.getElementById('qtx-action').value;
  const shares = parseFloat(document.getElementById('qtx-shares').value);
  const price = parseFloat(document.getElementById('qtx-price').value);
  const payload = { holdingId, action, shares, price, fee: 0, date: today(), note: '快捷记账' };
  if (!state.demo) {
    persist('transactions', payload, '交易已入账并重算成本');
    return;
  }
  applyTransaction(payload);
  renderAll();
  showToast('交易已入账并重算成本');
}

function calibrateSingleHolding(e, holdingId) {
  e.preventDefault();
  const h = state.holdings.find(x => x.id === holdingId);
  if (!h) return;
  if (!state.demo) {
    const shares = Number(document.getElementById('cal-shares').value);
    const avgCost = Number(document.getElementById('cal-cost').value);
    persist('calibrations', { holdingId, date: today(), shares, avgCost }, '持仓校准已保存');
    return;
  }
  h.shares = parseFloat(document.getElementById('cal-shares').value) || 0;
  h.avgCost = parseFloat(document.getElementById('cal-cost').value) || 0;
  renderAll();
  showToast(`已完成 ${escapeHtml(h.name)} 持仓快照校准`);
}

function editHolding(e, holdingId, revision) {
  e.preventDefault();
  const h = state.holdings.find(item => item.id === holdingId);
  if (!h) return;
  const { assetClass, avgCost } = e.currentTarget.elements;
  const category = assetClass.value.trim();
  if (!category) {
    showToast('请填写资产类型');
    return;
  }
  const changes = {};
  if (category !== assetClass.defaultValue) changes.assetClass = category;
  if (avgCost.value !== '' && (avgCost.defaultValue === '' || Number(avgCost.value) !== Number(avgCost.defaultValue))) {
    changes.avgCost = avgCost.value;
  }
  if (!Object.keys(changes).length) return;
  if (!state.demo) {
    return persist('holdings', { holdingId, revision, ...changes }, '持仓已保存');
  }
  if ('avgCost' in changes) changes.avgCost = Number(changes.avgCost);
  Object.assign(h, changes);
  renderAll();
  showToast('持仓已保存');
}

function toggleNewDcaForm() {
  state.showNewDcaForm = !state.showNewDcaForm;
  renderDcaDrawer();
}

function createDcaPlan(e) {
  e.preventDefault();
  const holdingId = document.getElementById('ndca-holding').value;
  const freq = document.getElementById('ndca-freq').value;
  const dayLabel = document.getElementById('ndca-day').value.trim();
  const amount = Number(document.getElementById('ndca-amount').value);
  const strategy = document.getElementById('ndca-strategy').value;

  if (!state.demo) {
    const nextDate = document.getElementById('ndca-next')?.value || '';
    persist('dca', { holdingId, freq, dayLabel, amount, strategy, active: true, nextDate, ...bookingValues('ndca') }, '已创建定投计划', () => { state.showNewDcaForm = false; });
    return;
  }
  state.dcaPlans.push({
    id: 'dca-' + Date.now(),
    holdingId, freq, dayLabel, amount, strategy, active: true, skipped: false, nextDate: '2026-12-05 15:00'
  });
  state.showNewDcaForm = false;
  renderAll();
  showToast('已创建新的定投计划');
}

function toggleDcaActive(id) {
  const p = state.dcaPlans.find(x => x.id === id);
  if (!p) return;
  if (!state.demo) {
    persist('dca', { id, active: !p.active }, p.active ? '定投计划已暂停' : '定投计划已恢复');
    return;
  }
  p.active = !p.active;
  renderAll();
  showToast(p.active ? '定投计划已恢复' : '定投计划已暂停');
}

function deleteDcaPlan(id) {
  if (!state.demo) {
    persist('dca', { id, action: 'delete' }, '定投计划已删除');
    return;
  }
  state.dcaPlans = state.dcaPlans.filter(x => x.id !== id);
  renderAll();
  showToast('定投计划已删除');
}

function switchLedgerTab(tab) {
  state.ledgerDrawerTab = tab;
  renderLedgerDrawer();
}

function toggleLedgerNewAsset() {
  state.ledgerAddNewAsset = !state.ledgerAddNewAsset;
  renderLedgerDrawer();
}

function setLedgerLogFilter(f) {
  state.ledgerLogFilter = f;
  renderLedgerDrawer();
}

function updateLedgerAction(action) {
  if (state.demo) return;
  const snapshot = action === 'snapshot';
  document.getElementById('ltx-date-label').textContent = snapshot ? '快照日期' : '交易日期';
  document.getElementById('ltx-price-label').textContent = snapshot ? '平均成本' : '成交价 / 净值';
  document.getElementById('ltx-submit').textContent = snapshot ? '保存持仓快照' : '确认入账并更新持仓';
  const holdingId = document.getElementById('ltx-holding')?.value;
  const channel = state.ledgerAddNewAsset ? document.getElementById('new-channel')?.value
    : state.holdings.find(h => h.id === holdingId)?.channel;
  const amountMode = action === '买入' && channel === '场外';
  document.getElementById('amount-box').hidden = !amountMode;
  document.getElementById('trade-box').className = amountMode ? 'hidden' : 'grid grid-cols-3 gap-2.5';
  for (const key of ['amount','rate']) {
    document.getElementById('ltx-' + key).required = amountMode;
    document.getElementById('ltx-' + key).disabled = !amountMode;
  }
  for (const key of ['shares','price']) document.getElementById('ltx-' + key).disabled = amountMode;
  if (amountMode) {
    document.getElementById('ltx-date-label').textContent = '实际申购日';
    document.getElementById('ltx-submit').textContent = '记录场外申购';
  }
  const plans = action === '买入' && holdingId ? state.dcaPlans.filter(p => p.holdingId === holdingId) : [];
  const select = document.getElementById('ltx-dca');
  const selected = select.value;
  select.innerHTML = (amountMode ? '<option value="">独立加仓（不抵扣定投）</option>' : '<option value="">普通交易</option>') + plans.map(p =>
    `<option value="${escapeHtml(p.id)}">${escapeHtml(p.freq)}${escapeHtml(p.dayLabel)} · ${fmtMoney(p.amount)}</option>`
  ).join('');
  select.value = plans.some(p => p.id === selected) ? selected : '';
  select.disabled = !amountMode && plans.length === 0;
  document.getElementById('ltx-dca-label').hidden = select.disabled;
  document.getElementById('ltx-fee').disabled = snapshot || amountMode;
  document.getElementById('ltx-shares').min = snapshot ? '0' : '';
  document.getElementById('ltx-price').min = snapshot ? '0' : '';
  document.getElementById('ltx-fee-free-label').hidden = !snapshot;
  document.getElementById('ltx-lot-date-label').hidden = !snapshot;
}

// Strip insignificant zeros without rounding the fee rate through binary floats.
function decimalKey(value) {
  const raw = String(value);
  const match = /^(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(raw);
  if (!match || Math.abs(Number(match[3] || 0)) > 100) return raw;
  const digits = match[1] + (match[2] || '');
  const dot = match[1].length + Number(match[3] || 0);
  const whole = dot <= 0 ? '0' : digits.padEnd(dot, '0').slice(0, dot);
  const fraction = ('0'.repeat(Math.max(0, -dot)) + digits.slice(Math.max(0, dot))).replace(/0+$/, '');
  return (whole.replace(/^0+/, '') || '0') + (fraction ? '.' + fraction : '');
}

async function orderKey(payload) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return 'portfolio.unconfirmed.' + Array.from(digest, n => n.toString(16).padStart(2, '0')).join('');
}

let submittingOrder = false;
async function submitSubscription(payload) {
  if (submittingOrder || pendingWrite) return;
  submittingOrder = true;
  try {
    let key, legacyKey;
    if (payload.independent) {
      const amount = decimalKey(payload.amount);
      const feeRate = decimalKey(payload.feeRate);
      key = await orderKey({...payload, amount, feeRate});
      legacyKey = await orderKey(payload);
      let id = localStorage.getItem(key) || localStorage.getItem(legacyKey);
      // A new port or cleared storage loses local IDs. Check the ledger before
      // issuing a new one and bind the decision to this exact revision.
      const ledger = unwrapSnapshot(await portfolioApi.call(''));
      const holding = ledger.holdings.find(h => payload.asset
        ? h.channel === '场外' && h.code === payload.asset.code && (h.account || '') === (payload.asset.account || '')
        : h.id === payload.holdingId);
      const matches = asArray(ledger.subscriptions).filter(o => o.independent &&
        o.holdingId === holding?.id && o.date === payload.date && decimalKey(o.amount) === amount);
      for (const o of matches) {
        if (id) break;
        if (!o.requestId || decimalKey(o.feeRate) !== feeRate || o.note !== payload.note) continue;
        const oldKey = await orderKey({...payload, amount:o.amount, feeRate:o.feeRate});
        if (localStorage.getItem(oldKey) === o.requestId) {
          legacyKey = oldKey;
          id = o.requestId;
          break;
        }
      }
      const replay = id && matches.some(o => o.requestId === id);
      if (!replay && matches.length) {
        const lines = matches.slice(-4).map(o =>
          `费率 ${o.feeRate}% · ${o.reason} · ${o.id.slice(-6)}`).join('\n');
        if (!confirm(`${holding.account || '默认账户'} · ${holding.code} · ${payload.date} 已有 ${matches.length} 笔 ${amount} 元独立申购。\n${lines}\n确定另记一笔新单？取消可查看已有流水。`)) {
          state.ledgerDrawerTab = 'log';
          await refreshSnapshot();
          renderLedgerDrawer();
          return;
        }
      }
      if (!replay) payload.revision = ledger.revision;
      payload.requestId = id || crypto.randomUUID();
      localStorage.setItem(key, payload.requestId);
    }
    await persist('subscriptions', payload, '已记录申购', () => {
      if (key) {
        localStorage.removeItem(key);
        localStorage.removeItem(legacyKey);
      }
      state.ledgerDrawerTab = 'log';
    });
  } catch (error) {
    showToast(error.message || '无法核对申购，请检查本地存储后重试');
  } finally {
    submittingOrder = false;
  }
}

function submitLedgerTx(e) {
  e.preventDefault();
  const action = document.getElementById('ltx-action').value;
  const date = document.getElementById('ltx-date').value;
  const shares = parseFloat(document.getElementById('ltx-shares').value);
  const price = parseFloat(document.getElementById('ltx-price').value);
  const fee = parseFloat(document.getElementById('ltx-fee').value) || 0;
  const note = document.getElementById('ltx-note').value.trim();

  let holdingId;
  if (!state.demo) {
    const payload = { action, date, shares, price, fee, note };
    if (state.ledgerAddNewAsset) {
      payload.asset = {
        code: document.getElementById('new-code').value.trim(),
        name: document.getElementById('new-name').value.trim(),
        channel: document.getElementById('new-channel').value,
        underlying: document.getElementById('new-underlying').value.trim(),
        assetClass: document.getElementById('new-class').value.trim(),
        account: document.getElementById('new-account').value.trim()
      };
    } else {
      payload.holdingId = document.getElementById('ltx-holding').value;
    }
    if (payload.asset?.channel === '场外') {
      const days = document.getElementById('new-free-days').value;
      if (days !== '') payload.asset.freeDays = Number(days);
    }
    if (action === 'snapshot') {
      const { asset, holdingId } = payload;
      const feeFree = document.getElementById('ltx-fee-free').checked;
      const lotDate = document.getElementById('ltx-lot-date').value || undefined;
      persist('calibrations', { asset, holdingId, date, shares, avgCost: price, feeFree, lotDate }, '持仓快照已保存', closeAllDrawers);
      return;
    }
    const dca = document.getElementById('ltx-dca');
    const dcaPlanId = dca.disabled ? '' : dca.value;
    if (action === '买入' && dcaPlanId) payload.dcaPlanId = dcaPlanId;
    if (!document.getElementById('amount-box').hidden) {
      // Hidden exchange-trade inputs must not change a retry's identity.
      delete payload.shares;
      delete payload.price;
      delete payload.fee;
      payload.independent = !dcaPlanId;
      payload.amount = document.getElementById('ltx-amount').value;
      payload.feeRate = document.getElementById('ltx-rate').value;
      submitSubscription(payload);
      return;
    }
    persist('transactions', payload, '交易已入账，持仓与成本已同步', () => { state.ledgerDrawerTab = 'log'; });
    return;
  }
  if (state.ledgerAddNewAsset) {
    const code = document.getElementById('new-code').value.trim();
    const name = document.getElementById('new-name').value.trim();
    const channel = document.getElementById('new-channel').value;
    const underlying = document.getElementById('new-underlying').value.trim() || name;
    const assetClass = document.getElementById('new-class').value;
    holdingId = 'h-' + code + '-' + Date.now();
    state.holdings.push({
      id: holdingId, code, name, channel, assetClass, underlying,
      freshness: channel === '场内' ? '● 实时' : '◐ 盘中估',
      freshnessType: channel === '场内' ? 'live' : 'est',
      shares: 0, avgCost: price,
      priceIntraday: price, prevClose: price, navConfirmed: price, prevConfirmed: price
    });
    state.ledgerAddNewAsset = false;
  } else {
    holdingId = document.getElementById('ltx-holding').value;
  }

  applyTransaction({ holdingId, action, shares, price, fee, date, note });
  state.ledgerDrawerTab = 'log';
  renderAll();
  showToast('交易已入账，持仓与成本已同步');
}

function applyTransaction({ holdingId, action, shares, price, fee, date, note }) {
  const h = state.holdings.find(x => x.id === holdingId);
  if (!h) return;
  const amount = shares * price;
  if (action === '买入' || action === '分红再投') {
    const newTotalShares = h.shares + shares;
    const newCost = newTotalShares > 0 ? (h.shares * h.avgCost + amount + fee) / newTotalShares : price;
    h.shares = newTotalShares;
    h.avgCost = newCost;
  } else if (action === '卖出') {
    h.shares = Math.max(0, h.shares - shares);
  }
  state.transactions.unshift({
    id: 'tx-' + Date.now(), date, holdingId, action, shares, price, amount, fee, note
  });
}

function deleteTransaction(id) {
  if (!state.demo) {
    if (confirm('删除这条流水并重新计算持仓？')) persist('transactions', { id, action: 'delete' }, '已移除该条流水记录');
    return;
  }
  state.transactions = state.transactions.filter(t => t.id !== id);
  renderAll();
  showToast('已移除该条流水记录');
}

async function exportLedgerJson() {
  try {
    const payload = state.demo ? {
    exportedAt: new Date().toISOString(),
    valuationBasis: state.valuationBasis,
    targetWeights: state.targetWeights,
    holdings: state.holdings,
    dcaPlans: state.dcaPlans,
    transactions: state.transactions
    } : await portfolioApi.call('/export');
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = state.demo ? 'portfolio-cockpit-demo.json' : 'portfolio-cockpit-data.json';
  a.click();
  URL.revokeObjectURL(url);
    showToast('已导出账本 JSON 文件');
  } catch (error) {
    showToast(error.message);
  }
}

async function previewLedgerImport(input) {
  const file = input.files[0];
  input.value = '';
  if (!file || state.demo || !state.ready) return;
  const sequence = modeSequence;
  const request = ++importSequence;
  pendingImport = null;
  const isCurrent = () => sequence === modeSequence && request === importSequence && !state.demo;
  try {
    const data = JSON.parse(await file.text());
    await preferenceWrites;
    if (!isCurrent()) return;
    const result = await portfolioApi.call('/import', { data, confirm: false });
    if (!isCurrent()) return;
    const preview = unwrapSnapshot(result);
    pendingImport = { data, revision: preview.revision ?? result.revision };
    const holdings = asArray(preview.holdings);
    const transactions = asArray(preview.transactions);
    const dcaPlans = asArray(preview.dcaPlans);
    const warnings = asArray(preview.warnings ?? result.warnings);
    document.getElementById('import-summary').textContent = `${holdings.length} 项持仓 · ${transactions.length} 条流水 · ${dcaPlans.length} 个定投计划`;
    document.getElementById('import-warnings').textContent = warnings.join(' · ');
    const dialog = document.getElementById('import-dialog');
    if (!dialog.open) dialog.showModal();
  } catch (error) {
    if (isCurrent()) showToast('导入预览失败 · ' + error.message);
  }
}

function clearClosedImport() {
  if (document.getElementById('import-dialog').open) return;
  ++importSequence;
  pendingImport = null;
}

async function commitLedgerImport() {
  if (!pendingImport || state.demo || !document.getElementById('import-dialog').open) return;
  const button = document.getElementById('commit-import');
  button.disabled = true;
  try {
    await persist('import', { ...pendingImport, confirm: true }, '账本已导入', () => {
      pendingImport = null;
      document.getElementById('import-dialog').close();
      closeAllDrawers();
    });
  } finally {
    button.disabled = false;
  }
}

function resetDemoData() {
  if (!state.demo) return;
  state.holdings = structuredClone(DEFAULT_HOLDINGS);
  state.targetWeights = { ...DEFAULT_TARGETS };
  state.dcaPlans = structuredClone(DEFAULT_DCA_PLANS);
  state.transactions = structuredClone(DEFAULT_TRANSACTIONS);
  renderAll();
  showToast('示例数据已重置');
}

function showToast(msg) {
  const el = document.createElement('div');
  el.className = 'toast-item px-3.5 py-2 rounded-lg text-xs font-medium btn-ink shadow-lg';
  el.setAttribute('role', 'status');
  el.textContent = msg;
  const container = document.getElementById('toast-container');
  container.appendChild(el);
  setTimeout(() => el.remove(), 2400);
}

for (const eventType of ['pointerout', 'focusout']) {
  document.addEventListener(eventType, event => {
    if (!contributionRefreshPending) return;
    const card = event.target.closest('.contribution-card');
    if (card && !card.contains(event.relatedTarget)) {
      queueMicrotask(() => renderContributions(false, true));
    }
  });
}

document.addEventListener('click', event => {
  const tools = document.getElementById('portfolio-tools');
  if (tools.open && (!tools.contains(event.target) || event.target.closest('button'))) tools.open = false;
});
document.addEventListener('keydown', event => {
  const tools = document.getElementById('portfolio-tools');
  if (event.key === 'Escape' && tools.open) {
    tools.open = false;
    tools.querySelector('summary').focus();
  }
});

function canAutoValue() {
  return (embed || !document.hidden) && !state.demo && !pendingWrite
    && !state.inlineCalibrate && !state.editingTargets
    && (!state.activeDrawer || (state.activeDrawer === 'holding' && state.holdingDrawerTab === 'overview'));
}

// Boot
if (embed) {
  document.documentElement.dataset.embed = '1';
  state.privacy = true;
  window.addEventListener('message', event => {
    if (window.parent === window || event.source !== window.parent || event.origin !== parentOrigin) return;
    const data = event.data;
    if (data?.type === 'portfolio-settings') syncEmbeddedPreferences(data);
    if (data?.type === 'portfolio-me') window.mePanel?.show(data.active === true);
    if (data?.type === 'portfolio-view' && ['underlying', 'account', 'product', 'contribution'].includes(data.view)
        && ['all', '场内', '场外', 'dca'].includes(data.channel)) {
      syncHoldingControls(data.channel, data.view);
      renderHoldingsTable(getPortfolioSummary());
    }
    if (data?.type === 'portfolio-group' && typeof data.key === 'string') {
      if (data.toggled) state.expandedGroups.add(data.key);
      else state.expandedGroups.delete(data.key);
      renderHoldingsTable(getPortfolioSummary());
    }
    if (data?.type === 'portfolio-quotes' && state.ready && state.valuationBasis === 'intraday' && canAutoValue()) {
      refreshValuations();
    }
    if (data?.type === 'portfolio-active-holding' && (data.id === null || typeof data.id === 'string')
        && activeTerminalHoldingId !== data.id) {
      activeTerminalHoldingId = data.id;
      if (!state.inlineCalibrate) renderHoldingsTable(getPortfolioSummary());
    }
  });
  syncEmbeddedPreferences({
    theme: embedParams.get('theme') || embeddedPreferences.theme,
    color: embedParams.get('color'),
    privacy: ({ '1': true, '0': false })[embedParams.get('privacy')]
  });
  postToTerminal({ type: 'portfolio-ready' });
}
renderAll();
refreshSnapshot();
// Timer also covers a disconnected board, OTC-only portfolios and standalone mode.
setInterval(() => {
  if (canAutoValue()) refreshValuations();
}, 15_000);

function bookingFields(prefix, plan) {
  return `<div class="p-3 rounded-lg subtle-bg space-y-2">
    <label class="block"><input id="${prefix}-auto" type="checkbox" ${plan?.autoBook ? 'checked' : ''}> 到期自动记账（场外普通定额）</label>
    <label class="block">申购费率 % <input id="${prefix}-rate" type="number" min="0" step="any" required value="${escapeHtml(String(plan?.feeRate || 0))}" class="field-input mono rounded-lg px-2 py-1.5"></label>
    <p class="text-muted">仅本地推定，不下单、不扣款。北京时间 15:00 前执行，变更仅影响未来。</p>
  </div>`;
}

function bookingValues(prefix) {
  return { autoBook: document.getElementById(prefix + '-auto').checked,
    feeRate: document.getElementById(prefix + '-rate').value };
}

function subscriptionLog() {
  if (state.demo || !state.subscriptions?.length) return '';
  return `<section class="space-y-2 text-xs"><strong>场外申购 · 本地模拟</strong>${[...state.subscriptions].reverse().map(o =>
    `<div class="rounded-lg subtle-bg p-3 space-y-1">
      <div class="flex justify-between"><span>${escapeHtml(o.date)} · ${escapeHtml(o.code)} · ${escapeHtml(state.holdings.find(h => h.id === o.holdingId)?.account || '默认账户')} · ${o.status === 'skipped' ? '定投' : o.inferred ? '推定执行' : o.independent ? '独立加仓' : o.dcaPlanId ? '计划关联' : '手工未标归属'}</span>${fmtMoney(Number(o.amount))}</div>
      <div class="flex justify-between text-muted"><span>${({pending:'在途',exception:'异常',posted:'确认',failed:'撤销',skipped:'跳过'})[o.status]} · ${escapeHtml(o.reason)}</span>
      ${['pending','exception'].includes(o.status) ? `<button class="text-accent" onclick="verifyOrder(${eventArg(o.id)})">凭证核实</button>` : ''}
      ${o.retryable && o.status === 'exception' ? `<button onclick="persist('subscriptions',{action:'retry',id:${eventArg(o.id)}},'已请求原日净值')">重查原日</button>` : ''}
      ${['pending','exception','posted'].includes(o.status) ? `<button class="text-up" onclick="failOrder(${eventArg(o.id)})">扣款失败 · 撤销</button>` : ''}</div>
    </div>`).join('')}</section>`;
}

function failOrder(id) {
  if (confirm('撤销该笔模拟申购？本期将不再补记。')) persist('subscriptions', {id, action:'fail'}, '已撤销');
}

function verifyOrder(id) {
  const order = state.subscriptions.find(o => o.id === id);
  if (!order) return;
  const {code, date} = order;
  const price = prompt(`${code} · ${date} · ${fmtMoney(Number(order.amount))}。请核对该笔确已成交且未重复，填写原申购日确认净值（不可用最新净值）。`);
  if (!price) return;
  const receipt = prompt('填写成交凭证说明（仅本地保存）。确认后将按该净值入账。');
  if (receipt?.trim()) persist('subscriptions', {action:'verify', id, code, date, price, receipt}, '已提交凭证核实');
}
