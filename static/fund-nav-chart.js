function createFundNavView(byId) {
  const host = byId("terminalNavChart");
  const name = byId("terminalNavTitle");
  const quoteName = byId("detailFundName");
  const quote = byId("detailFundQuote");
  const codeLabel = byId("terminalNavCode");
  const link = byId("terminalNavExternal");
  const managerLink = byId("terminalNavManager");
  const retry = byId("fundNavRetry");
  const valueLabel = byId("terminalNavValue");
  const dateLabel = byId("terminalNavDate");
  const changeLabel = byId("terminalNavChange");
  const changeDiff = byId("terminalNavChangeDiff");
  const changeValue = byId("terminalNavChangeValue");
  const kindLabel = byId("detailFundKind");
  const estimateBox = byId("detailFundEstimate");
  const estimateLabel = byId("detailFundEstimateLabel");
  const estimateVal = byId("detailFundEstimateVal");
  const estimatePrice = byId("detailFundEstimatePrice");
  const estimatePct = byId("detailFundEstimatePct");
  const estimateMeta = byId("detailFundEstimateMeta");
  const estimateRef = byId("detailFundEstimateRef");
  const fundGrid = byId("detailFundGrid");
  const fundHistory = byId("detailFundHistory");
  const periodButtons = [...byId("terminalNavPeriods").querySelectorAll("button")];
  const coverage = byId("terminalNavCoverage");
  const scrubber = byId("fundNavScrubber");
  const pointInput = byId("fundNavPoint");
  const readout = byId("fundNavReadout");
  const status = byId("terminalNavStatus");
  const day = 86_400_000;
  const NAV_ESCAPE = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
  const NAV_PERIODS = [
    ["1D", "近 1 期净值涨跌"], ["1W", "近 1 周"], ["1M", "近 1 个月"],
    ["3M", "近 3 个月"], ["6M", "近 6 个月"], ["YTD", "年初至今"], ["1Y", "近 1 年"],
  ];
  const cache = new Map();
  let position = null, code = null, request = null, period = 31;
  let chart, chartFailed = false, seriesKey = "", fitted = true;
  let currentEstimateRef = null;

  const esc = (value) => String(value ?? "").replace(/[&<>"]/g, (ch) => NAV_ESCAPE[ch]);
  const toneOf = (value) => (value > 0 ? "up" : value < 0 ? "down" : "");
  const validRef = (symbol) => (typeof symbol === "string" && /^(sh|sz|bj)\d{6}$/i.test(symbol) ? symbol.toLowerCase() : null);
  const formatRefCode = (symbol) => symbol.slice(0, 2).toUpperCase() + " " + symbol.slice(2);
  const shortDate = (iso, refIso) => (!iso ? "" : refIso && iso.slice(0, 4) === refIso.slice(0, 4) ? iso.slice(5) : iso.slice(2));

  function shortTime(ts) {
    if (typeof ts !== "string" || !ts) return "";
    const match = ts.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
    return match ? match[1].slice(5) + " " + match[2] : ts;
  }

  function formatPurchaseStatus(statusText) {
    if (statusText === "限制大额申购") return "限大额申购";
    return statusText;
  }

  function isStatusRestricted(statusText) {
    return typeof statusText === "string" && /(暂停|限|封闭)/.test(statusText);
  }

  function monthAgoUtc(baseDate, months) {
    const y = baseDate.getUTCFullYear();
    const m = baseDate.getUTCMonth() - months;
    const d = Math.min(baseDate.getUTCDate(), new Date(Date.UTC(y, m + 1, 0)).getUTCDate());
    return Date.UTC(y, m, d);
  }

  function navHistoryStats(points) {
    if (!Array.isArray(points) || points.length < 2) {
      return { returns: [], baseDates: [], range: null, date: points?.at(-1)?.[0] || "" };
    }
    const [lastDate, lastNav] = points.at(-1);
    const endDate = new Date(lastDate + "T00:00:00Z");
    const cutoff = (ms) => new Date(ms).toISOString().slice(0, 10);
    const targets = [
      cutoff(endDate.getTime() - 7 * day),
      ...[1, 3, 6].map((m) => cutoff(monthAgoUtc(endDate, m))),
      cutoff(Date.UTC(endDate.getUTCFullYear() - 1, 11, 31)),
      cutoff(monthAgoUtc(endDate, 12)),
    ];
    const newestFirst = points.slice().reverse();
    const bases = [points.at(-2), ...targets.map((target) => newestFirst.find(([d]) => d <= target))];
    if (!bases[6]) {
      const gapDays = (new Date(points[0][0] + "T00:00:00Z") - new Date(targets[5] + "T00:00:00Z")) / day;
      if (gapDays <= 14) bases[6] = points[0];
    }
    const returns = bases.map((base) => (base && base[1] > 0 ? (lastNav / base[1] - 1) * 100 : null));
    const baseDates = bases.map((base) => (base ? base[0] : null));
    let range = null;
    if (points.length >= 20) {
      const from = cutoff(endDate.getTime() - 364 * day);
      const recent = points.filter(([d]) => d >= from);
      if (recent.length >= 2) {
        const spanDays = (new Date(recent.at(-1)[0] + "T00:00:00Z") - new Date(recent[0][0] + "T00:00:00Z")) / day;
        const low = Math.min(...recent.map(([, v]) => v));
        const high = Math.max(...recent.map(([, v]) => v));
        const positionPct = high > low ? Math.min(100, Math.max(0, (lastNav - low) / (high - low) * 100)) : null;
        const drawdown = high > 0 ? (lastNav / high - 1) * 100 : null;
        range = {
          low, high, position: positionPct, drawdown,
          fullYear: spanDays >= 340,
          startDate: recent[0][0], endDate: recent.at(-1)[0],
        };
      }
    }
    return { returns, baseDates, range, date: lastDate };
  }

  estimateRef.addEventListener("click", () => {
    if (currentEstimateRef) window.board?.select?.(currentEstimateRef);
  });

  fundGrid.addEventListener("click", (event) => {
    const button = event?.target?.closest?.("[data-ref-symbol]");
    const sym = validRef(button?.dataset?.refSymbol);
    if (sym) window.board?.select?.(sym);
  });

  let inspectedDate = null;

  function readPoint(index, active) {
    const bars = chart.getDataList();
    const bar = bars[index];
    if (!bar) return;
    const text = bar.boardTime + " · 净值 " + bar.close.toFixed(4);
    inspectedDate = active ? bar.boardTime : null;
    pointInput.max = String(bars.length - 1);
    pointInput.value = String(index);
    pointInput.setAttribute("aria-valuetext", text);
    readout.textContent = text;
    readout.hidden = !active;
    coverage.hidden = active;
  }

  function pointAtSlider() {
    const index = Number(pointInput.value);
    const bar = chart.getDataList()[index];
    if (!bar) return;
    const point = { dataIndex: index, value: bar.close };
    const pixel = () => chart.convertToPixel(point, { paneId: PRICE_PANE });
    let cursor = pixel();
    if (cursor.x < 0 || cursor.x >= chart.getSize(PRICE_PANE, "main").width) {
      chart.scrollToDataIndex(index);
      cursor = pixel();
    }
    chart.executeAction("onCrosshairChange", { ...cursor, paneId: PRICE_PANE });
    readPoint(index, true);
  }

  pointInput.addEventListener("input", pointAtSlider);
  pointInput.addEventListener("focus", pointAtSlider);
  function leavePoint() {
    if (!chart || host.hidden) return;
    chart.executeAction("onCrosshairChange", { paneId: "" });
    readPoint(chart.getDataList().length - 1, false);
  }
  pointInput.addEventListener("blur", leavePoint);
  host.addEventListener("pointerleave", leavePoint);

  function normalize(points) {
    const byDate = new Map();
    for (const point of Array.isArray(points) ? points : []) {
      if (!Array.isArray(point)) continue;
      const [date, nav] = point;
      if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)
        || !Number.isFinite(nav) || nav <= 0) continue;
      const timestamp = chartTimestamp(date);
      if (Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date) {
        byDate.set(date, nav);
      }
    }
    return [...byDate].sort(([a], [b]) => a.localeCompare(b));
  }

  function paintQuote(points) {
    name.textContent = quoteName.textContent = position.name || position.code;
    codeLabel.textContent = position.code;
    kindLabel.textContent = " · " + (position.qdii ? "场外 QDII" : "场外基金") + " · CNY";
    link.hidden = !code;
    if (code) link.href = "https://fund.eastmoney.com/" + code + ".html";
    else link.removeAttribute("href");
    // The manager URL is verified for this fund code. Holding names may be user-defined.
    managerLink.hidden = code !== "000369";
    if (!managerLink.hidden) managerLink.href = "https://www.gffunds.com.cn/funds/?fundcode=" + code;
    else managerLink.removeAttribute("href");
    const [date, nav] = points.at(-1) || [];
    valueLabel.textContent = nav === undefined ? "—" : nav.toFixed(4);
    dateLabel.textContent = date || "";
    dateLabel.dateTime = date || "";
    quote.title = date && date === position.navDate && position.navSource ? "净值来源：" + position.navSource : "";

    const previous = points.at(-2);
    changeLabel.hidden = !previous;
    if (previous) {
      const diff = nav - previous[1];
      const change = (nav / previous[1] - 1) * 100;
      changeDiff.textContent = (diff > 0 ? "+" : diff < 0 ? "-" : "") + Math.abs(diff).toFixed(4);
      changeValue.textContent = (change > 0 ? "+" : "") + change.toFixed(2) + "%";
      const sign = change !== 0 ? change : diff;
      changeLabel.classList.toggle("up", sign > 0);
      changeLabel.classList.toggle("down", sign < 0);
      changeValue.classList.toggle("up", sign > 0);
      changeValue.classList.toggle("down", sign < 0);
      changeLabel.title = "较上期确认净值 · " + previous[0];
    } else {
      changeDiff.textContent = "";
      changeValue.textContent = "";
      changeLabel.classList.toggle("up", false);
      changeLabel.classList.toggle("down", false);
      changeValue.classList.toggle("up", false);
      changeValue.classList.toggle("down", false);
    }

    const est = position.estimate;
    const estValid = Boolean(est && Number.isFinite(est.price) && est.price > 0 && (!date || !est.date || est.date > date));
    estimateBox.hidden = !estValid;
    currentEstimateRef = null;
    if (estValid) {
      const labelParts = ["盘中参考估算"];
      if (est.incomplete) labelParts.push("近似");
      if (est.stale) labelParts.push("较旧");
      estimateLabel.textContent = labelParts.join(" · ");
      estimatePrice.textContent = est.price.toFixed(4);
      const estPct = Number.isFinite(est.pct) ? est.pct : null;
      estimatePct.textContent = estPct == null ? "" : (estPct > 0 ? "+" : "") + estPct.toFixed(2) + "%";
      estimateVal.classList.toggle("up", estPct != null && estPct > 0);
      estimateVal.classList.toggle("down", estPct != null && estPct < 0);
      estimateMeta.textContent = [est.source, shortTime(est.timestamp) || est.date].filter(Boolean).join(" · ");
      currentEstimateRef = validRef(est.referenceSymbol || position.referenceSymbol);
      estimateRef.hidden = !currentEstimateRef;
      estimateRef.textContent = currentEstimateRef ? "看 " + formatRefCode(currentEstimateRef) + " ↗" : "";
    } else {
      estimateRef.hidden = true;
      estimateRef.textContent = "";
      estimateVal.classList.toggle("up", false);
      estimateVal.classList.toggle("down", false);
    }

    const stats = navHistoryStats(points);
    const gridRows = [];
    if (previous) {
      gridRows.push({
        label: `上期 (${shortDate(previous[0], date)})`,
        value: previous[1].toFixed(4),
        title: `上期确认单位净值 · ${previous[0]}`,
      });
    }
    if (Number.isFinite(position.accNav) && position.accNav > 0) {
      gridRows.push({
        label: "累计净值",
        value: position.accNav.toFixed(4),
        title: nav !== undefined && position.accNav > nav ? "含历史分红复权的累计单位净值" : "累计单位净值",
      });
    }
    if (typeof position.purchaseStatus === "string" && position.purchaseStatus) {
      const statusText = formatPurchaseStatus(position.purchaseStatus);
      const statusTitle = [
        "申购：" + position.purchaseStatus,
        position.redeemStatus ? "赎回：" + position.redeemStatus : "",
      ].filter(Boolean).join(" · ");
      gridRows.push({
        label: "申购状态",
        value: statusText,
        tone: isStatusRestricted(position.purchaseStatus) ? "fund-status-warn" : "",
        title: statusTitle,
      });
    }
    if (stats.range && stats.range.drawdown != null) {
      const dd = stats.range.drawdown;
      const atHigh = Math.abs(dd) < 0.005;
      gridRows.push({
        label: stats.range.fullYear ? "距52周高点" : "距区间高点",
        value: atHigh ? "创新高" : dd.toFixed(2) + "%",
        tone: atHigh ? "up" : dd < 0 ? "down" : "",
        title: `${stats.range.startDate} ~ ${stats.range.endDate} 高点净值 ${stats.range.high.toFixed(4)}`,
      });
    }
    if (typeof position.underlying === "string" && position.underlying) {
      gridRows.push({
        label: "跟踪标的",
        value: position.underlying,
        title: position.underlying,
      });
    }
    const refSym = validRef(position.referenceSymbol);
    if (refSym && !currentEstimateRef) {
      gridRows.push({
        label: "目标 ETF",
        html: `<button type="button" class="fund-ref-btn" data-ref-symbol="${esc(refSym)}">${esc(formatRefCode(refSym))} ↗</button>`,
        title: "点击查看关联场内 ETF 行情",
      });
    }
    if (position.navFreshness === "qdii_lag" || position.qdii) {
      const lag = position.navFreshness === "qdii_lag";
      gridRows.push({
        label: "净值时效",
        value: lag ? "QDII 滞后" : "QDII 确认",
        tone: lag ? "fund-status-warn" : "",
        title: lag ? "海外市场跨时区结算，确认净值通常滞后 T+1 ~ T+2 个交易日" : "QDII 确认净值",
      });
    }

    fundGrid.hidden = gridRows.length === 0;
    if (gridRows.length) {
      fundGrid.setAttribute("data-cols", (gridRows.length <= 2 || gridRows.length === 4) ? "2" : "3");
      fundGrid.innerHTML = gridRows.map((row) => {
        const titleAttr = row.title ? ` title="${esc(row.title)}"` : "";
        const valHtml = row.html ? row.html : esc(row.value);
        return `<div><dt>${esc(row.label)}</dt><dd class="${esc(row.tone || "")}"${titleAttr}>${valHtml}</dd></div>`;
      }).join("");
    } else {
      fundGrid.innerHTML = "";
    }

    if (points.length < 2) {
      fundHistory.hidden = true;
      fundHistory.innerHTML = "";
      return;
    }

    let rangeHtml = "";
    if (stats.range) {
      const { low, high, position: posPct, fullYear, startDate, endDate } = stats.range;
      const rangeLabel = fullYear ? "52 周净值区间" : "区间净值范围";
      const pctLabel = posPct == null ? "" : posPct.toFixed(0) + "%";
      const trackBody = posPct == null ? "" : "<i></i><b></b>";
      const trackStyle = posPct == null ? "" : ` style="--position:${posPct}%"`;
      rangeHtml = `<div class="quote-range" title="${esc(startDate)} ~ ${esc(endDate)} 确认单位净值区间">
        <div class="quote-range-label"><span>${esc(rangeLabel)}</span><strong>${esc(pctLabel)}</strong></div>
        <div class="quote-range-values"><span>${esc(low.toFixed(4))}</span>
          <div class="quote-range-track" aria-hidden="true"${trackStyle}>${trackBody}</div>
          <span>${esc(high.toFixed(4))}</span></div></div>`;
    }
    const tilesHtml = NAV_PERIODS.map(([label, title], i) => {
      const pct = stats.returns[i];
      const tint = pct == null || pct === 0 ? 0 : Math.min(34, 8 + Math.abs(pct) * 1.25);
      const rounded = pct == null ? "—" : `${pct > 0 ? "+" : pct < 0 ? "−" : ""}${Math.abs(pct).toFixed(1)}%`;
      const pctFull = pct == null ? "—" : `${pct > 0 ? "+" : ""}${pct.toFixed(2)}%`;
      const baseNote = stats.baseDates[i] ? `（基期 ${stats.baseDates[i]}）` : "";
      return `<div class="${toneOf(pct)}" style="--tint:${tint}%" title="${esc(title + " " + pctFull + baseNote)}"><dt>${esc(label)}</dt><dd>${esc(rounded)}</dd></div>`;
    }).join("");
    const navSrc = cache.get(code)?.source || (position.navSource || "").replace(/单位净值$/, "") || "东方财富";
    fundHistory.hidden = false;
    fundHistory.innerHTML = `${rangeHtml}
      <dl class="quote-performance" aria-label="各周期净值涨跌幅">${tilesHtml}</dl>
      ${stats.date ? `<small class="quote-history-date" title="涨跌幅按确认单位净值计算">${esc(navSrc)}确认净值截至 ${esc(stats.date)}</small>` : ""}`;
  }

  function fit() {
    const count = chart.getDataList().length;
    const width = chart.getSize(PRICE_PANE, "main").width;
    if (!count || !width) return;
    const edge = Math.min(28, width * 0.08);
    const spacing = Math.max(1, Math.min(50, (width - 2 * edge) / count));
    chart.setBarSpace(spacing);
    chart.setOffsetRightDistance(Math.max(spacing * 1.5, (width - count * spacing) / 2));
  }

  function initChart() {
    chart = window.klinecharts.init(host, { locale: "zh-CN", timezone: "UTC", styles: "dark" });
    if (!chart) throw new Error("Fund NAV chart initialization failed");
    const accent = getComputedStyle(host).getPropertyValue("--blue").trim() || "#4fa3ff";
    chart.setPriceVolumePrecision(4, 0);
    chart.setStyles({
      candle: {
        type: "area",
        area: {
          lineColor: accent, lineSize: 1.5, point: { show: false },
          backgroundColor: [
            { offset: 0, color: "rgba(79,163,255,.17)" },
            { offset: 1, color: "rgba(79,163,255,0)" },
          ],
        },
        tooltip: { showRule: "none" }, priceMark: { show: false },
      },
      xAxis: { tickText: { family: CHART_FONT, size: 11 } },
      yAxis: { tickText: { family: CHART_FONT, size: 11 } },
    });
    chart.subscribeAction("onCrosshairChange", point => {
      if (point.realDataIndex === point.dataIndex && point.paneId === PRICE_PANE) {
        readPoint(point.dataIndex, true);
      } else {
        readPoint(chart.getDataList().length - 1, false);
      }
    });
    const leaveFit = () => { fitted = false; };
    chart.subscribeAction("onZoom", leaveFit);
    chart.subscribeAction("onScroll", leaveFit);
    new ResizeObserver(() => {
      if (!host.clientWidth || !host.clientHeight) return;
      chart.resize();
      if (fitted) fit();
    }).observe(host);
  }

  function replaceSeries(points) {
    const key = JSON.stringify(points);
    if (key === seriesKey) return;
    const bars = points.map(([time, nav]) => chartBar({ time, value: nav }));
    const previous = chart.getDataList();
    const width = chart.getSize(PRICE_PANE, "main").width;
    const spacing = chart.getBarSpace();
    const x = previous.length ? chart.convertToPixel(
      { dataIndex: previous.length - 1 }, { paneId: PRICE_PANE }
    ).x : NaN;
    const previousOffset = (width - x) / spacing - 0.5;
    chart.applyNewData(bars, false);
    if (fitted || !Number.isFinite(previousOffset)) fit();
    else {
      const previousIndex = bars.findIndex(({ timestamp }) => timestamp === previous.at(-1)?.timestamp);
      const offset = previousOffset < 0 && previousIndex >= 0
        ? previousOffset + previousIndex - bars.length + 1 : previousOffset;
      chart.setOffsetRightDistance(Math.max(0, offset * spacing));
      if (offset < 0) chart.scrollByDistance(-offset * spacing);
    }
    const index = inspectedDate ? bars.findIndex(bar => bar.boardTime === inspectedDate) : -1;
    readPoint(index >= 0 ? index : bars.length - 1, index >= 0);
    seriesKey = key;
  }

  function setStatus(text) {
    status.textContent = text;
    status.hidden = !text;
  }

  function render() {
    if (!position) return;
    const points = normalize([
      ...(Array.isArray(position.navHistory) ? position.navHistory : []),
      ...(cache.get(code)?.points || []),
      [position.navDate, position.nav],
    ]);
    paintQuote(points);
    const end = chartTimestamp(points.at(-1)?.[0]);
    const span = (end - chartTimestamp(points[0]?.[0])) / day;
    for (const button of periodButtons) {
      const days = Number(button.dataset.navPeriod);
      button.hidden = days !== 31 && !(span >= days - 7);
      button.disabled = points.length < 2;
      button.setAttribute("aria-pressed", String(period === days));
    }
    const visible = points.filter(([date]) => chartTimestamp(date) >= end - period * day);
    coverage.textContent = visible.length > 1 ? visible[0][0] + " ~ " + visible.at(-1)[0] : "";
    const failed = cache.get(code)?.failed && !request;
    retry.hidden = !failed;
    host.hidden = visible.length < 2 || chartFailed;
    scrubber.hidden = host.hidden;
    if (host.hidden) {
      inspectedDate = null;
      readout.hidden = true;
      coverage.hidden = false;
      setStatus(chartFailed ? "净值图暂不可用" : request ? "正在加载净值历史" : failed ? "净值历史加载失败" : points.length ? "仅有一个可用净值点" : "暂无可绘制的净值历史");
      return;
    }
    try {
      if (!chart) initChart();
      replaceSeries(visible);
      setStatus(failed ? "历史更新失败，当前显示已有数据" : "");
    } catch (error) {
      console.warn("净值图初始化失败", error);
      chartFailed = true;
      host.hidden = scrubber.hidden = readout.hidden = true;
      coverage.hidden = false;
      setStatus("净值图暂不可用");
    }
  }

  function loadHistory(force = false) {
    if (!code || request || (!force && Date.now() < (cache.get(code)?.expires || 0))) return;
    const requestedCode = code;
    const pending = new AbortController();
    request = pending;
    fetch("/api/fund-nav?code=" + requestedCode, { signal: pending.signal }).then(async response => {
      if (!response.ok) throw new Error("Fund NAV request failed");
      const result = await response.json();
      if (pending.signal.aborted) return;
      cache.set(requestedCode, {
        points: normalize(result.points),
        source: typeof result.source === "string" ? result.source : "",
        expires: Date.now() + 300_000,
      });
    }).catch(() => {
      if (pending.signal.aborted) return;
      cache.set(requestedCode, { points: cache.get(requestedCode)?.points || [], failed: true, expires: Date.now() + 30_000 });
    }).finally(() => {
      if (request !== pending) return;
      request = null;
      render();
    });
  }

  retry.addEventListener("click", () => {
    loadHistory(true);
    render();
  });

  for (const button of periodButtons) {
    button.addEventListener("click", () => {
      inspectedDate = null;
      period = Number(button.dataset.navPeriod);
      fitted = true;
      seriesKey = "";
      render();
    });
  }

  host.addEventListener("wheel", event => {
    if (!event.ctrlKey || !event.deltaY) return;
    event.preventDefault();
    event.stopPropagation();
    if (chart && !chartFailed) zoomChartAtPointer(chart, event);
  }, { capture: true, passive: false });

  return {
    show(next) {
      const nextCode = /^\d{6}$/.test(next?.code || "") ? next.code : null;
      if (nextCode !== code || Boolean(position) !== Boolean(next)) {
        request?.abort();
        request = null;
        seriesKey = "";
        fitted = true;
        inspectedDate = null;
        period = 31;
      }
      position = next;
      code = nextCode;
      if (!position) return;
      loadHistory();
      render();
    },
  };
}
