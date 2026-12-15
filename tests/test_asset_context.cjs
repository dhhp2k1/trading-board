const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

test('context follows the asset across late responses and only renders linked events', async () => {
  class Element {
    constructor(tag) { this.tag = tag; this.children = []; }
    addEventListener(name, handler) { this[name] = handler; }
    append(...elements) { this.children.push(...elements); }
    replaceChildren(...elements) { this.children = elements; }
    get text() { return `${this.textContent || ''}${this.children.map((child) => child.text).join(' ')}`; }
  }

  const ids = new Map();
  const document = {
    getElementById(id) { if (!ids.has(id)) ids.set(id, new Element(id)); return ids.get(id); },
    createElement: (tag) => new Element(tag),
  };
  const listeners = new Map();
  const quotes = {
    'yf:MSFT': { name: 'Microsoft', price: 390, pct: 1, source: 'Yahoo', exchange: 'NASDAQ' },
    sh510300: { name: '沪深300ETF', price: 4.2, fundType: 'ETF', source: '腾讯' },
  };
  const board = { selected: 'yf:MSFT', quote: (symbol) => quotes[symbol], displayCode: (symbol) => symbol };
  const window = { board, addEventListener: (name, handler) => listeners.set(name, handler) };
  const requests = [];
  const fetch = (url, { signal } = {}) => new Promise((resolve) => requests.push({ url, signal, resolve }));
  const respond = async (request, data) => {
    request.resolve({ ok: true, json: async () => data });
    await new Promise(setImmediate);
  };
  const select = (symbol) => { board.selected = symbol; listeners.get('board:select')({ detail: { symbol } }); };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../static/asset-context.js'), 'utf8'), {
    document, window, URL, URLSearchParams, AbortController, setInterval() {}, fetch,
  });

  assert.equal(requests.length, 1);
  const root = document.getElementById('assetContext');
  root.open = true;
  root.toggle();
  const [calendar, stock] = requests;
  assert.match(stock.url, /^\/api\/notices\?/);
  select('sh510300');
  const etf = requests[2];
  assert.equal(stock.signal.aborted, true);
  assert.match(etf.url, /etf=1/);
  await respond(stock, { symbol: 'yf:MSFT', items: [{ title: 'Old report', src: 'yahoo', time: 1796200000 }] });
  assert.doesNotMatch(document.getElementById('assetNotices').text, /Old report/);

  await respond(calendar, { events: [
    { title: '其他公司财报', sym: 'yf:ABC', date: '2099-01-01', src: '来源' },
    { title: 'A 股休市', region: 'CN', type: 'holiday', date: '2099-01-01', src: '来源' },
  ] });
  assert.match(document.getElementById('assetUpcoming').text, /A 股休市/);
  assert.doesNotMatch(document.getElementById('assetUpcoming').text, /其他公司财报/);

  listeners.get('board:fund-context')({ detail: { code: '012061', name: '场外基金', nav: 1.1111, navDate: '2026-12-02', navSource: '来源' } });
  assert.equal(etf.signal.aborted, true);
  assert.equal(document.getElementById('assetContextSummary').text, '公告');
  const fund = requests[3];
  const notice = { title: '基金正式公告', date: '2026-12-02', kind: 'notice', srcName: '天天基金' };
  await respond(fund, { symbol: 'fund:012061', items: [notice, notice, { ...notice, kind: 'report', title: '重复报道' }] });
  assert.equal(document.getElementById('assetNotices').text.match(/基金正式公告/g)?.length, 1);
  assert.doesNotMatch(document.getElementById('assetNotices').text, /重复报道/);
  assert.match(document.getElementById('assetDiagnostics').text, /无法计算延迟/);
  assert.doesNotMatch(document.getElementById('assetUpcoming').text, /A 股休市/);
});
