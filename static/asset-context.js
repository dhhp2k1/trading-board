(() => {
  const root = document.getElementById("assetContext");
  const board = window.board;
  if (!root || !board) return;

  root.innerHTML = `<div class="ph panel-heading"><strong id="assetContextTitle"></strong></div>
    <div id="assetObservation" class="asset-observation"></div>
    <div id="assetNews"></div>
    <div id="assetUpcoming"></div>
    <details class="asset-diagnostics"><summary>来源与接收延迟</summary><div id="assetDiagnostics"></div></details>`;
  const title = document.getElementById("assetContextTitle");
  const observation = document.getElementById("assetObservation");
  const news = document.getElementById("assetNews");
  const upcoming = document.getElementById("assetUpcoming");
  const diagnostics = document.getElementById("assetDiagnostics");
  const dialog = document.getElementById("contextDialog");
  const open = document.getElementById("contextOpen");
  const rail = root.parentElement;
  if (rail && typeof dialog.showModal === "function") {
    open.hidden = false;
    open.addEventListener("click", () => {
      dialog.append(root);
      dialog.showModal();
    });
    dialog.addEventListener("close", () => rail.prepend(root));
  }
  const marketDate = new Intl.DateTimeFormat("en-CA", { dateStyle: "short", timeZone: "Asia/Shanghai" });
  const timeFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Shanghai" });
  const nyDate = new Intl.DateTimeFormat("en-CA", { dateStyle: "short", timeZone: "America/New_York" });
  let current, fund, listed, request, calendarCache, calendarRequest;

  function element(tag, value, className) {
    const node = document.createElement(tag);
    if (value) node.textContent = value;
    if (className) node.className = className;
    return node;
  }

  function absoluteTime(seconds) {
    return Number.isFinite(seconds) && seconds > 0 ? timeFormat.format(seconds * 1000) : "";
  }

  function formatTime(value) {
    return typeof value === "string" ? value : absoluteTime(value);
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

  function renderObservation() {
    const quote = current.quote;
    const market = [];
    let meta = "";
    let change;
    if (current.fund) {
      if (Number.isFinite(current.fund.nav) && current.fund.navDate) {
        market.push(`单位净值 ${current.fund.nav.toFixed(4)}`);
        meta = [current.fund.navDate, current.fund.navSource].filter(Boolean).join(" · ");
        const previous = (current.fund.navHistory || []).filter(([date, value]) => date < current.fund.navDate
          && Number.isFinite(value) && value > 0).sort(([a], [b]) => b.localeCompare(a))[0];
        if (previous) {
          const delta = (current.fund.nav / previous[1] - 1) * 100;
          change = itemRow(`两次确认净值 ${signed(delta)}%`, `${previous[0]} 至 ${meta}`);
        }
      }
    } else if (Number.isFinite(quote?.price)) {
      const price = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 4 }).format(quote.price);
      market.push(`最新价 ${price}`);
      if (Number.isFinite(quote.pct)) market.push(`较昨收 ${quote.pct >= 0 ? "+" : ""}${quote.pct.toFixed(2)}%`);
      if (Number.isFinite(quote.premium)) market.push(`溢价率 ${quote.premium.toFixed(2)}%`);
      meta = [formatTime(quote.timestamp || quote.time), quote.source, quote.currency].filter(Boolean).join(" · ");
      const movement = intradayChange(quote);
      if (movement) change = itemRow(movement.label, movement.meta);
    }
    const rows = market.length ? [itemRow(market.join(" · "), meta)] : [];
    if (change) rows.unshift(change);
    observation.replaceChildren(section("市场观察", rows, "暂无行情观察"));
  }

  function signed(value) {
    return `${value > 0 ? "+" : ""}${value.toFixed(2)}`;
  }

  function intradayChange(quote) {
    const stamp = quote.timestamp;
    const quoteAge = Date.now() / 1000 - stamp;
    if (!quote.source || !Number.isFinite(stamp) || quoteAge < 0 || quoteAge > 1200 || quote.price <= 0) {
      current.snapshot = null;
      current.movement = null;
      return null;
    }
    const session = quote.sparkDay || (/^(NASDAQ|NYSE|AMEX|NYSEARCA|CBOE|BATS)/i.test(quote.exchange || "")
      ? nyDate.format(stamp * 1000) : "");
    if (!session) return null;
    const prior = current.snapshot;
    if (prior && prior.session === session && prior.source === quote.source && stamp < prior.stamp) return current.movement;
    const sameSession = prior && prior.session === session && prior.source === quote.source && stamp - prior.stamp <= 900;
    if (!sameSession) current.movement = null;
    if (sameSession && stamp > prior.stamp) {
      const priceMove = (quote.price / prior.price - 1) * 100;
      const premiumMove = Number.isFinite(quote.premium) && Number.isFinite(prior.premium) && quote.iopvSource === prior.iopvSource
        && Boolean(quote.iopv) === Boolean(prior.iopv) ? quote.premium - prior.premium : 0;
      const label = Math.abs(premiumMove) >= .01 ? `溢价率变动 ${signed(premiumMove)} 个百分点`
        : Math.abs(priceMove) >= .01 ? `区间价格变动 ${signed(priceMove)}%` : "";
      if (label) current.movement = { label, meta: `${absoluteTime(prior.stamp)} 至 ${absoluteTime(stamp)} · ${quote.source}`, stamp };
    }
    if (current.movement && stamp - current.movement.stamp > 900) current.movement = null;
    current.snapshot = { session, source: quote.source, stamp, price: quote.price, premium: quote.premium,
      iopvSource: quote.iopvSource, iopv: quote.iopv };
    return current.movement;
  }

  function comparable(value) {
    return String(value || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  }

  function relevant(item) {
    if (item.kind === "notice" || item.src === "yahoo") return true;
    const code = current.symbol.replace(/^(?:[a-z]{2}:?|fund:)/i, "");
    if (item.symbols?.some((symbol) => comparable(symbol) === comparable(current.symbol))) return true;
    const text = `${item.title || ""} ${item.text || ""}`;
    if (/^\d{4,6}$/.test(code) && new RegExp(`(^|\\D)${code}(?!\\d)`).test(text)) return true;
    const name = comparable(current.name);
    return /\p{Script=Han}/u.test(name) && name.length >= 2 && comparable(text).includes(name);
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

  function renderNews() {
    const items = (current.news?.items || []).filter((item) => itemDate(item) && relevant(item));
    items.sort((a, b) => itemDate(b).localeCompare(itemDate(a)) || (b.time || 0) - (a.time || 0));
    const deduped = unique(items, (item) => `${item.kind || "report"}|${itemDate(item)}|${comparable(item.title || item.text)}`);
    const rows = (type, max) => deduped.filter((item) => (item.kind === "notice") === type).slice(0, max)
      .map((item) => {
        const src = [...new Set([item.srcName, ...(item.also || [])])].filter(Boolean).join(" / ");
        return itemRow(item.title || item.text, [absoluteTime(item.time) || itemDate(item), src].filter(Boolean).join(" · "), item.url);
      });
    const pending = current.loadingNews ? "载入中" : current.newsError ? "来源暂不可用" : "";
    const sources = current.news?.sources || [];
    const notices = sources.filter((source) => source.id === "证券公告" || source.id === "基金公告");
    const reports = sources.filter((source) => !notices.includes(source));
    const empty = (kind, entries) => pending || (!entries.length ? `暂无${kind}来源` : entries.every((source) => !source.ok)
      ? `无法读取${kind}` : `暂无相关${kind}`);
    news.replaceChildren(section("公告", rows(true, 4), empty("公告", notices)));
    if (!current.fund) news.append(section("报道", rows(false, 3), empty("报道", reports)));
    current.visibleNews = deduped;
    current.newsDuplicates = items.length - deduped.length;
  }

  function relevantEvent(event) {
    if (event.sym) return event.sym.toLowerCase() === current.symbol.toLowerCase();
    const { symbol, quote } = current;
    const region = /^(sh|sz|bj)\d/.test(symbol) ? "CN" : /^hk\d/.test(symbol) ? "HK"
      : /^(NASDAQ|NYSE|AMEX|NYSEARCA|CBOE|BATS)/i.test(quote?.exchange || "") ? "US" : "";
    return region && event.region === region && (event.type === "holiday" || event.type === "cb" && event.imp >= 3);
  }

  function renderCalendar() {
    const now = Date.now();
    const today = marketDate.format(now);
    const events = (current.calendar?.events || []).filter((event) => relevantEvent(event)
      && (event.ts > 0 ? event.ts * 1000 >= now : event.date >= today));
    const rows = unique(events, (event) => `${event.date}|${event.sym || event.region}|${comparable(event.title)}`).slice(0, 4)
      .map((event) => itemRow(event.title, [absoluteTime(event.ts) || event.date, event.src, event.sym ? "" : "市场"]
        .filter(Boolean).join(" · "), event.url));
    const empty = current.fund ? "暂无该基金的日程来源"
      : current.loadingCalendar ? "载入中" : current.calendarError ? "日历暂不可用" : "未来 21 天暂无相关日程";
    upcoming.replaceChildren(section("待发生", rows, empty));
  }

  function renderDiagnostics() {
    const reports = [];
    if (current.news) {
      const stats = (current.news.sources || []).map((source) => `${source.name || source.id} ${source.ok ? `${source.count} 条` : "读取失败"}`);
      if (stats.length) reports.push(stats.join(" · "));
      const duplicates = (current.news.duplicates || 0) + (current.newsDuplicates || 0);
      const visible = (current.visibleNews || []).filter((item) => item.kind === "notice").length;
      const shown = Math.min(visible, 4) + (current.fund ? 0 : Math.min((current.visibleNews || []).length - visible, 3));
      reports.push([`显示 ${shown} 条`, `合并重复 ${duplicates} 条`, absoluteTime(current.news.ts)].filter(Boolean).join(" · "));
      const timed = (current.visibleNews || []).filter((item) => item.time > 0 && item.received >= item.time);
      if (timed.length) {
        const latest = timed[0];
        const delay = latest.received - latest.time;
        reports.push(`${latest.srcName}最近一条可计时记录 · ${absoluteTime(latest.received)} 首次抓取 · 延迟 ${delay < 60 ? `${delay} 秒` : `${Math.round(delay / 60)} 分钟`}`);
      }
      if ((current.visibleNews || []).some((item) => !item.time)) reports.push("仅有发布日期的记录无法计算延迟");
    }
    if (current.newsError) reports.push("公告与报道请求失败");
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

  async function loadNews(selection) {
    request?.abort();
    request = new AbortController();
    const { signal } = request;
    const params = new URLSearchParams({ s: selection.symbol, n: selection.name, context: "1", tr: "0", limit: "60" });
    if (selection.etf) params.set("etf", "1");
    selection.loadingNews = true;
    selection.newsError = false;
    renderNews();
    try {
      const data = await getJSON(`/api/news?${params}`, signal);
      if (data.symbol !== selection.symbol || !Array.isArray(data.items)) throw new Error("Invalid context response");
      if (!signal.aborted && selection === current) selection.news = data;
    } catch {
      if (!signal.aborted && selection === current) selection.newsError = true;
    }
    if (signal.aborted || selection !== current) return;
    selection.loadingNews = false;
    renderNews();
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
    const name = fund?.name || quote?.name || (listed?.symbol === symbol && listed.name) || (fund ? fund.code : board.displayCode(symbol));
    const etf = /^(sh|sz)\d{6}$/.test(symbol) && (quote?.fundType === "ETF" || /ETF/i.test(name) || /^(sh5[168]|sz15)/.test(symbol));
    if (current?.symbol === symbol && current.name === name && current.etf === etf) {
      current.quote = quote;
      current.fund = fund;
      renderObservation();
      renderCalendar();
      return;
    }
    current = { symbol, name, quote, fund, etf };
    title.textContent = name;
    root.hidden = false;
    renderObservation();
    renderCalendar();
    renderDiagnostics();
    loadNews(current);
    loadCalendar(current);
  }

  window.addEventListener("board:select", (event) => { fund = null; syncSelection(event.detail.symbol); });
  window.addEventListener("board:quote", (event) => {
    if (!fund && event.detail.symbol === board.selected) syncSelection(event.detail.symbol);
  });
  window.addEventListener("board:fund-context", (event) => { fund = event.detail; syncSelection(); });
  window.addEventListener("board:listed-context", (event) => { listed = event.detail; if (!fund) syncSelection(); });
  setInterval(() => {
    if (!current || document.hidden || root.getClientRects().length === 0) return;
    loadNews(current);
    loadCalendar(current);
  }, 120000);
  syncSelection();
})();
