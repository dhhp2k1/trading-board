'use strict';

// The clipboard and preview stay in this dialog. Only the undo token survives closing it.
(() => {
  let lastBatch;
  const dialog = document.createElement('dialog');
  dialog.id = 'reconcile';
  dialog.setAttribute('aria-labelledby', 'rc-title');
  document.body.append(dialog);
  const get = id => dialog.querySelector('#rc-' + id);
  let draft, preview, busy = false;

  function blocked() {
    if (state.demo) return '批量对账仅适用于本地账本';
    if (!state.ready) return '请等持仓读取完成后再对账';
    if (state.privacy) return '核对差异需要显示份额和成本，请先关闭隐私模式';
    if (pendingWrite) return '账本正在保存，请稍后再试';
    if (state.inlineCalibrate || state.editingTargets || state.activeDrawer) return '请先完成当前编辑再对账';
    return '';
  }

  function close() {
    dialog.close();
    dialog.replaceChildren();
    draft = preview = null;
  }
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (!busy) close();
  });
  // Embedded privacy can also change via a message from the parent window.
  new MutationObserver(() => {
    if (dialog.open && state.privacy) close();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-privacy'] });

  function layout(title, body, actions) {
    dialog.innerHTML = `
      <h2 id="rc-title">${title}</h2>
      ${body}
      <div id="rc-status" role="status"></div>
      <div class="rc-actions">
        <button id="rc-close" class="btn-outline">关闭</button>${actions}
      </div>`;
    get('close').onclick = close;
  }

  function edit() {
    preview = null;
    if (lastBatch && Math.max(minimumRevision, state.revision) > lastBatch.revision) lastBatch = null;
    layout('粘贴持仓对账', `
      <p id="rc-guide">从 Excel 或券商复制含表头的人民币持仓。必填代码、份额和成本价（或总成本），两种成本同时提供时以总成本为准。</p>
      <textarea id="rc-text" class="mono" aria-label="持仓表" aria-describedby="rc-guide" autofocus
        spellcheck="false" autocomplete="off" wrap="off" placeholder="账户&#9;渠道&#9;代码&#9;名称&#9;份额&#9;成本价&#10;主账户&#9;场内&#9;513180&#9;恒生科技ETF&#9;1000&#9;0.562"></textarea>
      <div class="rc-fields">
        <label>默认账户<input id="rc-account" list="rc-accounts" placeholder="自动匹配" autocomplete="off"></label>
        <datalist id="rc-accounts"></datalist>
        <label>默认渠道<select id="rc-channel"><option value="">自动匹配</option><option>场内</option><option>场外</option></select></label>
      </div>
      <p>表内账户和渠道优先。新增六位代码请指定渠道。未列出的持仓保留，份额填 0 表示清仓。</p>
      <button id="rc-fill" class="btn-outline">载入当前持仓模板</button>
      <button id="rc-header" class="btn-outline">插入新增持仓表头</button>`,
      `${lastBatch ? '<button id="rc-undo" class="btn-outline">撤销上次对账</button>' : ''}
       <button id="rc-preview" class="btn-ink">核对差异</button>`);
    for (const account of new Set(state.holdings.map(h => h.account).filter(Boolean))) {
      get('accounts').append(new Option(account, account));
    }
    get('text').value = draft.text;
    get('account').value = draft.account;
    get('channel').value = draft.channel;
    function fill(current) {
      const text = get('text');
      if (text.value.trim() && !confirm('替换当前输入内容？已保存的账本不会改变。')) return;
      const cells = row => row.map(v => /["\t\n\r]/.test(String(v)) ? '"' + String(v).replaceAll('"','""') + '"' : v).join('\t');
      const rows = current ? state.holdings.filter(h=>h.shares>0).map(h=>
        cells([h.account || '', h.channel, h.code, h.name, h.shares, h.totalCost])) : [];
      text.value = [cells(['账户','渠道','代码','名称','份额',current?'总成本':'成本价']),...rows].join('\n')+'\n';
      text.focus();
      get('status').textContent = current ? '已载入 '+rows.length+' 项，可直接修改份额和总成本后核对。' : '每行一项，列之间用制表符分隔。';
    }
    get('fill').onclick = () => fill(true);
    get('header').onclick = () => fill(false);
    if (lastBatch) get('undo').onclick = undo;
    get('preview').onclick = () => {
      draft = { text: get('text').value, account: get('account').value.trim(), channel: get('channel').value };
      if (!draft.text.trim()) {
        get('status').textContent = '请先粘贴含表头的持仓表';
        get('text').focus();
        return;
      }
      request({ action: 'preview', ...draft });
    };
    get('text').focus();
  }

  function difference(row, key) {
    const before = row.before?.[key], after = row.after[key];
    const old = before != null && before !== after ? `<small>${escapeHtml(before)} → </small>` : '';
    return `<td class="mono">${old}${escapeHtml(after)}</td>`;
  }

  function review() {
    const { changes, date, unchanged, revision, token } = preview;
    const count = changes.length;
    const clearing = changes.filter(row => Number(row.after.shares) === 0).length;
    const added = changes.filter(row=>!row.before).length;
    const delta = changes.reduce((net,row)=>net+Number(row.after.totalCost)-Number(row.before?.totalCost||0),0);
    const rows = changes.map(row => `
      <tr>
        <td>${!row.before ? '新增' : Number(row.after.shares) === 0 ? '清仓' : '调整'}</td>
        <td>${escapeHtml(row.name)}<small>${escapeHtml(row.code)} · ${escapeHtml(row.channel)}</small></td>
        <td>${escapeHtml(row.account || '未指定')}</td>
        ${difference(row, 'shares')}${difference(row, 'avgCost')}${difference(row, 'totalCost')}
      </tr>`).join('');
    layout(count ? `核对 ${count} 项变化` : '持仓一致，无需校准', `
      <p>${escapeHtml(date)} · ${escapeHtml(unchanged)} 项无变化。未列出项保留。仅校准持仓，不补录买卖。</p>
      ${count ? `<p>新增 ${added} · 调整 ${count-added-clearing} · 清仓 ${clearing} · 涉及 ${new Set(changes.map(r=>r.account||'')).size} 个账户 · 持仓总成本变化 ${fmtMoney(delta,true)}</p>` : ''}
      ${count ? `<div class="rc-grid" tabindex="0"><table aria-label="对账前后差异">
        <thead><tr><th>变更</th><th>持仓</th><th>账户</th><th>份额</th><th>成本价</th><th>总成本</th></tr></thead>
        <tbody>${rows}</tbody></table></div>` : ''}
      ${clearing ? `<label><input type="checkbox" id="rc-clear"> 我确认将其中 ${clearing} 项持仓清零</label>` : ''}`,
      `<button id="rc-back" class="btn-outline">返回修改</button>
       ${count ? `<button id="rc-apply" class="btn-ink">确认校准 ${count} 项</button>` : ''}`);
    get('back').onclick = edit;
    get('back').focus();
    if (!count) return;
    const apply = get('apply');
    if (clearing) {
      apply.disabled = true;
      get('clear').onchange = event => { apply.disabled = !event.target.checked; };
    }
    apply.onclick = () => request({ action: 'apply', ...draft, revision, token });
  }

  function undo() {
    if (lastBatch && confirm(`撤销上次对账的全部 ${lastBatch.count} 项变化？`)) {
      request({ action: 'undo', token: lastBatch.token, revision: lastBatch.revision });
    }
  }

  async function request(payload) {
    if (busy) return;
    const reason = blocked();
    if (reason) { get('status').textContent = reason; return; }
    const write = payload.action !== 'preview';
    const count = preview?.changes.length;
    busy = true;
    if (write) pendingWrite = true;
    const controls = dialog.querySelectorAll('button:enabled, textarea, input, select');
    controls.forEach(el => { el.disabled = true; });
    get('status').textContent = write ? '正在保存账本…' : '正在核对…';
    try {
      await preferenceWrites;
      if (!dialog.open) return;
      const result = await portfolioApi.call('/reconcile', payload);
      if (!write) {
        if (!dialog.open) return;
        preview = result;
        review();
        return;
      }
      const revision = unwrapSnapshot(result).revision;
      minimumRevision = Math.max(minimumRevision, revision);
      const applied = payload.action === 'apply';
      lastBatch = applied && result.undoToken ? { token: result.undoToken, revision, count } : null;
      draft = preview = null;
      if (dialog.open) {
        layout(applied ? `已校准 ${count} 项持仓` : '已撤销整批对账',
          lastBatch ? '<p>可在本页撤销本批校准。刷新页面或修改账本后无法撤销。</p>' : '',
          lastBatch ? '<button id="rc-undo" class="btn-ink">整批撤销</button>' : '');
        if (lastBatch) get('undo').onclick = undo;
        get('close').focus();
        get('status').textContent = '正在刷新持仓估值…';
        if (lastBatch) get('undo').disabled = true;
      }
      const refreshed = await refreshSnapshot({ writePath: 'reconcile' });
      if (dialog.open) {
        get('status').textContent = refreshed ? '' : '账本已保存，等待估值刷新';
        if (lastBatch) get('undo').disabled = false;
      }
    } catch (error) {
      if (!dialog.open) return;
      if (write && error.status === 409) {
        lastBatch = null;
        draft ??= { text: '', account: '', channel: '' };
        edit();
      }
      get('status').textContent = write && !error.status
        ? '保存结果未知，请先刷新账本核实。' + error.message : error.message;
    } finally {
      controls.forEach(el => { el.disabled = false; });
      if (write) pendingWrite = false;
      busy = false;
    }
  }

  window.openReconcile = (text = '') => {
    if (busy || dialog.open) return;
    const reason = blocked();
    if (reason) return showToast(reason);
    draft = { text, account: '', channel: '' };
    edit();
    dialog.showModal();
  };

  function onPaste(event) {
    if (document.documentElement.dataset.me === 'on' || event.defaultPrevented || event.target.isContentEditable || event.target.closest('input, textarea, select')
        || document.querySelector('dialog[open]') || blocked()) return;
    const text = event.clipboardData?.getData('text/plain');
    if (text && /[\t,]/.test(text) && /[\r\n]/.test(text)) {
      event.preventDefault();
      window.openReconcile(text);
    }
  }
  document.addEventListener('paste', onPaste);
  // The toolbar may still have focus after entering the embedded workspace.
  if (embed && window.parent !== window && window.frameElement?.id === 'terminalCockpit') {
    const host = window.parent.document;
    const signal = new AbortController();
    host.addEventListener('paste', event => {
      if (host.body.classList.contains('terminal-overview') && !host.body.classList.contains('mini')
          && !host.querySelector('dialog[open]')) onPaste(event);
    }, { signal: signal.signal });
    window.addEventListener('pagehide', () => signal.abort(), { once: true });
  }
})();
