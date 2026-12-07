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
  const changeValue = byId("terminalNavChangeValue");
  const previousNav = byId("detailFundPrevious");
  const previousValue = byId("detailFundPreviousValue");
  const previousDate = byId("detailFundPreviousDate");
  const periodButtons = [...byId("terminalNavPeriods").querySelectorAll("button")];
  const coverage = byId("terminalNavCoverage");
  const scrubber = byId("fundNavScrubber");
  const pointInput = byId("fundNavPoint");
  const readout = byId("fundNavReadout");
  const status = byId("terminalNavStatus");
  const day = 86_400_000;
  const cache = new Map();
  let position = null, code = null, request = null, period = 31;
  let chart, chartFailed = false, seriesKey = "", fitted = true;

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
    changeLabel.hidden = previousNav.hidden = !previous;
    if (!previous) return;
    previousDate.textContent = previous[0];
    previousValue.textContent = previous[1].toFixed(4);
    const change = (nav / previous[1] - 1) * 100;
    changeValue.textContent = (change > 0 ? "+" : "") + change.toFixed(2) + "%";
    changeValue.classList.toggle("up", change > 0);
    changeValue.classList.toggle("down", change < 0);
    changeLabel.title = "较上期确认净值 · " + previous[0];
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
      cache.set(requestedCode, { points: normalize(result.points), expires: Date.now() + 300_000 });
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
