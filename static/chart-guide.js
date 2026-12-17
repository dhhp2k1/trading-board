(function (root) {
  "use strict";

  // Range always excludes the selected bar. A test of yesterday's high
  // cannot move that same reference as new trades arrive.
  const periods = {
    m1: [15, 5, "15分钟", "5分钟"],
    m5: [12, 6, "12根", "6根"],
    m15: [16, 8, "16根", "8根"],
    m30: [16, 8, "16根", "8根"],
    m60: [20, 10, "20根", "10根"],
    day: [20, 20, "20日", "20日"],
    week: [20, 20, "20周", "20周"],
    month: [12, 12, "12个月", "12个月"],
  };
  const valid = x => Number.isFinite(x) && x > 0;
  const close = b => b?.close ?? b?.value;
  const day = b => typeof b.time === "number" ? Math.floor(b.time / 86400) : b.time?.slice(0, 10);
  const pct = (value, base) => (Math.abs(value / base - 1) * 100).toFixed(2) + "%";
  const distance = (price, level) => price > level ? "高 " + pct(price, level) :
    price < level ? "低 " + pct(price, level) : "持平";

  function average(bars, n, i) {
    if (i + 1 < n) return null;
    let sum = 0;
    for (let j = i - n + 1; j <= i; j++) {
      const value = close(bars[j]);
      if (!valid(value)) return null;
      sum += value;
    }
    return sum / n;
  }

  // Some feeds only carry minute closes and incremental volume.
  function sessionAverages(bars) {
    let total = 0, amount = 0, key;
    return bars.map(b => {
      if (key !== day(b)) {
        key = day(b);
        total = amount = 0;
      }
      if (valid(b.volume) && valid(close(b))) {
        total += b.volume;
        amount += b.volume * close(b);
      }
      return { time: b.time, value: valid(b.avg) ? b.avg : total ? amount / total : undefined };
    });
  }

  function intraday(bars, i, fmt) {
    const bar = bars[i], price = close(bar);
    let start = i;
    while (start && day(bars[start - 1]) === day(bar)) start--;
    const session = bars.slice(start, i + 1);
    const avgs = sessionAverages(session);
    const avg = avgs.at(-1).value, prior = avgs.at(-2)?.value;
    const high = Math.max(...session.map(b => b.high ?? close(b)));
    const low = Math.min(...session.map(b => b.low ?? close(b)));
    const parts = [];
    let title = "当日走势";
    if (valid(avg)) {
      const prev = start < i ? bars[i - 1] : null;
      const known = valid(prior) && valid(close(prev));
      if (price === avg) title = "价格贴合均价";
      else if (price > avg) title = known && close(prev) <= prior ? "上穿当日均价" : "在均价上方";
      else title = known && close(prev) >= prior ? "下穿当日均价" : "在均价下方";
      parts.push((valid(bar.avg) ? "均价 " : "估算均价 ") + fmt(avg) + "，价格" + distance(price, avg));
    }
    if (valid(high) && valid(low) && high > low) {
      if (price === high) parts.push("处于日内高点 " + fmt(high));
      else if (price === low) parts.push("处于日内低点 " + fmt(low));
      else if (valid(avg) ? price >= avg : price >= (high + low) / 2)
        parts.push("从高点 " + fmt(high) + " 回落 " + pct(price, high));
      else parts.push("从低点 " + fmt(low) + " 反弹 " + pct(price, low));
    }
    return { title: parts.length ? title : "分时数据不足", parts };
  }

  function analyze(period, bars, i = bars.length - 1, precision = 2) {
    const b = bars[i], price = close(b), fmt = n => n.toFixed(precision);
    const empty = title => ({ title, parts: [] });
    if (!valid(price)) return empty("暂无有效价格");
    if (period === "min") return intraday(bars, i, fmt);
    if (!periods[period]) return empty("");
    let [n, m, span, ma] = periods[period];
    const bucket = (x, seconds) => Math.floor(x.time / seconds);
    if (period === "m1") {
      let count = 0;
      while (count < n && i > count) {
        const prev = bars[i - count - 1];
        if (day(prev) !== day(b) || bucket(b, 60) - bucket(prev, 60) !== count + 1) break;
        count++;
      }
      if (count < 5) return empty("连续分钟数据不足");
      if (count < n) { n = 5; span = "5分钟"; }
    }
    const window = bars.slice(Math.max(0, i - n), i);
    const avg = average(bars, m, i);
    const before = average(bars, m, i - 1);
    const parts = [];
    if (avg) {
      const slope = before === null ? "" : avg > before ? "上行" : avg < before ? "下行" : "走平";
      parts.push(ma + "均线" + slope + " " + fmt(avg) + "，价格" + distance(price, avg));
    }
    if (window.length < n || window.some(x => !valid(x.high) || !valid(x.low) || x.high < x.low)) {
      return { title: "前" + span + "区间数据不足", parts };
    }
    const hi = Math.max(...window.map(x => x.high));
    const lo = Math.min(...window.map(x => x.low));
    const up = b.high > hi, down = b.low < lo;
    let title;
    if (price > hi) title = "已越过前高";
    else if (price < lo) title = "已跌破前低";
    else if (up && down) title = "上下都曾越界，现回区间";
    else if (up) title = "冲过前高后回落";
    else if (down) title = "跌破前低后收回";
    else if (price === hi) title = "触及前高";
    else if (price === lo) title = "触及前低";
    else if (avg && before && price < avg && close(window.at(-1)) >= before) title = "跌到均线下方";
    else if (avg && before && price > avg && close(window.at(-1)) <= before) title = "重回均线上方";
    else title = "仍在前" + span + "区间内";
    const upper = price >= hi || (price > lo && (up !== down ? up : price >= (hi + lo) / 2));
    const level = upper ? hi : lo;
    const edge = upper ? "高点" : "低点";
    const gap = level > price ? "，还差 " + pct(level, price) :
      level < price ? "，高出 " + pct(price, level) : "";
    parts.unshift("前" + span + edge + " " + fmt(level) + gap);
    // The latest candle may only be seconds old. Compare completed bars only.
    if (period === "m1" || period === "m5") {
      const recent = window.slice(-6);
      const step = period === "m1" ? 60 : 300;
      if (recent.length === 6 && recent.every((x, j) => bucket(b, step) - bucket(x, step) === 6 - j && valid(x.volume))) {
        const mean = recent.slice(0, 5).reduce((sum, x) => sum + x.volume, 0) / 5;
        parts[1] = "上一根成交量是此前5根均量的 " + (recent.at(-1).volume / mean).toFixed(2) + " 倍";
      }
    }
    return { title, parts, level, edge, hi, lo };
  }

  function pauseReason(period, bar, health, symbol, source) {
    if (!Number.isFinite(bar.time)) return "缺少图表时间";
    if (!health.asOf || !["ok", "closed"].includes(health.state))
      return health.reason || "报价不可用";
    const quote = health.asOf / 1000 + 28800;
    const interval = Number(period.slice(1)) || 1;
    // A 股午休不计入缺失分钟，跨日仍按实际时间判断。
    const domestic = /^(sh|sz|bj)/.test(symbol);
    // 收盘后腾讯仍会更新报价时间，常规分钟 K 只到 15:00。
    const reference = domestic ? Math.min(quote, Math.floor(quote / 86400) * 86400 + 54000) : quote;
    let lag = reference - bar.time;
    if (domestic && Math.floor(quote / 86400) === Math.floor(bar.time / 86400))
      lag -= Math.max(0, Math.min(quote % 86400, 46800) - Math.max(bar.time % 86400, 41400));
    const tolerance = domestic ? interval * 60 - 1 : (interval + 1) * 60;
    if (lag > tolerance)
      return "图表滞后，报价时间 " + new Date(quote * 1000).toISOString().slice(5, 16).replace("T", " ");
    if (domestic && source === "雅虎" && bar.time % 60 && bar.volume === 0)
      return "末根带秒且成交量为零，数据待确认";
    return "";
  }

  if (typeof module !== "undefined") module.exports = { analyze, average, sessionAverages, pauseReason };
  if (typeof document === "undefined") return;
  const button = document.querySelector("#btnGuide"), box = document.querySelector("#chartReading");
  if (!button || !box || !window.board) return;
  const enabled = () => state.chartGuide?.enabled !== false;
  const indicator = "BoardGuideCost";
  const estimates = new Map();
  let selected = null, pinnedTime = null, lastText = "";
  const ready = () => enabled() && shownKey === kkey(state.selected, state.period) && chartData?.bars?.length;

  function clear() {
    estimates.clear();
    box.hidden = true;
    box.replaceChildren();
    lastText = "";
    chart?.removeOverlay({ id: "boardGuideEdge" });
    chart?.removeIndicator(PRICE_PANE, indicator);
  }

  function read(index) {
    if (!ready()) return;
    const bars = chartData.bars;
    const i = Number.isInteger(index) && bars[index] ? index : bars.length - 1;
    const history = i !== bars.length - 1;
    pinnedTime = history ? bars[i].time : null;
    const symbol = state.selected;
    const precision = quotes[symbol]?.fundType || /^(sh5|sz1)/.test(symbol) ? 3 : 2;
    const reason = history ? "" : chartData.minuteWarning || (chartData.forming && "当前周期形成中") || (isIntraday(state.period)
      ? pauseReason(state.period, bars[i], quoteHealth(symbol), symbol, chartData.source)
      : mainlandBarIssue(symbol, bars[i].time, quotes[symbol], quoteHealth(symbol), bars[i].close));
    const result = reason ? { title: "暂停解读", parts: [reason] } : analyze(state.period, bars, i, precision);
    const time = bars[i].time;
    const minute = isIntraday(state.period) && Number.isFinite(time);
    const stamp = minute ? new Date(time * 1000).toISOString().slice(5, 16).replace("T", " ") : history || reason ? time : "最新";
    const text = [stamp, result.title, ...result.parts].join("|");
    if (lastText === text) return;
    lastText = text;
    const add = (tag, value) => {
      const el = document.createElement(tag);
      el.textContent = value;
      box.append(el);
    };
    box.replaceChildren();
    add("small", stamp);
    add("strong", result.title);
    for (const part of result.parts) add("span", part);
    box.hidden = false;
    box.title = reason || (result.hi ? "此前区间 " + result.lo.toFixed(precision) + " 至 " + result.hi.toFixed(precision) + "，不含所选K线。" : "") +
      (state.period === "min" && !valid(bars[i].avg) ? "估算均价按当日已有分钟收盘价和成交量加权。" : "") +
      "移动光标回看当时数据。最新一根可能尚未收盘。";
    setPriceReference(chart, "boardGuideEdge", result.edge || "", result.level ?? null, "#8d9bb4", [4, 4]);
  }

  function refresh() {
    button.setAttribute("aria-pressed", String(enabled()));
    if (!ready()) return clear();
    const bars = chartData.bars, period = state.period;
    const key = shownKey;
    if (selected !== key) pinnedTime = null;
    selected = key;
    if (period === "min" && !bars.some(b => valid(b.avg))) {
      const series = sessionAverages(bars);
      for (const point of series) estimates.set(point.time, point.value);
      setChartLine(chart, indicator, series, maLines()[0][1], 1.5);
    } else if (periods[period]) {
      const n = periods[period][1];
      const series = bars.map((bar, i) => ({ time: bar.time, value: average(bars, n, i) ?? undefined }));
      setChartLine(chart, indicator, series, maLines()[0][1], 1.5);
    }
    read(pinnedTime == null ? null : bars.findIndex(b => b.time === pinnedTime));
  }
  function toggle() {
    state.chartGuide = { enabled: !enabled() };
    save();
    if (chartData && shownKey === kkey(state.selected, state.period)) renderChart(chartData, false);
    else refresh();
  }
  button.addEventListener("click", toggle);
  window.addEventListener("board:chart-clear", clear);
  window.addEventListener("board:chart-ready", refresh);
  window.addEventListener("board:bar-patch", refresh);
  window.addEventListener("board:quote", () => {
    if (ready() && pinnedTime === null) read(null);
  });
  function cursor() {
    if (pinnedTime == null || !ready()) return null;
    const dataIndex = chartData.bars.findIndex(b => b.time === pinnedTime);
    return dataIndex < 0 ? null : { dataIndex };
  }
  root.chartGuide = { active: enabled, toggle, refresh, read, cursor, estimatedAverage: time => estimates.get(time) };
  refresh();
})(typeof globalThis !== "undefined" ? globalThis : this);
