(() => {
  const root = document.getElementById("assetContext");
  const board = window.board;
  if (!root || !board) return;

  root.innerHTML = `<summary id="assetContextSummary">公告与日程</summary>
    <div id="assetNotices"></div>
    <div id="assetUpcoming"></div>
    <details class="asset-diagnostics"><summary>来源与接收延迟</summary><div id="assetDiagnostics"></div></details>`;
  const summary = document.getElementById("assetContextSummary");
  const notices = document.getElementById("assetNotices");
  const upcoming = document.getElementById("assetUpcoming");
  const diagnostics = document.getElementById("assetDiagnostics");
  const dialog = document.getElementById("contextDialog");
  const open = document.getElementById("contextOpen");
  const rail = root.parentElement;
  const layout = rail?.parentElement;
  if (layout && typeof dialog.showModal === "function") {
    open.hidden = false;
    open.addEventListener("click", () => {
      dialog.append(rail);
      dialog.showModal();
    });
    dialog.addEventListener("close", () => layout.append(rail));
  }
  const marketDate = new Intl.DateTimeFormat("en-CA", { dateStyle: "short", timeZone: "Asia/Shanghai" });
  const timeFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Shanghai" });
  let current, fund, request, calendarCache, calendarRequest;

  function element(tag, value, className) {
    const node = document.createElement(tag);
    if (value) node.textContent = value;
    if (className) node.className = className;
    return node;
  }

  function absoluteTime(seconds) {
    return Number.isFinite(seconds) && seconds > 0 ? timeFormat.format(seconds * 1000) : "";
  }

  function urlFor(value) {
    if (!value) return "";
    try {
      const url = new URL(value);
      return ["https:", "http:"].includes(url.protocol) ? url.href : "";
    } catch { return ""; }
  }

  function itemRow(text, meta, url) {
    const row = element("li");
    const href = urlFor(url);
    const label = element(href ? "a" : "span", text);
    if (href) {
      label.href = href;
      label.target = "_blank";
      label.rel = "noopener noreferrer";
    }
    row.append(label, element("small", meta));
    return row;
  }

  function section(label, rows, empty) {
    const block = element("section");
    block.append(element("h3", label));
    if (rows.length) {
      const list = element("ul");
      list.append(...rows);
      block.append(list);
    } else block.append(element("p", empty, "asset-empty"));
    return block;
  }

  function comparable(value) {
    return String(value || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  }

  function itemDate(item) {
    return item.date || (item.time > 0 ? marketDate.format(item.time * 1000) : "");
  }

  function unique(items, keyFor) {
    const seen = new Set();
    return items.filter((item) => {
      const key = keyFor(item);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function renderNotices() {
    const items = (current.notices?.items || []).filter((item) => item.kind === "notice" && itemDate(item));
    items.sort((a, b) => itemDate(b).localeCompare(itemDate(a)) || (b.time || 0) - (a.time || 0));
    const deduped = unique(items, (item) => `${itemDate(item)}|${comparable(item.title || item.text)}`);
    const rows = deduped.slice(0, 4).map((item) => {
      const src = [...new Set([item.srcName, ...(item.also || [])])].filter(Boolean).join(" / ");
      return itemRow(item.title || item.text, [absoluteTime(item.time) || itemDate(item), src].filter(Boolean).join(" · "), item.url);
    });
    const pending = current.loadingNotices ? "载入中" : current.noticesError ? "来源暂不可用" : "";
    const sources = current.notices?.sources || [];
    const empty = pending || (!sources.length ? "暂无公告来源" : sources.every((source) => !source.ok)
      ? "无法读取公告" : "暂无相关公告");
    notices.replaceChildren(section("公告", rows, empty));
    current.visibleNotices = deduped;
    current.noticesDuplicates = items.length - deduped.length;
  }

  function relevantEvent(event) {
    if (event.sym) return event.sym.toLowerCase() === current.symbol.toLowerCase();
    const { symbol, quote } = current;
    const region = /^(sh|sz|bj)\d/.test(symbol) ? "CN" : /^hk\d/.test(symbol) ? "HK"
      : /^(NASDAQ|NYSE|AMEX|NYSEARCA|CBOE|BATS)/i.test(quote?.exchange || "") ? "US" : "";
    return region && event.region === region && (event.type === "holiday" || event.type === "cb" && event.imp >= 3);
  }

  function renderCalendar() {
    if (current.fund) {
      upcoming.replaceChildren();
      return;
    }
    const now = Date.now();
    const today = marketDate.format(now);
    const events = (current.calendar?.events || []).filter((event) => relevantEvent(event)
      && (event.ts > 0 ? event.ts * 1000 >= now : event.date >= today));
    const rows = unique(events, (event) => `${event.date}|${event.sym || event.region}|${comparable(event.title)}`).slice(0, 4)
      .map((event) => itemRow(event.title, [absoluteTime(event.ts) || event.date, event.src, event.sym ? "" : "市场"]
        .filter(Boolean).join(" · "), event.url));
    const empty = current.loadingCalendar ? "载入中" : current.calendarError ? "日历暂不可用" : "未来 21 天暂无相关日程";
    upcoming.replaceChildren(section("待发生", rows, empty));
  }

  function renderDiagnostics() {
    const reports = [];
    if (current.notices) {
      const stats = (current.notices.sources || []).map((source) => `${source.name || source.id} ${source.ok ? `${source.count} 条` : "读取失败"}`);
      if (stats.length) reports.push(stats.join(" · "));
      const duplicates = (current.notices.duplicates || 0) + (current.noticesDuplicates || 0);
      const shown = Math.min(current.visibleNotices.length, 4);
      reports.push([`显示 ${shown} 条`, `合并重复 ${duplicates} 条`, absoluteTime(current.notices.ts)].filter(Boolean).join(" · "));
      const timed = (current.visibleNotices || []).filter((item) => item.time > 0 && item.received >= item.time);
      if (timed.length) {
        const latest = timed[0];
        const delay = latest.received - latest.time;
        reports.push(`${latest.srcName}最近一条可计时记录 · ${absoluteTime(latest.received)} 首次抓取 · 延迟 ${delay < 60 ? `${delay} 秒` : `${Math.round(delay / 60)} 分钟`}`);
      }
      if ((current.visibleNotices || []).some((item) => !item.time)) reports.push("仅有发布日期的记录无法计算延迟");
    }
    if (current.noticesError) reports.push("公告请求失败");
    if (current.calendarError) reports.push("日历请求失败");
    if (current.calendar) {
      const unavailable = Object.entries(current.calendar.sources || {}).filter(([, source]) => !source.ok).map(([name]) => name);
      if (unavailable.length) reports.push(`日历读取失败 · ${unavailable.join(" / ")}`);
    }
    reports.push("仅覆盖已接入来源，无法核对漏报");
    diagnostics.replaceChildren(...reports.map((report) => element("p", report)));
    const fundCode = current.fund?.code || (current.etf ? current.symbol.slice(2) : "");
    const stockCode = /^(sh|sz|bj)\d{6}$/.test(current.symbol) ? current.symbol.slice(2) : "";
    const sourceUrl = /^\d{6}$/.test(fundCode) ? `https://fundf10.eastmoney.com/jjgg_${fundCode}.html`
      : stockCode ? `https://data.eastmoney.com/notices/stock/${stockCode}.html` : "";
    if (sourceUrl) {
      const link = element("a", "公告原始列表");
      link.href = sourceUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      diagnostics.append(link);
    }
  }

  async function getJSON(url, signal) {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error("Context request failed");
    return response.json();
  }

  async function loadNotices(selection) {
    request?.abort();
    request = new AbortController();
    const { signal } = request;
    const params = new URLSearchParams({ s: selection.symbol });
    if (selection.etf) params.set("etf", "1");
    selection.loadingNotices = true;
    selection.noticesError = false;
    renderNotices();
    try {
      const data = await getJSON(`/api/notices?${params}`, signal);
      if (data.symbol !== selection.symbol || !Array.isArray(data.items)) throw new Error("Invalid context response");
      if (!signal.aborted && selection === current) selection.notices = data;
    } catch {
      if (!signal.aborted && selection === current) selection.noticesError = true;
    }
    if (signal.aborted || selection !== current) return;
    selection.loadingNotices = false;
    renderNotices();
    renderDiagnostics();
  }

  async function loadCalendar(selection) {
    if (selection.fund) return;
    selection.loadingCalendar = true;
    renderCalendar();
    try {
      if (!calendarCache || Date.now() - calendarCache.received > 300000) {
        calendarRequest ||= getJSON("/api/calendar?days=22").then((data) => {
          if (!Array.isArray(data.events)) throw new Error("Invalid calendar response");
          calendarCache = { data, received: Date.now() };
          return data;
        }).finally(() => { calendarRequest = null; });
        selection.calendar = await calendarRequest;
      } else selection.calendar = calendarCache.data;
      selection.calendarError = false;
    } catch {
      selection.calendarError = true;
    }
    if (selection !== current) return;
    selection.loadingCalendar = false;
    renderCalendar();
    renderDiagnostics();
  }

  function syncSelection(symbol = board.selected) {
    if (fund) symbol = `fund:${fund.code}`;
    if (!symbol) {
      request?.abort();
      current = null;
      root.hidden = true;
      return;
    }
    const quote = fund ? null : board.quote(symbol);
    const etf = /^(sh|sz)\d{6}$/.test(symbol) && (quote?.fundType === "ETF" || /ETF/i.test(quote?.name || "") || /^(sh5[168]|sz15)/.test(symbol));
    if (current?.symbol === symbol && current.etf === etf) {
      current.quote = quote;
      current.fund = fund;
      renderCalendar();
      return;
    }
    current = { symbol, quote, fund, etf };
    summary.textContent = fund ? "公告" : "公告与日程";
    root.hidden = false;
    renderCalendar();
    renderDiagnostics();
    if (root.open) loadNotices(current);
    else { request?.abort(); notices.replaceChildren(); }
    loadCalendar(current);
  }

  window.addEventListener("board:select", (event) => { fund = null; syncSelection(event.detail.symbol); });
  window.addEventListener("board:quote", (event) => {
    if (!fund && event.detail.symbol === board.selected) syncSelection(event.detail.symbol);
  });
  window.addEventListener("board:fund-context", (event) => { fund = event.detail; syncSelection(); });
  root.addEventListener("toggle", () => {
    if (root.open && current) loadNotices(current);
    else request?.abort();
  });
  setInterval(() => {
    if (!current || document.hidden || root.getClientRects().length === 0) return;
    if (root.open) loadNotices(current);
    loadCalendar(current);
  }, 120000);
  syncSelection();
})();
