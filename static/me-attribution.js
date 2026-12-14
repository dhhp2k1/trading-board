/* ME replay compares saved marks only. No quote requests or estimated opening prices. */
(() => {
  'use strict';

  const instances = new WeakMap();
  const money = new Intl.NumberFormat('zh-CN', {
    minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero'
  });
  const clock = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit'
  });
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' });
  const reasons = new Map(Object.entries({
    missing: '缺少报价', stale: '报价滞后', delayed: '延时报价', fallback: '使用回退价',
    incompleteEstimate: '估算覆盖不足', incomplete: '估算覆盖不足', partial: '估算覆盖不足', missingBaseline: '缺少可比基准',
    ledgerDiscontinuity: '期间有校准或归档', noExposure: '期间无持仓', unknown: '时间未知'
  }));
  const valid = item => item?.valid === true && Number.isFinite(item.marketValue);
  const unavailable = item => reasons.get(item?.status) || reasons.get(item?.periodReason) || '无有效估值';
  const byImpact = (a, b) => Math.abs(b.pnl) - Math.abs(a.pnl) || b.pnl - a.pnl;
  const sameSession = (a, b) => Number.isFinite(a?.at) && Number.isFinite(b?.at)
    && a.at < b.at && day.format(a.at) === day.format(b.at)
    && (a.fingerprint || b.fingerprint ? a.fingerprint === b.fingerprint : a.revision === b.revision);
  const methods = new Map(Object.entries({
    market: '场内行情', close: '场内收盘', 'etf-proxy': '场外估算',
    'public-estimate': '场外估算', 'special-provider': '场外估算'
  }));
  const periodOf = item => {
    const { periodStartDate: start, periodEndDate: end } = item;
    const method = item.method === 'nav' ? (item.channel === '场内' ? '场内基金净值' : '场外确认净值')
      : methods.get(item.method);
    return method && valid(item) && Number.isFinite(item.periodPnl) && !item.periodReason && start && end && start < end
      ? method + ' · ' + start + ' → ' + end : null;
  };

  function aggregate(rows, group) {
    if (group === 'holding') return rows.sort(byImpact);
    const groups = new Map();
    for (const row of rows) {
      const { item } = row;
      const account = group === 'account';
      const name = account ? item.account || '未指定账户' : item.underlying || item.name || item.code;
      const key = account ? item.account || '' : item.underlying ? 'u:' + item.underlying : 'h:' + item.id;
      if (!groups.has(key)) groups.set(key, { key, name, children: [], pnl: 0 });
      const entry = groups.get(key);
      entry.children.push(row);
      entry.pnl += row.pnl;
    }
    return [...groups.values()].sort(byImpact);
  }

  function calculate({ point, baseline, privacy }, { mode, period, group = 'holding' } = {}) {
    if (privacy || point?.privacy || baseline?.privacy || !point?.items?.length) return null;
    const canCompare = sameSession(baseline, point) && Array.isArray(baseline.items);
    const sample = canCompare && mode !== 'period';
    const earlier = new Map(sample ? baseline.items.map(item => [item.id, item]) : []);
    const periods = [...new Set(point.items.map(periodOf).filter(Boolean))]
      .sort((a, b) => b.slice(-10).localeCompare(a.slice(-10)) || b.slice(-23).localeCompare(a.slice(-23)) || a.localeCompare(b, 'zh-CN'));
    const selected = periods.includes(period) ? period : periods[0];
    let positive = 0, negative = 0;
    const included = [], excluded = [];
    for (const item of point.items) {
      const previous = earlier.get(item.id);
      let reason = '';
      if (!valid(item)) reason = unavailable(item);
      else if (sample) {
        if (!previous) reason = '起点未持有';
        else if (!valid(previous)) reason = '起点' + unavailable(previous);
        else if (!item.method || previous.method !== item.method) reason = '估值方式变化';
      } else if (!periodOf(item)) reason = reasons.get(item.periodReason) || '缺少可比期间';
      else if (periodOf(item) !== selected) reason = periodOf(item);
      if (reason) {
        excluded.push({ item, reason });
        continue;
      }
      const pnl = sample ? item.marketValue - previous.marketValue : item.periodPnl;
      included.push({ item, pnl });
      if (pnl > 0) positive += pnl;
      else negative += pnl;
    }
    return {
      sample, canCompare, periods, selected, positive, negative,
      net: included.length ? positive + negative : null, covered: included.length,
      total: point.items.length, excluded, rows: aggregate(included, group)
    };
  }

  function node(tag, className, text) {
    const el = document.createElement(tag);
    el.className = className;
    if (text != null) el.textContent = text;
    return el;
  }

  function amount(value) {
    const sign = value >= .005 ? 'text-up' : value <= -.005 ? 'text-down' : '';
    return node('strong', 'mono ' + sign, value === null ? '—' : money.format(value));
  }

  function holdingLink(item, onSelect) {
    const label = node(onSelect ? 'button' : 'span', 'mea-name');
    if (onSelect) {
      label.type = 'button';
      label.dataset.holding = item.id;
      label.onclick = () => onSelect(item.id);
    }
    const info = [item.code, item.account, item.status === 'estimated' ? '估算' : ''].filter(Boolean).join(' · ');
    label.append(node('span', '', item.name || item.code), node('small', '', info));
    label.title = [item.name, info].filter(Boolean).join(' · ');
    return label;
  }

  function makeRow(row, peak, onSelect) {
    const line = node(row.children ? 'summary' : 'div', 'mea-line');
    line.append(row.children ? node('span', 'mea-name', row.name + ' · ' + row.children.length + ' 项')
      : holdingLink(row.item, onSelect));
    const bar = node('span', 'mea-track');
    const fill = node('i', row.pnl < 0 ? 'mea-loss' : 'mea-gain');
    fill.style.width = (peak ? 50 * Math.abs(row.pnl) / peak : 0) + '%';
    bar.append(fill);
    line.append(bar, amount(row.pnl));
    if (!row.children) return line;
    const details = node('details', 'mea-group');
    details.dataset.group = row.key;
    line.title = row.name;
    details.append(line);
    for (const child of row.children.sort(byImpact)) {
      const sub = node('div', 'mea-sub');
      sub.append(holdingLink(child.item, onSelect), amount(child.pnl));
      details.append(sub);
    }
    return details;
  }

  function render(container, options) {
    const prefs = instances.get(container) || { group: 'holding' };
    const hidden = options.privacy || options.point?.privacy || options.baseline?.privacy ||
      container.ownerDocument.documentElement.dataset.privacy === 'true';
    container.classList.add('me-attribution');
    if (hidden || !options.point?.items?.length) {
      if (hidden) instances.delete(container);
      container.replaceChildren(node('h3', '', '盈亏归因'), node('p', 'mea-note', hidden ? '隐私模式已隐藏归因' : '等待有效持仓快照'));
      return;
    }
    instances.set(container, prefs);
    const { point, baseline, onSelect } = options;
    const result = calculate(options, prefs);
    const refresh = () => render(container, options);
    // Keep controls mounted: replacing a select on each tick closes its open menu.
    let header = container.querySelector('.mea-head');
    if (!header) {
      header = node('div', 'mea-head');
      header.append(node('h3', '', '盈亏归因'));
      for (const [mode, label] of [['sample', '区间市值差'], ['period', '行情期间']]) {
        const button = node('button', 'mea-mode', label);
        button.type = 'button';
        button.dataset.mode = mode;
        header.append(button);
      }
      const toolbar = node('div', 'mea-tools');
      const grouping = node('select', '');
      grouping.setAttribute('aria-label', '归因分组');
      for (const [key, value] of [['holding', '按持仓'], ['account', '按账户'], ['underlying', '按底层']]) {
        grouping.append(new Option(value, key, false, key === prefs.group));
      }
      toolbar.append(node('span', ''), grouping);
      container.replaceChildren(header, node('div', 'mea-period'), node('div', 'mea-totals'), toolbar,
        node('div', 'mea-rows'), node('details', 'mea-excluded'));
    }
    for (const button of header.querySelectorAll('button')) {
      const mode = button.dataset.mode;
      button.disabled = mode === 'sample' && !result.canCompare;
      button.setAttribute('aria-pressed', String(result.sample === (mode === 'sample')));
      button.title = button.disabled ? '需要更早的同日可比快照' : '';
      button.onclick = () => { prefs.mode = mode; refresh(); };
    }
    const period = container.querySelector('.mea-period');
    if (result.sample) {
      if (options.starts?.length && options.onStart) {
        let select = period.querySelector('select[data-start]');
        if (!select) {
          select = node('select', '');
          select.dataset.start = '1';
          select.setAttribute('aria-label', '区间起点');
          period.replaceChildren(node('span', '', '从 '), select, node('span', ''));
        }
        if (select.length !== options.starts.length || options.starts.some((p, i) => Number(select.options[i].value) !== p.at)) {
          select.replaceChildren(...options.starts.map(p => new Option(clock.format(p.at), String(p.at))));
        }
        select.value = String(baseline.at);
        select.onchange = () => options.onStart(Number(select.value));
        period.lastChild.textContent = ' 至 ' + clock.format(point.at);
      } else {
        period.textContent = day.format(point.at) + ' · ' + clock.format(baseline.at) + ' → ' + clock.format(point.at);
      }
    } else if (result.periods.length > 1) {
      const select = period.querySelector('select:not([data-start])') || node('select', '');
      select.setAttribute('aria-label', '可比期间');
      if (select.length !== result.periods.length || result.periods.some((key, i) => select.options[i].value !== key)) {
        select.replaceChildren(...result.periods.map(value => new Option(value, value)));
      }
      if (select.value !== result.selected) select.value = result.selected;
      select.onchange = () => { prefs.period = select.value; refresh(); };
      if (!select.isConnected) period.replaceChildren(select);
    } else period.textContent = result.selected || '暂无可比期间';
    const totals = container.querySelector('.mea-totals');
    totals.replaceChildren();
    for (const [label, value] of [['净贡献', result.net], ['盈利持仓', result.positive], ['亏损持仓', result.negative]]) {
      const cell = node('div', '');
      cell.append(node('small', '', label + '（元）'), amount(result.covered ? value : null));
      totals.append(cell);
    }
    container.querySelector('.mea-tools span').textContent = '可比 ' + result.covered + '/' + result.total + ' 项';
    const grouping = container.querySelector('.mea-tools select');
    grouping.onchange = () => { prefs.group = grouping.value; refresh(); };
    const list = container.querySelector('.mea-rows');
    const excluded = container.querySelector('.mea-excluded');
    const top = list.scrollTop, excludedTop = excluded.scrollTop;
    const focused = container.ownerDocument.activeElement;
    const restore = list.contains(focused) || excluded.contains(focused);
    const open = new Set([...list.querySelectorAll('details[open]')].map(el => el.dataset.group));
    const peak = Math.abs(result.rows[0]?.pnl || 0);
    list.replaceChildren(...result.rows.map(row => {
      const line = makeRow(row, peak, onSelect);
      if (row.children && open.has(row.key)) line.open = true;
      return line;
    }));
    excluded.hidden = !result.excluded.length;
    if (!result.covered) excluded.open = true;
    excluded.replaceChildren(node('summary', '', result.excluded.length + ' 项未计入'));
    for (const { item, reason } of result.excluded) {
      const row = node('div', 'mea-sub');
      row.append(holdingLink(item, onSelect), node('span', '', reason));
      excluded.append(row);
    }
    if (restore) {
      const next = focused.tagName === 'BUTTON'
        ? [...container.querySelectorAll('button[data-holding]')].find(el => el.dataset.holding === focused.dataset.holding)
        : [...container.querySelectorAll('summary')].find(el => el.parentElement.dataset.group === focused.parentElement?.dataset.group);
      (next || grouping).focus({ preventScroll: true });
    }
    list.scrollTop = top;
    excluded.scrollTop = excludedTop;
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { calculate, render };
  if (typeof window !== 'undefined') window.MeAttribution = { render };
})();
