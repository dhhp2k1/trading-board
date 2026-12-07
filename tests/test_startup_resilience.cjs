const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

function makeElement(id) {
  return {
    id,
    value: '',
    checked: true,
    disabled: false,
    hidden: false,
    open: false,
    textContent: '',
    innerHTML: '',
    title: '',
    offsetWidth: 160,
    offsetHeight: 240,
    children: [],
    style: { setProperty() {}, removeProperty() {} },
    dataset: {},
    listeners: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    removeEventListener() {},
    appendChild(ch) { this.children.push(ch); },
    append(...items) { this.children.push(...items); },
    prepend(...items) { this.children.unshift(...items); },
    insertAdjacentHTML(_pos, html) { this.innerHTML += html; },
    insertCell() { return makeElement('td'); },
    insertRow() { return makeElement('tr'); },
    replaceChildren(...items) { this.children = items; },
    getBoundingClientRect() { return { width: 160, height: 240, left: 0, top: 0, right: 160, bottom: 240 }; },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    closest() { return null; },
    showModal() { this.open = true; },
    close() { this.open = false; },
    click() { if (this.onclick) this.onclick(); },
  };
}

function runAppWithOptionalFailure(mode) {
  const appSource = readFileSync(path.join(__dirname, '../static/app.js'), 'utf8');
  const mainChartSource = readFileSync(path.join(__dirname, '../static/main-chart.js'), 'utf8');
  const elements = new Map();
  const docListeners = {};
  const fetches = [];
  let shownMenu = null;

  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
  };

  const documentMock = {
    documentElement: { style: { setProperty() {}, removeProperty() {} }, dataset: {}, setAttribute() {} },
    body: makeElement('body'),
    hidden: false,
    createElement(tag) { return makeElement(tag); },
    addEventListener(type, fn) { (docListeners[type] ||= []).push(fn); },
    dispatchEvent() {},
    querySelector(sel) {
      if (sel.startsWith('#')) return getEl(sel.slice(1));
      return makeElement(sel);
    },
    querySelectorAll() { return []; },
    getElementById(id) { return getEl(id); },
  };
  documentMock.body.querySelectorAll = () => [];

  const chartMock = {
    applyNewData() {},
    createIndicator() { return 'vol_pane'; },
    getSize() { return { width: 800, height: 200 }; },
    getBarSpace() { return 8; },
    setBarSpace() {},
    setOffsetRightDistance() {},
    setPaneOptions() {},
    setStyles() {},
    subscribeAction() {},
    getIndicatorByPaneId() { return null; },
    removeIndicator() {},
    createOverlay() { return 'ov1'; },
    removeOverlay() {},
    scrollToRealTime() {},
    resize() {},
    zoomAtCoordinate() {},
    scrollByDistance() {},
  };

  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    document: documentMock,
    window: null,
    localStorage: { getItem() { return null; }, setItem() {} },
    location: { search: '', reload() {} },
    URLSearchParams,
    Intl,
    structuredClone,
    navigator: { clipboard: { writeText: async () => {} } },
    getSelection: () => '',
    klinecharts: {
      init() { return chartMock; },
      registerIndicator() {},
      registerOverlay() {},
    },
    setPriceReference() {},
    createMainChart() { return chartMock; },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    innerWidth: 1440,
    innerHeight: 900,
    getComputedStyle() { return { getPropertyValue() { return '#000'; } }; },
    setTimeout(fn) { return 1; },
    clearTimeout() {},
    setInterval() { return 1; },
    clearInterval() {},
    requestAnimationFrame(fn) { return 1; },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    Event: class { constructor(type) { this.type = type; } },
    Option: class { constructor(text, value) { this.text = text; this.value = value; } },
    ResizeObserver: class { observe() {} },
    fetch(url) {
      fetches.push(url);
      if (url === '/api/version') {
        return Promise.resolve({ json: async () => ({ version: '0.8.40', channel: 'next', build: '2026-12-03', pid: 1 }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    },
  };
  if (mode === 'throw') {
    sandbox.createChartDrawings = () => { throw new Error('broken drawings'); };
  }
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(mainChartSource + '\n' + appSource, sandbox);

  // Trigger global document contextmenu to confirm update entry exists
  const ctxHandlers = docListeners.contextmenu || [];
  assert.ok(ctxHandlers.length > 0, 'global contextmenu handler missing');
  let prevented = false;
  // Intercept menu rendering by inspecting menuEl children after dispatch
  const ctxEvent = {
    defaultPrevented: false,
    clientX: 10,
    clientY: 20,
    target: { closest() { return null; } },
    preventDefault() { prevented = true; this.defaultPrevented = true; },
  };
  ctxHandlers[ctxHandlers.length - 1](ctxEvent);
  const ctxMenu = documentMock.body.children.find((ch) => ch.id === 'ctxmenu');
  const menuHtml = ctxMenu ? ctxMenu.children.map((ch) => ch.innerHTML).join('\n') : '';
  return { sandbox, fetches, prevented, verEl: getEl('ver'), menuHtml, elements, docListeners };
}

test('board startup survives missing or throwing optional createChartDrawings and preserves quotes and update entry', async () => {
  for (const mode of ['missing', 'throw']) {
    const { fetches, prevented, verEl, menuHtml } = runAppWithOptionalFailure(mode);
    await new Promise((r) => setImmediate(r));
    assert.ok(fetches.includes('/api/version'), `${mode}: /api/version not requested`);
    assert.ok(fetches.some((u) => u.startsWith('/api/quotes')), `${mode}: quotes refresh not triggered`);
    assert.equal(typeof verEl.onclick, 'function', `${mode}: update dialog trigger missing`);
    assert.ok(prevented, `${mode}: global contextmenu did not run`);
    assert.ok(menuHtml.includes('检查更新'), `${mode}: contextmenu missing 检查更新`);
  }
});

test('optional etf-peers module exits safely when trigger, dialog, or window.board is missing', () => {
  const etfPeersSource = readFileSync(path.join(__dirname, '../static/etf-peers.js'), 'utf8');
  for (const scenario of [
    { document: { querySelector() { return null; } }, board: undefined },
    { document: { querySelector(s) { return s === '#etfPeersOpen' ? makeElement('btn') : null; } }, board: { selected: 'sh510300' } },
    { document: { querySelector() { return makeElement('el'); } }, board: undefined },
  ]) {
    const sb = {
      document: scenario.document,
      window: null,
      addEventListener() {},
      board: scenario.board,
    };
    sb.window = sb;
    vm.runInNewContext(etfPeersSource, sb);
  }
});
