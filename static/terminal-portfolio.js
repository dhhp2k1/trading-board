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
  const metricToggle = byId("terminalHoldingMetric");
  const metricHeader = left.querySelector('[data-portfolio-sort="metric"]');
  const all = byId("terminalAllHoldings");
  const overview = byId("terminalPortfolio");
  const frame = byId("terminalCockpit");
  const nav = byId("terminalNav");
  const fundNav = typeof createFundNavView === "function" ? createFundNavView(byId) : null;
  const chartWeight = byId("terminalChartWeight");
  const details = byId("terminalDetails");
  const title = byId("terminalDetailTitle");
  const detailBody = byId("terminalDetailBody");
  const currency = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY" });
  const number = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 6 });
  let positions = [], positionsKey = "", summary = null, selectedHoldingId = null;
  let sortKey = "metric", sortOrder = -1, metric = "weight", scrollTop = 0;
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

  function renderPositions() {
    if (left.hidden) return;
    const field = sortKey === "metric" ? metric : sortKey;
    const key = JSON.stringify([sortKey, sortOrder, metric, positions.map((p) =>
      [p.id, p.name, p.code, p.account, p.changePct, p[metric]])]);
    if (key === positionsKey) return;
    positionsKey = key;
    const focusedId = rows.contains(document.activeElement)
      ? document.activeElement.closest("tr").dataset.holdingId : null;
    const top = scroll.scrollTop;
    rows.replaceChildren();
    const sorted = [...positions].sort((a, b) => {
      const first = a[field], second = b[field];
      if (!Number.isFinite(first)) return Number.isFinite(second) ? 1 : 0;
      if (!Number.isFinite(second)) return -1;
      return (first - second) * sortOrder;
    });
    for (const position of sorted) {
      const row = rows.insertRow();
      row.dataset.holdingId = position.id;
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = position.name || position.code;
      const identity = document.createElement("small");
      identity.textContent = [position.code, position.account].filter(Boolean).join(" · ");
      button.title = [position.name, position.code, position.account].filter(Boolean).join(" · ");
      button.addEventListener("click", () => selectHoldingById(position.id));
      row.addEventListener("click", (event) => {
        if (!event.target.closest("button")) selectHoldingById(position.id);
      });
      row.insertCell().append(button, identity);
      const changeCell = row.insertCell();
      changeCell.textContent = change(position.changePct);
      changeCell.classList.toggle("up", position.changePct > 0);
      changeCell.classList.toggle("down", position.changePct < 0);
      const metricCell = row.insertCell();
      metricCell.textContent = metric === "weight" ? weight(position.weight) : pnl(position.dailyPnl);
      metricCell.classList.toggle("up", metric === "dailyPnl" && position.dailyPnl > 0);
      metricCell.classList.toggle("down", metric === "dailyPnl" && position.dailyPnl < 0);
      if (position.id === focusedId) button.focus({ preventScroll: true });
    }
    markSelectedHolding();
    scroll.scrollTop = top;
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
    watch.setAttribute("aria-pressed", String(!showHoldings));
    holdings.setAttribute("aria-pressed", String(showHoldings));
    if (!showHoldings) showOverview(false);
    if (showHoldings) {
      renderPositions();
      scroll.scrollTop = scrollTop;
      restoreSelection();
    }
  }

  function renderHoldingDetails(position, otc) {
    if (otc) {
      message(byId("fundPositionAccount"), position.account || "");
      metrics(byId("fundPositionMetrics"), [
        ["持仓市值", money(position.value)],
        ["持仓浮盈", pnl(position.pnl)],
        [weightLabel(), weight(position.weight)],
        ["持有份额", amount(position.shares)],
        ...(position.comparable && position.period && Number.isFinite(position.dailyPnl)
          ? [[position.period + "期内盈亏", pnl(position.dailyPnl)]] : []),
      ]);
      const basis = summary.basis === "confirmed" || position.fallback ? "确认净值" : "盘中估算";
      message(byId("fundPositionBasis"), position.covered
        ? [basis + "口径", position.valuationDate].filter(Boolean).join(" · ") : "暂无可用估值");
      return;
    }
    message(title, position.name || position.code);
    const confirmed = "确认收盘价";
    const intraday = "实时行情";
    let valuation = summary.basis === "intraday" ? intraday : confirmed;
    if (position.fallback) valuation = "回退至" + confirmed;
    if (position.covered === false) valuation = "暂无可用估值";
    const coverage = position.covered ? "市值已计入" : "市值未计入";
    let comparison = position.comparable ? "期内可比" : "期内不可比";
    if (position.comparable && position.period && position.period !== "—") {
      comparison += "（" + position.period + "）";
    }
    metrics(detailBody, [
      ["代码", position.code],
      ["账户", position.account || "—"],
      ["估值", [valuation, position.valuationDate].filter(Boolean).join(" · ")],
      ["计入", coverage + " · " + comparison],
      ["份额", amount(position.shares)],
      ["市值", money(position.value)],
      [weightLabel(), weight(position.weight)],
      ["本期盈亏", pnl(position.dailyPnl)],
      ["持仓浮盈", pnl(position.pnl)],
    ]);
  }

  function renderSelection() {
    const position = left.hidden || !overview.hidden || document.body.classList.contains("mini") ? null
      : positions.find((item) => item.id === selectedHoldingId);
    const otc = position?.channel === "场外";
    nav.hidden = !otc;
    document.body.classList.toggle("terminal-otc", otc);
    details.hidden = !position || otc;
    chartWeight.hidden = !position || otc || !Number.isFinite(position.weight);
    if (!chartWeight.hidden) message(chartWeight, weightLabel() + " " + weight(position.weight));
    if (fundNav) fundNav.show(otc ? position : null);
    else if (otc) {
      message(byId("terminalNavTitle"), position.name || position.code);
      message(byId("terminalNavCode"), position.name ? position.code : "");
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
    setSelectedHolding(position.id);
    showOverview(false);
    if (symbol && symbol !== window.board.selected) window.board.selectListedHolding(position);
  }

  function selectHoldingById(id) {
    const position = positions.find((item) => item.id === id);
    if (position) selectHolding(position);
  }

  function restoreSelection() {
    const selected = positions.find((item) => item.id === selectedHoldingId);
    const position = selected || positions.find((item) => listedSymbol(item) === window.board.selected)
      || positions.find((item) => listedSymbol(item) || item.channel === "场外");
    if (position && overview.hidden) selectHolding(position);
    else renderSelection();
  }

  const modeKey = "trading-board-terminal-mode";
  let preferredHoldings = false;
  try { preferredHoldings = localStorage.getItem(modeKey) === "holdings"; } catch {}

  function chooseMode(showHoldings) {
    preferredHoldings = showHoldings;
    try { localStorage.setItem(modeKey, showHoldings ? "holdings" : "watch"); } catch {}
    setMode(showHoldings);
  }

  watch.addEventListener("click", () => chooseMode(false));
  holdings.addEventListener("click", () => chooseMode(true));
  window.addEventListener("board:mini", (event) => {
    if (event.detail) { fundNav?.show(null); return; }
    if (!preferredHoldings) return;
    if (left.hidden) setMode(true);
    else restoreSelection();
  });
  all.addEventListener("click", () => {
    const show = overview.hidden;
    showOverview(show);
    if (!show) restoreSelection();
  });
  metricToggle.addEventListener("click", () => {
    metric = metric === "weight" ? "dailyPnl" : "weight";
    const showingPnl = metric === "dailyPnl";
    metricToggle.setAttribute("aria-pressed", String(showingPnl));
    message(metricHeader, showingPnl ? "本期盈亏" : "仓位");
    metricHeader.title = showingPnl ? "本期盈亏" : weightLabel();
    renderPositions();
  });
  window.addEventListener("board:select", (event) => {
    if (left.hidden || document.body.classList.contains("mini")) return;
    const symbol = event.detail?.symbol;
    if (!symbol) return;
    const selected = positions.find((item) => item.id === selectedHoldingId);
    const match = selected && listedSymbol(selected) === symbol ? selected
      : positions.find((item) => listedSymbol(item) === symbol);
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
      if (data.ready === false && summary?.ready === true) {
        message(status, data.error || "");
        return;
      }
      const firstReady = summary?.ready !== true && data.ready === true;
      summary = data;
      positions = Array.isArray(data.positions) ? data.positions : [];
      if (metric === "weight") metricHeader.title = weightLabel();
      renderPositions();
      message(status, data.error || (data.ready === false ? "正在读取持仓…" : positions.length ? "" : "暂无持仓"));
      if (selectedHoldingId !== null && !positions.some((item) => item.id === selectedHoldingId)) {
        setSelectedHolding(null);
      }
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
      renderPositions();
    });
  }
  const color = document.body.classList.contains("greenUp") ? "intl" : "cn";
  frame.src = "/portfolio?embed=1&theme=dark&color=" + color
    + (privacy === null ? "" : "&privacy=" + (privacy ? "1" : "0"));
  message(status, "正在读取持仓…");
  modes.hidden = false;
  if (preferredHoldings && !document.body.classList.contains("mini")) setMode(true);
})();
