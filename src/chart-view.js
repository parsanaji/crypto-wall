// The renderer (charts spec section 7) and the only file that uses Lightweight Charts, which
// index.html loads as window.LightweightCharts. It touches only the inside of its container: one div
// of its own, with the hover dot and tag inside, removed again by destroy(). A hand-built glass
// canvas can replace this file by implementing the same calls: setMode, setBars, updateLast,
// setTrend, setDim, destroy. The hover readout is drawn in here too, from the library's crosshair
// events plus setBars and updateLast, so a replacement renderer must draw it as well.
import { formatClock, formatPrice } from './format.js';
import { barIndexAt, hoverMask, indexOfTime, screenKey } from './hover.js';

export const TREND_COLORS = Object.freeze({ up: '#34D399', down: '#F87171', flat: '#8E949E' });

const TEXT_DIM = '#8E949E';
const GRID = 'rgba(255,255,255,0.06)';
const FONT = "'Geist', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const CANDLE_COLORS = Object.freeze({
  upColor: TREND_COLORS.up,
  downColor: TREND_COLORS.down,
  wickUpColor: TREND_COLORS.up,
  wickDownColor: TREND_COLORS.down,
  borderVisible: false,
});
const TICK_TIME = 3; // Lightweight Charts' TickMarkType.Time
const TICK_TIME_WITH_SECONDS = 4; // TickMarkType.TimeWithSeconds

// The library labels times in UTC. Clock times on the axis are shown in local time, like the
// status line; dates (null: the library's own label) stay UTC, the day 1d candles start on.
function tickMarkLabel(time, type) {
  if (type === TICK_TIME_WITH_SECONDS) return formatClock(time * 1000);
  if (type === TICK_TIME) return formatClock(time * 1000).slice(0, 5);
  return null;
}

const linePoint = (bar) => ({ time: bar.time, value: bar.close });
const candle = (bar) => ({ time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close });

// The options both charts share, so the grid chart's scales lay out exactly like the shown chart's.
function chartOptions(lib, { textColor, gridColor, attributionLogo }) {
  return {
    autoSize: true,
    layout: {
      background: { type: lib.ColorType.Solid, color: 'transparent' },
      textColor,
      fontFamily: FONT,
      attributionLogo,
    },
    grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
    // The library leaves 20% of the pane empty above the series and 10% below. Less of it lets the
    // price use the height, which a zoomed-in chart needs most. Both charts must share these, or the
    // grid lines drift off the axis labels.
    rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.1, bottom: 0.08 } },
    timeScale: { timeVisible: true, secondsVisible: true, borderVisible: false, tickMarkFormatter: tickMarkLabel },
    // A wall chart: no crosshair, which would stay wherever the hidden cursor last rested.
    crosshair: { mode: lib.CrosshairMode.Hidden },
    handleScroll: false,
    handleScale: false,
  };
}

// The grid chart's series: the same type and data as the shown one, so its price range and time
// marks (and with them the grid lines) match, but nothing of it is painted.
const HIDDEN_LINE = Object.freeze({
  color: 'transparent',
  lineWidth: 2,
  priceLineVisible: false,
  lastValueVisible: false,
  crosshairMarkerVisible: false,
});
const HIDDEN_CANDLES = Object.freeze({
  upColor: 'transparent',
  downColor: 'transparent',
  wickUpColor: 'transparent',
  wickDownColor: 'transparent',
  borderVisible: false,
  priceLineVisible: false,
  lastValueVisible: false,
});

export function createChartView(container, { lib = globalThis.LightweightCharts, doc = globalThis.document } = {}) {
  const canvas = doc.createElement('div');
  canvas.className = 'chart-canvas';
  container.append(canvas);
  // The grid lives in a chart of its own under the shown one, so the hover dim (a mask on the shown
  // chart's element) fades only the line or the candles right of the hovered bar, never the grid.
  // It is first in the div, so the shown chart paints over it.
  const gridLayer = doc.createElement('div');
  gridLayer.className = 'chart-grid';
  canvas.append(gridLayer);
  // The shown chart keeps the library's license credit; the grid chart draws no labels and no line.
  const chart = lib.createChart(canvas, chartOptions(lib, { textColor: TEXT_DIM, gridColor: 'transparent', attributionLogo: true }));
  const gridChart = lib.createChart(gridLayer, chartOptions(lib, { textColor: 'transparent', gridColor: GRID, attributionLogo: false }));
  let destroyed = false;

  // The grid chart has no live-price label, so its price axis can come out narrower; holding it at
  // the shown chart's width keeps both plots the same size, and the grid lines on the shown chart's.
  function syncScaleWidth() {
    if (destroyed) return;
    const width = chart.priceScale('right').width();
    if (Number.isFinite(width) && width > 0) gridChart.applyOptions({ rightPriceScale: { minimumWidth: width } });
  }
  chart.timeScale().subscribeSizeChange(syncScaleWidth);

  // The hover readout: a dot and a price tag after the library's element, so they paint above it.
  // Only the canvas's classes and --hover-* properties and the tag's text are written here; styles.css
  // draws the dot, the tag and the dim (a mask on the library's element) from them.
  chart.chartElement().classList.add('chart-lib');
  const dot = doc.createElement('div');
  dot.className = 'chart-hover-dot';
  const tag = doc.createElement('div');
  tag.className = 'chart-hover-tag';
  canvas.append(dot, tag);
  canvas.style.setProperty('--hover-color', TREND_COLORS.flat);

  let mode = null;
  let series = null;
  let gridSeries = null;
  let trend = 'flat';
  let bars = []; // what is drawn, so a mode swap can draw it again
  let pinned = null; // the hovered bar's time: redraws keep the readout on it
  let lastKey = null; // the screen position of the last real pointer move
  let shown = false; // the readout is on (is-hovering)

  const toPoint = (bar) => (mode === 'candles' ? candle(bar) : linePoint(bar));

  function draw() {
    const points = bars.map(toPoint);
    series.setData(points);
    gridSeries.setData(points);
    chart.timeScale().fitContent();
    gridChart.timeScale().fitContent();
    syncScaleWidth();
  }

  function hide() {
    pinned = null;
    if (shown) canvas.classList.remove('is-hovering');
    shown = false;
  }

  // Puts the dot, the dim's edge and the tag on the pinned bar, wherever the time scale has moved it.
  function place() {
    if (pinned === null || series === null) return hide();
    const index = indexOfTime(bars, pinned);
    if (index === -1) return hide();
    const timeScale = chart.timeScale();
    const x = timeScale.logicalToCoordinate(index);
    const y = series.priceToCoordinate(bars[index].close);
    // The dim starts at the dot; for candles, halfway to the next candle, so the hovered one stays bright.
    const next = mode === 'candles' ? timeScale.logicalToCoordinate(index + 1) : x;
    // The library gives null for a coordinate it cannot place: hide instead of writing a broken style.
    if (![x, y, next].every(Number.isFinite)) return hide();
    const edgeX = (x + next) / 2;
    const { width, height } = chart.paneSize();
    canvas.style.setProperty('--hover-x', `${x}px`);
    canvas.style.setProperty('--hover-y', `${y}px`);
    canvas.style.setProperty('--hover-scale-w', `${chart.priceScale('right').width()}px`);
    canvas.style.setProperty('--hover-mask', hoverMask({ edgeX, paneWidth: width, paneHeight: height }));
    tag.textContent = formatPrice(bars[index].close);
    if (shown) return;
    void canvas.offsetWidth; // flush the new position first: the first placement never glides
    canvas.classList.add('is-hovering');
    shown = true;
  }

  function onCrosshairMove(param) {
    if (destroyed) return;
    if (!param.point) return hide(); // left the pane (probe: also over either axis)
    const key = screenKey(param.sourceEvent);
    if (key === null || key === lastKey) return place(); // a library re-emit or a re-sent move: keep the pin
    lastKey = key;
    const index = barIndexAt(bars.length, param.logical);
    pinned = index === null ? null : bars[index].time;
    place();
  }
  chart.subscribeCrosshairMove(onCrosshairMove);

  return {
    setMode(next) {
      const wanted = next === 'candles' ? 'candles' : 'line';
      if (destroyed || wanted === mode) return;
      if (series !== null) chart.removeSeries(series);
      if (gridSeries !== null) gridChart.removeSeries(gridSeries);
      mode = wanted;
      // No dashed price line across the chart; the solid live-price label on the axis stays.
      series =
        mode === 'candles'
          ? chart.addSeries(lib.CandlestickSeries, { ...CANDLE_COLORS, priceLineVisible: false })
          : chart.addSeries(lib.LineSeries, { color: TREND_COLORS[trend], lineWidth: 2, priceLineVisible: false });
      gridSeries =
        mode === 'candles'
          ? gridChart.addSeries(lib.CandlestickSeries, { ...HIDDEN_CANDLES })
          : gridChart.addSeries(lib.LineSeries, { ...HIDDEN_LINE });
      draw();
      canvas.classList.toggle('is-candles', mode === 'candles');
      hide(); // the look changed: the readout waits for the next real move
    },

    // The whole series, oldest first.
    setBars(next) {
      if (destroyed) return;
      bars = next.map((bar) => ({ ...bar }));
      if (series !== null) draw();
      place();
    },

    // The newest bar changed or was appended.
    updateLast(bar) {
      if (destroyed) return;
      const newest = bars[bars.length - 1];
      if (newest !== undefined && bar.time < newest.time) return;
      if (newest !== undefined && bar.time === newest.time) bars[bars.length - 1] = { ...bar };
      else bars.push({ ...bar });
      if (series !== null) {
        series.update(toPoint(bar));
        gridSeries.update(toPoint(bar));
      }
      place();
    },

    // The line's color: the coin's 24h direction, like the glow. Candles keep green and red; the
    // hover dot and tag follow the trend in both modes.
    setTrend(direction) {
      if (destroyed) return;
      trend = Object.hasOwn(TREND_COLORS, direction) ? direction : 'flat';
      if (mode === 'line') series.applyOptions({ color: TREND_COLORS[trend] });
      canvas.style.setProperty('--hover-color', TREND_COLORS[trend]);
    },

    setDim(dim) {
      if (!destroyed) canvas.classList.toggle('is-dim', Boolean(dim));
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      chart.unsubscribeCrosshairMove(onCrosshairMove);
      chart.timeScale().unsubscribeSizeChange(syncScaleWidth);
      chart.remove();
      gridChart.remove();
      canvas.remove(); // the hover dot and tag go with it
      series = null;
      gridSeries = null;
      bars = [];
    },
  };
}
