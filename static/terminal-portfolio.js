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
  const summaryBox = byId("terminalSummary");
  const overview = byId("terminalPortfolio");
  const frame = byId("terminalCockpit");
  const back = byId("returnPortfolio");
  const details = byId("terminalDetails");
  const detailToggle = byId("terminalPortfolioDetails");
  const title = byId("terminalDetailTitle");
  const detailBody = byId("terminalDetailBody");
  const weightHeader = left.querySelector('[data-portfolio-sort="weight"]');
  const currency = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY" });
  const number = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 6 });
  let positions = [], positionsKey = "", summary = null, detailPosition = null, selectedHoldingId = null;
  let sortKey = "weight", sortOrder = -1;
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
  const basisLabel = (basis) => ({ confirmed: "确认口径", intraday: "盘中口径" })[basis] || "";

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

  function renderSummary(container) {
    if (!summary) {
      message(container, "正在读取组合摘要…");
      return;
    }
    const coverage = Number.isInteger(summary.covered) && Number.isInteger(summary.total)
      ? summary.covered + "/" + summary.total : "—";
    const comparable = Number.isInteger(summary.comparable) ? summary.comparable + "/" + summary.total : "—";
    metrics(container, [
      [summary.covered < summary.total ? "已估值市值" : "持仓市值", money(summary.value)],
      ["持仓浮盈", pnl(summary.pnl)],
      ["本期盈亏", pnl(summary.dailyPnl)],
      ["期间基准", [summary.period || "—", basisLabel(summary.basis)].filter(Boolean).join(" · ")],
      ["估值覆盖", coverage],
      ["盈亏可比较", comparable + (summary.partialComparable ? " · 部分 " + summary.partialComparable : "")]
    ]);
  }

  function renderPositions() {
    const key = JSON.stringify([sortKey, sortOrder, positions]);
    if (key === positionsKey) return;
    positionsKey = key;
    rows.replaceChildren();
    const sorted = [...positions].sort((a, b) => {
      const first = a[sortKey], second = b[sortKey];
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
      button.addEventListener("click", () => selectHolding(position));
      row.addEventListener("click", (event) => {
        if (!event.target.closest("button")) selectHolding(position);
      });
      const symbol = document.createElement("small");
      symbol.className = "muted";
      symbol.textContent = [position.code, position.account].filter(Boolean).join(" · ");
      const nameCell = row.insertCell();
      nameCell.append(button, document.createElement("br"), symbol);
      if (position.channel === "场内") {
        const more = document.createElement("button");
        more.type = "button";
        more.className = "terminal-holding-more muted";
        more.textContent = "明细";
        more.setAttribute("aria-label", (position.name || position.code) + "持仓明细");
        more.addEventListener("click", () => showHoldingDetails(position));
        nameCell.append(more);
      }
      row.insertCell().textContent = weight(position.weight);
      const profitCell = row.insertCell();
      profitCell.textContent = pnl(position.dailyPnl);
      if (position.dailyPnl > 0) profitCell.classList.add("up");
      if (position.dailyPnl < 0) profitCell.classList.add("down");
    }
    markSelectedHolding();
  }

  function markSelectedHolding(id = selectedHoldingId) {
    selectedHoldingId = id;
    for (const row of rows.rows) {
      const selected = row.dataset.holdingId === id;
      row.toggleAttribute("data-selected", selected);
      const button = row.cells[0].querySelector("button");
      if (selected) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
    }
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
    back.hidden = show || left.hidden;
    if (show && !frame.getAttribute("src")) {
      const color = document.body.classList.contains("greenUp") ? "intl" : "cn";
      frame.src = "/portfolio?embed=1&theme=dark&color=" + color;
    }
  }

  function setMode(showHoldings) {
    document.body.classList.toggle("terminal-holdings", showHoldings);
    left.hidden = !showHoldings;
    watch.setAttribute("aria-pressed", String(!showHoldings));
    holdings.setAttribute("aria-pressed", String(showHoldings));
    showOverview(showHoldings);
    if (showHoldings) {
      renderSummary(summaryBox);
      if (!summary) message(status, "正在读取持仓…");
    }
  }

  function setDetails(show) {
    details.hidden = !show;
    detailToggle.setAttribute("aria-expanded", String(show));
    if (!show) detailPosition = null;
  }

  function renderNavHistory(position) {
    const history = new Map();
    for (const point of Array.isArray(position.navHistory) ? position.navHistory : []) {
      if (!Array.isArray(point)) continue;
      const [date, nav] = point;
      if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)
        && Number.isFinite(Date.parse(date)) && Number.isFinite(nav) && nav > 0) history.set(date, nav);
    }
    if (!history.size && position.navDate && Number.isFinite(position.nav) && position.nav > 0) {
      history.set(position.navDate, position.nav);
    }
    const points = [...history].sort(([a], [b]) => a.localeCompare(b));
    const heading = document.createElement("h3");
    heading.textContent = "近期确认净值";
    detailBody.append(heading);
    if (points.length > 1) {
      const canvas = document.createElement("canvas");
      canvas.className = "terminal-nav-chart";
      canvas.width = 600;
      canvas.height = 210;
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", "确认净值走势，具体数值见下方列表");
      detailBody.append(canvas);
      const context = canvas.getContext("2d");
      if (context) {
        const values = points.map((point) => point[1]);
        const min = Math.min(...values), max = Math.max(...values);
        const start = Date.parse(points[0][0]), end = Date.parse(points.at(-1)[0]);
        context.beginPath();
        context.lineWidth = 4;
        context.strokeStyle = getComputedStyle(heading).color;
        points.forEach(([date, nav], index) => {
          const x = 10 + (Date.parse(date) - start) / (end - start || 1) * 580;
          const y = 10 + (max === min ? 0.5 : (max - nav) / (max - min)) * 190;
          if (index === 0) context.moveTo(x, y);
          else context.lineTo(x, y);
        });
        context.stroke();
      }
    } else {
      const note = document.createElement("p");
      note.textContent = points.length ? "仅有一个确认净值记录" : "暂无近期确认净值";
      detailBody.append(note);
    }
    const list = document.createElement("div");
    detailBody.append(list);
    metrics(list, points.reverse().map(([date, nav]) => [date, amount(nav)]));
  }

  function renderHoldingDetails(position) {
    title.textContent = position.name || position.code;
    detailBody.replaceChildren();
    metrics(detailBody, [
      ["代码", position.code],
      ["渠道", position.channel],
      ["份额", amount(position.shares)],
      ["市值", money(position.value)],
      [summary?.covered < summary?.total ? "占已估值市值" : "仓位占比", weight(position.weight)],
      ["本期盈亏", pnl(position.dailyPnl)],
      ["持仓浮盈", pnl(position.pnl)]
    ]);
    if (position.channel === "场外") renderNavHistory(position);
  }

  function showHoldingDetails(position) {
    if (position.id) markSelectedHolding(position.id);
    showOverview(true);
    setDetails(true);
    detailPosition = position;
    renderHoldingDetails(position);
  }

  function selectHolding(position) {
    if (position.channel === "场外") {
      showHoldingDetails(position);
    } else if (position.channel === "场内") {
      const symbol = normSymbol(position.symbol || position.code);
      if (!symbol) return;
      if (position.id) markSelectedHolding(position.id);
      setDetails(false);
      showOverview(false);
      window.board.select(symbol);
    }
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
    if (!event.detail && preferredHoldings && left.hidden) setMode(true);
  });
  back.addEventListener("click", () => {
    showOverview(true);
    detailToggle.focus();
  });
  detailToggle.addEventListener("click", () => {
    if (!details.hidden && !detailPosition) {
      setDetails(false);
      return;
    }
    detailPosition = null;
    setDetails(true);
    title.textContent = "组合摘要";
    renderSummary(detailBody);
  });
  byId("terminalCloseDetails").addEventListener("click", () => {
    setDetails(false);
    detailToggle.focus();
  });
  window.addEventListener("board:select", () => {
    if (!overview.hidden) showOverview(false);
  });
  window.addEventListener("message", (event) => {
    if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
    const data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.type === "portfolio-settings" && typeof data.privacy === "boolean") {
      privacy = data.privacy;
      try { localStorage.setItem(privacyKey, privacy ? "1" : "0"); } catch {}
      syncCockpitSettings();
    }
    if (data.type === "portfolio-select" && !overview.hidden && !document.body.classList.contains("mini")
      && typeof data.code === "string") {
      const holding = data.id
        ? positions.find((item) => item.id === data.id)
        : positions.find((item) => item.channel === data.channel && item.code === data.code);
      selectHolding(holding || data);
    }
    if (data.type === "portfolio-summary") {
      summary = data;
      positions = Array.isArray(data.positions) ? data.positions : [];
      message(weightHeader, data.covered < data.total ? "占已估值市值" : "仓位占比");
      renderSummary(summaryBox);
      renderPositions();
      message(status, data.error || (data.ready === false ? "正在读取持仓…" : positions.length ? "" : "暂无持仓"));
      if (!details.hidden && !detailPosition) renderSummary(detailBody);
      if (detailPosition) {
        const updated = positions.find((item) => item.id === detailPosition.id)
          || (!detailPosition.id && positions.find((item) =>
            item.code === detailPosition.code && item.channel === detailPosition.channel));
        if (updated && JSON.stringify(updated) !== JSON.stringify(detailPosition)) {
          detailPosition = updated;
          renderHoldingDetails(updated);
        } else if (!updated && detailPosition.id) {
          setDetails(false);
        }
      }
    }
  });
  frame.addEventListener("load", () => syncCockpitSettings(true));
  new MutationObserver(() => syncCockpitSettings()).observe(document.body, {
    attributes: true, attributeFilter: ["data-theme", "class"]
  });
  const sortButtons = left.querySelectorAll("[data-portfolio-sort]");
  for (const button of sortButtons) {
    button.addEventListener("click", () => {
      const key = button.dataset.portfolioSort === "pnl" ? "dailyPnl" : "weight";
      sortOrder = key === sortKey ? -sortOrder : -1;
      sortKey = key;
      for (const item of sortButtons) item.parentElement.removeAttribute("aria-sort");
      button.parentElement.setAttribute("aria-sort", sortOrder < 0 ? "descending" : "ascending");
      renderPositions();
    });
  }
  modes.hidden = false;
  if (preferredHoldings && !document.body.classList.contains("mini")) setMode(true);
})();
