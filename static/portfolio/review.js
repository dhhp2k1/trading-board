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

  let proxy = true, links = {}, draft = '', focus = '', visibleGroups = [];
  function exposureBreakdown(item) {
    const bySource=new Map();
    for(const part of item.parts) {
      const source=bySource.get(part.h.id) || {h:part.h,amount:0,estimate:0};
      source.amount+=part.amount;
      if(part.estimated) source.estimate+=part.amount;
      bySource.set(part.h.id,source);
    }
    const totals=[...bySource.values()].sort((a,b)=>b.amount-a.amount).map(x=>[
      label(x.h),fmtMoney(x.amount-x.estimate),fmtMoney(x.estimate),fmtMoney(x.amount),
      (100*x.amount/item.amount).toFixed(2)+'%']);
    const parts=item.parts.slice().sort((a,b)=>b.amount-a.amount).map(p=>[label(p.h),
      esc(p.s.name)+'<small>'+esc(p.code)+'</small>',esc(p.path.join(' → ')),p.estimated?'估算':'披露/直持',fmtMoney(p.amount)]);
    const detail=table(['来源持仓','底层证券','报告日与逐层权重','依据','折算金额'],parts);
    return item.parts.length===bySource.size && item.parts.length<=10 ? detail :
      table(['来源持仓','披露与直持','指数估算','合计','贡献占比'],totals)+
      '<details><summary>展开逐层权重 · '+parts.length+' 条</summary>'+detail+'</details>';
  }
  body.addEventListener('toggle', e=>{
    const el=e.target;
    if(!el.open || !el.matches('.px-item') || !body.contains(el) || state.privacy) return;
    const slot=el.querySelector('.px-content');
    if(slot && !slot.childElementCount) slot.innerHTML=exposureBreakdown(visibleGroups[Number(el.dataset.i)]);
  }, true);
  const dimensions = {company:'公司', industry:'行业', country:'国家地区', currency:'币种'};
  function renderExposure() {
    const positions = state.holdings.filter(h=>h.shares>0).map(h=>{
      const q=state.valuations[h.id]?.confirmed;
      const value=q?.date && !q.fallback && q.price>0 ? q.marketValue ?? q.price*h.shares : NaN;
      return {...h,value,day:q?.date,stale:q?.stale};
    });
    if (!positions.length) return '<p>暂无持仓。</p>';
    const {base,actual,estimate,missing,unknown,roots,top,overlap,groups,highlights,productValues} =
      portfolioExposure.calculate(positions, exposure, {group,links,proxy});
    const pct = n => base ? (100*n/base).toFixed(2)+'%' : '—';
    const products=roots.filter(r=>exposure.products?.[r.code]).map(r=>{
      const report=exposure.bonds?.[r.code];
      const parts=report?.bonds.map(b=>esc(b.name)+' '+esc(b.code)+' · '+b.pct+'% · '+
        fmtMoney(r.value*b.pct/100)).join('<br>');
      return [label(r.h),exposure.products[r.code]==='gold'?'黄金产品':'债券产品',fmtMoney(r.value),
        parts?esc(report.date)+'<br>'+parts:'未拆分'];
    });
    const featured = (mode,key,name) => '<button data-jump="'+mode+'" data-key="'+key+'">'+name+'<strong>'+
      (highlights[key]>0 ? fmtMoney(highlights[key]) : '未识别')+'</strong></button>';
    const sources = roots.map(r=>[label(r.h),esc(r.h.channel),Number.isFinite(r.value)?fmtMoney(r.value)+
      '<small>'+esc(r.h.day)+(r.h.stale?' · 滞后':'')+'</small>':'缺确认价格',
      esc([...r.dates].join(' / ')||'—'),fmtMoney(r.known),
      Number.isFinite(r.value) && !exposure.products?.[r.code]?fmtMoney(Math.max(0,r.value-r.known)):'—',esc([...r.issues].join('、')||'—')]);
    visibleGroups=groups;
    const rows = groups.map((item,i)=>{
      const key=group==='company' && item.name!==item.key ? ' · '+esc(item.key) : '';
      return '<details class="px-item" data-i="'+i+'" data-find="'+esc([item.name,item.key,...item.parts.map(p=>p.code)].join(' '))+'"'+
        (focus===item.key?' open':'')+'><summary>'+esc(item.name)+key+'<b>'+fmtMoney(item.amount)+' · '+pct(item.amount)+
        '</b><meter min="0" max="'+base+'" value="'+item.amount+'"></meter></summary>'+
        '<div class="px-content">'+(focus===item.key?exposureBreakdown(item):'')+'</div></details>';
    });
    return '<div class="rv-tools">'+Object.entries(dimensions).map(([k,v])=>
      '<button data-group="'+k+'" aria-pressed="'+(group===k)+'">'+v+'</button>').join('')+
      '<button data-action="proxy" aria-pressed="'+proxy+'">'+(proxy?'指数估算 · 切至纯披露':'纯披露 · 切至指数估算')+
      '</button><button data-action="reload">重试缺失数据</button></div>'+
      '<section class="px-featured">'+featured('company','NVDA','英伟达')+featured('country','美国','美国')+
        featured('industry','信息技术','信息技术')+'</section>'+
      cards([['可计价持仓',fmtMoney(base)],['披露与直持',fmtMoney(actual)],['指数估算',fmtMoney(estimate)],
        ['其他未识别 · '+dimensions[group],fmtMoney(unknown)],['前十家公司占比',pct(top)]])+
      (products.length?'<details><summary>黄金产品 '+fmtMoney(productValues.gold)+' · 债券产品 '+fmtMoney(productValues.bond)+
        ' · 查看明细</summary><p>按产品市值单列，未计入股票穿透或其他未识别。产品市值不等于纯黄金或纯债敞口。前五大债券按报告净值比例折算，不重复计入。</p>'+
        table(['持仓','类别','确认市值','债券披露与折算金额'],products)+'</details>':'')+
      '<p>按人民币确认市值折算，缺价 '+missing+' 项未计入。持仓报告与估值日可能不同，未知不等于零。'+
      (proxy?'优先使用指数权重，其次使用同指数 ETF 披露估算。联接逐层按披露比例折算，直接跟踪按设置比例（默认 100%）。缺口不放大。':'仅计入披露与直持。')+'</p>'+
      '<div class="rv-tools"><input type="search" id="px-search" placeholder="筛选当前维度或代码" aria-label="筛选穿透结果"></div>'+
      '<details><summary>来源与缺口 · '+roots.length+' 项'+
        (proxy && roots.some(r=>[...r.issues].some(x=>/未采用|过期|日期|回退/.test(x)))?' · 有估算回退或异常':'')+'</summary>'+
        (proxy?'<p>核验日 '+esc(exposure.asOf||today())+'。'+portfolioExposure.policy+' 覆盖按同一路径金额比较。</p>':'')+
        table(['持仓','渠道','确认市值','来源与权重日','本维度已识别','未识别金额','缺口原因'],sources)+
        '<p>天天基金、基谱、QDII Lens 及手录报告按净值权重逐层相乘。指数权重来自中证指数。ETF 成分来自 Invesco、State Street 与 iShares。中文名含腾讯行情名称与本地译名，行业及总部参考公开标普成分分类和本地映射，境内行业快照 '+esc(exposure.industryDate)+
        '。地区按公司总部或已知归属，币种按证券交易币种，不代表对冲后敞口。行业分类体系存在差异。</p></details>'+
      '<details><summary>跨基金重合度 · '+overlap.length+' 对</summary><p>逐家公司取两只基金已识别权重的较小值后相加。缺失部分不放大，同代码跨账户及已核实的同组合份额合并。</p>'+
      (overlap.length?table(['基金 A','基金 B','共同公司','权重重合'],overlap.map(x=>[label(x.a),label(x.b),x.count,(100*x.ratio).toFixed(2)+'%'])):'至少需要两只可穿透基金。')+'</details>'+
      '<details><summary>补充联接 / FOF / QDII 报告 · '+Object.keys(links).length+' 只</summary>'+
      '<p>按「母基金代码 子基金代码 占净值百分比 报告日」逐行粘贴，可多层。子基金可填六位代码、QQQ、SPY，补查仅发送公开代码。手录替代同母基金在线报告，仅本次窗口有效。示例仅说明格式。</p>'+
      '<textarea id="px-links" aria-label="基金穿透关系" placeholder="123456 QQQ 85 2026-09-30">'+esc(draft)+'</textarea>'+
      '<button data-action="links">应用本次报告</button><span id="px-error" role="alert"></span></details>'+
      '<p id="px-empty" '+(groups.length && (!focus || groups.some(r=>r.key===focus))?'hidden':'')+'>未找到可识别金额，请检查来源与缺口。</p>'+
      rows.join('');
  }

  let breakdown='account';
  function renderTotals() {
    const all = state.holdings.filter(h=>h.shares>0);
    const groups = new Map();
    for(const h of all) {
      const name = breakdown==='account' ? h.account || '未指定账户' : breakdown==='channel' ? h.channel :
        holdingGroupName(h);
      const key = breakdown==='index' ? holdingGroupKey(h) : name;
      if(!groups.has(key)) groups.set(key,{name,rows:[]});
      groups.get(key).rows.push(h);
    }
    const total=getPortfolioSummary();
    const aggregates=[...groups.values()].map(g=>({...g,m:getPortfolioSummary(g.rows)}))
      .sort((a,b)=>(b.m.totalValue||0)-(a.m.totalValue||0));
    const money=n=>Number.isFinite(n)?fmtMoney(n):'—';
    const profit=n=>Number.isFinite(n)?pnl(n):'—';
    const lines=aggregates.map(({name,rows,m})=>[
      '<details><summary>'+esc(name)+'</summary>'+rows.map(h=>label(h)+' · '+money(getHoldingMetrics(h).value)).join('<br>')+'</details>',
      m.covered+'/'+m.holdings,money(m.totalValue),profit(m.totalPnl),profit(m.dailyPnl),m.comparable+'/'+m.holdings]);
    const diff = sum(aggregates,g=>g.m.totalValue||0)-total.totalValue;
    return '<div class="rv-tools">'+[['account','按账户'],['channel','按渠道'],['index','按底层指数']].map(([k,v])=>
      '<button data-split="'+k+'" aria-pressed="'+(breakdown===k)+'">'+v+'</button>').join('')+'</div>'+
      cards([['已计价持仓',money(total.totalValue)],['持仓浮盈亏',profit(total.totalPnl)],['可比区间收益',profit(total.dailyPnl)],
        ['分组合计差额',money(Math.abs(diff)<0.005?0:diff)]])+
      '<p>沿用持仓页'+(state.valuationBasis==='intraday'?'盘中':'确认')+'口径，跨账户、场内外合并。仅含已录入持仓，缺价 '+(total.holdings-total.covered)+' 项。不同起止日分开列示，不合并为当日收益。</p>'+
      table(['分组与明细','已计价','市值','持仓浮盈亏','区间收益','可比'],lines)+
      (total.periods.length?table(['起始日','截至日','可比持仓','区间收益'],total.periods.map(p=>[esc(p.startDate),esc(p.endDate),p.count,profit(p.pnl)])):'');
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
    if (tab === 'totals') { body.innerHTML=renderTotals(); return; }
    const look = tab === 'exposure';
    try {
      if (path || !(look ? exposure : review)) {
        body.textContent = look ? '正在读取基金披露明细…' : '正在核对历史价格与成交…';
        const children = [...new Set(Object.values(links).flatMap(r=>r.stocks.map(x=>x.code))
          .filter(c=>/^\d{6}$/.test(c) && !links[c]))];
        const data = await portfolioApi.call(path || (look ? ['/exposure',...children].join('/') : '/review'));
        if (!dialog.open || generation !== token || state.privacy) return;
        if (data.privacy) throw new Error('账本处于隐私模式');
        if (data.revision !== state.revision) throw new Error('账本已变化，请刷新持仓');
        if (look) exposure = data;
        else { review = data; cash.clear(); }
      }
      body.innerHTML = look ? renderExposure() : renderReview();
      if (look && focus) body.querySelector('.px-item[open]')?.scrollIntoView({block:'nearest'});
    } catch (e) {
      if (generation === token) body.textContent = e.message + ' · 点击上方标签重试';
    }
  }
  function reset() {
    generation++;
    review = exposure = null;
    proxy=true; links={}; draft=focus=''; group='company'; visibleGroups=[];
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
    if (b.dataset.split) breakdown=b.dataset.split;
    if (mode) { group = mode; focus=''; }
    if (b.dataset.jump) { group=b.dataset.jump; focus=b.dataset.key; }
    if (action==='proxy') proxy=!proxy;
    if (action==='links') {
      try {
        draft=body.querySelector('#px-links').value;
        const nextLinks=portfolioExposure.parseLinks(draft,today());
        const codes=new Set(Object.values(nextLinks).flatMap(r=>r.stocks.map(x=>x.code))
          .filter(c=>/^\d{6}$/.test(c) && !nextLinks[c]));
        if(codes.size>15) throw Error('一次最多补充 15 个境内子基金');
        if([...codes].some(c=>!exposure.reports[c])) exposure=null;
        links=nextLinks;
      }
      catch(error) { body.querySelector('#px-error').textContent=error.message; return; }
    }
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
  body.oninput = e => {
    if (e.target.id==='px-links') draft=e.target.value;
    if (e.target.id!=='px-search') return;
    const term=e.target.value.trim().toUpperCase();
    let found=false;
    for(const el of body.querySelectorAll('.px-item')) {
      el.hidden=!el.dataset.find.toUpperCase().includes(term);
      if(!el.hidden) found=true;
    }
    body.querySelector('#px-empty').hidden=found;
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
