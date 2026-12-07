(() => {
  "use strict";
  if (!window.board) return;

  const byId = (id) => document.getElementById(id);
  const modes = byId("terminalModes");
  if (getComputedStyle(modes).getPropertyValue("--terminal-portfolio-ready").trim() !== "1") return;
  const watch = byId("modeWatch");
  const holdings = byId("modeHoldings");
  const left = byId("terminalHoldings");
  const rows = byId("terminalHoldingRows");
  const status = byId("terminalHoldingStatus");
  const scroll = left.querySelector(".terminal-holdings-scroll");
  const channelFilter = byId("terminalHoldingChannel");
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
  let privacy = null;
  try {
    const saved = localStorage.getItem(privacyKey);
    if (saved !== null) privacy = saved === "1";
  } catch {}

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

  function renderPositions(explicitSort = false) {
    if (left.hidden) return;
    const visible = filteredPositions();
    message(status, loadError || (!summary?.ready ? "正在读取持仓…"
      : visible.length ? "" : channelFilter.value ? `暂无${channelFilter.value}持仓` : "暂无持仓"));
    const board = typeof window !== "undefined" ? window.board : null;
    const boardLook = board?.look?.() || { spark: true, pill: true, prem: true };
    const hasListed = visible.some((position) => position.channel === "场内");
    const showSpark = hasListed && boardLook.spark !== false;
    left.classList?.toggle?.("holdings-nospark", !showSpark);
    const maxWeight = Math.max(20, ...visible.map((position) => (Number.isFinite(position.weight) ? position.weight : 0)));
    const field = sortKey === "metric" ? metric : sortKey;
    const focused = rows.contains(document.activeElement) ? document.activeElement : null;
    const top = scroll.scrollTop;
    const existing = new Map(Array.from(rows.rows, row => [row.dataset.holdingId, row]));
    const freezeOrder = !explicitSort && (pointerInRows || focused);
    const currentIds = new Set(visible.map(position => position.id));
    for (const [id, row] of existing) {
      if (!currentIds.has(id)) row.remove();
    }
    const sorted = [...visible].sort((a, b) => {
      const first = a[field], second = b[field];
      if (!Number.isFinite(first)) return Number.isFinite(second) ? 1 : 0;
      if (!Number.isFinite(second)) return -1;
      return (first - second) * sortOrder;
    });
    let nextRow = rows.firstElementChild;
    for (const position of sorted) {
      const row = existing.get(position.id) || createPositionRow(position.id);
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
      const [metricMain, metricSub, weightBar] = metricCell.children;
      const otc = position.channel === "场外";
      const sym = otc ? null : safeListedSymbol(position);
      const quote = sym ? board?.quote?.(sym) : null;

      message(button, position.name || position.code);
      button.title = [position.name, position.code, position.account].filter(Boolean).join(" · ");
      const codeLabel = sym && typeof displayCode === "function" ? displayCode(sym) : position.code;
      message(codeEl, [codeLabel, position.account].filter(Boolean).join(" · "));
      badge.hidden = !otc;
      if (otc) message(badge, position.qdii ? "QDII" : "场外");

      const nextSpark = !otc && showSpark && sym && board?.sparkSvg ? board.sparkSvg(sym) : "";
      if (sparkCell.dataset.sparkHtml !== nextSpark) {
        sparkCell.dataset.sparkHtml = nextSpark;
        sparkCell.innerHTML = nextSpark;
      }
      sparkCell.title = nextSpark ? "日内走势" : "";

      if (Number.isFinite(position.changePct)) {
        const pct = position.changePct;
        const styleInfo = board?.pillStyle ? board.pillStyle(pct) : { usePill: false, bg: "", cls: pct > 0 ? "up" : pct < 0 ? "down" : "" };
        message(pctEl, change(pct));
        pctEl.classList.toggle("pill", !!styleInfo.usePill);
        pctEl.classList.toggle("confirmed-fallback", false);
        pctEl.classList.toggle("up", pct > 0);
        pctEl.classList.toggle("down", pct < 0);
        if (pctEl.style) pctEl.style.background = styleInfo.usePill ? styleInfo.bg : "";
        pctEl.title = otc
          ? (summary?.basis === "confirmed" ? "确认净值涨跌幅" : [position.estimate?.source || "盘中估算", position.estimate?.date].filter(Boolean).join(" · "))
          : change(pct);
        if (otc) {
          const isConfirmed = summary?.basis === "confirmed";
          const navDay = shortHoldingDate(position.navDate);
          message(subEl, isConfirmed ? (navDay ? "确 " + navDay : "确") : "估");
          subEl.classList.toggle("up", false);
          subEl.classList.toggle("down", false);
          subEl.title = isConfirmed ? "确认净值口径" : [position.estimate?.source, position.estimate?.timestamp].filter(Boolean).join(" · ");
        } else if (quote && quote.premium != null && boardLook.prem !== false) {
          message(subEl, "溢" + signedPct(quote.premium));
          subEl.classList.toggle("up", quote.premium > 0);
          subEl.classList.toggle("down", quote.premium < 0);
          subEl.title = `溢价率 ${signedPct(quote.premium)}`;
        } else if (Number.isFinite(quote?.price) && board?.formatPrice) {
          message(subEl, board.formatPrice(quote.price));
          subEl.classList.toggle("up", false);
          subEl.classList.toggle("down", false);
          subEl.title = "最新价";
        } else {
          message(subEl, "");
          subEl.classList.toggle("up", false);
          subEl.classList.toggle("down", false);
          subEl.title = "";
        }
      } else {
        const fallbackPct = otc ? confirmedReturnPct(position) : null;
        if (fallbackPct != null) {
          message(pctEl, change(fallbackPct));
          pctEl.classList.toggle("pill", false);
          pctEl.classList.toggle("confirmed-fallback", true);
          pctEl.classList.toggle("up", fallbackPct > 0);
          pctEl.classList.toggle("down", fallbackPct < 0);
          if (pctEl.style) pctEl.style.background = "";
          const navDay = shortHoldingDate(position.navDate);
          pctEl.title = "暂无盘中估算，显示最近确认净值涨跌" + (position.navDate ? "（" + position.navDate + "）" : "");
          message(subEl, navDay ? "确 " + navDay : "确");
          subEl.classList.toggle("up", false);
          subEl.classList.toggle("down", false);
          subEl.title = position.navDate ? "确认净值日期 " + position.navDate : "";
        } else {
          message(pctEl, "—");
          pctEl.classList.toggle("pill", false);
          pctEl.classList.toggle("confirmed-fallback", false);
          pctEl.classList.toggle("up", false);
          pctEl.classList.toggle("down", false);
          if (pctEl.style) pctEl.style.background = "";
          pctEl.title = otc ? "暂无可用净值涨跌" : "暂无行情";
          const navDay = otc ? shortHoldingDate(position.navDate) : "";
          message(subEl, navDay ? "确 " + navDay : "");
          subEl.classList.toggle("up", false);
          subEl.classList.toggle("down", false);
          subEl.title = navDay ? "确认净值日期 " + position.navDate : "";
        }
      }

      if (metric === "weight") {
        message(metricMain, weight(position.weight));
        metricMain.classList.toggle("up", false);
        metricMain.classList.toggle("down", false);
        const dailyText = compactPnl(position.dailyPnl);
        message(metricSub, dailyText);
        metricSub.classList.toggle("up", Number.isFinite(position.dailyPnl) && position.dailyPnl > 0);
        metricSub.classList.toggle("down", Number.isFinite(position.dailyPnl) && position.dailyPnl < 0);
        metricSub.title = Number.isFinite(position.dailyPnl) ? "本期盈亏 " + pnl(position.dailyPnl) : "";
        const hasWeight = Number.isFinite(position.weight) && position.weight > 0;
        weightBar.hidden = !hasWeight;
        if (hasWeight && weightBar.firstElementChild?.style) {
          weightBar.firstElementChild.style.width = Math.max(4, Math.min(100, position.weight / maxWeight * 100)).toFixed(1) + "%";
        }
      } else {
        message(metricMain, pnl(position.dailyPnl));
        metricMain.classList.toggle("up", position.dailyPnl > 0);
        metricMain.classList.toggle("down", position.dailyPnl < 0);
        const weightText = Number.isFinite(position.weight) ? weight(position.weight) : "";
        message(metricSub, weightText);
        metricSub.classList.toggle("up", false);
        metricSub.classList.toggle("down", false);
        metricSub.title = weightText ? (typeof weightLabel === "function" ? weightLabel() : "仓位") + " " + weightText : "";
        weightBar.hidden = true;
      }
    }
    markSelectedHolding();
    if (focused?.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
    scroll.scrollTop = top;
  }

  function createPositionRow(id) {
    const row = document.createElement("tr");
    row.dataset.holdingId = id;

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
    const weightBar = document.createElement("div");
    weightBar.className = "holding-weight-bar";
    weightBar.hidden = true;
    const weightFill = document.createElement("i");
    weightBar.append(weightFill);
    metricCell.append(metricMain, metricSub, weightBar);

    row.addEventListener("click", () => selectHoldingById(id));
    return row;
  }

  function markSelectedHolding() {
    for (const row of rows.rows) {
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
      theme: "dark",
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

  function showOverview(show) {
    document.body.classList.toggle("terminal-overview", show);
    overview.hidden = !show;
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
      window.board?.setHoldingSymbols?.(positions.filter((p) => p.channel === "场内").map(listedSymbol).filter(Boolean));
      renderPositions();
      scroll.scrollTop = scrollTop;
      restoreSelection();
    }
  }

  function renderHoldingDetails(position, otc) {
    const confirmed = otc ? "确认净值" : "确认收盘价";
    const intraday = otc ? "盘中估算" : "实时行情";
    let valuation = summary.basis === "intraday" ? intraday : confirmed;
    if (position.fallback) valuation = "回退至" + confirmed;
    if (position.covered === false) valuation = "暂无可用估值";
    const coverage = position.covered ? "市值已计入" : "市值未计入";
    let comparison = position.comparable ? "期内可比" : "期内不可比";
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
      ["估值", [valuation, position.valuationDate].filter(Boolean).join(" · ")],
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
    if (channelFilter.value && channelFilter.value !== position.channel) {
      channelFilter.value = position.channel;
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
  holdings.addEventListener("click", () => chooseMode(true));
  rows.addEventListener("pointerenter", () => { pointerInRows = true; });
  rows.addEventListener("pointerleave", () => {
    pointerInRows = false;
    renderPositions();
  });
  rows.addEventListener("focusout", (event) => {
    if (!rows.contains(event.relatedTarget)) queueMicrotask(() => renderPositions());
  });
  window.addEventListener("board:mini", (event) => {
    if (event.detail) { fundNav?.show(null); return; }
    if (openRequestedHolding()) return;
    if (!preferredHoldings) return;
    if (left.hidden) setMode(true);
    else restoreSelection();
  });
  all.addEventListener("click", () => {
    const show = overview.hidden;
    showOverview(show);
    if (!show) restoreSelection();
  });
  channelFilter.addEventListener("change", () => {
    scroll.scrollTop = 0;
    renderPositions(true);
    restoreSelection();
  });
  metricToggle.addEventListener("click", () => {
    metric = metric === "weight" ? "dailyPnl" : "weight";
    const showingPnl = metric === "dailyPnl";
    metricToggle.setAttribute("aria-pressed", String(showingPnl));
    message(metricHeader, showingPnl ? "本期盈亏" : "仓位");
    metricHeader.title = showingPnl ? "本期盈亏" : weightLabel();
    renderPositions(true);
  });
  window.addEventListener("board:quotes", () => { if (!left.hidden) renderPositions(); });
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
    setSelectedHolding(match?.id ?? null);
    showOverview(false);
  });
  window.addEventListener("message", (event) => {
    if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
    const data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.type === "portfolio-ready") {
      syncCockpitSettings(true);
      syncCockpitSelection();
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
    syncCockpitSettings(true);
    syncCockpitSelection();
  });
  new MutationObserver(() => syncCockpitSettings()).observe(document.body, {
    attributes: true, attributeFilter: ["data-theme", "class"]
  });
  const sortButtons = left.querySelectorAll("[data-portfolio-sort]");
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
  const color = document.body.classList.contains("greenUp") ? "intl" : "cn";
  frame.src = "/portfolio?embed=1&theme=dark&color=" + color
    + (privacy === null ? "" : "&privacy=" + (privacy ? "1" : "0"));
  message(status, "正在读取持仓…");
  modes.hidden = false;
  if (preferredHoldings && !document.body.classList.contains("mini")) setMode(true);
})();
