const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = readFileSync(path.join(__dirname, '../static/me-replay.js'), 'utf8');
const open = Date.parse('2026-12-14T09:30:00+08:00');
function sample(offset, amount, key = 'all') {
  const complete = key === 'all';
  return { at: open + offset * 60000, complete, coverageKey: key,
    marketValue: complete ? amount : null, coveredValue: amount,
    covered: complete ? 2 : key ? 1 : 0, total: 2, coverageRatio: complete ? 1 : key ? .5 : 0 };
}

function setup() {
  const nodes = {};
  const el = name => nodes[name] ??= {
    dataset: {}, clientWidth: 550, clientHeight: 220, setPointerCapture() {}, focus() {},
    setAttribute(k, v) { this[k] = v; }, getBoundingClientRect() { return { left: 10 }; },
    querySelector(selector) { return el(selector.slice(4)); }, remove() { this.removed = true; },
    set textContent(v) { this.innerHTML = v; }, get textContent() { return this.innerHTML; }
  };
  let cursor, tick, resize, visibility;
  const doc = {
    createElement: () => el('panel'),
    addEventListener(name, fn) { visibility = fn; },
    removeEventListener() { visibility = null; }
  };
  const context = {
    window: {}, document: doc,
    ResizeObserver: class {
      constructor(fn) { resize = fn; }
      observe() {}
      disconnect() { resize = null; }
    },
    setInterval(fn) { assert.equal(tick, undefined); tick = fn; return 1; },
    clearInterval() { tick = undefined; },
  };
  vm.runInNewContext(source, context);
  const replay = context.window.createMeReplay({ replaceChildren() {} }, (point, info) => { cursor = { point, ...info }; });
  return {
    el, replay, cursor: () => cursor, tick: () => tick?.(), resize: () => resize?.(),
    hide() { doc.hidden = true; visibility?.(); },
    key(key) { el('plot').onkeydown({ key, preventDefault() {} }); },
  };
}

test('unique actual samples, single observation, Beijing time and no synthetic segment', () => {
  const { replay, el, cursor } = setup();
  replay.update([]);
  assert.equal(cursor().point, null);
  assert.equal(el('play').disabled, true);
  replay.update([sample(.5, 1500.25), null, sample(0, 1300), { at: NaN }]);
  assert.equal(cursor().points.length, 1);
  assert.equal(el('play').disabled, true);
  assert.match(el('plot')['aria-valuetext'], /09:30:30.*1,500\.25/);
  assert.doesNotMatch(el('plot').innerHTML, /mr-line|NaN|Infinity/);
  assert.match(el('plot').innerHTML, /mr-dot/);
});

test('plot never joins outages, missing minutes or changing covered subsets', () => {
  const { replay, el, key } = setup();
  replay.update([
    sample(0, 100), sample(1, 110), sample(2, null, null), sample(3, 120),
    sample(5, 125), sample(6, 10, 'A'), sample(7, 11, 'A'), sample(8, 700, 'B'), sample(9, 140),
  ]);
  const svg = () => el('plot').innerHTML;
  assert.equal(svg().match(/class="mr-line"/g).length, 1);
  assert.doesNotMatch(svg(), /700\.00/);
  key('ArrowLeft');
  assert.doesNotMatch(svg(), /class="mr-line"/);
  key('ArrowLeft');
  assert.equal(svg().match(/class="mr-line"/g).length, 1);
  assert.match(el('title').textContent, /部分/);
  key('Home'); key('ArrowRight'); key('ArrowRight');
  assert.equal(el('amount').textContent, '—');
  assert.doesNotMatch(svg(), /mr-dot/);
  replay.update([sample(1, null, null), sample(2, null, null)]);
  assert.doesNotMatch(svg(), /mr-dot|mr-line|NaN|Infinity/);
});

test('scrubbing maps gaps by elapsed time; keyboard and updates preserve the selected minute', () => {
  const { replay, el, cursor, key, resize } = setup();
  const points = [sample(0, 12), sample(59, 15), sample(60, 15)];
  replay.update(points, { fingerprint: 'A' });
  const plot = el('plot');
  plot.onpointerdown({ button: 0, pointerId: 5, clientX: 190 });
  assert.equal(cursor().index, 0);
  plot.onpointermove({ pointerId: 5, clientX: 500 });
  assert.equal(cursor().index, 1);
  plot.onlostpointercapture({ pointerId: 5 });
  plot.onpointermove({ pointerId: 5, clientX: 560 });
  assert.equal(cursor().index, 1);
  plot.clientWidth = 300;
  resize();
  assert.match(plot.innerHTML, /viewBox="0 0 300 220"/);
  replay.update([...points, sample(59.5, 17), sample(61, 20)], { fingerprint: 'A' });
  assert.equal(cursor().point.marketValue, 17);
  assert.equal(cursor().live, false);
  key('End');
  assert.equal(cursor().index, 3);
  key('Home');
  assert.equal(cursor().index, 0);
  replay.update(points, { fingerprint: 'B' });
  assert.equal(cursor().live, true);
  assert.equal(cursor().index, 2);
});

test('playback pauses on visibility change, finishes at the last sample, and only follows live by request', () => {
  const { replay, el, cursor, key, tick, hide } = setup();
  const points = [sample(0, 100), sample(1, 100), sample(2, 100)];
  replay.update(points);
  el('play').onclick();
  assert.equal(cursor().index, 0);
  tick();
  assert.equal(cursor().index, 1);
  hide(); tick();
  assert.equal(cursor().index, 1);
  assert.equal(cursor().playing, false);
  key(' '); tick();
  assert.equal(cursor().index, 2);
  assert.equal(cursor().playing, false);
  replay.update([...points, sample(3, 100)]);
  assert.equal(cursor().index, 2);
  el('live').onclick();
  assert.equal(cursor().index, 3);
  assert.equal(cursor().live, true);
  assert.doesNotMatch(el('plot').innerHTML, /NaN|Infinity/);
});

test('privacy drops all amounts, timestamps and playback state, destroy detaches listeners', () => {
  const { replay, el, cursor, tick, resize } = setup();
  const points = [sample(0, 99123), sample(1, 99123)];
  replay.update(points);
  el('play').onclick();
  replay.update(points, { privacy: true });
  tick(); resize();
  assert.equal(cursor().point, null);
  assert.equal(cursor().playing, false);
  assert.equal(cursor().points.length, 0);
  for (const field of [el('plot').innerHTML, el('plot')['aria-valuetext'], el('amount').textContent, el('state').textContent]) {
    assert.doesNotMatch(field, /99,123|09:30/);
  }
  replay.destroy();
  replay.update(points);
  assert.equal(cursor().point, null);
  assert.equal(el('panel').removed, true);
});
