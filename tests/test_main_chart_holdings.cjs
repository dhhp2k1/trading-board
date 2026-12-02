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
  vm.runInContext(source('main-chart.js') + section('addEventListener("wheel",', 'applyZoom(false);'), sandbox);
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
