'use strict';

(() => {
  const minute = point => Math.floor(point.at / 60000);
  const money = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const clock = at => new Date(at + 8 * 3600000).toISOString().slice(11, 19);
  let chartId = 0;

  // Each Beijing minute is one observation. Never interpolate a valuation during an outage.
  function samples(input) {
    const buckets = new Map();
    for (const point of input) {
      if (!Number.isSafeInteger(point?.at) || point.at <= 0 || point.at > 8640000000000000 - 28800000) continue;
      const key = minute(point);
      if (!buckets.has(key) || buckets.get(key).at < point.at) buckets.set(key, point);
    }
    return [...buckets.values()].sort((a, b) => a.at - b.at);
  }

  function value(point) {
    const amount = point?.complete ? point.marketValue : point?.coveredValue;
    return point?.coverageKey && point.covered > 0 && Number.isFinite(amount) && amount > 0 ? amount : null;
  }

  function chartModel(points, index) {
    // Fix the basket to the selected sample. If unavailable, keep the last observed
    // basket on screen, leaving a gap at the cursor and its amount explicitly empty.
    let reference = index;
    while (reference >= 0 && value(points[reference]) === null) reference--;
    const key = points[reference]?.coverageKey;
    const runs = [], missing = [];
    const values = points.map((point, i) => {
      const amount = point.coverageKey === key ? value(point) : null;
      if (amount === null) missing.push(i);
      else {
        if (!i || runs.at(-1)?.at(-1) !== i - 1 || minute(point) !== minute(points[i - 1]) + 1) runs.push([]);
        runs.at(-1).push(i);
      }
      return amount;
    });
    return { runs, values, missing };
  }

  function nearest(points, target) {
    let lo = 0, hi = points.length - 1;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (minute(points[mid]) < target) lo = mid + 1;
      else hi = mid;
    }
    return lo && target - minute(points[lo - 1]) < minute(points[lo]) - target ? lo - 1 : lo;
  }

  window.createMeReplay = (host, onSelect = () => {}) => {
    const id = 'me-fill-' + (++chartId);
    const panel = document.createElement('div');
    panel.className = 'me-replay';
    panel.innerHTML = `
      <div class="mr-head">
        <div><div class="mr-title"></div><strong class="mr-amount"></strong></div>
        <div class="mr-meta"><div class="mr-state"></div><div class="mr-coverage"></div></div>
      </div>
      <div class="mr-plot" role="slider" tabindex="0" aria-label="组合分时，北京时间" aria-valuemin="0"
        title="拖动查看采样记录，方向键逐条查看，空格播放或暂停"></div>
      <div class="mr-note"></div>
      <div class="mr-controls">
        <button type="button" class="mr-play"></button>
        <button type="button" class="mr-prev" aria-label="上一条记录" title="上一条记录">‹</button>
        <span class="mr-index"></span>
        <button type="button" class="mr-next" aria-label="下一条记录" title="下一条记录">›</button>
        <button type="button" class="mr-live">返回实时</button>
      </div>`;
    host.replaceChildren(panel);
    const get = name => panel.querySelector('.mr-' + name);
    const plot = get('plot'), play = get('play'), prev = get('prev'), next = get('next'), latest = get('live');
    let points = [], index = -1, live = true, timer = null, drag = null, fingerprint;
    let hidden = false, disposed = false, bounds;

    function draw() {
      if (index < 0 || disposed) return;
      const { runs, values, missing } = chartModel(points, index);
      const amounts = values.filter(n => n !== null);
      const width = Math.max(180, plot.clientWidth), height = Math.max(110, plot.clientHeight);
      const hi = Math.max(...amounts), lo = Math.min(...amounts);
      const left = amounts.length ? Math.min(width * .45, 13 + money.format(hi).length * 6.7) : 8;
      const right = width - 10, top = 15, bottom = height - 30;
      const start = minute(points[0]), span = minute(points.at(-1)) - start;
      bounds = { left, right, start, span };
      const x = i => left + (right - left) * (span ? (minute(points[i]) - start) / span : .5);
      const y = n => hi === lo ? (top + bottom) / 2 : top + (hi - n) / (hi - lo) * (bottom - top);
      const xy = i => x(i).toFixed(2) + ' ' + y(values[i]).toFixed(2);
      const selected = x(index);
      const grid = [];
      const steps = Math.min(span, Math.max(1, Math.floor((right - left) / 80)));
      for (let i = 0; i <= steps; i++) {
        const offset = steps ? Math.round(i / steps * span) : 0;
        const tick = left + (right - left) * (span ? offset / span : .5);
        const anchor = !steps ? 'middle' : i === steps ? 'end' : i ? 'middle' : 'start';
        grid.push(`<text x="${tick}" y="${height - 5}" text-anchor="${anchor}">${clock((start + offset) * 60000).slice(0, 5)}</text>`);
      }
      if (amounts.length) {
        const ticks = hi - lo >= .03 ? [hi, (lo + hi) / 2, lo] : hi === lo ? [lo] : [hi, lo];
        for (const amount of ticks) {
          grid.push(`<path d="M${left} ${y(amount)}H${right}" class="mr-rule"/>
            <text x="${left - 8}" y="${y(amount) + 4}" text-anchor="end">${money.format(amount)}</text>`);
        }
      }
      const paths = runs.map(run => {
        const first = run[0], last = run.at(-1);
        if (first === last) return `<circle cx="${x(first)}" cy="${y(values[first])}" r="2.5" fill="currentColor"/>`;
        const path = 'M' + run.map(xy).join('L');
        return `<path d="${path}V${bottom + 6}H${x(first)}Z" fill="url(#${id})"/>
          <path d="${path}" class="mr-line"/>`;
      });
      const gaps = missing.map(i => 'M' + x(i).toFixed(2) + ' ' + (bottom + 3) + 'v4').join('');
      const pin = values[index] === null ? '' : `<g transform="translate(${xy(index)})">
        <circle r="8" fill="currentColor" opacity=".15"/><circle r="4" class="mr-dot"/></g>`;
      // The SVG contains only locally formatted numeric coordinates, times and amounts.
      plot.innerHTML = `<svg width="100%" height="100%" viewBox="0 0 ${width} ${height}" aria-hidden="true">
        <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">
          <stop stop-color="currentColor" stop-opacity=".19"/><stop offset="1" stop-color="currentColor" stop-opacity=".015"/>
        </linearGradient></defs>
        ${grid.join('')}<path d="M${left} ${bottom + 7}H${right}" class="mr-rule"/>
        ${paths.join('')}<path d="${gaps}" class="mr-gap"/>
        <path d="M${selected} 4V${bottom + 7}" class="mr-cursor"/>${pin}
        ${amounts.length ? '' : `<text x="50%" y="46%" text-anchor="middle">暂无可用市值</text>`}
      </svg>`;
      get('note').textContent = values[index] === null
        ? amounts.length ? '此刻无有效报价，曲线保留上次可用的持仓范围' : '此刻无有效报价，市值留空'
        : !span ? '已记录首个样本，等待下一分钟'
        : missing.length || runs.length > 1 ? '只连同一组持仓的连续样本，缺价或采样中断处留空'
        : '拖动曲线或使用方向键逐条查看';
    }

    function render() {
      const point = points[index];
      const active = timer !== null;
      const amount = value(point);
      const title = point && !point.complete && amount !== null ? '部分持仓市值' : '持仓市值';
      const price = amount === null ? '—' : '¥' + money.format(amount);
      get('title').textContent = title;
      get('amount').textContent = price;
      get('state').textContent = point ? (live ? '最新' : active ? '回放中' : '回看') + ' · ' + clock(point.at) : '';
      get('coverage').textContent = point ? [
        '可用 ' + point.covered + '/' + point.total + ' 项',
        Number.isFinite(point.coverageRatio) ? '成本覆盖 ' + (point.coverageRatio * 100).toFixed(1) + '%' : '',
        point.estimated ? '估算 ' + point.estimated + ' 项' : '',
      ].filter(Boolean).join(' · ') : '';
      get('index').textContent = point ? (index + 1) + ' / ' + points.length : '';
      play.textContent = active ? 'Ⅱ 暂停' : '▶ 回放';
      play.disabled = points.length < 2;
      prev.disabled = index < 1;
      next.disabled = index >= points.length - 1;
      latest.disabled = live;
      panel.dataset.live = String(live);
      plot.tabIndex = points.length > 1 ? 0 : -1;
      plot.setAttribute('aria-disabled', String(points.length < 2));
      plot.setAttribute('aria-valuemax', String(Math.max(0, points.length - 1)));
      plot.setAttribute('aria-valuenow', String(Math.max(0, index)));
      if (point) {
        plot.setAttribute('aria-valuetext', clock(point.at) + ' ' + title + ' ' + price);
        draw();
      } else {
        plot.textContent = hidden ? '隐私模式已隐藏组合分时' : '等待首条估值记录';
        plot.setAttribute('aria-valuetext', plot.textContent);
        get('note').textContent = '';
      }
      onSelect(point || null, { index, live, playing: active, points });
    }

    function stop() {
      clearInterval(timer);
      timer = null;
    }
    function pause() {
      if (timer === null) return;
      stop();
      render();
    }
    function seek(i, follow = false) {
      if (!points.length) return;
      stop();
      index = Math.min(points.length - 1, Math.max(0, i));
      live = follow;
      render();
    }
    function toggle() {
      if (timer !== null) return pause();
      if (points.length < 2) return;
      if (index === points.length - 1) index = 0;
      live = false;
      timer = setInterval(() => {
        index++;
        if (index >= points.length - 1) stop();
        render();
      }, 500);
      render();
    }
    function update(input, options = {}) {
      if (disposed) return;
      const selected = points[index];
      hidden = !!options.privacy;
      points = hidden ? [] : samples(input || []);
      const keep = !live && selected && fingerprint === options.fingerprint
        ? points.findIndex(p => minute(p) === minute(selected)) : -1;
      fingerprint = options.fingerprint;
      live = keep < 0;
      index = live ? points.length - 1 : keep;
      if (live || index >= points.length - 1) stop();
      if (!points.length) drag = null;
      render();
    }

    play.onclick = toggle;
    prev.onclick = () => seek(index - 1);
    next.onclick = () => seek(index + 1);
    latest.onclick = () => seek(points.length - 1, true);
    plot.onkeydown = event => {
      if (points.length < 2) return;
      const targets = { Home: 0, End: points.length - 1, ArrowLeft: index - 1, ArrowRight: index + 1,
        ArrowUp: index + 1, ArrowDown: index - 1, PageUp: index + 10, PageDown: index - 10 };
      if (event.key === ' ') { if (!event.repeat) toggle(); }
      else if (Object.hasOwn(targets, event.key)) seek(targets[event.key]);
      else return;
      event.preventDefault();
    };
    function scrub(event) {
      if (event.pointerId !== drag || points.length < 2) return;
      const { start, span, left, right } = bounds;
      const px = event.clientX - plot.getBoundingClientRect().left;
      const i = nearest(points, start + span * (px - left) / (right - left));
      if (i !== index || live || timer !== null) seek(i);
    }
    plot.onpointerdown = event => {
      if (points.length < 2 || event.button !== 0 || drag !== null) return;
      drag = event.pointerId;
      plot.setPointerCapture(drag);
      plot.focus({ preventScroll: true });
      scrub(event);
    };
    plot.onpointermove = scrub;
    plot.onlostpointercapture = event => { if (event.pointerId === drag) drag = null; };
    const observer = new ResizeObserver(draw);
    observer.observe(plot);
    const visibility = () => { if (document.hidden) pause(); };
    document.addEventListener('visibilitychange', visibility);
    return { update, pause, destroy() {
      disposed = true;
      stop();
      observer.disconnect();
      document.removeEventListener('visibilitychange', visibility);
      panel.remove();
      points = [];
    } };
  };
})();
