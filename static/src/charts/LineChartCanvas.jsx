import { CHART_GROUPS, CUSTOM_PALETTE } from "../domain/constants.js";

const { useEffect, useRef } = React;

const MAX_RENDER_POINTS = 360;
const STREAM_GAP_MS = 10_000;
const SLOW_METRIC_GAP_MS = 60_000;
const SLOW_METRIC_KEYS = new Set([
  "baro_kpa",
  "ambient_temp",
  "fuel_level_pct",
  "mil_dist_km",
  "warmups_since_clear",
  "dist_since_clear_km",
]);

function buildStreamGapPrefix(timestamps, thresholdMs = STREAM_GAP_MS) {
  const n = timestamps.length;
  const prefix = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const t0 = timestamps[i - 1];
    const t1 = timestamps[i];
    prefix[i] = prefix[i - 1] + (t0 != null && t1 != null && t1 - t0 > thresholdMs ? 1 : 0);
  }
  return prefix;
}

function makeGapSegment(baseColor, timestamps, gapPrefix, metricGapMs) {
  return {
    borderColor: (ctx) => {
      const i0 = ctx.p0DataIndex;
      const i1 = ctx.p1DataIndex;
      if (!timestamps.length || i0 == null || i1 == null || i1 <= i0) return baseColor;
      if (gapPrefix[i1] > gapPrefix[i0]) return "transparent";
      const t0 = timestamps[i0];
      const t1 = timestamps[i1];
      if (t0 != null && t1 != null && t1 - t0 > metricGapMs) return "transparent";
      return baseColor;
    },
  };
}

function makeIsolatedPointRadius(data, timestamps, gapPrefix, metricGapMs) {
  const isBreak = (i0, i1) => {
    if (!timestamps.length || i0 < 0 || i1 >= timestamps.length || i1 <= i0) return true;
    if (gapPrefix[i1] > gapPrefix[i0]) return true;
    const t0 = timestamps[i0];
    const t1 = timestamps[i1];
    return t0 != null && t1 != null && t1 - t0 > metricGapMs;
  };
  const findPrev = (idx) => {
    for (let i = idx - 1; i >= 0; i--) {
      if (typeof data[i] === "number" && Number.isFinite(data[i])) return i;
    }
    return -1;
  };
  const findNext = (idx) => {
    for (let i = idx + 1; i < data.length; i++) {
      if (typeof data[i] === "number" && Number.isFinite(data[i])) return i;
    }
    return -1;
  };
  return (ctx) => {
    const idx = ctx.dataIndex;
    const v = data[idx];
    if (typeof v !== "number" || !Number.isFinite(v)) return 0;
    const prev = findPrev(idx);
    const next = findNext(idx);
    return isBreak(prev, idx) && isBreak(idx, next) ? 2.5 : 0;
  };
}

function pickSampleIndices(len, maxPoints = MAX_RENDER_POINTS) {
  if (len <= maxPoints) return null;
  const out = [];
  const step = (len - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i++) {
    out.push(Math.round(i * step));
  }
  return out;
}

function takeIndices(arr, indices) {
  if (!indices) return arr;
  return indices.map((i) => arr[i]);
}

export function filterActiveSeries(series, history, hasTurbo) {
  return series.filter((s) => {
    if (s.onlyTurbo && !hasTurbo) return false;
    if (s.onlyNA && hasTurbo) return false;
    const arr = history[s.key];
    if (!arr || !arr.some((v) => typeof v === "number" && Number.isFinite(v))) return false;
    if (s.hideIfAbove != null) {
      const finite = arr.filter((v) => typeof v === "number" && Number.isFinite(v));
      if (finite.length > 0 && finite.every((v) => v >= s.hideIfAbove)) return false;
    }
    return true;
  });
}

export function getChartThemeColors(theme) {
  const isLight = theme === "light";
  return {
    tick: isLight ? "#475569" : "#94a3b8",
    grid: isLight ? "#e2e8f0" : "#1c2430",
    legend: isLight ? "#334155" : "#94a3b8",
  };
}

export function applyChartTheme(chart, theme) {
  if (!chart) return;
  const c = getChartThemeColors(theme);
  if (chart.options.plugins?.legend?.labels) {
    chart.options.plugins.legend.labels.color = c.legend;
  }
  const { x, y, y1 } = chart.options.scales || {};
  if (x) {
    if (x.ticks) x.ticks.color = c.tick;
    if (x.grid) x.grid.color = c.grid;
  }
  if (y) {
    if (y.ticks) y.ticks.color = c.tick;
    if (y.grid) y.grid.color = c.grid;
    if (y.title) y.title.color = c.tick;
  }
  if (y1) {
    if (y1.ticks) y1.ticks.color = c.tick;
    if (y1.title) y1.title.color = c.tick;
  }
  chart.update("none");
}

export function LineChartCanvas({
  mode = "group",
  history,
  chartGroup,
  selectedKeys = [],
  normalize = false,
  paused,
  label,
  hasTurbo,
  pidCatalog = [],
  theme,
  heightClass = "",
}) {
  const canvasRef = useRef(null);
  const chartRef = useRef(null);
  const rawMapRef = useRef({});
  const isCustom = mode === "custom";

  useEffect(() => {
    const ctx = canvasRef.current.getContext("2d");
    const grp = !isCustom ? (CHART_GROUPS[chartGroup] || CHART_GROUPS.drive) : null;
    const c = getChartThemeColors(theme);

    const plugins = {
      legend: {
        labels: { color: c.legend, boxWidth: 12, padding: 12, font: { size: 12 } },
      },
    };
    if (isCustom) {
      plugins.tooltip = {
        callbacks: {
          label: (ctxItem) => {
            const ds = ctxItem.dataset;
            const raw = rawMapRef.current[ds.key]?.[ctxItem.dataIndex];
            const unit = ds.unit ? ` ${ds.unit}` : "";
            if (raw == null || !Number.isFinite(raw)) return `${ds.label}: --`;
            return `${ds.label}: ${Number(raw).toFixed(2).replace(/\.00$/, "")}${unit}`;
          },
        },
      };
    }

    const getMaxXTicks = () => (typeof window !== "undefined" && window.innerWidth < 640 ? 5 : 8);

    chartRef.current = new Chart(ctx, {
      type: "line",
      data: { labels: [], datasets: [] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: "index", intersect: false },
        plugins,
        scales: {
          x: {
            ticks: { color: c.tick, autoSkip: true, maxRotation: 0, maxTicksLimit: getMaxXTicks(), font: { size: 11 } },
            grid: { color: c.grid },
          },
          y: {
            type: "linear",
            position: "left",
            min: grp?.yMin,
            max: grp?.yMax,
            suggestedMin: grp ? (!hasTurbo && grp.ySuggestedMinNA != null ? grp.ySuggestedMinNA : grp.ySuggestedMin) : undefined,
            suggestedMax: grp ? (!hasTurbo && grp.ySuggestedMaxNA != null ? grp.ySuggestedMaxNA : grp.ySuggestedMax) : undefined,
            title: grp?.yLabel ? { display: true, text: grp.yLabel, color: c.tick, font: { size: 11 } } : { display: false },
            ticks: { color: c.tick, maxTicksLimit: 5, font: { size: 11 } },
            grid: { color: c.grid },
          },
          y1: {
            type: "linear",
            position: "right",
            display: false,
            min: grp?.y1Min,
            max: grp?.y1Max,
            suggestedMin: grp?.y1SuggestedMin,
            suggestedMax: grp?.y1SuggestedMax,
            title: grp?.y1Label ? { display: true, text: grp.y1Label, color: c.tick, font: { size: 11 } } : { display: false },
            ticks: { color: c.tick, maxTicksLimit: 5, font: { size: 11 } },
            grid: { drawOnChartArea: false },
          },
        },
      },
    });
    const onResize = () => {
      if (!chartRef.current?.options?.scales?.x?.ticks) return;
      const next = getMaxXTicks();
      if (chartRef.current.options.scales.x.ticks.maxTicksLimit !== next) {
        chartRef.current.options.scales.x.ticks.maxTicksLimit = next;
        chartRef.current.update("none");
      }
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      chartRef.current?.destroy();
    };
  }, [isCustom ? "custom" : chartGroup]);

  useEffect(() => {
    applyChartTheme(chartRef.current, theme);
  }, [theme, isCustom ? "custom" : chartGroup]);

  useEffect(() => {
    if (paused || !chartRef.current) return;
    if (canvasRef.current?.offsetParent !== null && (chartRef.current.width === 0 || chartRef.current.height === 0)) {
      chartRef.current.resize();
    }
    const rawLabels = history.labels || [];
    const rawTimestamps = history.timestamps || [];
    const sampleIdx = pickSampleIndices(rawLabels.length);
    const labels = takeIndices(rawLabels, sampleIdx);
    const timestamps = takeIndices(rawTimestamps, sampleIdx);
    const gapPrefix = buildStreamGapPrefix(timestamps, STREAM_GAP_MS);

    if (!isCustom) {
      const grp = CHART_GROUPS[chartGroup] || CHART_GROUPS.drive;
      const activeSeries = filterActiveSeries(grp.series, history, hasTurbo);
      const hasY1 = activeSeries.some((s) => s.yAxisID === "y1");
      const ySc = chartRef.current.options.scales.y;
      const y1Sc = chartRef.current.options.scales.y1;
      ySc.min = grp.yMin;
      ySc.max = grp.yMax;
      ySc.suggestedMin = !hasTurbo && grp.ySuggestedMinNA != null ? grp.ySuggestedMinNA : grp.ySuggestedMin;
      ySc.suggestedMax = !hasTurbo && grp.ySuggestedMaxNA != null ? grp.ySuggestedMaxNA : grp.ySuggestedMax;
      y1Sc.min = grp.y1Min;
      y1Sc.max = grp.y1Max;
      y1Sc.suggestedMin = grp.y1SuggestedMin;
      y1Sc.suggestedMax = grp.y1SuggestedMax;
      y1Sc.display = hasY1;
      chartRef.current.data.labels = labels;
      chartRef.current.data.datasets = activeSeries.map((s) => {
        const data = takeIndices(history[s.key] || [], sampleIdx);
        const metricGapMs = SLOW_METRIC_KEYS.has(s.key) ? SLOW_METRIC_GAP_MS : STREAM_GAP_MS;
        return {
          label: s.label,
          data,
          borderColor: s.color,
          backgroundColor: s.color + "22",
          borderWidth: 2,
          pointRadius: makeIsolatedPointRadius(data, timestamps, gapPrefix, metricGapMs),
          spanGaps: true,
          segment: makeGapSegment(s.color, timestamps, gapPrefix, metricGapMs),
          tension: 0.2,
          yAxisID: s.yAxisID,
        };
      });
      chartRef.current.update("none");
      return;
    }

    const activeMeta = selectedKeys
      .filter((k) => Array.isArray(history[k]) && history[k].some((v) => typeof v === "number" && Number.isFinite(v)))
      .map((k, idx) => {
        const p = pidCatalog.find((x) => x.key === k);
        return {
          key: k,
          label: p ? `${p.label}${p.unit ? ` (${p.unit})` : ""}` : k,
          unit: p?.unit || "",
          color: CUSTOM_PALETTE[idx % CUSTOM_PALETTE.length],
        };
      });

    const unitOrder = [];
    for (const m of activeMeta) {
      if (!unitOrder.includes(m.unit)) unitOrder.push(m.unit);
    }
    const rawMap = {};
    const datasets = activeMeta.map((m) => {
      const arr = takeIndices(history[m.key] || [], sampleIdx);
      rawMap[m.key] = arr;
      let data = arr;
      let yAxisID = "y";
      if (normalize) {
        const finite = arr.filter((v) => typeof v === "number" && Number.isFinite(v));
        const mn = Math.min(...finite);
        const mx = Math.max(...finite);
        const span = mx - mn;
        data = arr.map((v) => (typeof v === "number" && Number.isFinite(v) ? (span > 0 ? ((v - mn) / span) * 100 : 50) : null));
      } else {
        yAxisID = unitOrder.indexOf(m.unit) === 0 ? "y" : "y1";
      }
      const metricGapMs = SLOW_METRIC_KEYS.has(m.key) ? SLOW_METRIC_GAP_MS : STREAM_GAP_MS;
      return {
        key: m.key,
        unit: m.unit,
        label: m.label,
        data,
        borderColor: m.color,
        backgroundColor: m.color + "22",
        borderWidth: 2,
        pointRadius: makeIsolatedPointRadius(data, timestamps, gapPrefix, metricGapMs),
        spanGaps: true,
        segment: makeGapSegment(m.color, timestamps, gapPrefix, metricGapMs),
        tension: 0.2,
        yAxisID,
      };
    });
    rawMapRef.current = rawMap;
    const tickColor = getChartThemeColors(theme).tick;
    const ySc = chartRef.current.options.scales.y;
    const y1Sc = chartRef.current.options.scales.y1;
    if (normalize) {
      ySc.min = 0;
      ySc.max = 100;
      ySc.title = { display: true, text: "%", color: tickColor, font: { size: 11 } };
      y1Sc.display = false;
    } else {
      ySc.min = undefined;
      ySc.max = undefined;
      ySc.title = unitOrder[0] ? { display: true, text: unitOrder[0], color: tickColor, font: { size: 11 } } : { display: false };
      const hasY1 = datasets.some((d) => d.yAxisID === "y1");
      y1Sc.display = hasY1;
      y1Sc.title = unitOrder[1] ? { display: true, text: unitOrder[1], color: tickColor, font: { size: 11 } } : { display: false };
    }
    chartRef.current.data.labels = labels;
    chartRef.current.data.datasets = datasets;
    chartRef.current.update("none");
  }, [history, isCustom, chartGroup, selectedKeys, normalize, paused, hasTurbo, pidCatalog, theme]);

  return (
    <div className={heightClass || (isCustom ? "h-56 md:h-60 w-full" : "h-52 md:h-56 w-full")}>
      <canvas ref={canvasRef} role="img" aria-label={isCustom ? "Custom compare chart" : `${label || "Telemetry"} chart`} />
    </div>
  );
}
