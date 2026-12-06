// The renderer (charts spec section 7) and the only file that uses Lightweight Charts, which
// index.html loads as window.LightweightCharts. It touches only the inside of its container: one div
// of its own, with the hover dot and tag inside, removed again by destroy(). A hand-built glass
// canvas can replace this file by implementing the same calls: setMode, setBars, updateLast,
// setTrend, setDim, destroy, and setRightOffset for the newest bar's place. The hover readout is
// drawn in here too, from the library's crosshair events plus setBars and updateLast, so a
// replacement renderer must draw it as well.
//
// On the line the readout rides the line: the dot sits at the pointer's own x, on the straight
// segment the library draws between the two bars around it, the tag reads the price at that point
// (hover.js pointOnLine), and the dim starts at the dot. A still pointer keeps its x while the bars
// move under it (a trade, a new bar, a zoom, a resize), so the dot and the price follow the line
// there. On candles the readout stays on the hovered candle, pinned to its time. Either way it is
// written at most once per animation frame (requestFrame, injected like compare-view.js's), from
// the newest pointer position and bars, and moved by translate only.
//
// The feature pack's chart overlays are drawn here as well, each off until it is asked for, so with
// all of them off the chart is exactly the plain one: the high/low marks (setHighLow), the averages
// (setAverageLines, updateAverageLines), the whale pops (setPops) and the alert lines (setAlerts).
// The marks, the pops and the alerts are DOM after the library's element and before the hover
// readout, outside the hover mask, and are placed again whenever the bars, the mode, the zoom (new
// bars) or the chart's size change. The alert lines are DOM rather than the library's price lines,
// so they can never widen the shown chart's price range away from the grid chart's. The averages
// are two more series on the shown chart only, which never take part in its price range and never
// hold a time the bars do not, so both charts keep the same scales; they paint under the price line
// or the candles. Two pops in one bar show only the newest one's amount. A pop sits on the bar that
// holds its time (none yet: it waits) and at its drawPrice, where its order falls on this chart's
// source (slice 10c: orders from other exchanges are shifted by the gap between the markets); the
// card always says the order's own prices. A high/low tag steps out past the settled whale beads in
// its way (slice 10b; marks.js placeTag), so the marks are placed right after the pops, every time
// the pops are (styles.css paints the tags above the bubbles).
//
// A whale pop under the pointer is hovered (slice 9b): the hit test runs here, from the pointer
// position the crosshair events report (whales.js hoveredPop), so the bubbles never take the pointer
// and the chart's own hover readout and double-click work under them as before. The hovered bubble
// lifts (is-hovered) and one card for the whole chart (made the first time a bubble is hovered) says
// what the order was, beside it and inside the plot (whales.js popCard, placePopCard), updated in
// place while the order still grows. Leaving the pane, or moving off the bubble, ends it.
//
// A new size of either chart (a window resize, a phone turned) fits its bars to the new width again
// at once; the library would otherwise keep the bar spacing until the next bar.
//
// The newest bar's place (option newestBar, set by the controller through setRightOffset): the
// library's own timeScale rightOffset on the shown chart leaves that many bar widths of empty plot
// after the newest bar. fitContent fits the bars and that space to the width together, through new
// bars, a resize, a mode swap and every redraw. The overlays and the hover readout need nothing of
// their own: right of the newest bar the readout stays on it, and a double-click there still asks
// for that height's price.
//
// The time grid (slice 10a): the vertical grid lines and the time labels run across the whole plot,
// also through that empty part, with the times its bars will have, and none appears, vanishes or
// jumps inside the plot; they slide with the bars and enter and leave at the plot's edges. The
// library marks a time only where its time scale has a point and thins the marks from the left, so
// the grid chart draws both the lines and the labels (the shown chart writes no time label) over a
// time scale of its own: its hidden copy of the bars plus whitespace times (a time, no value) in a
// series of its own, before the oldest bar and after the newest, as far as time-grid.js says the
// marks in view need. Its view is set whole after every fit of the shown chart's (bars 0 to the
// newest plus the space, moved by the times before the bars), so both lay every bar on the same
// pixel; the shown chart's time scale, which the overlays and the hover readout count bars on,
// holds the bars alone, as before.
//
// The div is is-blank while nothing is drawn, and while the controller says the history is loading
// (setLoading) for a chart not drawn yet, so styles.css fades the first whole drawing in (and the
// new look after a swap of line and candles); later redraws of a drawn chart never fade.
//
// Alerts are set by a double-click in the plot: createChartView's optional onAlertRequest(price) gets
// that height's price, rounded as formatPrice shows it, and onAlertRemove(id) hears a tag's ×. The
// view never holds the list itself; main.js sends each change through setAlerts. When a tag goes
// while its × has the keyboard focus, the focus moves to the next tag's × (else the one before);
// with none left, onAlertFocusGone() lets main.js put it on the chart's chips. A × pressed with the
// mouse drops its focus first, so a mouse press never moves the focus anywhere.
import { placeAlertTags, roundAlertPrice } from './alerts.js';
import { formatClock, formatPrice, formatUsdShort } from './format.js';
import { barIndexAt, hoverMask, indexOfTime, pointOnLine, screenKey, segmentAround } from './hover.js';
import { MARK_LEAD_PX, highLowMarks, placeTag } from './marks.js';
import { gridWhitespace } from './time-grid.js';
import {
  POP_DOT_LIFT,
  POP_LIFT,
  POP_SETTLE_MS,
  barIndexAtTime,
  hiddenPopLabels,
  hoveredPop,
  placePopCard,
  popCard,
  popDiameter,
  popMeetsBox,
  popLabelSide,
  priceInBar,
  settledDiameter,
} from './whales.js';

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
// The averages overlay: EMA 9 amber, EMA 21 violet (view.js's legend uses the same two colours).
export const AVERAGE_COLORS = Object.freeze({ fast: '#FBBF24', slow: '#A78BFA' });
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

// The look every chart on the wall shares (the compare chart, compare-view.js, draws with these too):
// the axis text and the grid lines.
export const CHART_TEXT = TEXT_DIM;
export const CHART_GRID = GRID;

// The options both charts share, so the grid chart's scales lay out exactly like the shown chart's.
// compare-view.js uses them as well, so its chart has the same fonts, axes and background.
export function chartOptions(lib, { textColor, gridColor, attributionLogo }) {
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

// The shown chart: the price labels and the credit, no grid and no time label (an empty one is
// drawn as nothing), so the grid chart's labels under it show through its transparent time axis.
function shownChartOptions(lib) {
  const options = chartOptions(lib, { textColor: TEXT_DIM, gridColor: 'transparent', attributionLogo: true });
  return { ...options, timeScale: { ...options.timeScale, tickMarkFormatter: () => '' } };
}

// The grid chart: the grid and the time labels, its price labels transparent (the shown chart's are
// read), so its axes keep the shown chart's sizes. No bold labels: the library bolds the heaviest
// marks in view, so a heavier mark entering or leaving at an edge would restyle every label at once.
function gridChartOptions(lib) {
  const options = chartOptions(lib, { textColor: TEXT_DIM, gridColor: GRID, attributionLogo: false });
  return {
    ...options,
    rightPriceScale: { ...options.rightPriceScale, textColor: 'transparent' },
    timeScale: { ...options.timeScale, allowBoldLabels: false },
  };
}

// An average's line: thin, no axis label, no price line, no crosshair marker. It reports no
// autoscale range, so the price range stays the bars' alone; the grid chart, which never draws the
// averages, then keeps the same range and its grid lines stay on the axis labels.
const averageOptions = (color) => ({
  color,
  lineWidth: 1,
  priceLineVisible: false,
  lastValueVisible: false,
  crosshairMarkerVisible: false,
  autoscaleInfoProvider: () => null,
});
const AVERAGE_KEYS = Object.freeze(['fast', 'slow']);

const px = (value) => `${Math.round(value * 10) / 10}px`;
// The hover readout moves by fractions of a pixel, so it keeps two decimals.
const finePx = (value) => `${Math.round(value * 100) / 100}px`;

// The alert tag's bell, in the fullscreen icon's stroke style.
const BELL_SVG =
  '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>';
const PIN_ARROWS = Object.freeze({ top: '▲', bottom: '▼' });
// Fewer bars than this is no drawing yet: the one bar live trades make while the history loads would
// show as a lone dot or candle, then the history would pop in around it.
export const DRAWN_BARS = 2;
const isPositive = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0;

export function createChartView(
  container,
  {
    lib = globalThis.LightweightCharts,
    doc = globalThis.document,
    now = () => Date.now(),
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (id) => clearTimeout(id),
    requestFrame = (fn) => requestAnimationFrame(fn),
    cancelFrame = (id) => cancelAnimationFrame(id),
    onAlertRequest = null,
    onAlertRemove = null,
    onAlertFocusGone = null,
    symbol = null, // the coin's symbol, for the whale card's amount (`12.7431 BTC`)
  } = {},
) {
  // is-blank while nothing is drawn (fewer than DRAWN_BARS bars): styles.css hides the div then, so
  // the first drawing after it is made, and after a new coin, size or source starts from empty,
  // fades in instead of popping in. A swap of line and candles fades the new look in too.
  const canvas = doc.createElement('div');
  canvas.className = 'chart-canvas is-blank';
  container.append(canvas);
  // The grid lives in a chart of its own under the shown one, so the hover dim (a mask on the shown
  // chart's element) fades only the line or the candles right of the hovered bar, never the grid.
  // It is first in the div, so the shown chart paints over it.
  const gridLayer = doc.createElement('div');
  gridLayer.className = 'chart-grid';
  canvas.append(gridLayer);
  // The shown chart keeps the library's license credit and the price labels; the grid chart draws the
  // grid and the time labels, and no line. Its whitespace times sit in a series of their own, made
  // here and kept for the chart's life (a mode swap replaces only the bars' copy).
  const chart = lib.createChart(canvas, shownChartOptions(lib));
  const gridChart = lib.createChart(gridLayer, gridChartOptions(lib));
  const gridTimes = gridChart.addSeries(lib.LineSeries, { ...HIDDEN_LINE });
  let destroyed = false;

  // The grid chart has no live-price label, so its price axis can come out narrower; holding it at
  // the shown chart's width keeps both plots the same size, and the grid lines on the shown chart's.
  function syncScaleWidth() {
    if (destroyed) return;
    const width = chart.priceScale('right').width();
    if (Number.isFinite(width) && width > 0) gridChart.applyOptions({ rightPriceScale: { minimumWidth: width } });
  }

  // The grid chart's time scale and view (see the top of this file): the whitespace times around the
  // bars for its width (time-grid.js), then its view, the shown chart's fitted one (bars 0 to the
  // newest plus the space after it) moved by the times before the bars. The library applies both
  // views at its next paint, from the same numbers, so the two charts lay out alike to the pixel.
  function syncGrid() {
    if (destroyed || gridSeries === null) return;
    const { before, after } = gridWhitespace(bars, { rightOffset, plotWidth: gridChart.paneSize().width });
    gridTimes.setData([...before, ...after].map((time) => ({ time })));
    if (bars.length === 0) return;
    const from = before.length;
    gridChart.timeScale().setVisibleLogicalRange({ from, to: from + bars.length - 1 + rightOffset });
  }

  // A new size keeps the library's bar spacing, so the bars would no longer fit the width (the oldest
  // slide out of view, or a gap opens on the right) until the next new bar: fit them again at once.
  // Each chart hears its own size change; nothing to fit before the first bars. The grid chart's
  // bars are narrower or wider now, so it takes the times they need, too.
  function refit(target) {
    if (destroyed || series === null || bars.length === 0) return;
    if (target === gridChart) syncGrid();
    else target.timeScale().fitContent();
  }

  // A new size moves every bar and price on screen: the grid follows, and so do the overlays and the
  // hover readout.
  function onSizeChange() {
    refit(chart);
    syncScaleWidth();
    placeOverlays();
    schedulePlace();
  }
  chart.timeScale().subscribeSizeChange(onSizeChange);
  const onGridSizeChange = () => refit(gridChart);
  gridChart.timeScale().subscribeSizeChange(onGridSizeChange);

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
  let pointerX = null; // line: the last real pointer's x in the pane, kept while the pointer is still
  let loading = false; // the controller is loading history for the shown series (setLoading)
  let pinned = null; // candles: the hovered candle's time, so redraws keep the readout on it
  let lastKey = null; // the screen position of the last real pointer move
  let shown = false; // the readout is on (is-hovering)
  let frame = null; // the animation frame that will place the readout, once asked for
  const hoverStyles = new Map(); // the --hover-* values last written, so an unchanged one is not written again
  let rightOffset = 0; // the empty bar widths after the newest bar, as both charts have it
  let highLow = false;
  let marks = null; // { high, low } tags, made the first time the marks are turned on
  let averages = null; // { fast, slow } series and the points they hold, while the averages are on
  const pops = new Map(); // pop key -> its element and state, kept across setPops calls
  let popMin = 0; // the whale minimum the circles are sized from
  let popPointer = null; // the pointer in the pane ({ x, y }) for the bubbles' hit test, null when out
  let hoveredKey = null; // the hovered pop's key
  let card = null; // the whale card, made the first time a bubble is hovered
  let readoutY = null; // the hover readout's y while it shows, for the tag a hovered bubble may meet
  let tagBox = null; // the hover tag's measured { width, height }, null until measured for its text
  let tagCovered = false; // is-tag-covered: a hovered bubble reaches the hover tag, which hides
  const alertTags = new Map(); // alert id -> its line, its tag and their state, kept across setAlerts calls

  const toPoint = (bar) => (mode === 'candles' ? candle(bar) : linePoint(bar));

  // The averages may only hold times the bars have: a time of their own would join the shown chart's
  // time scale and pull it away from the grid chart's. So, before new bars are drawn, the averages
  // drop the points the new bars lack (the controller sends their new points right after).
  function trimAverages() {
    if (averages === null) return;
    const times = new Set(bars.map((bar) => bar.time));
    for (const key of AVERAGE_KEYS) {
      const kept = averages.points[key].filter((point) => times.has(point.time));
      if (kept.length === averages.points[key].length) continue;
      averages.points[key] = kept;
      averages[key].setData(kept);
    }
  }

  // The library paints a pane's series in their order, and a series added later goes on top. The
  // averages must sit under the price line or the candles, whichever was added last.
  function stackAverages() {
    if (averages === null || series === null) return;
    averages.fast.setSeriesOrder(0);
    averages.slow.setSeriesOrder(1);
    series.setSeriesOrder(2);
  }

  function draw() {
    trimAverages();
    const points = bars.map(toPoint);
    series.setData(points);
    gridSeries.setData(points);
    chart.timeScale().fitContent();
    syncGrid();
    syncScaleWidth();
  }

  // Hidden while nothing is drawn; shown once there is a drawing and its history is not loading
  // (the few bars live trades make meanwhile are a half-drawn chart). A later redraw of a drawn
  // chart (a new bar, a refill after a reconnect) changes nothing here, so it never fades or
  // flickers.
  function syncBlank() {
    if (series === null || bars.length < DRAWN_BARS) canvas.classList.add('is-blank');
    else if (!loading) canvas.classList.remove('is-blank');
  }

  // A drawn chart in a new look: hidden, one style pass, then shown, so the new look fades in.
  function fadeIn() {
    if (!canvas.classList.contains('is-blank') && bars.length >= DRAWN_BARS) {
      canvas.classList.add('is-blank');
      void canvas.offsetWidth;
    }
    syncBlank();
  }

  function hide() {
    if (shown) canvas.classList.remove('is-hovering');
    shown = false;
    readoutY = null;
    syncTagCover();
  }

  // Forgets the pointer: the readout waits for the next real move.
  function forget() {
    pointerX = null;
    pinned = null;
    hide();
  }

  // At most one placement per animation frame, however many moves and trades come in before it.
  function schedulePlace() {
    if (frame === null && !destroyed) frame = requestFrame(onFrame);
  }

  function onFrame() {
    frame = null;
    if (destroyed) return;
    place();
    updatePopHover();
  }

  function writeHover(name, value) {
    if (hoverStyles.get(name) === value) return;
    hoverStyles.set(name, value);
    canvas.style.setProperty(name, value);
  }

  // A bar's point on screen, as hover.js pointOnLine takes it.
  function screenPoint(index) {
    const close = bars[index].close;
    return { x: chart.timeScale().logicalToCoordinate(index), y: series.priceToCoordinate(close), close };
  }

  // Line: the point on the drawn line at the pointer's x, the dim from the dot. Null when there is
  // none to show.
  function lineReadout() {
    if (pointerX === null) return null;
    const segment = segmentAround(bars.length, (index) => chart.timeScale().logicalToCoordinate(index), pointerX);
    if (segment === null) return null;
    const point = pointOnLine(pointerX, screenPoint(segment.left), screenPoint(segment.right));
    return point === null ? null : { ...point, edgeX: point.x };
  }

  // Candles: the pinned candle's close, wherever the time scale has moved it, the dim from halfway
  // to the next candle, so the hovered one stays bright. A pinned time that is gone forgets the pin.
  function candleReadout() {
    if (pinned === null) return null;
    const index = indexOfTime(bars, pinned);
    if (index === -1) {
      pinned = null;
      return null;
    }
    const { x, y, close } = screenPoint(index);
    const next = chart.timeScale().logicalToCoordinate(index + 1);
    if (![x, y, next].every(Number.isFinite)) return null;
    return { x, y, price: close, edgeX: (x + next) / 2 };
  }

  // Puts the dot, the dim's edge and the tag where the pointer is now. The library gives null for a
  // coordinate it cannot place: the readout hides then, instead of writing a broken style.
  function place() {
    if (series === null) return hide();
    const point = mode === 'candles' ? candleReadout() : lineReadout();
    if (point === null) return hide();
    const { width, height } = chart.paneSize();
    writeHover('--hover-x', finePx(point.x));
    writeHover('--hover-y', finePx(point.y));
    writeHover('--hover-scale-w', `${chart.priceScale('right').width()}px`);
    writeHover('--hover-mask', hoverMask({ edgeX: point.edgeX, paneWidth: width, paneHeight: height }));
    const text = formatPrice(point.price);
    if (tag.textContent !== text) {
      tag.textContent = text;
      tagBox = null;
    }
    readoutY = point.y;
    syncTagCover();
    if (shown) return;
    void canvas.offsetWidth; // flush the new position first: the first placement never glides
    canvas.classList.add('is-hovering');
    shown = true;
  }

  // A hovered bubble at the newest bar can reach under the hover price tag (over the price axis,
  // overhanging the plot when it is wider than the axis). Then the tag hides while the bubble is
  // hovered, since the card gives the order's price; the dot and the dim stay. The tag is measured
  // only then, once per text.
  function syncTagCover() {
    let covered = false;
    const entry = hoveredKey === null ? undefined : pops.get(hoveredKey);
    if (readoutY !== null && entry !== undefined && entry.at !== null && !destroyed) {
      const pane = chart.paneSize();
      const radius = entry.at.radius * (entry.at.settled ? POP_DOT_LIFT : POP_LIFT);
      // Only a bubble within 40 px of the axis can reach the tag (it overhangs the plot by less).
      if (entry.at.x + radius + 40 >= pane.width) {
        if (tagBox === null) tagBox = { width: tag.offsetWidth, height: tag.offsetHeight };
        const scaleWidth = chart.priceScale('right').width();
        const left = pane.width + scaleWidth - Math.max(scaleWidth, tagBox.width);
        const box = { left, right: pane.width + scaleWidth, top: readoutY - tagBox.height / 2, bottom: readoutY + tagBox.height / 2 };
        covered = popMeetsBox({ x: entry.at.x, y: entry.at.y, radius }, box);
      }
    }
    if (covered === tagCovered) return;
    tagCovered = covered;
    canvas.classList.toggle('is-tag-covered', covered);
  }

  // ---- Overlays. Each element sits after the library's element and before the hover dot, so the
  // hover readout paints over it and the hover mask (on the library's element only) never dims it.
  function addOverlay(node) {
    canvas.insertBefore(node, dot);
  }

  // Writes an overlay's custom property only when it changed: they are placed again on every frame
  // that draws.
  function writeStyle(entry, name, value) {
    if (entry.styles.get(name) === value) return;
    entry.styles.set(name, value);
    entry.node.style.setProperty(name, value);
  }

  // High/low marks: two price tags, measured only when their text changes. A tag steps out past the
  // settled whale beads in its way (marks.js placeTag): --mark-y is its place with none in the way,
  // --mark-push the step (styles.css eases it, so a bead settling onto the tag moves it once,
  // smoothly), --mark-lead the gap before the step, and is-led draws the hairline from the caret to
  // the point once the gap passes MARK_LEAD_PX. Fresh bubbles never push: the tag shows over them.
  function makeMark(kind) {
    const node = doc.createElement('div');
    node.className = `chart-mark chart-mark-${kind}`;
    node.hidden = true;
    addOverlay(node);
    return { node, styles: new Map(), text: null, width: 0, height: 0 };
  }

  // The settled beads in view, as placed by placePops.
  function settledBeads() {
    const beads = [];
    for (const entry of pops.values()) {
      if (entry.at !== null && entry.at.settled) beads.push({ x: entry.at.x, y: entry.at.y, radius: entry.at.radius });
    }
    return beads;
  }

  function placeMark(tag, mark, side, pane, beads) {
    if (mark === null) {
      tag.node.hidden = true;
      return;
    }
    const text = formatPrice(mark.price);
    if (tag.text !== text) {
      tag.node.textContent = text;
      tag.text = text;
      tag.width = 0;
    }
    tag.node.hidden = false;
    if (tag.width <= 0) {
      tag.width = tag.node.offsetWidth;
      tag.height = tag.node.offsetHeight;
    }
    const at = placeTag({
      x: chart.timeScale().logicalToCoordinate(mark.index),
      y: series.priceToCoordinate(mark.price),
      width: tag.width,
      height: tag.height,
      paneWidth: pane.width,
      paneHeight: pane.height,
      side,
      beads,
    });
    if (at === null) {
      tag.node.hidden = true;
      return;
    }
    const below = at.side === 'below';
    writeStyle(tag, '--mark-x', px(at.left));
    writeStyle(tag, '--mark-y', px(below ? at.top - at.push : at.top + at.push));
    writeStyle(tag, '--mark-push', px(at.push));
    writeStyle(tag, '--mark-lead', px(Math.max(0, at.lead - at.push)));
    writeStyle(tag, '--mark-caret', px(at.caret));
    tag.node.classList.toggle('is-below', below);
    tag.node.classList.toggle('is-led', at.lead > MARK_LEAD_PX);
  }

  // Placed after the pops (placePops ends here), since the tags step clear of the settled beads.
  function placeMarks() {
    if (!highLow || marks === null) return;
    const found = series === null ? null : highLowMarks(bars, mode);
    const pane = chart.paneSize();
    const beads = settledBeads();
    placeMark(marks.high, found === null ? null : found.high, 'above', pane, beads);
    placeMark(marks.low, found === null ? null : found.low, 'below', pane, beads);
  }

  // Whale pops: one element per pop key, a circle and its amount. It pops in once, when made (CSS,
  // is-new), and settles POP_SETTLE_MS after the pop's own time (is-settled), so a pop older than
  // that when it is first shown starts settled. A settled bubble is smaller, so the hover's reach is
  // worked out again then.
  function settle(entry) {
    entry.node.classList.add('is-settled');
  }

  function scheduleSettle(entry) {
    if (entry.timer !== null) clearTimer(entry.timer);
    entry.timer = null;
    // At most the full 8 s: a pop time a little ahead of this computer's clock (the exchange's clock
    // runs apart from it) must not keep a pop fresh for longer.
    const left = Math.min(POP_SETTLE_MS, POP_SETTLE_MS - (now() - entry.pop.time));
    if (left <= 0) {
      settle(entry);
      return;
    }
    entry.timer = setTimer(() => {
      entry.timer = null;
      settle(entry);
      placePops();
    }, left);
  }

  function writePop(entry, pop) {
    entry.pop = pop;
    entry.node.dataset.side = pop.side === 'sell' ? 'sell' : 'buy';
    const text = formatUsdShort(pop.usd);
    if (entry.label.textContent !== text) {
      entry.label.textContent = text;
      entry.labelWidth = 0;
    }
  }

  // Hidden from screen readers, as the card is: both are for the pointer.
  function makePop(pop) {
    const node = doc.createElement('div');
    node.className = 'chart-pop';
    node.dataset.key = pop.key;
    node.setAttribute('aria-hidden', 'true');
    const circle = doc.createElement('span');
    circle.className = 'chart-pop-circle';
    const label = doc.createElement('span');
    label.className = 'chart-pop-label';
    node.append(circle, label);
    const entry = { node, label, styles: new Map(), pop, labelWidth: 0, timer: null, at: null };
    writePop(entry, pop);
    if (now() - pop.time < POP_SETTLE_MS) node.classList.add('is-new');
    scheduleSettle(entry);
    addOverlay(node);
    return entry;
  }

  function dropPop(entry) {
    if (entry.timer !== null) clearTimer(entry.timer);
    entry.timer = null;
    entry.node.remove();
  }

  // Each pop at the bar that holds its time and at its price on this chart (drawPrice, which main.js
  // works out for the chart's source with whales.js popDrawPrice; its own price without one), held
  // inside that bar's low to high (priceInBar), so it never floats off its candle. One
  // whose bar has left the view, whose second has no bar yet (the bars are evenly spaced, so the
  // first two give their size), or whose price is outside the pane, is hidden (not removed, so it
  // comes back as it was). Each shown one's centre and drawn radius are kept for the hover, which
  // is worked out again here: a bubble can move under a still pointer.
  function placePops() {
    if (destroyed) return;
    const pane = series === null ? null : chart.paneSize();
    const timeScale = chart.timeScale();
    const barSec = bars.length > 1 ? bars[1].time - bars[0].time : null;
    const placed = []; // the shown pops, for the one-amount-per-bar rule
    for (const entry of pops.values()) {
      entry.at = null;
      if (pane === null) continue;
      const index = barIndexAtTime(bars, entry.pop.time, barSec);
      const x = index === -1 ? null : timeScale.logicalToCoordinate(index);
      const drawn = isPositive(entry.pop.drawPrice) ? entry.pop.drawPrice : entry.pop.price;
      const y = series.priceToCoordinate(priceInBar(drawn, index === -1 ? null : bars[index]));
      const inside =
        Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= pane.width && y >= 0 && y <= pane.height;
      entry.node.classList.toggle('is-off', !inside);
      if (!inside) continue;
      const diameter = popDiameter(entry.pop.usd, popMin);
      const dot = settledDiameter(entry.pop.usd, popMin);
      const settled = entry.node.classList.contains('is-settled');
      writeStyle(entry, '--pop-x', px(x));
      writeStyle(entry, '--pop-y', px(y));
      writeStyle(entry, '--pop-size', px(diameter));
      writeStyle(entry, '--pop-dot', px(dot));
      entry.at = { x, y, radius: (settled ? dot : diameter) / 2, settled };
      if (entry.labelWidth <= 0) entry.labelWidth = entry.label.offsetWidth;
      const side = popLabelSide({ x, diameter, labelWidth: entry.labelWidth, paneWidth: pane.width });
      entry.node.classList.toggle('is-label-left', side === 'left');
      placed.push({ key: entry.pop.key, bar: index, time: entry.pop.time, settled });
    }
    // In one bar the amounts would lie on top of each other: only the newest pop keeps its own.
    const hidden = hiddenPopLabels(placed);
    for (const entry of pops.values()) entry.node.classList.toggle('is-label-hidden', hidden.has(entry.pop.key));
    updatePopHover();
    // The high/low tags step clear of the settled beads, so they follow every placement of the pops
    // (a bead settling, coming or going, as well as every redraw).
    placeMarks();
  }

  // The whale card: one element for the chart, a glass card with the side and the exact dollars on
  // top, then the amount, the price, the range swept (only for several fills) and the time, and one
  // quiet line saying what it was. Moved by translate only (--card-x, --card-y); is-shown fades it in.
  function makeCard() {
    const node = doc.createElement('div');
    node.className = 'chart-pop-card';
    node.setAttribute('aria-hidden', 'true');
    const body = doc.createElement('div');
    body.className = 'chart-pop-card-body';
    const span = (className, text = '') => {
      const element = doc.createElement('span');
      element.className = className;
      element.textContent = text;
      return element;
    };
    const head = doc.createElement('div');
    head.className = 'chart-pop-card-head';
    const fields = {
      side: span('chart-pop-card-side'),
      usd: span('chart-pop-card-usd'),
      amount: span('chart-pop-card-amount'),
      priceLabel: span('chart-pop-card-label chart-pop-card-price-label'),
      price: span('chart-pop-card-price'),
      swept: span('chart-pop-card-swept'),
      time: span('chart-pop-card-time'),
      note: span('chart-pop-card-note'),
    };
    head.append(fields.side, fields.usd);
    const rows = doc.createElement('div');
    rows.className = 'chart-pop-card-rows';
    const row = (label, value, className = 'chart-pop-card-row') => {
      const element = doc.createElement('div');
      element.className = className;
      element.append(typeof label === 'string' ? span('chart-pop-card-label', label) : label, value);
      rows.append(element);
      return element;
    };
    row('Amount', fields.amount);
    row(fields.priceLabel, fields.price);
    const sweptRow = row('Swept', fields.swept, 'chart-pop-card-row chart-pop-card-swept-row');
    row('Time', fields.time);
    body.append(head, rows, fields.note);
    node.append(body);
    addOverlay(node);
    return { node, fields, sweptRow, styles: new Map(), shown: false, width: 0, height: 0 };
  }

  // The card for a hovered pop: its text (only what changed is written; new text is measured again),
  // then its place beside the lifted bubble, then shown.
  function showCard(entry) {
    if (card === null) card = makeCard();
    const text = popCard(entry.pop, { symbol, now: now() });
    for (const name of ['usd', 'amount', 'priceLabel', 'price', 'time', 'note']) {
      if (card.fields[name].textContent === text[name]) continue;
      card.fields[name].textContent = text[name];
      card.width = 0;
    }
    if (card.fields.side.textContent !== text.sideText) {
      card.fields.side.textContent = text.sideText;
      card.width = 0;
    }
    const swept = text.swept ?? '';
    if (card.fields.swept.textContent !== swept || card.sweptRow.hidden !== (text.swept === null)) {
      card.fields.swept.textContent = swept;
      card.sweptRow.hidden = text.swept === null;
      card.width = 0;
    }
    card.node.dataset.side = text.side;
    if (card.width <= 0) {
      card.width = card.node.offsetWidth;
      card.height = card.node.offsetHeight;
    }
    const pane = chart.paneSize();
    const lift = entry.at.settled ? POP_DOT_LIFT : POP_LIFT;
    const at = placePopCard({
      x: entry.at.x,
      y: entry.at.y,
      radius: entry.at.radius * lift,
      width: card.width,
      height: card.height,
      paneWidth: pane.width,
      paneHeight: pane.height,
    });
    if (at === null) return hideCard();
    writeStyle(card, '--card-x', px(at.left));
    writeStyle(card, '--card-y', px(at.top));
    card.node.dataset.place = at.side;
    if (card.shown) return;
    void card.node.offsetWidth; // the new place first, so the card never glides from the last one
    card.node.classList.add('is-shown');
    card.shown = true;
  }

  function hideCard() {
    if (card === null || !card.shown) return;
    card.node.classList.remove('is-shown');
    card.shown = false;
  }

  // Which bubble the pointer is on now: it lifts (is-hovered, the last one lets go) and the card
  // shows its order; none, and the card fades.
  function updatePopHover() {
    if (destroyed) return;
    if (popPointer === null && hoveredKey === null) return;
    const bubbles = [];
    for (const entry of pops.values()) if (entry.at !== null) bubbles.push({ key: entry.pop.key, ...entry.at });
    const next = hoveredPop(popPointer, bubbles, hoveredKey);
    if (next !== hoveredKey) {
      pops.get(hoveredKey)?.node.classList.remove('is-hovered');
      hoveredKey = next;
      pops.get(hoveredKey)?.node.classList.add('is-hovered');
    }
    if (hoveredKey === null) hideCard();
    else showCard(pops.get(hoveredKey));
    syncTagCover();
  }

  // Alerts: one element per alert id, holding a dashed line across the plot and a tag at its right
  // end (bell, price, a ▲ or ▼ while pinned, and ×). The element itself takes no pointer, so the
  // chart underneath still gets the double-click; styles.css gives the tag's × the pointer back.
  function writeAlert(entry, alert) {
    entry.alert = alert;
    const text = formatPrice(alert.price);
    if (entry.text === text) return;
    entry.text = text;
    entry.price.textContent = text;
    entry.button.setAttribute('aria-label', `Remove the alert at ${text}`);
    entry.width = 0;
  }

  function makeAlert(alert) {
    const node = doc.createElement('div');
    node.className = 'chart-alert';
    node.dataset.id = alert.id;
    const line = doc.createElement('div');
    line.className = 'chart-alert-line';
    const box = doc.createElement('div');
    box.className = 'chart-alert-tag';
    const bell = doc.createElement('span');
    bell.className = 'chart-alert-bell';
    bell.setAttribute('aria-hidden', 'true');
    bell.innerHTML = BELL_SVG;
    const price = doc.createElement('span');
    price.className = 'chart-alert-price';
    const arrow = doc.createElement('span');
    arrow.className = 'chart-alert-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'chart-alert-remove';
    button.textContent = '×';
    box.append(bell, price, arrow, button);
    node.append(line, box);
    const entry = { node, box, price, arrow, button, styles: new Map(), alert, text: null, pin: null, width: 0, height: 0 };
    button.addEventListener('click', (event) => {
      if (event.detail > 0) button.blur();
      if (typeof onAlertRemove === 'function') onAlertRemove(entry.alert.id);
    });
    writeAlert(entry, alert);
    node.classList.add('is-off'); // until it is placed
    addOverlay(node);
    return entry;
  }

  // The ▲ or ▼ of a pinned tag is part of its text, so the tag is measured again when it changes.
  function writePin(entry, pin) {
    if (entry.pin === pin) return;
    entry.pin = pin;
    entry.arrow.textContent = pin === null ? '' : PIN_ARROWS[pin];
    if (pin === null) delete entry.node.dataset.pin;
    else entry.node.dataset.pin = pin;
    entry.width = 0;
  }

  // Each alert at its level's height: in view, a line and a tag on it; above or below the view, no
  // line and the tag pinned to that edge (alerts.js placeAlertTags lays them out). One the library
  // cannot place is hidden (is-off), not removed, so it comes back as it was.
  function placeAlerts() {
    if (alertTags.size === 0) return;
    const pane = series === null ? null : chart.paneSize();
    const tags = [];
    for (const entry of alertTags.values()) {
      const y = pane === null ? null : series.priceToCoordinate(entry.alert.price);
      if (!Number.isFinite(y)) {
        entry.node.classList.add('is-off');
        continue;
      }
      writePin(entry, y < 0 ? 'top' : y > pane.height ? 'bottom' : null);
      if (entry.width <= 0) {
        entry.width = entry.box.offsetWidth;
        entry.height = entry.box.offsetHeight;
      }
      tags.push({ id: entry.alert.id, y, width: entry.width, height: entry.height });
    }
    if (tags.length === 0) return;
    const placed = new Map(placeAlertTags({ tags, paneWidth: pane.width, paneHeight: pane.height }).map((at) => [at.id, at]));
    for (const { id } of tags) {
      const entry = alertTags.get(id);
      const at = placed.get(id);
      entry.node.classList.toggle('is-off', at === undefined);
      if (at === undefined) continue;
      if (at.line !== null) writeStyle(entry, '--alert-y', px(at.line));
      writeStyle(entry, '--alert-w', px(pane.width));
      writeStyle(entry, '--alert-x', px(at.left));
      writeStyle(entry, '--alert-top', px(at.top));
    }
  }

  // The tag at `from` in `order` (alert ids, as they were) went while its × had the focus: the next
  // tag still shown takes it, else the one before, else onAlertFocusGone.
  function passAlertFocus(order, from) {
    const shown = (id) => alertTags.has(id) && !alertTags.get(id).node.classList.contains('is-off');
    const next = order.slice(from + 1).find(shown) ?? order.slice(0, from).reverse().find(shown);
    if (next !== undefined) alertTags.get(next).button.focus({ preventScroll: true });
    else if (typeof onAlertFocusGone === 'function') onAlertFocusGone();
  }

  function placeOverlays() {
    if (destroyed) return;
    placePops(); // and the marks after them
    placeAlerts();
  }

  // A double-click inside the plot asks for an alert at that height's price. The library reports
  // only presses on the plot itself (none on either axis, nor on an alert tag, which lies above its
  // element), and a point outside the pane is refused here as well.
  function onDblClick(param) {
    if (destroyed || series === null || typeof onAlertRequest !== 'function') return;
    const point = param?.point;
    if (point === null || typeof point !== 'object' || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    const pane = chart.paneSize();
    if (point.x < 0 || point.x > pane.width || point.y < 0 || point.y > pane.height) return;
    const price = roundAlertPrice(series.coordinateToPrice(point.y));
    if (price !== null) onAlertRequest(price);
  }
  const askForAlerts = typeof onAlertRequest === 'function';
  if (askForAlerts) chart.subscribeDblClick(onDblClick);

  // A real move takes the pointer's x (line) and the candle under it (candles). A library re-emit
  // after a redraw, or a move re-sent at the same screen spot, keeps both: the readout is placed
  // again on whatever the bars are now.
  function onCrosshairMove(param) {
    if (destroyed) return;
    if (!param.point) {
      // Left the pane (probe: also over either axis): the readout and any bubble's hover end now.
      popPointer = null;
      forget();
      updatePopHover();
      return;
    }
    popPointer = { x: param.point.x, y: param.point.y };
    const key = screenKey(param.sourceEvent);
    if (key !== null && key !== lastKey) {
      lastKey = key;
      pointerX = Number.isFinite(param.point.x) ? param.point.x : null;
      const index = barIndexAt(bars.length, param.logical);
      pinned = index === null ? null : bars[index].time;
    }
    schedulePlace();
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
      stackAverages();
      fadeIn();
      canvas.classList.toggle('is-candles', mode === 'candles');
      forget(); // the look changed: the readout waits for the next real move
      placeOverlays();
    },

    // The whole series, oldest first.
    setBars(next) {
      if (destroyed) return;
      bars = next.map((bar) => ({ ...bar }));
      if (series !== null) draw();
      syncBlank();
      schedulePlace();
      placeOverlays();
    },

    // The newest bar changed or was appended.
    updateLast(bar) {
      if (destroyed) return;
      const newest = bars[bars.length - 1];
      if (newest !== undefined && bar.time < newest.time) return;
      const appended = newest === undefined || bar.time > newest.time;
      if (appended) bars.push({ ...bar });
      else bars[bars.length - 1] = { ...bar };
      if (series !== null) {
        series.update(toPoint(bar));
        gridSeries.update(toPoint(bar));
      }
      // An appended bar (the controller sends new bars through setBars; this is for any other
      // caller): both charts fit again, so they keep one scale and the grid's times move along.
      if (appended && series !== null) {
        chart.timeScale().fitContent();
        syncGrid();
      }
      syncBlank();
      schedulePlace();
      // The newest bar may be the new high or low, and a new extreme rescales the price axis.
      placeOverlays();
    },

    // The line's color: the coin's 24h direction, like the glow. Candles keep green and red; the
    // hover dot and tag follow the trend in both modes.
    setTrend(direction) {
      if (destroyed) return;
      trend = Object.hasOwn(TREND_COLORS, direction) ? direction : 'flat';
      if (mode === 'line') series.applyOptions({ color: TREND_COLORS[trend] });
      canvas.style.setProperty('--hover-color', TREND_COLORS[trend]);
    },

    // The empty plot after the newest bar, in bar widths (0, the right edge, unless asked). The shown
    // chart keeps it until the next change, and every fit uses it; the grid chart's view and times are
    // set from it. A change fits the drawn bars again at once. A bad value is 0.
    setRightOffset(next) {
      if (destroyed) return;
      const wanted = typeof next === 'number' && Number.isFinite(next) && next > 0 ? next : 0;
      if (wanted === rightOffset) return;
      rightOffset = wanted;
      chart.timeScale().applyOptions({ rightOffset });
      refit(chart);
      refit(gridChart);
      placeOverlays();
      schedulePlace();
    },

    setDim(dim) {
      if (!destroyed) canvas.classList.toggle('is-dim', Boolean(dim));
    },

    // History for the shown series is loading (true) or done, loaded or failed (false). A chart
    // with nothing drawn waits for it before it shows; a drawn one stays as it is.
    setLoading(on) {
      if (destroyed) return;
      loading = Boolean(on);
      syncBlank();
    },

    // The high/low marks (option highLow) on or off. The tags are made the first time they are
    // turned on, so a chart that never shows them has none.
    setHighLow(on) {
      if (destroyed) return;
      highLow = Boolean(on);
      if (highLow && marks === null) marks = { high: makeMark('high'), low: makeMark('low') };
      if (highLow) {
        placeMarks();
      } else if (marks !== null) {
        marks.high.node.hidden = true;
        marks.low.node.hidden = true;
      }
    },

    // The averages: { fast, slow } point lists ({ time, value }) for the bars drawn, sent right after
    // setBars; null takes both lines away. A mode swap keeps them.
    setAverageLines(lines) {
      if (destroyed) return;
      if (lines === null || lines === undefined) {
        if (averages === null) return;
        chart.removeSeries(averages.fast);
        chart.removeSeries(averages.slow);
        averages = null;
        return;
      }
      if (averages === null) {
        averages = {
          fast: chart.addSeries(lib.LineSeries, averageOptions(AVERAGE_COLORS.fast)),
          slow: chart.addSeries(lib.LineSeries, averageOptions(AVERAGE_COLORS.slow)),
          points: { fast: [], slow: [] },
        };
        stackAverages();
      }
      const times = new Set(bars.map((bar) => bar.time));
      for (const key of AVERAGE_KEYS) {
        const list = Array.isArray(lines[key]) ? lines[key] : [];
        averages.points[key] = list.filter((point) => point !== null && times.has(point.time));
        averages[key].setData(averages.points[key]);
      }
    },

    // The newest averages ({ fast, slow }, each a point or null) after only the newest bar changed.
    // A point for any other time than the newest bar's is ignored.
    updateAverageLines(newest) {
      if (destroyed || averages === null || newest === null || typeof newest !== 'object') return;
      const last = bars[bars.length - 1];
      for (const key of AVERAGE_KEYS) {
        const point = newest[key];
        if (last === undefined || point === null || point === undefined) continue;
        if (point.time !== last.time || !Number.isFinite(point.value)) continue;
        const points = averages.points[key];
        if (points.length > 0 && points[points.length - 1].time === point.time) points[points.length - 1] = point;
        else points.push(point);
        averages[key].update(point);
      }
    },

    // The coin's whale pops, newest last (the whole list each time; whales.js keeps it), and the
    // current minimum, which sizes the circles. Pops already shown keep their element, so their
    // animation never restarts; gone ones are removed.
    setPops(list, minUsd) {
      if (destroyed) return;
      popMin = minUsd;
      const keys = new Set();
      for (const pop of Array.isArray(list) ? list : []) {
        if (pop === null || typeof pop !== 'object' || typeof pop.key !== 'string') continue;
        keys.add(pop.key);
        const entry = pops.get(pop.key);
        if (entry === undefined) {
          pops.set(pop.key, makePop(pop));
          continue;
        }
        const moved = entry.pop.time !== pop.time;
        writePop(entry, pop);
        if (moved && !entry.node.classList.contains('is-settled')) scheduleSettle(entry);
      }
      for (const [key, entry] of pops) {
        if (keys.has(key)) continue;
        dropPop(entry);
        pops.delete(key);
      }
      placePops();
    },

    // The coin's alerts ({ id, price }, the whole list each time; alerts.js keeps it). Alerts already
    // shown keep their element, so nothing flickers; gone ones are removed. An empty list adds nothing.
    setAlerts(list) {
      if (destroyed) return;
      const ids = new Set();
      for (const alert of Array.isArray(list) ? list : []) {
        if (alert === null || typeof alert !== 'object' || typeof alert.id !== 'string' || !isPositive(alert.price)) continue;
        if (ids.has(alert.id)) continue;
        ids.add(alert.id);
        const entry = alertTags.get(alert.id);
        if (entry === undefined) alertTags.set(alert.id, makeAlert(alert));
        else writeAlert(entry, alert);
      }
      const order = [...alertTags.keys()];
      const focused = doc.activeElement ?? null;
      let focusFrom = -1;
      for (const [id, entry] of alertTags) {
        if (ids.has(id)) continue;
        if (focused !== null && entry.button === focused) focusFrom = order.indexOf(id);
        entry.node.remove();
        alertTags.delete(id);
      }
      placeAlerts();
      if (focusFrom !== -1) passAlertFocus(order, focusFrom);
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (frame !== null) cancelFrame(frame);
      frame = null;
      chart.unsubscribeCrosshairMove(onCrosshairMove);
      if (askForAlerts) chart.unsubscribeDblClick(onDblClick);
      chart.timeScale().unsubscribeSizeChange(onSizeChange);
      gridChart.timeScale().unsubscribeSizeChange(onGridSizeChange);
      for (const entry of pops.values()) dropPop(entry);
      pops.clear();
      card = null; // goes with the canvas
      hoveredKey = null;
      popPointer = null;
      alertTags.clear();
      chart.remove();
      gridChart.remove();
      canvas.remove(); // the hover dot and tag, the marks, the pops, the card and the alerts go with it
      series = null;
      gridSeries = null;
      averages = null;
      bars = [];
    },
  };
}
