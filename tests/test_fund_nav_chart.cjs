const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

function createView({ chartAvailable = true } = {}) {
  const nodes = new Map();
  const requests = [];
  const events = [];
  const actions = new Map();
  const buttons = [31, 92, 183, 365].map(days => {
    const button = element();
    button.dataset = { navPeriod: String(days) };
    return button;
  });
  function element() {
    return {
      attrs: {},
      classList: { toggle() {} },
      removeAttribute(name) { delete this[name]; },
      setAttribute(name, value) { this.attrs[name] = value; },
      addEventListener(type, listener) { this[type] = listener; },
    };
  }
  function byId(id) {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  }
  byId('terminalNavPeriods').querySelectorAll = () => buttons;
  let bars = [];
  const chart = {
    setPriceVolumePrecision() {},
    setStyles() {},
    subscribeAction(type, fn) { actions.set(type, fn); },
    getDataList() { return bars; },
    getSize() { return { width: 400 }; },
    getBarSpace() { return 8; },
    convertToPixel() { return { x: 451 }; },
    setBarSpace(spacing) { events.push(['fit', spacing]); },
    setOffsetRightDistance(distance) { events.push(['offset', distance]); },
    executeAction(type, point) { events.push([type, point.x]); },
    scrollToDataIndex(index) { events.push(['scrollTo', index]); },
    scrollByDistance(distance) { events.push(['scroll', distance]); },
    applyNewData(next) {
      bars = next;
      events.push(['data', ...next.map(bar => bar.close)]);
    },
  };
  const sandbox = vm.createContext({
    byId, AbortController,
    window: { klinecharts: { init() { return chartAvailable ? chart : null; } } },
    getComputedStyle: () => ({ getPropertyValue: () => '#ffb000' }),
    ResizeObserver: class { observe() {} },
    console: { warn() {} },
    fetch(url, { signal }) {
      return new Promise(resolve => {
        requests.push({ url, signal, fail: () => resolve({ ok: false }), respond: points => resolve({ ok: true, json: async () => ({ points }) }) });
      });
    },
  });
  const sources = ['main-chart.js', 'fund-nav-chart.js'].map(file =>
    readFileSync(path.join(__dirname, '../static', file), 'utf8'));
  const view = vm.runInContext(sources.join('\n') + '\ncreateFundNavView(byId)', sandbox);
  return { view, byId, buttons, requests, events, actions };
}

const initial = [
  ['2026-11-26', 1],
  ['2026-11-30', 1.02],
];
const refresh = () => new Promise(resolve => setImmediate(resolve));

test('NAV renders cached data, preserves a panned chart and ignores the previous fund response', async () => {
  const { view, byId, buttons, requests, events, actions } = createView();
  const holding = { code: '018147', name: 'Fund A', navHistory: initial };
  view.show(holding);
  assert.equal(byId('terminalNavExternal').href, 'https://fund.eastmoney.com/018147.html');
  assert.equal(byId('detailFundName').textContent, 'Fund A');
  assert.equal(byId('terminalNavValue').textContent, '1.0200');
  assert.equal(byId('terminalNavChangeValue').textContent, '+2.00%');
  assert.equal(byId('detailFundPreviousValue').textContent, '1.0000');
  assert.equal(byId('detailFundPreviousDate').textContent, '2026-11-26');
  assert.equal(buttons[1].hidden, true);
  assert.match(requests[0].url, /018147$/);
  const firstEvents = events.length;
  view.show({ ...holding });
  assert.equal(events.length, firstEvents);
  assert.equal(requests.length, 1);
  actions.get('onScroll')();
  requests[0].respond([['2026-08-20', .95], ...initial, ['2026-12-01', 1.03]]);
  await refresh();
  assert.equal(buttons[1].hidden, false);
  assert.deepEqual(events.slice(firstEvents).map(([event]) => event), ['data', 'offset', 'scroll']);
  buttons[1].click();
  assert.equal(buttons[1].attrs['aria-pressed'], 'true');
  assert.equal(byId('terminalNavCoverage').textContent, '2026-11-26 ~ 2026-12-01');
  view.show({ code: '123456', name: 'Fund B', nav: 2, navDate: '2026-12-01' });
  assert.equal(byId('terminalNavChange').hidden, true);
  assert.equal(byId('detailFundPrevious').hidden, true);
  assert.equal(byId('terminalNavChart').hidden, true);
  view.show({ code: '234567', name: 'Fund C', nav: 3, navDate: '2026-11-30' });
  assert.equal(requests[1].signal.aborted, true);
  requests[1].respond([['2026-12-01', 2.1]]);
  await refresh();
  assert.equal(byId('terminalNavTitle').textContent, 'Fund C');
  assert.equal(byId('terminalNavValue').textContent, '3.0000');
  view.show(holding);
  assert.equal(requests.length, 3);
  assert.equal(byId('terminalNavValue').textContent, '1.0300');
});

test('the validated fund page remains accessible when the chart fails', () => {
  const { view, byId, requests } = createView({ chartAvailable: false });
  view.show({ code: '018147', navHistory: initial });
  assert.equal(byId('terminalNavChart').hidden, true);
  assert.equal(byId('terminalNavStatus').hidden, false);
  assert.equal(byId('terminalNavExternal').hidden, false);
  view.show({ code: '123456/invalid', navHistory: initial });
  assert.equal(byId('terminalNavExternal').hidden, true);
  assert.equal(byId('terminalNavExternal').href, undefined);
  assert.equal(requests.length, 1);
});

test('failed history retains the confirmed quote and retries without waiting for cache expiry', async () => {
  const { view, byId, requests } = createView();
  view.show({ code: '000369', name: '账户中自定义的简称', navDate: '2026-12-01', nav: 2 });
  assert.equal(byId('terminalNavManager').href, 'https://www.gffunds.com.cn/funds/?fundcode=000369');
  assert.match(byId('terminalNavStatus').textContent, /正在加载/);
  requests[0].fail();
  await refresh();
  assert.match(byId('terminalNavStatus').textContent, /加载失败/);
  assert.equal(byId('terminalNavValue').textContent, '2.0000');
  assert.equal(byId('fundNavRetry').hidden, false);
  byId('fundNavRetry').click();
  assert.equal(requests.length, 2);
  requests[1].respond(initial);
  await refresh();
  assert.equal(byId('terminalNavChart').hidden, false);
  assert.equal(byId('fundNavRetry').hidden, true);
  view.show({ code: '123456', name: '广发自定义分组' });
  assert.equal(byId('terminalNavManager').href, undefined);
  requests[2].respond([]);
  await refresh();
  assert.match(byId('terminalNavStatus').textContent, /暂无/);
  assert.equal(byId('terminalNavValue').textContent, '—');
});

test('chart inspection uses confirmed points in the selected range and resets between funds', () => {
  const { byId, view, events, actions } = createView();
  view.show({ code: '000369', navHistory: initial });
  const input = byId('fundNavPoint');
  assert.equal(input.max, '1');
  assert.equal(byId('fundNavReadout').hidden, true);
  assert.equal(byId('fundNavScrubber').hidden, false);
  input.value = '0';
  input.input();
  assert.equal(input.attrs['aria-valuetext'], '2026-11-26 · 净值 1.0000');
  assert.equal(byId('terminalNavCoverage').hidden, true);
  assert.deepEqual(events.at(-1), ['onCrosshairChange', 451]);
  actions.get('onCrosshairChange')({ paneId: 'candle_pane', dataIndex: 1, realDataIndex: 1 });
  assert.equal(input.value, '1');
  assert.equal(byId('fundNavReadout').textContent, '2026-11-30 · 净值 1.0200');
  input.blur();
  assert.equal(byId('terminalNavCoverage').hidden, false);
  view.show({ code: '222222', navHistory: [] });
  assert.equal(byId('fundNavScrubber').hidden, true);
  assert.equal(byId('fundNavReadout').hidden, true);
});
