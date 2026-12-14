(() => {
  "use strict";
  if (!window.board) return;

  const byId = (id) => document.getElementById(id);
  const modes = byId("terminalModes");
  if (getComputedStyle(modes).getPropertyValue("--terminal-portfolio-ready").trim() !== "1") return;
  const watch = byId("modeWatch");
  const holdings = byId("modeHoldings");
  const me = byId("modeMe");
  let showingMe = false;
  const left = byId("terminalHoldings");
  const rows = byId("terminalHoldingRows");
  const status = byId("terminalHoldingStatus");
  const scroll = left.querySelector(".terminal-holdings-scroll");
  const channelFilter = byId("terminalHoldingChannel");
  const viewSelect = byId("terminalHoldingView");
  const metricToggle = byId("terminalHoldingMetric");
  const metricHeader = left.querySelector('[data-portfolio-sort="metric"]');
  const all = byId("terminalAllHoldings");
  const overview = byId("terminalPortfolio");
  const frame = byId("terminalCockpit");
  const nav = byId("terminalNav");
  const fundNav = typeof createFundNavView === "function" ? createFundNavView(byId) : null;
  const chartWeight = byId("terminalChartWeight");
  const details = byId("terminalDetails");
  const detailBody = byId("terminalDetailBody");
  const currency = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY" });
  const number = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 6 });
  let positions = [], summary = null, selectedHoldingId = null;
  let loadError = "";
  let sortKey = "metric", sortOrder = -1, metric = "weight", scrollTop = 0;
  let pointerInRows = false;
  let lastSettings = "";
  const privacyKey = "trading-board-terminal-privacy";
  const mergeKey = "trading-board-terminal-merge";
  let privacy = null;
  const viewKey = "trading-board-terminal-view";
  let view = "underlying";
  const expandedGroups = new Set();
  try {
    const saved = localStorage.getItem(privacyKey);
    if (saved !== null) privacy = saved === "1";
  } catch {}
  try {
    const saved = localStorage.getItem(viewKey);
    if (["product", "underlying", "account", "contribution"].includes(saved)) view = saved;
    else if (localStorage.getItem(mergeKey) === "0") view = "product";
  } catch {}
  viewSelect.value = view;

  const money = (value) => Number.isFinite(value) ? currency.format(value) : "—";
  const pnl = (value) => value > 0 ? "+" + money(value) : money(value);
  const amount = (value) => Number.isFinite(value) ? number.format(value) : "—";
  const weight = (value) => Number.isFinite(value) ? value.toFixed(2) + "%" : "—";
  const change = (value) => value > 0 ? "+" + weight(value) : weight(value);
  const weightLabel = () => summary?.covered < summary?.total ? "占已估值市值" : "仓位";
  function listedSymbol(position) {
    if (position.channel !== "场内") return null;
    return (typeof position.symbol === "string" && normSymbol(position.symbol))
      || (typeof position.code === "string" && normSymbol(position.code)) || null;
  }

  function message(container, value) {
    if (container.textContent !== value) container.textContent = value;
  }

  function metrics(container, pairs) {
    const list = document.createElement("dl");
    list.className = "terminal-metrics";
    for (const [label, value] of pairs) {
      const row = document.createElement("div");
      const term = document.createElement("dt");
      const definition = document.createElement("dd");
      term.textContent = label;
      definition.textContent = value;
      row.append(term, definition);
      list.append(row);
    }
    if (container.textContent !== list.textContent) container.replaceChildren(list);
  }

  function filteredPositions() {
    const channel = channelFilter.value;
    if (channel === "dca") return positions.filter((position) => position.hasDca);
    return channel ? positions.filter((position) => position.channel === channel) : positions;
  }

  function safeListedSymbol(position) {
    if (position.channel !== "场内") return null;
    if (typeof normSymbol === "function") {
      return (typeof position.symbol === "string" && normSymbol(position.symbol))
        || (typeof position.code === "string" && normSymbol(position.code)) || null;
    }
    if (typeof position.symbol === "string" && /^(sh|sz|bj|hk)\d+$/i.test(position.symbol)) return position.symbol.toLowerCase();
    return null;
  }

  function shortHoldingDate(iso) {
    return typeof iso === "string" && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.slice(5) : "";
  }

  function confirmedReturnPct(position) {
    if (Number.isFinite(position.confirmedChangePct)) return position.confirmedChangePct;
    const hist = Array.isArray(position.navHistory) ? position.navHistory : [];
    if (hist.length < 2) return null;
    const prev = hist.at(-2)?.[1], cur = hist.at(-1)?.[1];
    return Number.isFinite(prev) && prev > 0 && Number.isFinite(cur) && cur > 0 ? (cur / prev - 1) * 100 : null;
  }

  function compactPnl(value) {
    if (!Number.isFinite(value)) return "";
    if (Math.abs(value) >= 10000) {
      return (value > 0 ? "+" : "-") + "¥" + (Math.abs(value) / 10000).toFixed(2) + "万";
    }
    return pnl(value);
  }

  function signedPct(value) {
    return (value > 0 ? "+" : "") + value.toFixed(2) + "%";
  }

  function positionGroupKey(position) {
    if (view === "account") return "account:" + (position.account || "");
    if (view === "contribution") return position.contribution?.key || "unranked";
    return position.groupKey || position.underlying || position.id;
  }

  function isExpanded(key) {
    return (view === "contribution" && key !== "unranked") !== expandedGroups.has(key);
  }

  function shortGroupName(name) {
    if (typeof name !== "string" || !name) return "";
    if (name === "纳斯达克科技市值加权指数") return "纳指科技";
    let label = name.startsWith("标准普尔") ? "标普" + name.slice(4) : name;
    if (label.length > 6 && label.endsWith("指数")) label = label.slice(0, -2);
    return label;
  }

  function compareSortValues(first, second) {
    if (!Number.isFinite(first)) return Number.isFinite(second) ? 1 : 0;
    if (!Number.isFinite(second)) return -1;
    return (first - second) * sortOrder;
  }

  function aggregatePct(items, getter) {
    const valid = [];
    for (const item of items) {
      const val = getter(item);
      if (Number.isFinite(val)) valid.push([item, val]);
    }
    if (!valid.length || valid.length !== items.length) return null;
    const weighted = valid.filter(([item]) => Number.isFinite(item.weight) && item.weight > 0);
    if (weighted.length === valid.length) {
      const totalW = weighted.reduce((sum, [item]) => sum + item.weight, 0);
      return totalW > 0 ? weighted.reduce((sum, [item, val]) => sum + item.weight * val, 0) / totalW : null;
    }
    const vals = valid.map(([, val]) => val);
    return Math.max(...vals) - Math.min(...vals) <= 0.01 ? vals[0] : null;
  }

  function aggregateDailyPnl(items) {
    const comparable = items.filter((item) => Number.isFinite(item.dailyPnl));
    if (comparable.length !== items.length || !comparable.length) return null;
    const periods = new Set(comparable.map((item) => (item.periodStartDate || "") + "/" + (item.periodEndDate || "")));
    return periods.size <= 1 ? comparable.reduce((sum, item) => sum + item.dailyPnl, 0) : null;
  }

  function buildDisplayEntries(visible, field) {
    if (view === "product") {
      return [...visible]
        .sort((a, b) => compareSortValues(a[field], b[field]))
        .map((position) => ({ kind: "leaf", key: position.id, position, child: false }));
    }
    const grouped = new Map();
    for (const position of visible) {
      const gKey = positionGroupKey(position);
      if (!grouped.has(gKey)) grouped.set(gKey, []);
      grouped.get(gKey).push(position);
    }
    const topLevel = [];
    for (const [groupKey, items] of grouped) {
      if (items.length === 1 && view === "underlying") {
        const position = items[0];
        topLevel.push({ kind: "leaf", key: position.id, position, sortVal: position[field], child: false });
        continue;
      }
      const weights = items.map((item) => item.weight).filter(Number.isFinite);
      const totalWeight = weights.length ? weights.reduce((sum, w) => sum + w, 0) : null;
      const unranked = view === "contribution" && !items[0].contribution;
      const totalDailyPnl = unranked ? null : aggregateDailyPnl(items);
      const singlePeriod = new Set(items.map(item =>
        (item.periodStartDate || "") + "/" + (item.periodEndDate || item.valuationDate || ""))).size === 1;
      const baseline = Number.isFinite(totalDailyPnl) && items.every(item => Number.isFinite(item.dailyBaseline))
        ? items.reduce((sum, item) => sum + item.dailyBaseline, 0) : null;
      const changePct = singlePeriod && baseline > 0 ? 100 * totalDailyPnl / baseline
        : singlePeriod && view === "underlying" ? aggregatePct(items, (item) => item.changePct) : null;
      const singleNavDay = new Set(items.map(item => item.navDate)).size === 1;
      const confirmedChangePct = view === "underlying" && changePct == null && singleNavDay ? aggregatePct(items, confirmedReturnPct) : null;
      const navDates = items.map((item) => item.navDate).filter(Boolean).sort();
      const latestNavDate = navDates.at(-1) || "";
      const allOtc = items.every((item) => item.channel === "场外");
      const hasOtc = items.some((item) => item.channel === "场外");
      const hasQdii = items.some((item) => item.qdii);
      const badgeText = !allOtc && hasOtc ? "场内+场外" : allOtc ? (hasQdii ? "QDII" : "场外") : "";
      const groupName = view === "account" ? items[0].account || "未指定账户"
        : view === "contribution" ? items[0].contribution?.name || "未纳入排名"
        : items[0].groupName || items[0].underlying || groupKey;
      const sortVal = field === "weight" ? totalWeight : field === "dailyPnl" ? totalDailyPnl : (changePct ?? confirmedChangePct);
      const children = [...items]
        .sort((a, b) => unranked ? 0 : compareSortValues(a[field], b[field]))
        .map((position) => ({ kind: "leaf", key: position.id, position, child: true }));
      topLevel.push({
        kind: "group",
        key: "group:" + groupKey,
        groupKey,
        groupName,
        items,
        weight: totalWeight,
        dailyPnl: totalDailyPnl,
        changePct,
        confirmedChangePct,
        navDate: latestNavDate,
        allOtc,
        badgeText,
        sortVal,
        children,
      });
    }
    topLevel.sort((a, b) => view === "contribution"
      ? (a.items[0].contribution?.order ?? Infinity) - (b.items[0].contribution?.order ?? Infinity)
      : compareSortValues(a.sortVal, b.sortVal));
    const entries = [];
    for (const entry of topLevel) {
      entries.push(entry);
      if (entry.kind === "group" && isExpanded(entry.groupKey)) {
        entries.push(...entry.children);
      }
    }
    return entries;
  }

  function toggleGroup(groupKey) {
    if (expandedGroups.has(groupKey)) expandedGroups.delete(groupKey);
    else expandedGroups.add(groupKey);
    syncGroup(groupKey);
    renderPositions(true);
  }

  function renderChangeCell(pctEl, subEl, opts) {
    const { pct, fallbackPct, otc, navDate, estimate, quote, board, boardLook, isConfirmedBasis } = opts;
    if (Number.isFinite(pct)) {
      const styleInfo = board?.pillStyle ? board.pillStyle(pct) : { usePill: false, bg: "", cls: pct > 0 ? "up" : pct < 0 ? "down" : "" };
      message(pctEl, change(pct));
      pctEl.classList.toggle("pill", !!styleInfo.usePill);
      pctEl.classList.toggle("confirmed-fallback", false);
      pctEl.classList.toggle("up", pct > 0);
      pctEl.classList.toggle("down", pct < 0);
      if (pctEl.style) pctEl.style.background = styleInfo.usePill ? styleInfo.bg : "";
      pctEl.title = otc
        ? (isConfirmedBasis ? "确认净值涨跌幅" : [estimate?.source || "盘中估算", estimate?.date].filter(Boolean).join(" · "))
        : change(pct);
      if (otc) {
        const navDay = shortHoldingDate(navDate);
        message(subEl, isConfirmedBasis ? (navDay ? "确 " + navDay : "确") : "估");
        subEl.classList.toggle("up", false);
        subEl.classList.toggle("down", false);
        subEl.title = isConfirmedBasis ? "确认净值口径" : [estimate?.source, estimate?.timestamp].filter(Boolean).join(" · ");
      } else if (quote && quote.premium != null && boardLook.prem !== false) {
        message(subEl, "溢" + signedPct(quote.premium));
        subEl.classList.toggle("up", quote.premium > 0);
        subEl.classList.toggle("down", quote.premium < 0);
        subEl.title = `溢价率 ${signedPct(quote.premium)}`;
      } else if (Number.isFinite(quote?.price) && board?.formatPrice) {
        message(subEl, board.formatPrice(quote.price));
        subEl.classList.toggle("up", false);
        subEl.classList.toggle("down", false);
        subEl.title = quote.info || "估值价";
      } else {
        message(subEl, "");
        subEl.classList.toggle("up", false);
        subEl.classList.toggle("down", false);
        subEl.title = "";
      }
      return;
    }
    if (fallbackPct != null) {
      message(pctEl, change(fallbackPct));
      pctEl.classList.toggle("pill", false);
      pctEl.classList.toggle("confirmed-fallback", true);
      pctEl.classList.toggle("up", fallbackPct > 0);
      pctEl.classList.toggle("down", fallbackPct < 0);
      if (pctEl.style) pctEl.style.background = "";
      const navDay = shortHoldingDate(navDate);
      pctEl.title = "暂无盘中估算，显示最近确认净值涨跌" + (navDate ? "（" + navDate + "）" : "");
      message(subEl, navDay ? "确 " + navDay : "确");
      subEl.classList.toggle("up", false);
      subEl.classList.toggle("down", false);
      subEl.title = navDate ? "确认净值日期 " + navDate : "";
      return;
    }
    message(pctEl, "—");
    pctEl.classList.toggle("pill", false);
    pctEl.classList.toggle("confirmed-fallback", false);
    pctEl.classList.toggle("up", false);
    pctEl.classList.toggle("down", false);
    if (pctEl.style) pctEl.style.background = "";
    pctEl.title = otc ? "暂无可用净值涨跌" : "暂无行情";
    const navDay = otc ? shortHoldingDate(navDate) : "";
    message(subEl, navDay ? "确 " + navDay : "");
    subEl.classList.toggle("up", false);
    subEl.classList.toggle("down", false);
    subEl.title = navDay ? "确认净值日期 " + navDate : "";
  }

  function renderMetricCell(metricMain, metricSub, weightVal, dailyPnlVal) {
    if (metric === "weight") {
      message(metricMain, weight(weightVal));
      metricMain.classList.toggle("up", false);
      metricMain.classList.toggle("down", false);
      const dailyText = compactPnl(dailyPnlVal);
      message(metricSub, dailyText);
      metricSub.classList.toggle("up", Number.isFinite(dailyPnlVal) && dailyPnlVal > 0);
      metricSub.classList.toggle("down", Number.isFinite(dailyPnlVal) && dailyPnlVal < 0);
      metricSub.title = Number.isFinite(dailyPnlVal) ? "本期盈亏 " + pnl(dailyPnlVal) : "";
    } else {
      message(metricMain, pnl(dailyPnlVal));
      metricMain.classList.toggle("up", dailyPnlVal > 0);
      metricMain.classList.toggle("down", dailyPnlVal < 0);
      const weightText = Number.isFinite(weightVal) ? weight(weightVal) : "";
      message(metricSub, weightText);
      metricSub.classList.toggle("up", false);
      metricSub.classList.toggle("down", false);
      metricSub.title = weightText ? (typeof weightLabel === "function" ? weightLabel() : "仓位") + " " + weightText : "";
    }
  }

  function renderPositions(explicitSort = false) {
    if (left.hidden) return;
    const visible = filteredPositions();
    message(status, loadError || (!summary?.ready ? "正在读取持仓…"
      : visible.length ? summary.coverageText || "" : channelFilter.value ? `暂无${channelFilter.value === "dca" ? "定投" : channelFilter.value}持仓` : "暂无持仓"));
    const board = typeof window !== "undefined" ? window.board : null;
    const boardLook = board?.look?.() || { spark: true, pill: true, prem: true };
    const hasListed = visible.some((position) => position.channel === "场内");
    const showSpark = hasListed && boardLook.spark !== false;
    left.classList?.toggle?.("holdings-nospark", !showSpark);
    const field = sortKey === "metric" ? metric : sortKey;
    const focused = rows.contains(document.activeElement) ? document.activeElement : null;
    const top = scroll.scrollTop;
    const existing = new Map(Array.from(rows.rows, row => [row.dataset.rowKey || row.dataset.holdingId, row]));
    const freezeOrder = !explicitSort && (pointerInRows || focused);
    const entries = buildDisplayEntries(visible, field);
    const currentKeys = new Set(entries.map((entry) => entry.key));
    for (const [key, row] of existing) {
      if (!currentKeys.has(key)) row.remove();
    }
    let nextRow = rows.firstElementChild;
    for (const entry of entries) {
      const isGroup = entry.kind === "group";
      const row = existing.get(entry.key) || (isGroup ? createGroupRow(entry.key, entry.groupKey) : createPositionRow(entry.key));
      if (!freezeOrder) {
        if (row !== nextRow) rows.insertBefore(row, nextRow);
        nextRow = row.nextElementSibling;
      } else if (!row.parentElement) {
        rows.append(row);
      }
      const [identityCell, sparkCell, changeCell, metricCell] = row.cells;
      const [button, meta] = identityCell.children;
      const [codeEl, badge] = meta.children;
      const [pctEl, subEl] = changeCell.children;
      const [metricMain, metricSub] = metricCell.children;

      if (isGroup) {
        const expanded = isExpanded(entry.groupKey);
        row._memberIds = new Set(entry.items.map((item) => item.id));
        row.classList?.toggle?.("holding-otc", entry.allOtc);
        const [chevron, labelEl] = button.children;
        message(chevron, expanded ? "▾" : "▸");
        message(labelEl, view === "underlying" ? shortGroupName(entry.groupName) : entry.groupName);
        button.setAttribute("aria-expanded", String(expanded));
        button.title = `${entry.groupName}（${entry.items.length} 项）`;
        message(codeEl, `${entry.items.length} 项`);
        const warned = entry.items.filter(p => p.snapshotQuote?.warning);
        const badgeText = warned.length ? `${warned.length} 项待核` : entry.badgeText;
        badge.hidden = !badgeText;
        badge.classList.toggle("holding-warning", !!warned.length);
        badge.title = warned.map(p => p.name + " · " + p.snapshotQuote.info).join("\n");
        message(badge, badgeText);
        if (sparkCell.dataset.sparkHtml !== "") {
          sparkCell.dataset.sparkHtml = "";
          sparkCell.innerHTML = "";
        }
        sparkCell.title = "";
        renderChangeCell(pctEl, subEl, {
          pct: entry.changePct,
          fallbackPct: entry.allOtc ? entry.confirmedChangePct : null,
          otc: entry.allOtc,
          navDate: entry.navDate,
          estimate: null,
          quote: null,
          board,
          boardLook,
          isConfirmedBasis: summary?.basis === "confirmed",
        });
        if (entry.changePct == null && !entry.allOtc && !warned.length) {
          pctEl.title = "组内数据不全或区间不同，展开查看各持仓";
        }
        renderMetricCell(metricMain, metricSub, entry.weight, entry.dailyPnl);
        continue;
      }

      const position = entry.position;
      const otc = position.channel === "场外";
      row.classList?.toggle?.("holding-otc", otc);
      row.classList?.toggle?.("holding-child", !!entry.child);
      const sym = otc ? null : safeListedSymbol(position);
      const quote = position.snapshotQuote;

      message(button, position.name || position.code);
      button.title = [position.name, position.code, position.account].filter(Boolean).join(" · ");
      const codeLabel = sym && typeof displayCode === "function" ? displayCode(sym) : position.code;
      message(codeEl, [codeLabel, position.account].filter(Boolean).join(" · "));
      const badgeText = quote?.warning || (otc ? position.qdii ? "QDII" : "场外" : "");
      badge.hidden = !badgeText;
      badge.classList.toggle("holding-warning", !!quote?.warning);
      badge.title = quote?.info || "";
      message(badge, badgeText);

      const nextSpark = !otc && showSpark && sym && board?.sparkSvg ? board.sparkSvg(sym) : "";
      if (sparkCell.dataset.sparkHtml !== nextSpark) {
        sparkCell.dataset.sparkHtml = nextSpark;
        sparkCell.innerHTML = nextSpark;
      }
      sparkCell.title = nextSpark ? "日内走势" : "";

      renderChangeCell(pctEl, subEl, {
        pct: position.changePct,
        fallbackPct: otc ? confirmedReturnPct(position) : null,
        otc,
        navDate: position.navDate,
        estimate: position.estimate,
        quote,
        board,
        boardLook,
        isConfirmedBasis: summary?.basis === "confirmed",
      });
      renderMetricCell(metricMain, metricSub, position.weight, position.dailyPnl);
      if (quote?.info) {
        pctEl.title = quote.info;
        if (!otc && !Number.isFinite(position.changePct) && Number.isFinite(quote.price) && board?.formatPrice) {
          message(subEl, board.formatPrice(quote.price));
          subEl.title = quote.info;
        }
      }
    }
    markSelectedHolding();
    if (focused?.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
    scroll.scrollTop = top;
  }

  function createHoldingCells(row) {
    const idCell = row.insertCell();
    idCell.className = "holding-identity";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "holding-name";
    const meta = document.createElement("small");
    meta.className = "holding-meta";
    const codeEl = document.createElement("span");
    codeEl.className = "holding-code";
    const badge = document.createElement("span");
    badge.className = "holding-badge";
    badge.hidden = true;
    meta.append(codeEl, badge);
    idCell.append(button, meta);

    const sparkCell = row.insertCell();
    sparkCell.className = "holding-spark";

    const changeCell = row.insertCell();
    changeCell.className = "holding-change";
    const pctEl = document.createElement("span");
    pctEl.className = "holding-pct";
    const subEl = document.createElement("small");
    subEl.className = "holding-sub";
    changeCell.append(pctEl, subEl);

    const metricCell = row.insertCell();
    metricCell.className = "holding-metric";
    const metricMain = document.createElement("span");
    metricMain.className = "holding-metric-main";
    const metricSub = document.createElement("small");
    metricSub.className = "holding-metric-sub";
    metricCell.append(metricMain, metricSub);
    return button;
  }

  function createPositionRow(id) {
    const row = document.createElement("tr");
    row.dataset.rowKey = id;
    row.dataset.holdingId = id;
    createHoldingCells(row);
    row.addEventListener("click", () => selectHoldingById(id));
    return row;
  }

  function createGroupRow(rowKey, groupKey) {
    const row = document.createElement("tr");
    row.dataset.rowKey = rowKey;
    row.dataset.groupKey = groupKey;
    row.className = "holding-group";
    const button = createHoldingCells(row);
    const chevron = document.createElement("span");
    chevron.className = "holding-chevron";
    chevron.setAttribute("aria-hidden", "true");
    const labelEl = document.createElement("span");
    labelEl.className = "holding-group-label";
    button.append(chevron, labelEl);
    row.addEventListener("click", () => toggleGroup(groupKey));
    return row;
  }

  function markSelectedHolding() {
    for (const row of rows.rows) {
      if (row.dataset.groupKey) {
        row.toggleAttribute("data-selected", false);
        const hasSelected = Boolean(selectedHoldingId && !isExpanded(row.dataset.groupKey)
          && row._memberIds?.has(selectedHoldingId));
        row.toggleAttribute("data-has-selected", hasSelected);
        continue;
      }
      const selected = row.dataset.holdingId === selectedHoldingId;
      row.toggleAttribute("data-selected", selected);
      const button = row.cells[0].querySelector("button");
      if (selected) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
    }
  }

  function syncCockpitSelection() {
    frame.contentWindow?.postMessage({ type: "portfolio-active-holding", id: selectedHoldingId }, location.origin);
  }

  function syncGroup(key) {
    frame.contentWindow?.postMessage({ type: "portfolio-group", key, toggled: expandedGroups.has(key) }, location.origin);
  }

  function revealHolding(position) {
    if (view === "product") return;
    const key = positionGroupKey(position);
    if (!isExpanded(key)) toggleGroup(key);
  }

  function syncView() {
    frame.contentWindow?.postMessage({ type: "portfolio-view", channel: channelFilter.value || "all", view }, location.origin);
  }

  function setSelectedHolding(id) {
    if (id === selectedHoldingId) return;
    selectedHoldingId = id;
    nav.scrollTop = 0;
    markSelectedHolding();
    syncCockpitSelection();
  }

  function syncCockpitSettings(force = false) {
    if (!frame.getAttribute("src")) return;
    const computed = getComputedStyle(document.body);
    const palette = Object.fromEntries(
      ["bg", "panel", "input", "hl", "line", "border2", "text", "white", "accent", "sel", "head", "head-text", "axis", "up", "down"]
        .map((key) => [key, computed.getPropertyValue("--" + key).trim()])
    );
    const settings = {
      type: "portfolio-settings",
      theme: document.body.dataset.theme === "linen" ? "light" : "dark",
      boardTheme: document.body.dataset.theme || "bloomberg",
      color: document.body.classList.contains("greenUp") ? "intl" : "cn",
      ...(privacy === null ? {} : { privacy }),
      palette
    };
    const encoded = JSON.stringify(settings);
    if (force || encoded !== lastSettings) {
      frame.contentWindow?.postMessage(settings, location.origin);
      lastSettings = encoded;
    }
  }

  function syncMe() {
    const active = showingMe && !document.body.classList.contains("mini");
    frame.contentWindow?.postMessage({ type: "portfolio-me", active }, location.origin);
  }

  function showOverview(show, openMe = false) {
    showingMe = show && openMe;
    me.setAttribute("aria-pressed", String(showingMe));
    holdings.setAttribute("aria-pressed", String(!left.hidden && !showingMe));
    syncMe();
    document.body.classList.toggle("terminal-overview", show);
    overview.hidden = !show;
    message(all, show ? "返回看盘" : "全部持仓");
    all.setAttribute("aria-expanded", String(show));
    renderSelection();
  }

  function setMode(showHoldings) {
    if (showHoldings === !left.hidden) return;
    if (!left.hidden && !showHoldings) scrollTop = scroll.scrollTop;
    document.body.classList.toggle("terminal-holdings", showHoldings);
    left.hidden = !showHoldings;
    all.hidden = !showHoldings;
    watch.setAttribute("aria-pressed", String(!showHoldings));
    holdings.setAttribute("aria-pressed", String(showHoldings));
    if (!showHoldings) showOverview(false);
    if (showHoldings) {
      ensureCockpitLoaded();
      window.board?.setHoldingSymbols?.(positions.filter((p) => p.channel === "场内").map(listedSymbol).filter(Boolean));
      renderPositions();
      scroll.scrollTop = scrollTop;
      restoreSelection();
    }
  }

  function renderHoldingDetails(position, otc) {
    const confirmed = otc ? "确认净值" : "确认收盘价";
    const intraday = otc ? "盘中估算" : "场内报价";
    let valuation = summary.basis === "intraday" ? intraday : confirmed;
    if (position.fallback) valuation = "回退至" + confirmed;
    if (position.covered === false) valuation = "暂无可用估值";
    const coverage = position.covered ? "市值已计入" : "市值未计入";
    let comparison = position.comparable ? "期内可比" : "期内不可比";
    if (position.periodReason === "ledgerDiscontinuity") comparison = "期内有校准或归档，盈亏不可比";
    if (position.comparable && position.period && position.period !== "—") {
      comparison += "（" + position.period + "）";
    }
    metrics(detailBody, [
      ...(position.account ? [["账户", position.account]] : []),
      ["市值", money(position.value)],
      [weightLabel(), weight(position.weight)],
      ["本期盈亏", pnl(position.dailyPnl)],
      ["持仓浮盈", pnl(position.pnl)],
      ["份额", amount(position.shares)],
      ["估值", position.snapshotQuote?.info || [valuation, position.valuationDate].filter(Boolean).join(" · ")],
      ["计入", coverage + " · " + comparison],
    ]);
  }

  function renderSelection() {
    const position = left.hidden || !overview.hidden || document.body.classList.contains("mini") ? null
      : filteredPositions().find((item) => item.id === selectedHoldingId);
    const otc = position?.channel === "场外";
    window.dispatchEvent(new CustomEvent("board:fund-context", { detail: otc ? position : null }));
    nav.hidden = !otc;
    document.body.classList.toggle("terminal-otc", otc);
    details.hidden = !position;
    chartWeight.hidden = !position || otc || !Number.isFinite(position.weight);
    if (!chartWeight.hidden) message(chartWeight, weightLabel() + " " + weight(position.weight));
    if (fundNav) fundNav.show(otc ? position : null);
    else if (otc) {
      message(byId("terminalNavTitle"), position.name || position.code);
      message(byId("detailFundName"), position.name || position.code);
      message(byId("terminalNavCode"), position.code);
      const confirmed = Number.isFinite(position.nav) && position.nav > 0 && position.navDate;
      message(byId("terminalNavValue"), confirmed ? position.nav.toFixed(4) : "—");
      const date = byId("terminalNavDate");
      message(date, confirmed ? position.navDate : "");
      date.dateTime = confirmed ? position.navDate : "";
      const external = byId("terminalNavExternal");
      external.hidden = !/^[0-9]{6}$/.test(position.code);
      if (!external.hidden) external.href = "https://fund.eastmoney.com/" + position.code + ".html";
      byId("terminalNavChart").hidden = true;
      const chartStatus = byId("terminalNavStatus");
      message(chartStatus, "净值图暂不可用");
      chartStatus.hidden = false;
    }
    if (position) renderHoldingDetails(position, otc);
  }

  function selectHolding(position) {
    const symbol = listedSymbol(position);
    if (!symbol && position.channel !== "场外") return;
    if (!filteredPositions().includes(position)) {
      channelFilter.value = position.channel;
      syncView();
      scroll.scrollTop = 0;
      renderPositions(true);
    }
    setSelectedHolding(position.id);
    showOverview(false);
    if (symbol && symbol !== window.board.selected) window.board.selectListedHolding(position);
  }

  function selectHoldingById(id) {
    const position = positions.find((item) => item.id === id);
    if (position) selectHolding(position);
  }

  function restoreSelection() {
    if (overview.hidden) {
      const visible = filteredPositions();
      const selected = visible.find((item) => item.id === selectedHoldingId);
      const position = selected || visible.find((item) => listedSymbol(item) === window.board.selected)
        || visible.find((item) => listedSymbol(item) || item.channel === "场外");
      if (position) {
        selectHolding(position);
        return;
      }
    }
    renderSelection();
  }

  const modeKey = "trading-board-terminal-mode";
  let requestedHoldingId = new URLSearchParams(window.location.search).get("portfolioHolding");
  let preferredHoldings = false;
  try { preferredHoldings = localStorage.getItem(modeKey) === "holdings"; } catch {}

  function openRequestedHolding() {
    if (!requestedHoldingId || summary?.ready !== true || document.body.classList.contains("mini")) return false;
    const position = positions.find((item) => item.id === requestedHoldingId);
    requestedHoldingId = null;
    if (!position) return false;
    preferredHoldings = true;
    revealHolding(position);
    setMode(true);
    selectHolding(position);
    return true;
  }

  function chooseMode(showHoldings) {
    preferredHoldings = showHoldings;
    try { localStorage.setItem(modeKey, showHoldings ? "holdings" : "watch"); } catch {}
    setMode(showHoldings);
  }

  watch.addEventListener("click", () => chooseMode(false));
  holdings.addEventListener("click", () => {
    if (showingMe) showOverview(true);
    else chooseMode(true);
  });
  me.addEventListener("click", () => {
    if (showingMe) return;
    chooseMode(true);
    showOverview(true, true);
  });
  rows.addEventListener("pointerenter", () => { pointerInRows = true; });
  rows.addEventListener("pointerleave", () => {
    pointerInRows = false;
    renderPositions();
  });
  rows.addEventListener("focusout", (event) => {
    if (!rows.contains(event.relatedTarget)) queueMicrotask(() => renderPositions());
  });
  window.addEventListener("board:mini", (event) => {
    syncMe();
    if (event.detail) { fundNav?.show(null); return; }
    if (openRequestedHolding()) return;
    if (!preferredHoldings) return;
    if (left.hidden) setMode(true);
    else restoreSelection();
  });
  all.addEventListener("click", () => {
    ensureCockpitLoaded();
    const show = overview.hidden;
    showOverview(show);
    if (!show) restoreSelection();
  });
  channelFilter.addEventListener("change", () => {
    scroll.scrollTop = 0;
    syncView();
    renderPositions(true);
    restoreSelection();
  });
  function setMetric(next) {
    metric = next;
    const showingPnl = metric === "dailyPnl";
    metricToggle.setAttribute("aria-pressed", String(showingPnl));
    message(metricHeader, showingPnl ? "本期盈亏" : "仓位");
    metricHeader.title = showingPnl ? "本期盈亏" : weightLabel();
  }
  function applyView(next) {
    if (next !== view) {
      view = next;
      viewSelect.value = next;
      try { localStorage.setItem(viewKey, view); } catch {}
    }
    if (view === "contribution") {
      setMetric("dailyPnl");
      sortKey = "metric";
      sortOrder = -1;
      for (const item of sortButtons) item.parentElement.removeAttribute("aria-sort");
      metricHeader.parentElement.setAttribute("aria-sort", "descending");
    }
    scroll.scrollTop = 0;
    renderPositions(true);
  }
  viewSelect.addEventListener("change", () => {
    applyView(viewSelect.value);
    syncView();
  });
  metricToggle.addEventListener("click", () => {
    setMetric(metric === "weight" ? "dailyPnl" : "weight");
    renderPositions(true);
  });
  // A board tick requests a coherent valuation. Never splice a board price into
  // an older row or reprice a confirmed NAV. Coalesce batches arriving together.
  let valuationTimer = null;
  window.addEventListener("board:quotes", (event) => {
    if (left.hidden || document.hidden || document.body.classList.contains("mini")
        || summary?.basis !== "intraday" || valuationTimer !== null) return;
    const symbols = new Set(event.detail?.symbols);
    if (!positions.some(p => {
      const sym = safeListedSymbol(p);
      if (!sym || !symbols.has(sym)) return false;
      const health = window.board.quoteHealth?.(sym);
      return !health || health.asOf !== p.snapshotQuote?.asOf
        || !["ok", "closed"].includes(health.state) || !!p.snapshotQuote?.warning || !!loadError;
    })) return;
    valuationTimer = setTimeout(() => {
      valuationTimer = null;
      if (!left.hidden && !document.hidden) {
        frame.contentWindow?.postMessage({ type: "portfolio-quotes" }, location.origin);
      }
    }, 120);
  });
  window.addEventListener("board:sparks", () => { if (!left.hidden) renderPositions(); });
  window.addEventListener("board:look", () => { if (!left.hidden) renderPositions(); });
  window.addEventListener("board:select", (event) => {
    if (left.hidden || document.body.classList.contains("mini")) return;
    const symbol = event.detail?.symbol;
    if (!symbol) return;
    const visible = filteredPositions();
    const selected = visible.find((item) => item.id === selectedHoldingId);
    const match = selected && listedSymbol(selected) === symbol ? selected
      : visible.find((item) => listedSymbol(item) === symbol);
    if (match) revealHolding(match);
    setSelectedHolding(match?.id ?? null);
    showOverview(false);
  });
  window.addEventListener("message", (event) => {
    if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
    const data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.type === "portfolio-ready") {
      syncCockpitSettings(true);
      syncView();
      syncCockpitSelection();
    }
    if (data.type === "portfolio-view" && ["underlying", "product", "account", "contribution"].includes(data.view)
        && ["all", "场外", "场内", "dca"].includes(data.channel)) {
      channelFilter.value = data.channel === "all" ? "" : data.channel;
      applyView(data.view);
    }
    if (data.type === "portfolio-group" && typeof data.key === "string") {
      if (data.toggled) expandedGroups.add(data.key);
      else expandedGroups.delete(data.key);
      renderPositions(true);
    }
    if (data.type === "portfolio-settings" && typeof data.privacy === "boolean") {
      privacy = data.privacy;
      try { localStorage.setItem(privacyKey, privacy ? "1" : "0"); } catch {}
      syncCockpitSettings();
    }
    if (data.type === "portfolio-select" && !overview.hidden && !document.body.classList.contains("mini")
      && typeof data.code === "string") {
      const holding = positions.find((item) => data.id
        ? item.id === data.id : item.channel === data.channel && item.code === data.code);
      if (holding) {
        revealHolding(holding);
        selectHolding(holding);
        if (holding.channel === "场外") {
          nav.scrollTop = 0;
          byId("terminalNavTitle").focus({ preventScroll: true });
        }
      }
    }
    if (data.type === "portfolio-summary") {
      loadError = data.error || "";
      if (data.ready === false && summary?.ready === true) {
        renderPositions();
        return;
      }
      const firstReady = summary?.ready !== true && data.ready === true;
      summary = data;
      positions = Array.isArray(data.positions) ? data.positions : [];
      window.board?.setHoldingSymbols?.(positions.filter((p) => p.channel === "场内").map(listedSymbol).filter(Boolean));
      if (metric === "weight") metricHeader.title = weightLabel();
      renderPositions();
      if (selectedHoldingId !== null && !positions.some((item) => item.id === selectedHoldingId)) {
        setSelectedHolding(null);
      }
      if (openRequestedHolding()) return;
      if (firstReady && !left.hidden && !document.body.classList.contains("mini")) restoreSelection();
      else renderSelection();
    }
  });
  frame.addEventListener("load", () => {
    syncMe();
    syncCockpitSettings(true);
    syncCockpitSelection();
  });
  new MutationObserver(() => syncCockpitSettings()).observe(document.body, {
    attributes: true, attributeFilter: ["data-theme", "class"]
  });
  const sortButtons = left.querySelectorAll("[data-portfolio-sort]");
  if (view === "contribution") setMetric("dailyPnl");
  for (const button of sortButtons) {
    button.addEventListener("click", () => {
      const key = button.dataset.portfolioSort;
      sortOrder = key === sortKey ? -sortOrder : -1;
      sortKey = key;
      for (const item of sortButtons) item.parentElement.removeAttribute("aria-sort");
      button.parentElement.setAttribute("aria-sort", sortOrder < 0 ? "descending" : "ascending");
      renderPositions(true);
    });
  }
  let cockpitLoaded = false;
  function ensureCockpitLoaded() {
    if (cockpitLoaded) return;
    cockpitLoaded = true;
    const color = document.body.classList.contains("greenUp") ? "intl" : "cn";
    frame.src = "/portfolio?embed=1&theme=" + (document.body.dataset.theme === "linen" ? "light" : "dark") + "&color=" + color
      + (privacy === null ? "" : "&privacy=" + (privacy ? "1" : "0"));
  }
  message(status, "正在读取持仓…");
  modes.hidden = false;
  if (preferredHoldings && !document.body.classList.contains("mini")) setMode(true);
  else if (requestedHoldingId && !document.body.classList.contains("mini")) ensureCockpitLoaded();
  else setTimeout(ensureCockpitLoaded, 1200);
})();
