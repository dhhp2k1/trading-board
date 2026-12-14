// Synchronize the two panels with the same saved minute and portfolio composition.
(() => {
  'use strict';
  const minute = point => Math.floor(point.at / 60_000);
  function appendTail(points, tail) {
    if (tail.points.length === 0) return tail.count === 0 ? [] : null;
    const head = points.filter(p => minute(p) < minute(tail.points[0]));
    const merged = head.concat(tail.points);
    return merged.length === tail.count ? merged : null;
  }
  function baselineFor(points, point, start) {
    if (!point?.coverageKey) return null;
    const eligible = p => p.at < point.at && p.coverageKey === point.coverageKey;
    return (start && points.find(p => p.at === start && eligible(p))) || points.find(eligible) || null;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { appendTail, baselineFor };
    return;
  }

  const byId = id => document.getElementById(id);
  const root = document.documentElement;
  const panel = byId('me-panel');
  const grid = byId('me-grid');
  const status = byId('me-status');
  const empty = byId('me-empty');
  const toggle = byId('me-toggle');
  const manual = byId('me-refresh');
  const chart = byId('meReplay');
  const attribution = byId('meAttribution');
  let active = false, generation = 0, loading = false, pending = false;
  let key = '', lastStamp = '', points = [], replay;
  const onSelect = id => {
    replay?.pause();
    if (embed) selectPortfolioHolding(id);
    else openHoldingDrawer(id, 'overview');
  };
  function notice(text, error = false) {
    status.textContent = text;
    status.dataset.error = String(error);
  }
  function clear(text = '') {
    selectedStart = null;
    generation++;
    loading = pending = false;
    key = lastStamp = '';
    points = [];
    replay?.destroy();
    replay = null;
    chart.replaceChildren();
    attribution.replaceChildren();
    grid.hidden = true;
    empty.hidden = !text;
    empty.textContent = text;
    byId('me-date').textContent = '';
    notice('');
  }
  let selectedStart = null;
  function showAttribution(point) {
    if (!active || state.privacy || !point) return attribution.replaceChildren();
    const baseline = baselineFor(points, point, selectedStart);
    window.MeAttribution.render(attribution, {
      point, baseline, privacy: false, onSelect,
      starts: points.filter(p => p.at < point.at && p.coverageKey === point.coverageKey),
      onStart(at) {
        replay.pause();
        selectedStart = at;
        showAttribution(point);
      }
    });
  }
  function present(data) {
    byId('me-date').textContent = data.date;
    if (!points.length) {
      clear(state.holdings.some(h => h.shares > 0)
        ? '今天还没有分时记录。交易时段保持看板开启，读取估值后会自动记录。'
        : '当前没有持仓。添加持仓后即可记录组合分时。');
      byId('me-date').textContent = data.date;
      notice('北京时间 · 仅展示当天实采数据');
      return;
    }
    grid.hidden = false;
    empty.hidden = true;
    replay ??= window.createMeReplay(chart, showAttribution);
    const time = p => new Date(p.at + 28800000).toISOString().slice(11, 16);
    const span = points.length > 1 ? time(points[0]) + ' – ' + time(points.at(-1)) : time(points[0]);
    notice('北京时间 ' + span + ' · ' + points.length + ' 个采样点');
    replay.update(points, { privacy: false, fingerprint: key });
  }
  async function refresh(force = false) {
    if (!active) return;
    if (state.demo) return clear('示例模式不记录真实组合分时。');
    if (!state.ready) return clear(state.valuationError || '正在读取本地持仓…');
    if (state.privacy) return clear('隐私模式已开启，分时采样与回放已暂停。');
    const meta = state.series;
    const signature = meta ? meta.date + '/' + meta.fingerprint : '';
    if (key && signature !== key) clear();
    if (!meta || meta.error || state.valuationError) {
      lastStamp = '';
      replay?.pause();
      notice(state.valuationError || meta?.error || '暂时无法记录分时，请稍后刷新。', true);
      return;
    }
    const stamp = [signature, state.revision, meta.at].join('/');
    if (!force && stamp === lastStamp) return;
    if (loading) { pending = true; return; }
    loading = true;
    const current = generation;
    key = signature;
    if (!points.length) notice('正在读取今日分时…');
    const obsolete = () => current !== generation || !active || state.privacy || state.demo;
    try {
      const tail = points.length > 0 && !force;
      let data = await portfolioApi.call(tail ? '/series/tail' : '/series');
      if (obsolete()) return;
      let merged = tail && data.fingerprint === meta.fingerprint && data.date === meta.date
        ? appendTail(points, data) : null;
      if (tail && merged === null) {
        data = await portfolioApi.call('/series');
        if (obsolete()) return;
      }
      if (data.privacy) return clear('本地账本处于隐私模式，暂停显示分时。');
      if (data.revision !== state.revision || data.date !== meta.date || data.fingerprint !== meta.fingerprint) {
        clear('持仓或交易日已变化，等待新估值。');
        return;
      }
      points = merged ?? data.points;
      present(data);
      lastStamp = stamp;
    } catch (error) {
      if (obsolete()) return;
      replay?.pause();
      notice('分时读取失败，请刷新重试。' + (points.length ? ' 当前保留上次采样。' : ''), true);
      console.warn('ME:', error.message);
    } finally {
      if (current === generation) {
        loading = false;
        if (pending) { pending = false; refresh(); }
      }
    }
  }
  function show(open) {
    if (active === open) return;
    active = open;
    root.dataset.me = open ? 'on' : 'off';
    panel.hidden = byId('me-identity').hidden = !open;
    toggle.textContent = open ? '返回持仓' : 'ME 分时';
    toggle.setAttribute('aria-pressed', String(open));
    if (!open) return clear();
    document.scrollingElement.scrollTop = 0;
    refresh(true);
  }
  toggle.onclick = () => show(!active);
  manual.onclick = async () => {
    manual.disabled = true;
    try {
      if (!state.demo && !state.privacy) await refreshSnapshot();
      await refresh(true);
    } finally { manual.disabled = false; }
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) replay?.pause();
    else if (active) refreshSnapshot();
  });
  window.mePanel = { refresh, show };
})();
