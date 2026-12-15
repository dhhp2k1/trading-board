/* Analysis is transient. No edits or simulated trades enter the ledger. */
(() => {
  'use strict';
  const dialog = document.querySelector('#review');
  const body = dialog.querySelector('#review-body');
  const esc = escapeHtml;
  const cash = new Set();
  const pnl = n => '<b class="' + signClass(n) + '">' + fmtMoney(n, true) + '</b>';
  const sum = (rows, fn) => rows.reduce((total, row) => total + fn(row), 0);
  const label = r => esc(r.name) + '<small>' + esc([r.code, r.account].filter(Boolean).join(' · ')) + '</small>';
  const cards = entries => '<section>' + entries.map(([name, value]) =>
    '<div>' + name + '<strong>' + value + '</strong></div>').join('') + '</section>';
  const table = (heads, lines) => '<div class="rv-scroll"><table><thead><tr>' +
    heads.map(h => '<th>' + h + '</th>').join('') + '</tr></thead><tbody>' +
    lines.map(line => '<tr>' + line.map(cell => '<td>' + cell + '</td>').join('') + '</tr>').join('') +
    '</tbody></table></div>';
  let tab, review, exposure, generation = 0, revision, group = 'company', side = 'all';

  function renderReview() {
    const { start, end, rows, excluded, dates } = review;
    if (!start) return '<p>历史价格还不足两个日期。请等待看板取得收盘价或确认净值后重试。</p>';
    const selector = (name, value) => '<select aria-label="' + name + '">' +
      dates.map(d => '<option' + (value === d ? ' selected' : '') + '>' + esc(d) + '</option>').join('') + '</select>';
    let html = '<div class="rv-tools">起点 ' + selector('起点', start) + ' 至 ' + selector('终点', end) +
      '<button data-action="dates">计算</button>可比 ' + rows.length + ' 项</div>';
    if (excluded.length) html += '<details><summary>未计入 ' + excluded.length + ' 项 · 查看原因</summary>' +
      table(['产品', '原因'], excluded.map(r => [label(r), esc(r.reason)])) + '</details>';
    if (!rows.length) return html + '<p>没有可比持仓，请调整日期。</p>';
    if (tab === 'parallel') {
      const actual = sum(rows, r => r.actual);
      const frozen = sum(rows, r => cash.has(r.id) ? 0 : r.frozen);
      const removed = sum(rows, r => cash.has(r.id) ? r.opening : 0);
      html += cards([['实际操作盈亏', pnl(actual)], ['平行组合盈亏', pnl(frozen)], ['实际 − 平行', pnl(actual - frozen)]]) +
        '<div class="rv-tools">冻结起点份额 · 勾选后转为零息现金 ' + fmtMoney(removed) +
        '<button data-action="reset">全部冻结</button></div>' +
        table(['转现金', '持仓', '起点市值', '实际盈亏', '平行盈亏', '实际 − 平行'],
          rows.map((r, i) => {
            const value = cash.has(r.id) ? 0 : r.frozen;
            return ['<input type="checkbox" aria-label="转现金 ' + esc(r.name) + '" data-row="' + i + '"' +
              (cash.has(r.id) ? ' checked' : '') + (r.units ? '' : ' disabled') + '>', label(r),
              fmtMoney(r.opening), pnl(r.actual), pnl(value), pnl(r.actual - value)];
          })) + '<p>平行组合忽略起点之后的全部交易。转现金按起点市值计算，不另计模拟卖出费。实际盈亏已扣净投入及成交费用。</p>';
    } else {
      const trades = rows.flatMap(r => r.trades.map(t => ({ ...t, asset: r })))
        .filter(t => side === 'all' || t.side === side)
        .sort((a, b) => b.date.localeCompare(a.date) || b.sequence - a.sequence);
      html += '<div class="rv-tools">' + [['all','全部成交'],['buy','买入'],['sell','卖出']].map(([k,n]) =>
        '<button data-side="' + k + '" aria-pressed="' + (side === k) + '">' + n + '</button>').join('') + '</div>';
      html += trades.length ? cards([['成交笔数', trades.length], ['费用合计', fmtMoney(sum(trades, t => t.fee))],
        ['相对不交易的影响', pnl(sum(trades, t => t.delta))]]) +
        table(['成交日', '产品', '方向', '份额', '成交额', '费用', '终点价', '净影响'],
          trades.map(t => [esc(t.date), label(t.asset) + (t.note ? '<small>' + esc(t.note) + '</small>' : ''),
            t.side === 'buy' ? '买入' : '卖出', t.shares, fmtMoney(t.amount), fmtMoney(t.fee), t.asset.price, pnl(t.delta)]))
        : '<p>此区间没有符合条件的可比成交。</p>';
      html += '<p>买入按终点市值减成交额，卖出按成交额减终点市值，均扣费用。全部成交净影响等于未转现金时的实际与冻结盈亏之差。</p>';
    }
    return html + '<p>起点收盘后至终点收盘，场内用不复权收盘价，场外用单位净值。仅限本地已有报价，不含分红、拆分调整或现金利息。只读模拟。</p>';
  }

  function renderExposure() {
    const { funds, reports, industryDate } = exposure;
    const groups = new Map(), sources = [];
    let base = 0, known = 0, classified = 0, missing = 0;
    for (const h of state.holdings) {
      if (!(h.shares > 0) || !Object.hasOwn(funds, h.id)) continue;
      const report = reports[funds[h.id]];
      const q = state.valuations[h.id]?.confirmed;
      const value = q?.price * h.shares;
      const priced = value > 0 && Number.isFinite(value) && q.date && !q.fallback;
      if (priced) base += value;
      else missing++;
      const stocks = report?.stocks || [];
      sources.push([label(h), priced ? fmtMoney(value) + '<small>' + esc(q.date) + (q.stale ? ' · 滞后' : '') + '</small>' : '缺净值',
        report ? esc(report.date) : '未取得', stocks.length, report ? sum(stocks, s => s.pct).toFixed(2) + '%' : '—']);
      if (!priced) continue;
      for (const s of stocks) {
        const amount = value * s.pct / 100;
        known += amount;
        if (s.industry) classified += amount;
        const key = group === 'company' ? s.code : s.industry;
        if (!key) continue;
        if (!groups.has(key)) groups.set(key, { name: group === 'company' ? s.name + ' · ' + key : key, amount: 0, parts: [] });
        const item = groups.get(key);
        item.amount += amount;
        item.parts.push([label(h), esc(report.date), esc(s.name), s.pct + '%', fmtMoney(amount)]);
      }
    }
    if (!sources.length) return '<p>暂无可识别的 ETF 或场外基金。</p>';
    const pct = n => base ? (100 * n / base).toFixed(2) + '%' : '—';
    const mapped = group === 'company' ? known : classified;
    return '<div class="rv-tools"><button data-group="company" aria-pressed="' + (group === 'company') +
      '">公司</button><button data-group="industry" aria-pressed="' + (group === 'industry') +
      '">申万二级行业</button><button data-action="reload">重试缺失披露</button></div>' +
      cards([['有净值的基金市值', fmtMoney(base)], ['已识别占比', pct(mapped)], ['未识别金额', base ? fmtMoney(Math.max(0, base - mapped)) : '—']]) +
      '<p>天天基金股票投资明细 × 各基金最近确认净值市值。报告期和估值日可能不同，仅作暴露估算。缺净值 ' + missing +
      ' 项不进分母。不含直持股票，不递归穿透联接基金。按股票代码合并，同一公司不同证券分列。</p>' +
      '<details><summary>基金明细与报告截止日 · ' + sources.length + ' 项</summary>' +
      table(['持仓', '净值市值 / 日期', '报告截止日', '股票数', '披露权重'], sources) + '</details>' +
      (group === 'industry' ? '<p>申万分类快照 ' + esc(industryDate) + ' · 已披露股票中未匹配行业 ' + fmtMoney(known - classified) + '</p>' : '') +
      (groups.size ? [...groups.values()].sort((a,b) => b.amount - a.amount).map(item =>
        '<details><summary><span>' + esc(item.name) + '</span><b>' + fmtMoney(item.amount) + ' · ' + pct(item.amount) +
        '</b><meter aria-label="市值占比" min="0" max="' + base + '" value="' + item.amount + '"></meter></summary>' +
        table(['来源', '报告截止日', '股票', '基金内权重', '折算金额'], item.parts) + '</details>').join('')
        : '<p>没有可计算的披露明细，可展开基金明细检查报告与净值。</p>');
  }

  async function show(next, path = '') {
    const token = ++generation;
    tab = next;
    for (const b of dialog.querySelectorAll('[data-tab]')) b.setAttribute('aria-pressed', b.dataset.tab === tab);
    if (state.privacy || state.demo || !state.ready) {
      body.textContent = state.privacy ? '隐私模式下暂停组合分析。' : '请先加载本地账本。';
      return;
    }
    revision = state.revision;
    const look = tab === 'exposure';
    try {
      if (path || !(look ? exposure : review)) {
        body.textContent = look ? '正在读取基金披露明细…' : '正在核对历史价格与成交…';
        const data = await portfolioApi.call(path || (look ? '/exposure' : '/review'));
        if (!dialog.open || generation !== token || state.privacy) return;
        if (data.privacy) throw new Error('账本处于隐私模式');
        if (data.revision !== state.revision) throw new Error('账本已变化，请刷新持仓');
        if (look) exposure = data;
        else { review = data; cash.clear(); }
      }
      body.innerHTML = look ? renderExposure() : renderReview();
    } catch (e) {
      if (generation === token) body.textContent = e.message + ' · 点击上方标签重试';
    }
  }
  function reset() {
    generation++;
    review = exposure = null;
    cash.clear();
    body.replaceChildren();
  }
  document.querySelector('#open-review').onclick = () => {
    dialog.showModal();
    side = 'all';
    show('parallel');
  };
  dialog.querySelector('#review-close').onclick = () => dialog.close();
  dialog.onclose = reset;
  dialog.onclick = e => {
    const b = e.target.closest('button');
    if (!b || !dialog.open) return;
    const { action, group: mode, tab: next, side: filter } = b.dataset;
    if (next) return show(next);
    if (mode) group = mode;
    if (filter) side = filter;
    if (action === 'reset') cash.clear();
    if (action === 'reload') exposure = null;
    if (action === 'dates') {
      const [a, z] = body.querySelectorAll('select');
      if (a.value >= z.value) {
        z.setCustomValidity('终点须晚于起点');
        z.reportValidity();
        return;
      }
      return show(tab, '/review/' + a.value + '/' + z.value);
    }
    show(tab);
  };
  body.onchange = e => {
    if (e.target.matches('select')) {
      const [a, z] = body.querySelectorAll('select');
      z.setCustomValidity('');
      const changed = a.value !== review.start || z.value !== review.end;
      for (const el of body.children) {
        if (el !== a.parentElement) el.hidden = changed;
      }
      a.parentElement.lastChild.textContent = changed ? '点击计算以更新区间' : '可比 ' + review.rows.length + ' 项';
      return;
    }
    const i = e.target.dataset.row;
    if (i === undefined) return;
    const key = review.rows[i].id;
    if (e.target.checked) cash.add(key);
    else cash.delete(key);
    const top = body.scrollTop;
    show(tab);
    body.scrollTop = top;
  };
  window.reviewPanel = { sync() {
    if (dialog.open && (state.privacy || state.demo || state.revision !== revision)) {
      reset();
      dialog.close();
    }
  }};
})();
