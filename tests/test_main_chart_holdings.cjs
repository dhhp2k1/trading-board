const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const source = (file) => readFileSync(path.join(__dirname, '../static', file), 'utf8');
const app = source('app.js');
function section(start, end) {
  const from = app.indexOf(start);
  const to = app.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from);
  return app.slice(from, to);
}

function createBoard() {
  const events = [];
  const requests = new Map();
  const legend = {};
  const clock = { now: 0 };
  const sandbox = vm.createContext({ events, requests, legend, clock });
  vm.runInContext(`
    const state = { selected: 'sh600519', period: 'week' };
    const Date = { now: () => clock.now };
    const document = { hidden: false };
    let chartData = { bars: [{ time: 'old' }] };
    let MINI = false, fittedBarCount = 100, ovSeries = [{ name: 'compare' }];
    const chart = {
      applyNewData(bars) { events.push(['bars', bars.length]); },
      removeOverlay({ id }) { events.push(id); },
      removeIndicator(pane, name) { events.push(name); },
    };
    const quotes = {};
    const $ = () => legend;
    const TV_INDEX = {};
    ${section('function aShare(', 'function displayCode(')}
    const displayCode = (value) => value;
    const noop = () => {};
    const renderWatch = noop, renderDetail = noop, renderOvChips = noop, save = noop;
    const refresh = noop, clearChartEvent = noop, showEventOnChart = noop;
    const prefetch = noop;
    const ovLegend = () => events.push('clear overlay legend');
    const drawings = { setKey: noop, bind: key => events.push(['drawings', key]) };
    globalThis.window = { dispatchEvent(event) { events.push(event.type); } };
    class Event { constructor(type) { this.type = type; } }
    const CustomEvent = Event;
    function renderChart(data, fit, key) {
      events.push(['render', key, fit]);
      shownKey = key;
      chartData = data;
    }
    function fetch(url) {
      events.push(url);
      return new Promise((resolve, reject) => {
        requests.set(url, { respond: data => resolve({ json: () => data }), reject });
      });
    }
    ${source('main-chart.js')}
    ${section('const klineCache =', 'function clearChartEvent(')}
    shownKey = 'sh600519|week';
    ${section('async function loadChart(', '/* 往左拖到最早')}
    ${section('function refreshChartIfDue(', 'setInterval(refreshChartIfDue')}
    ${section('function select(s,', 'const QUOTE_PERIODS')}
  `, sandbox);
  return { sandbox, events, requests, legend, clock };
}

const weekUrl = (symbol) => '/api/kline?s=' + symbol + '&p=week';
const settle = () => new Promise(resolve => setImmediate(resolve));

test('holdings refresh updates cells without moving hovered or focused rows', () => {
  const terminal = source('terminal-portfolio.js');
  const document = { activeElement: null };
  class Element {
    constructor() {
      this.children = [];
      this.dataset = {};
      this.listeners = {};
      this.style = {};
      this.classes = new Set();
      this.classList = {
        toggle: (name, force) => {
          if (force === undefined) {
            if (this.classes.has(name)) this.classes.delete(name);
            else this.classes.add(name);
          } else if (force) this.classes.add(name);
          else this.classes.delete(name);
        },
        contains: (name) => this.classes.has(name),
      };
    }
    get className() { return [...this.classes].join(' '); }
    set className(value) { this.classes = new Set(String(value || '').split(/\s+/).filter(Boolean)); }
    get rows() { return this.children; }
    get cells() { return this.children; }
    get firstElementChild() { return this.children[0] ?? null; }
    get nextElementSibling() {
      return this.parentElement?.children[this.parentElement.children.indexOf(this) + 1] ?? null;
    }
    get isConnected() { return Boolean(this.parentElement); }
    insertBefore(child, next) {
      child.remove();
      const index = next ? this.children.indexOf(next) : this.children.length;
      this.children.splice(index, 0, child);
      child.parentElement = this;
    }
    append(...children) {
      for (const child of children) this.insertBefore(child, null);
    }
    insertCell() {
      const cell = new Element();
      this.append(cell);
      return cell;
    }
    remove() {
      if (!this.parentElement) return;
      this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
      this.parentElement = null;
      if (this.contains(document.activeElement)) document.activeElement = null;
    }
    contains(element) {
      return this === element || this.children.some(child => child.contains(element));
    }
    querySelector() { return this.firstElementChild; }
    addEventListener(type, handler) { this.listeners[type] = handler; }
    focus() { document.activeElement = this; }
    toggleAttribute(name, value) { this[name] = value; }
    setAttribute(name, value) { this[name] = value; }
    removeAttribute(name) { delete this[name]; }
  }
  document.createElement = () => new Element();
  const rows = new Element();
  const scroll = { scrollTop: 165 };
  const channelFilter = { value: '' };
  const status = {};
  const clicks = [];
  const left = new Element();
  left.hidden = false;
  const windowMock = {
    board: {
      look: () => ({ spark: true, pill: true, prem: true }),
      sparkSvg: (sym) => `<svg data-sym="${sym}"></svg>`,
      pillStyle: (pct) => ({ usePill: true, bg: pct >= 0 ? 'rgba(255,59,59,0.12)' : 'rgba(38,208,124,0.12)', cls: pct > 0 ? 'up' : 'down' }),
      quote: (sym) => (sym === 'sh513500' ? { price: 2.54, premium: 0.12 } : null),
      formatPrice: (v) => v.toFixed(3),
    },
  };
  const context = vm.createContext({
    document, rows, scroll, channelFilter, status, clicks, left,
    window: windowMock,
    displayCode: (sym) => sym.slice(0, 2).toUpperCase() + ' ' + sym.slice(2),
  });
  const run = (code) => vm.runInContext(code, context);
  run(`
    const summary = { ready: true, basis: 'intraday' };
    const loadError = '';
    let positions = [
      { id: 'a', name: 'A', code: '513500', symbol: 'sh513500', channel: '场内', weight: 60, changePct: -0.78, dailyPnl: -120, snapshotQuote: { price: 2.51, premium: 0.26, info: '腾讯 · 10:02:03' } },
      { id: 'b', name: 'B', code: '021778', channel: '场外', qdii: true, weight: 40, changePct: null, confirmedChangePct: 0.86, navDate: '2026-12-03', dailyPnl: null },
    ];
    let sortKey = 'metric', sortOrder = -1, metric = 'weight', pointerInRows = false;
    let selectedHoldingId = 'a', view = 'product';
    function syncGroup() {}
    const expandedGroups = new Set();
    const weight = (v) => Number.isFinite(v) ? v.toFixed(2) + '%' : '—';
    const change = (v) => Number.isFinite(v) ? (v > 0 ? '+' : '') + v.toFixed(2) + '%' : '—';
    const pnl = (v) => Number.isFinite(v) ? (v > 0 ? '+' : '') + v.toFixed(0) : '—';
    function message(element, text) { element.textContent = text; }
    function selectHoldingById(id) { clicks.push(id); }
    ${terminal.slice(terminal.indexOf('  function filteredPositions('), terminal.indexOf('  function syncCockpitSelection('))}
    renderPositions();
  `);
  const [a, b] = rows.rows;
  const button = a.cells[0].firstElementChild;
  assert.equal(left.classList.contains('holdings-nospark'), false);
  assert.equal(a.classList.contains('holding-otc'), false);
  assert.equal(b.classList.contains('holding-otc'), true);
  assert.equal(a.cells[1].innerHTML, '<svg data-sym="sh513500"></svg>');
  assert.equal(b.cells[1].innerHTML, '');
  assert.equal(a.cells[2].children[0].classList.contains('pill'), true);
  assert.equal(a.cells[2].children[1].textContent, '溢+0.26%');
  assert.equal(a.cells[2].children[0].title, '腾讯 · 10:02:03');
  run('positions[0].snapshotQuote.premium = null; renderPositions()');
  assert.equal(a.cells[2].children[1].textContent, '2.510');
  run("positions[0].snapshotQuote.warning = '滞后'; renderPositions()");
  assert.equal(a.cells[0].children[1].children[1].textContent, '滞后');
  run("positions[0].snapshotQuote.warning = ''; renderPositions()");
  assert.equal(b.cells[2].children[0].classList.contains('confirmed-fallback'), true);
  assert.equal(b.cells[2].children[0].classList.contains('pill'), false);
  assert.equal(b.cells[2].children[0].textContent, '+0.86%');
  assert.equal(b.cells[2].children[1].textContent, '确 12-03');
  assert.equal(a.cells[3].children.length, 2);
  assert.equal(a.cells[3].children[0].textContent, '60.00%');

  run("pointerInRows = true; positions[0].weight = 20; positions[1].weight = 80; renderPositions()");
  assert.deepEqual(rows.rows, [a, b]);
  assert.equal(a.cells[3].children[0].textContent, '20.00%');
  assert.equal(scroll.scrollTop, 165);
  assert.equal(button['aria-current'], 'true');
  a.listeners.click();
  assert.deepEqual(clicks, ['a']);

  button.focus();
  run("pointerInRows = false; renderPositions()");
  assert.deepEqual(rows.rows, [a, b]);
  assert.equal(document.activeElement, button);
  run("renderPositions(true)");
  assert.deepEqual(rows.rows, [b, a]);
  assert.equal(document.activeElement, button);
  assert.equal(scroll.scrollTop, 165);

  channelFilter.value = '场外';
  run('renderPositions(true)');
  assert.deepEqual(rows.rows, [b]);
  assert.equal(left.classList.contains('holdings-nospark'), true);
  assert.equal(b.cells[1].innerHTML, '');
  assert.equal(status.textContent, '');

  run("positions[1].changePct = -2.84; metric = 'dailyPnl'; renderPositions(true)");
  assert.equal(b.cells[2].children[0].classList.contains('pill'), true);
  assert.equal(b.cells[2].children[0].classList.contains('confirmed-fallback'), false);
  assert.equal(b.cells[2].children[1].textContent, '估');
  assert.equal(b.cells[3].children[1].textContent, '80.00%');

  run('positions.pop(); renderPositions()');
  assert.equal(rows.rows.length, 0);
  assert.equal(status.textContent, '暂无场外持仓');
  channelFilter.value = '';
  run('renderPositions(true)');
  assert.equal(rows.rows[0].dataset.holdingId, 'a');

  // Now enable underlying grouping and test collapsing/expanding 4 Nasdaq-100 OTC funds
  run(`
    view = 'underlying';
    metric = 'weight';
    selectedHoldingId = 'n1';
    positions = [
      { id: 'n1', name: '南方纳斯达克100A', code: '016452', channel: '场外', qdii: true, groupKey: '纳斯达克100', groupName: '纳斯达克100', weight: 0.10, changePct: -2.96, dailyPnl: -2.47, periodStartDate: '2026-12-03', periodEndDate: '2026-12-07' },
      { id: 'n2', name: '南方纳斯达克100C', code: '016453', channel: '场外', qdii: true, groupKey: '纳斯达克100', groupName: '纳斯达克100', weight: 0.10, changePct: -2.96, dailyPnl: -2.47, periodStartDate: '2026-12-03', periodEndDate: '2026-12-07' },
      { id: 'n3', name: '摩根纳斯达克100A', code: '019172', channel: '场外', qdii: true, groupKey: '纳斯达克100', groupName: '纳斯达克100', weight: 0.10, changePct: -2.96, dailyPnl: -2.47, periodStartDate: '2026-12-03', periodEndDate: '2026-12-07' },
      { id: 'n4', name: '摩根纳斯达克100C', code: '019173', channel: '场外', qdii: true, groupKey: '纳斯达克100', groupName: '纳斯达克100', weight: 0.10, changePct: -2.96, dailyPnl: -2.46, periodStartDate: '2026-12-03', periodEndDate: '2026-12-07' },
      { id: 's1', name: '标普500ETF博时', code: '513500', symbol: 'sh513500', channel: '场内', groupKey: '标普500', groupName: '标普500', weight: 9.76, changePct: -0.78, dailyPnl: -65.10 },
    ];
    renderPositions(true);
  `);
  assert.equal(rows.rows.length, 2);
  const [listedRow, groupRow] = rows.rows;
  assert.equal(listedRow.dataset.holdingId, 's1');
  assert.equal(groupRow.classList.contains('holding-group'), true);
  assert.equal(groupRow.classList.contains('holding-otc'), true);
  assert.equal(groupRow['data-has-selected'], true);
  assert.equal(groupRow.cells[0].firstElementChild.children[0].textContent, '▸');
  assert.equal(groupRow.cells[0].firstElementChild.children[1].textContent, '纳斯达克100');
  assert.equal(groupRow.cells[0].children[1].children[0].textContent, '4 项');
  assert.equal(groupRow.cells[0].children[1].children[1].textContent, 'QDII');
  assert.equal(groupRow.cells[1].innerHTML, '');
  assert.equal(groupRow.cells[2].children[0].textContent, '-2.96%');
  assert.equal(groupRow.cells[3].children[0].textContent, '0.40%');

  // Expand group
  groupRow.listeners.click();
  assert.equal(rows.rows.length, 6);
  assert.equal(groupRow['data-has-selected'], false);
  assert.equal(groupRow.cells[0].firstElementChild.children[0].textContent, '▾');
  assert.equal(rows.rows[2].classList.contains('holding-child'), true);
  assert.equal(rows.rows[2]['data-selected'], true);

  // Collapse group again
  groupRow.listeners.click();
  assert.equal(rows.rows.length, 2);
  assert.equal(groupRow['data-has-selected'], true);

  // Mixed listed + OTC group: shortened name, no sparkline on group row, listed sparkline on expanded child
  run(`
    positions = [
      { id: 'sp1', name: '标普500ETF博时', code: '513500', symbol: 'sh513500', channel: '场内', groupKey: '标准普尔500指数', groupName: '标准普尔500指数', weight: 9.76, changePct: -0.78, dailyPnl: -65.10 },
      { id: 'sp2', name: '博时标普500ETF联接A', code: '050025', channel: '场外', qdii: true, groupKey: '标准普尔500指数', groupName: '标准普尔500指数', weight: 1.24, changePct: -0.80, dailyPnl: -8.20 },
    ];
    selectedHoldingId = 'sp1';
    renderPositions(true);
  `);
  assert.equal(rows.rows.length, 1);
  const spGroup = rows.rows[0];
  assert.equal(spGroup.cells[0].firstElementChild.children[1].textContent, '标普500');
  assert.equal(spGroup.cells[0].children[1].children[1].textContent, '场内+场外');
  assert.equal(spGroup.cells[1].innerHTML, '');
  spGroup.listeners.click();
  assert.equal(rows.rows.length, 3);
  assert.equal(rows.rows[1].cells[1].innerHTML, '<svg data-sym="sh513500"></svg>');
  assert.equal(rows.rows[2].cells[1].innerHTML, '');
  run("positions[1].changePct = null; positions[1].dailyPnl = null; positions[1].snapshotQuote = { warning: '滞后', info: '源时间滞后' }; renderPositions(true)");
  assert.equal(spGroup.cells[2].children[0].textContent, '—');
  assert.equal(spGroup.cells[3].children[1].textContent, '');
  assert.equal(spGroup.cells[0].children[1].children[1].textContent, '1 项待核');
  run("positions[1].changePct = 1; positions[1].periodEndDate = '2026-12-02'; renderPositions(true)");
  assert.equal(spGroup.cells[2].children[0].textContent, '—');
  run(`
    view = 'account';
    positions[0].account = '甲';
    positions[0].dailyBaseline = 6510;
    positions[1].account = '乙';
    positions[1].hasDca = true;
    renderPositions(true);
  `);
  assert.equal(rows.rows.length, 2);
  assert.equal(rows.rows[0].dataset.groupKey, 'account:甲');
  assert.equal(rows.rows[0].cells[2].children[0].textContent, '-1.00%');
  run("channelFilter.value = 'dca'; renderPositions(true)");
  assert.equal(rows.rows.length, 1);
  assert.equal(rows.rows[0].dataset.groupKey, 'account:乙');
  run(`
    channelFilter.value = '';
    view = 'contribution';
    positions[0].contribution = { key: 'period:test', name: '场内行情', order: 0 };
    renderPositions(true);
  `);
  assert.equal(rows.rows[0].dataset.groupKey, 'period:test');
  assert.equal(rows.rows[1].dataset.holdingId, 'sp1');
  assert.equal(rows.rows[2].dataset.groupKey, 'unranked');
  rows.rows[0].listeners.click();
  assert.equal(rows.rows.length, 2);
});

test('Ctrl+wheel scales the main chart at the pointer without changing board zoom', () => {
  const chartTarget = {};
  const boardTarget = {};
  const fundTarget = {};
  const chartElement = { contains: target => target === chartTarget };
  const pageZoom = [];
  const chartZoom = [];
  const listeners = {};
  const sandbox = vm.createContext({
    chart: {
      getDom(pane, position) {
        assert.equal(pane, 'candle_pane');
        assert.equal(position, 'main');
        return { getBoundingClientRect: () => ({ left: 100, top: 50, width: 600, height: 400 }) };
      },
      zoomAtCoordinate: (factor, { x, y }) => chartZoom.push([factor, x, y]),
    },
    state: { zoom: 1 },
    $: selector => {
      if (selector === '#terminalNavChart') return { contains: target => target === fundTarget };
      assert.equal(selector, '#chart');
      return chartElement;
    },
    setZoom: zoom => pageZoom.push(zoom),
    addEventListener: (type, handler, options) => { listeners[type] = { handler, options }; },
  });
  vm.runInContext(source('main-chart.js') + section('addEventListener("wheel", (e) =>', 'applyZoom(false);'), sandbox);
  const { handler, options } = listeners.wheel;
  assert.equal(options.capture, true);
  assert.equal(options.passive, false);

  function wheel(target, ctrlKey, deltaY = -2, deltaMode = 0) {
    const effects = [];
    handler({
      target, ctrlKey, deltaY, deltaMode, clientX: 220, clientY: 130,
      preventDefault: () => effects.push('preventDefault'),
      stopPropagation: () => effects.push('stopPropagation'),
    });
    return effects;
  }

  assert.deepEqual(wheel(chartTarget, false), []);
  assert.deepEqual(wheel(fundTarget, true), []);
  assert.deepEqual(wheel(chartTarget, true), ['preventDefault', 'stopPropagation']);
  wheel(chartTarget, true, 0.5, 1);
  wheel(chartTarget, true, 1, 2);
  wheel(chartTarget, true, -100);
  assert.deepEqual(chartZoom, [
    [Math.exp(0.024), 120, 80],
    [Math.exp(-0.192), 120, 80],
    [Math.exp(-Math.log(1.4)), 120, 80],
    [1.4, 120, 80],
  ]);
  assert.deepEqual(pageZoom, []);
  assert.deepEqual(wheel(boardTarget, true), ['preventDefault', 'stopPropagation']);
  sandbox.chart = null;
  assert.deepEqual(wheel(chartTarget, true), ['preventDefault', 'stopPropagation']);
  assert.deepEqual(pageZoom, [1.1, 1.1]);
});

test('listed holding opens the active period, clears old layers, and discards an earlier response', async () => {
  const { sandbox, events, requests, legend } = createBoard();
  const board = sandbox.window.board;
  assert.equal(board.selectListedHolding({ channel: '场外', code: 'sh510300' }), false);
  assert.equal(board.selectListedHolding({ channel: '场内', code: '?' }), false);
  assert.equal(board.selectListedHolding({ channel: '场内', symbol: 'sh510300' }), true);
  assert.equal(board.period, 'week');
  assert.equal(board.selected, 'sh510300');
  assert.equal(legend.textContent, '加载中…');
  assert.deepEqual(events.slice(0, -2).map(entry => Array.isArray(entry) ? Array.from(entry) : entry), [
    'board:chart-clear', 'compare', 'clear overlay legend', ['drawings', null], 'boardIopv', 'boardPrevClose',
    'boardSelectedEvent', 'BoardIopvRange', 'BoardAverage', 'MA', ['bars', 0],
  ]);
  assert.equal(events.at(-1), 'board:select');

  assert.equal(board.selectListedHolding({ channel: '场内', code: '920001' }), true);
  requests.get(weekUrl('sh510300')).respond({ bars: [{ time: 'stale' }] });
  requests.get(weekUrl('bj920001')).respond({ bars: [{ time: 'current' }] });
  await settle();
  assert.deepEqual(events.filter((entry) => entry[0] === 'render').map((entry) => Array.from(entry)), [
    ['render', 'bj920001|week', true],
  ]);

  assert.equal(board.selectListedHolding({ channel: '场内', symbol: 'sh510300' }), true);
  assert.deepEqual(Array.from(events.at(-2)), ['render', 'sh510300|week', true]);
});

test('automatic retries wait for the period interval after network and no-data failures', async () => {
  const { sandbox, events, requests, legend, clock } = createBoard();
  const url = weekUrl('sh510300');
  const countRequests = () => events.filter(event => event === url).length;
  const pollAt = now => {
    clock.now = now;
    vm.runInContext('refreshChartIfDue()', sandbox);
  };
  sandbox.window.board.selectListedHolding({ channel: '场内', code: '510300' });
  pollAt(2000);
  assert.equal(countRequests(), 1);
  requests.get(url).reject(new Error('offline'));
  await settle();
  assert.match(legend.textContent, /offline/);
  pollAt(4000);
  pollAt(60000);
  assert.equal(countRequests(), 1);
  pollAt(62000);
  assert.equal(countRequests(), 2);
  requests.get(url).respond({ bars: [] });
  await settle();
  assert.match(legend.textContent, /无数据/);
  pollAt(64000);
  assert.equal(countRequests(), 2);

  sandbox.window.board.selectListedHolding({ channel: '场内', code: '510300' });
  assert.equal(countRequests(), 3);
  requests.get(url).respond({ bars: [{ time: 'current' }] });
  await settle();
  assert.deepEqual(Array.from(events.at(-1)), ['render', 'sh510300|week', true]);
  pollAt(124000);
  assert.equal(countRequests(), 4);
});
