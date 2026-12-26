import { CHART_GROUPS, CUSTOM_PALETTE } from "../domain/constants.js";

const { useEffect, useRef } = React;

const MAX_RENDER_POINTS = 360;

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
    const rawLabels = history.labels || [];
    const sampleIdx = pickSampleIndices(rawLabels.length);
    const labels = takeIndices(rawLabels, sampleIdx);

    if (!isCustom) {
      const grp = CHART_GROUPS[chartGroup] || CHART_GROUPS.drive;
      const activeSeries = filterActiveSeries(grp.series, history, hasTurbo);
      const hasY1 = activeSeries.some((s) => s.yAxisID === "y1");
      chartRef.current.options.scales.y1.display = hasY1;
      chartRef.current.data.labels = labels;
      chartRef.current.data.datasets = activeSeries.map((s) => ({
        label: s.label,
        data: takeIndices(history[s.key] || [], sampleIdx),
        borderColor: s.color,
        backgroundColor: s.color + "22",
        borderWidth: 2,
        pointRadius: 0,
        spanGaps: true,
        tension: 0.2,
        yAxisID: s.yAxisID,
      }));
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
      return {
        key: m.key,
        unit: m.unit,
        label: m.label,
        data,
        borderColor: m.color,
        backgroundColor: m.color + "22",
        borderWidth: 2,
        pointRadius: 0,
        spanGaps: true,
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
