// The compare chart (feature pack 15): one Lightweight Charts chart with a line per coin in its
// accent (compare.js compareColors swaps an accent that is nearly an earlier coin's), each as
// percent change from its first bar in the common window, on a percent axis with a faint dashed
// zero line. It looks like the solo chart (chart-view.js's chartOptions), without its
// grid chart, hover mask or overlays. It touches only the inside of its box: one div of its own,
// removed again by destroy(); autoSize makes the library follow the box's size, and a new size fits
// the window to the new width again (as a new bar would).
//
// One chart controller per coin draws into it through rendererFor(coinId), the same calls as any
// renderer (setMode, setBars, updateLast, setTrend, setDim, setLoading, destroy). The view keeps
// each coin's newest bars, works out the window start and every coin's points (compare.js) and
// repaints at most once per animation frame. A trade that only changes a coin's newest bar while the window start
// stays put costs one series.update for that coin; a bar that moves the window repaints them all.
// The legend (onLegend) gives each coin's change over the window, or at the hovered time while the
// pointer is over the chart. The library and the document are injected, like chart-view.js's.
import { CHART_GRID, CHART_TEXT, DRAWN_BARS, chartOptions } from './chart-view.js';
import {
  COMPARE_INTERVALS,
  compareColors,
  compareLegend,
  comparePoints,
  compareWindowStart,
  formatPercent,
  percentFrom,
} from './compare.js';
import { screenKey } from './hover.js';
import { normalizeZoom } from './zoom.js';

const ZERO_LINE = 'rgba(255,255,255,0.28)';
const DASHED = 2; // Lightweight Charts' LineStyle.Dashed

const goodBar = (bar) =>
  bar !== null && typeof bar === 'object' && Number.isFinite(bar.time) && Number.isFinite(bar.close) && bar.close > 0;

const sizeById = (id) => COMPARE_INTERVALS.find((interval) => interval.id === id) ?? null;

// A renderer that does nothing, for a coin the chart was not made with.
const IDLE_RENDERER = Object.freeze({
  setMode() {},
  setTrend() {},
  setDim() {},
  setLoading() {},
  setBars() {},
  updateLast() {},
  destroy() {},
});

export function createCompareView(
  box,
  {
    coins,
    interval = '5m',
    zoom = 0,
    lib = globalThis.LightweightCharts,
    doc = globalThis.document,
    requestFrame = (fn) => requestAnimationFrame(fn),
    cancelFrame = (id) => cancelAnimationFrame(id),
    onLegend = () => {},
  },
) {
  // is-blank while no coin has a line, as on the solo chart (chart-view.js): styles.css fades the
  // first lines in, also after a new size empties the chart.
  const canvas = doc.createElement('div');
  canvas.className = 'chart-canvas compare-canvas is-blank';
  box.append(canvas);
  const chart = lib.createChart(
    canvas,
    chartOptions(lib, { textColor: CHART_TEXT, gridColor: CHART_GRID, attributionLogo: true }),
  );
  const dashed = lib.LineStyle?.Dashed ?? DASHED;

  // Per coin: its series, the bars its controller sent (newest last), its points in the window, the
  // close its points are measured from, and whether its controller dims it.
  const lines = new Map();
  const colors = compareColors(coins);
  for (const coin of Array.isArray(coins) ? coins : []) {
    const series = chart.addSeries(lib.LineSeries, {
      color: colors.get(coin.id) ?? coin.accent,
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      crosshairMarkerVisible: false,
      priceFormat: { type: 'custom', formatter: formatPercent, minMove: 0.01 },
    });
    lines.set(coin.id, { coin, series, bars: [], points: [], base: null, dim: false, loading: false, renderer: null });
  }
  const coinList = [...lines.values()].map((line) => line.coin);

  let size = sizeById(interval) ?? sizeById('5m');
  let level = normalizeZoom(zoom);
  let start = null; // the window's first bar time, or null while no coin has a bar
  let zero = null; // { series, line }: the zero line, on the first line that has points
  let frame = null;
  let needsFull = false;
  const changed = new Set(); // coins whose newest point changed since the last frame
  let hoverTime = null; // the hovered bar time, or null for the newest
  let lastKey = null; // the screen position of the last real pointer move
  let legendKey = null; // what the last legend said, so an unchanged one is not sent again
  let legend = compareLegend(coinList, new Map());
  let destroyed = false;

  const newestTimes = () => [...lines.values()].map((line) => line.bars.at(-1)?.time ?? null);
  const windowStart = () => compareWindowStart(newestTimes(), size, level);
  const pointsMap = () => new Map([...lines].map(([id, line]) => [id, line.points]));

  function schedule() {
    if (frame === null && !destroyed) frame = requestFrame(draw);
  }

  function placeZero() {
    const holder = [...lines.values()].find((line) => line.points.length > 0)?.series ?? null;
    if (zero !== null && zero.series === holder) return;
    if (zero !== null) zero.series.removePriceLine(zero.line);
    zero = null;
    if (holder === null) return;
    const line = holder.createPriceLine({
      price: 0,
      color: ZERO_LINE,
      lineWidth: 1,
      lineStyle: dashed,
      axisLabelVisible: false,
      title: '',
    });
    zero = { series: holder, line };
  }

  function drawAll() {
    start = windowStart();
    for (const line of lines.values()) {
      line.points = comparePoints(line.bars, start);
      line.base = line.points.length > 0 ? line.bars.find((bar) => goodBar(bar) && bar.time >= start).close : null;
      line.series.setData(line.points);
    }
    placeZero();
    chart.timeScale().fitContent();
    syncBlank();
  }

  // Hidden while no coin has a line (DRAWN_BARS points); shown once a coin whose history is not
  // loading has one (its few live bars meanwhile are a half-drawn line). A later redraw changes
  // nothing here.
  function syncBlank() {
    const drawn = [...lines.values()].filter((line) => line.points.length >= DRAWN_BARS);
    if (drawn.length === 0) canvas.classList.add('is-blank');
    else if (drawn.some((line) => !line.loading)) canvas.classList.remove('is-blank');
  }

  // Only this coin's newest bar changed, and the window start did not move.
  function drawNewest(line) {
    const bar = line.bars.at(-1);
    if (!goodBar(bar) || start === null || bar.time < start) return;
    const last = line.points.at(-1);
    if (last !== undefined && bar.time < last.time) return;
    // A coin whose only point is this bar measures from it, so it stays at 0.
    if (line.points.length === 0 || (line.points.length === 1 && last.time === bar.time)) line.base = bar.close;
    const point = { time: bar.time, value: percentFrom(line.base, bar.close) };
    const appended = last === undefined || bar.time > last.time;
    if (appended) line.points.push(point);
    else line.points[line.points.length - 1] = point;
    line.series.update(point);
    if (line.points.length === 1) placeZero();
    if (line.points.length === DRAWN_BARS) syncBlank();
    // A coin catching up adds a time inside the window: keep the whole window in view.
    if (appended) chart.timeScale().fitContent();
  }

  function sendLegend() {
    legend = compareLegend(coinList, pointsMap(), hoverTime);
    const key = JSON.stringify(legend.map((entry) => [entry.percent, entry.direction]));
    if (key === legendKey) return;
    legendKey = key;
    onLegend(legend);
  }

  function draw() {
    frame = null;
    if (destroyed) return;
    if (needsFull) drawAll();
    else for (const id of changed) drawNewest(lines.get(id));
    needsFull = false;
    changed.clear();
    sendLegend();
  }

  function redrawAll() {
    needsFull = true;
    schedule();
  }

  function rendererFor(coinId) {
    const line = lines.get(coinId);
    if (line === undefined) return IDLE_RENDERER;
    if (line.renderer !== null) return line.renderer;
    let gone = false;
    const live = () => !destroyed && !gone;
    line.renderer = {
      // Always lines in the coin's accent: a mode or a 24h trend changes nothing here.
      setMode() {},
      setTrend() {},

      // The whole chart dims while any coin's feed is down (they share the Coinbase feed).
      setDim(on) {
        if (!live()) return;
        line.dim = Boolean(on);
        canvas.classList.toggle('is-dim', [...lines.values()].some((entry) => entry.dim));
      },

      // Its controller is loading this coin's history (true) or is done with it (false).
      setLoading(on) {
        if (!live()) return;
        line.loading = Boolean(on);
        syncBlank();
      },

      // The newest bars the controller shows, oldest first.
      setBars(bars) {
        if (!live()) return;
        line.bars = (Array.isArray(bars) ? bars : []).map((bar) => ({ ...bar }));
        redrawAll();
      },

      // The newest bar changed or was appended. The hot path: every trade.
      updateLast(bar) {
        if (!live() || bar === null || typeof bar !== 'object') return;
        const newest = line.bars.at(-1);
        if (newest !== undefined && bar.time < newest.time) return;
        if (newest !== undefined && bar.time === newest.time) line.bars[line.bars.length - 1] = { ...bar };
        else line.bars.push({ ...bar });
        if (needsFull || windowStart() !== start) redrawAll();
        else {
          changed.add(coinId);
          schedule();
        }
      },

      // Its controller is gone: its line empties, and later calls are ignored.
      destroy() {
        if (!live()) return;
        gone = true;
        line.bars = [];
        line.dim = false;
        line.loading = false;
        redrawAll();
      },
    };
    return line.renderer;
  }

  // The pointer over the chart reads every coin at the hovered bar's time; leaving goes back to the
  // newest. A library re-emit after a redraw (no pointer event, or the same screen position) keeps
  // the hovered time.
  function onCrosshairMove(param) {
    if (destroyed) return;
    if (!param?.point) {
      lastKey = null;
      if (hoverTime === null) return;
      hoverTime = null;
      schedule();
      return;
    }
    const key = screenKey(param.sourceEvent);
    if (key === null || key === lastKey) return;
    lastKey = key;
    const time = Number.isFinite(param.time) ? param.time : null;
    if (time === hoverTime) return;
    hoverTime = time;
    schedule();
  }
  chart.subscribeCrosshairMove(onCrosshairMove);

  // A new size (a window resize, a phone turned) keeps the bar spacing, so part of the window would
  // slide out of view until the next new bar: fit it to the new width at once.
  function onSizeChange() {
    if (destroyed || ![...lines.values()].some((line) => line.points.length > 0)) return;
    chart.timeScale().fitContent();
  }
  chart.timeScale().subscribeSizeChange(onSizeChange);

  return {
    rendererFor,

    // A compare size id (1m to 1d). The bars of the old size are forgotten; the controllers send the
    // new ones.
    setInterval(id) {
      const next = sizeById(id);
      if (destroyed || next === null || next === size) return;
      size = next;
      for (const line of lines.values()) line.bars = [];
      redrawAll();
    },

    // A zoom level from zoom.js: how many bars the window spans.
    setZoom(next) {
      const wanted = normalizeZoom(next);
      if (destroyed || wanted === level) return;
      level = wanted;
      redrawAll();
    },

    // Back to the newest, as when the pointer leaves (main.js calls it when the page goes idle, so
    // a cursor resting on the chart does not hold an old time for days).
    endHover() {
      if (destroyed || hoverTime === null) return;
      hoverTime = null;
      schedule();
    },

    // The legend as last worked out: [{ id, symbol, accent, percent, direction }].
    legend: () => legend.map((entry) => ({ ...entry })),

    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (frame !== null) cancelFrame(frame);
      frame = null;
      chart.unsubscribeCrosshairMove(onCrosshairMove);
      chart.timeScale().unsubscribeSizeChange(onSizeChange);
      chart.remove();
      canvas.remove();
      for (const line of lines.values()) line.bars = [];
    },
  };
}
