import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALERT_EDGE_PX, ALERT_TAG_GAP_PX } from '../src/alerts.js';
import { TREND_COLORS, createChartView } from '../src/chart-view.js';
import { gridWhitespace } from '../src/time-grid.js';
import { formatClock, formatPrice, formatUsdShort } from '../src/format.js';
import { hoverMask } from '../src/hover.js';
import { BEAD_CLEARANCE, CARET_INSET, MARK_GAP } from '../src/marks.js';
import { POP_LIFT, POP_SETTLE_MS, placePopCard, popCard, popDiameter, settledDiameter } from '../src/whales.js';
import { createFakeClock } from './helpers/fakes.js';

const bar = (time, open, high, low, close) => ({ time, open, high, low, close });
const BARS = [bar(100, 10, 12, 9, 11), bar(101, 11, 13, 10, 12)];

// Just enough of a DOM element: a class list, children, text, inline custom properties, and an
// offsetWidth that counts the style flushes the renderer asks for. `box` is the laid-out size the
// offset properties report, for the overlay tags the renderer measures.
function fakeNode(tag, box = { width: 0, height: 0 }) {
  const classes = new Set();
  const properties = new Map();
  const node = {
    tag,
    removed: false,
    children: [],
    textContent: '',
    flushes: 0,
    get className() {
      return [...classes].join(' ');
    },
    set className(value) {
      classes.clear();
      for (const name of String(value).split(/\s+/)) if (name !== '') classes.add(name);
    },
    classList: {
      add(...names) {
        for (const name of names) classes.add(name);
      },
      remove(...names) {
        for (const name of names) classes.delete(name);
      },
      contains: (name) => classes.has(name),
      toggle(name, force) {
        const on = force === undefined ? !classes.has(name) : Boolean(force);
        if (on) classes.add(name);
        else classes.delete(name);
        return on;
      },
    },
    writes: [], // every custom property written, in order, by name
    style: {
      setProperty: (name, value) => {
        node.writes.push(name);
        properties.set(name, String(value));
      },
      getPropertyValue: (name) => properties.get(name) ?? '',
    },
    hidden: false,
    dataset: {},
    box: { ...box },
    get offsetWidth() {
      node.flushes += 1;
      return node.box.width;
    },
    get offsetHeight() {
      node.flushes += 1;
      return node.box.height;
    },
    append(...nodes) {
      node.children.push(...nodes);
    },
    attributes: new Map(),
    listeners: {},
    setAttribute(name, value) {
      node.attributes.set(name, String(value));
    },
    getAttribute: (name) => node.attributes.get(name) ?? null,
    addEventListener(type, fn) {
      (node.listeners[type] ??= []).push(fn);
    },
    // Plays an event the test makes up on this node's own listeners.
    fire(type, event = {}) {
      for (const fn of node.listeners[type] ?? []) fn({ preventDefault() {}, stopPropagation() {}, ...event });
    },
    insertBefore(child, ref) {
      const at = node.children.indexOf(ref);
      if (at === -1) node.children.push(child);
      else node.children.splice(at, 0, child);
      return child;
    },
    remove() {
      node.removed = true;
    },
  };
  return node;
}

// A stand-in for window.LightweightCharts that records what the renderer asks of it. Coordinates
// follow the measured library: x from the logical index and `scale`, y from the price, each pane
// value one a test can change.
function fakeLib() {
  const charts = [];
  const events = []; // every setData, in order, across both charts
  const createChart = (element, options) => {
    const libraryElement = fakeNode('div');
    const chart = {
      element,
      options,
      series: [],
      removed: [],
      fits: 0,
      ranges: [], // every timeScale().setVisibleLogicalRange, in order
      gone: false,
      handlers: new Set(),
      pane: { width: 1042, height: 592 },
      scale: 10,
      noCoordinates: false,
      // The pane's paint order, bottom first: a new series goes on top, as in the library.
      order: [],
      orderCalls: [],
      addSeries(definition, seriesOptions) {
        const series = {
          type: definition.type,
          options: { ...seriesOptions },
          data: null,
          updates: [],
          setData(data) {
            series.data = data;
            events.push(['setData', series]);
          },
          // Lightweight Charts 5.2.1: moves the series to that place in the pane's order (clamped to
          // the list), the rest keeping theirs; a higher place paints later, on top.
          setSeriesOrder(place) {
            chart.orderCalls.push([series, place]);
            const at = Math.min(Math.max(place, 0), chart.order.length - 1);
            chart.order = chart.order.filter((entry) => entry !== series);
            chart.order.splice(at, 0, series);
          },
          update(point) {
            series.updates.push(point);
          },
          applyOptions(next) {
            Object.assign(series.options, next);
          },
          priceToCoordinate: (price) => (chart.noCoordinates ? null : 1000 - price * 10),
          coordinateToPrice: (y) => (chart.noCoordinates ? null : (1000 - y) / 10),
        };
        chart.series.push(series);
        chart.order.push(series);
        return series;
      },
      removeSeries(series) {
        chart.removed.push(series);
        chart.order = chart.order.filter((entry) => entry !== series);
      },
      subscribeCrosshairMove(handler) {
        chart.handlers.add(handler);
      },
      unsubscribeCrosshairMove(handler) {
        chart.handlers.delete(handler);
      },
      dblHandlers: new Set(),
      subscribeDblClick(handler) {
        chart.dblHandlers.add(handler);
      },
      unsubscribeDblClick(handler) {
        chart.dblHandlers.delete(handler);
      },
      chartElement: () => libraryElement,
      paneSize: () => ({ ...chart.pane }),
      scaleWidth: 78,
      priceScale: () => ({ width: () => chart.scaleWidth }),
      applied: [],
      applyOptions(next) {
        chart.applied.push(next);
      },
      sizeHandlers: new Set(),
      timeScaleApplied: [], // every timeScale().applyOptions, in order
      timeScale: () => ({
        fitContent() {
          chart.fits += 1;
        },
        setVisibleLogicalRange(range) {
          chart.ranges.push({ ...range });
        },
        applyOptions(next) {
          chart.timeScaleApplied.push(next);
        },
        logicalToCoordinate: (i) => chart.scale * i + 5,
        subscribeSizeChange(handler) {
          chart.sizeHandlers.add(handler);
        },
        unsubscribeSizeChange(handler) {
          chart.sizeHandlers.delete(handler);
        },
      }),
      remove() {
        chart.gone = true;
      },
    };
    charts.push(chart);
    return chart;
  };
  return {
    charts,
    events,
    createChart,
    LineSeries: { type: 'Line' },
    CandlestickSeries: { type: 'Candlestick' },
    ColorType: { Solid: 'solid' },
    CrosshairMode: { Hidden: 'hidden' },
  };
}

// Just enough of document.createElement for the renderer's divs, each laid out at `box`.
function fakeDoc(box) {
  return { createElement: (tag) => fakeNode(tag, box) };
}

// Animation frames that run only when the test says so: frame() runs the ones asked for so far.
function fakeFrames() {
  const pending = new Map();
  let nextId = 1;
  return {
    requestFrame(fn) {
      const id = nextId;
      nextId += 1;
      pending.set(id, fn);
      return id;
    },
    cancelFrame: (id) => pending.delete(id),
    pending: () => pending.size,
    run() {
      const due = [...pending.values()];
      pending.clear();
      for (const fn of due) fn();
    },
  };
}

// `clock` runs the pops' timers; its time is the view's now().
// `callbacks` are the alert callbacks (onAlertRequest, onAlertRemove), left out unless given.
// `frame()` runs the animation frame the hover readout waits for.
function setup({ box, clock = createFakeClock(), callbacks = {}, doc = fakeDoc(box) } = {}) {
  const lib = fakeLib();
  const frames = fakeFrames();
  const children = [];
  const container = { children, append: (...nodes) => children.push(...nodes) };
  const view = createChartView(container, {
    lib,
    doc,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    requestFrame: frames.requestFrame,
    cancelFrame: frames.cancelFrame,
    ...callbacks,
  });
  const chart = lib.charts[0];
  return {
    lib,
    view,
    chart,
    clock,
    frames,
    frame: frames.run,
    children,
    canvas: children[0],
    shown: () => chart.series.at(-1),
  };
}

test('the chart gets a div of its own and a transparent, fixed look', () => {
  const { lib, chart, children, canvas } = setup();
  assert.equal(lib.charts.length, 2); // the shown chart and the grid chart under it
  assert.deepEqual(children, [canvas]);
  assert.equal(canvas.tag, 'div');
  assert.equal(canvas.className, 'chart-canvas is-blank'); // nothing drawn yet: see the fade tests
  assert.equal(chart.element, canvas);
  const { options } = chart;
  assert.equal(options.autoSize, true);
  assert.deepEqual(options.layout.background, { type: 'solid', color: 'transparent' });
  assert.equal(options.layout.textColor, '#8E949E');
  assert.match(options.layout.fontFamily, /^'Geist'/);
  assert.equal(options.layout.attributionLogo, true);
  // The grid is drawn by the grid chart, outside the hover mask; the shown chart draws none.
  assert.equal(options.grid.vertLines.color, 'transparent');
  assert.equal(options.grid.horzLines.color, 'transparent');
  assert.equal(options.handleScroll, false);
  assert.equal(options.handleScale, false);
  assert.equal(options.timeScale.timeVisible, true);
  assert.equal(options.timeScale.secondsVisible, true);
  assert.equal(options.crosshair.mode, 'hidden'); // no crosshair left behind by the idle cursor
  assert.equal(chart.series.length, 0); // nothing is drawn before setMode
});

test('the price fills most of the pane height, the same on both charts', () => {
  const { lib } = setup();
  const [shownChart, grid] = lib.charts;
  // Less than the library's 20% above and 10% below, so a zoomed-in move stands taller.
  assert.deepEqual(shownChart.options.rightPriceScale.scaleMargins, { top: 0.1, bottom: 0.08 });
  assert.deepEqual(grid.options.rightPriceScale.scaleMargins, shownChart.options.rightPriceScale.scaleMargins);
});

// Bars from `from` to `to`, one a second (close 11 at time 100), and the space each chart keeps.
const run = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => bar(from + i, 1, 1, 1, from + i - 89));
const spaceOf = (chart) => chart.timeScaleApplied.map((options) => options.rightOffset);

// The grid chart: under the shown chart, outside the hover mask, so hovering dims only the series.
// It draws the vertical grid lines and the time labels (slice 10a), over a time scale that holds
// whitespace times around the bars (time-grid.js), lined up with the shown chart's to the pixel.
const gridOf = (lib) => lib.charts[1];

test('clock times on the time axis are local; dates are left to the library', () => {
  const { lib } = setup();
  const label = gridOf(lib).options.timeScale.tickMarkFormatter;
  const time = Date.UTC(2026, 9, 14, 17, 45, 30) / 1000;
  assert.equal(label(time, 4), formatClock(time * 1000)); // TimeWithSeconds
  assert.equal(label(time, 3), formatClock(time * 1000).slice(0, 5)); // Time
  for (const dateType of [0, 1, 2]) assert.equal(label(time, dateType), null); // Year, Month, DayOfMonth
});

test('the grid chart sits first in the div and draws the grid and the time labels, no price labels or credit', () => {
  const { lib, canvas } = setup();
  const grid = gridOf(lib);
  const shownChart = lib.charts[0];
  const layer = canvas.children[0];
  assert.equal(layer.className, 'chart-grid');
  assert.equal(grid.element, layer);
  const { options } = grid;
  assert.equal(options.autoSize, true);
  assert.equal(options.grid.vertLines.color, 'rgba(255,255,255,0.06)');
  assert.equal(options.grid.horzLines.color, 'rgba(255,255,255,0.06)');
  assert.equal(options.layout.textColor, '#8E949E'); // the time labels, as the shown chart's text
  assert.equal(options.rightPriceScale.textColor, 'transparent'); // its price labels are the shown chart's
  assert.equal(options.layout.attributionLogo, false);
  // Same scales as the shown chart, so its grid lines land on the shown chart's prices and bars.
  const { textColor, ...priceScale } = options.rightPriceScale;
  assert.deepEqual(priceScale, shownChart.options.rightPriceScale);
  // No bold labels: the library bolds the heaviest marks in view, so a heavier one entering at an
  // edge would restyle every label in the plot at once.
  assert.equal(options.timeScale.allowBoldLabels, false);
  const { tickMarkFormatter, allowBoldLabels, ...timeScale } = options.timeScale;
  const { tickMarkFormatter: shownLabel, ...shownTimeScale } = shownChart.options.timeScale;
  assert.deepEqual(timeScale, shownTimeScale);
  assert.equal(options.layout.fontFamily, shownChart.options.layout.fontFamily);
  // The shown chart writes no time label of its own: the grid chart's show through.
  for (const type of [0, 1, 2, 3, 4]) assert.equal(shownLabel(Date.UTC(2026, 9, 14, 17, 45) / 1000, type), '');
});

test('the grid chart mirrors the bars and the mode with a series that paints nothing', () => {
  const { lib, view } = setup();
  const grid = gridOf(lib);
  view.setMode('line');
  view.setBars(BARS);
  const line = grid.series.at(-1);
  assert.equal(line.type, 'Line');
  assert.equal(line.options.color, 'transparent');
  assert.equal(line.options.lastValueVisible, false);
  assert.equal(line.options.priceLineVisible, false);
  assert.equal(line.options.lineWidth, 2);
  assert.deepEqual(line.data, lib.charts[0].series.at(-1).data);
  assert.equal(grid.fits, 0); // its view is set from the shown chart's, never fitted
  assert.equal(grid.ranges.length, 1); // for setBars: before it there was nothing to line up

  view.updateLast(bar(101, 12, 14, 11, 13));
  assert.deepEqual(line.updates, [{ time: 101, value: 13 }]);

  view.setMode('candles');
  assert.deepEqual(grid.removed, [line]);
  const candles = grid.series.at(-1);
  assert.equal(candles.type, 'Candlestick');
  for (const key of ['upColor', 'downColor', 'wickUpColor', 'wickDownColor']) assert.equal(candles.options[key], 'transparent');
  assert.equal(candles.options.borderVisible, false);
  assert.equal(candles.options.lastValueVisible, false);
  assert.deepEqual(candles.data, lib.charts[0].series.at(-1).data); // high and low too: same price range
});

// The grid chart's times: whitespace (a time, no value) in a series of its own, made with the chart
// and kept through mode swaps, so its time scale reaches past both ends of the plot.
const timesOf = (grid) => grid.series[0];
const whitespace = (drawn, rightOffset, width) => {
  const { before, after } = gridWhitespace(drawn, { rightOffset, plotWidth: width });
  return { lead: before.length, data: [...before, ...after].map((time) => ({ time })) };
};

test('the grid chart holds whitespace times before and after the bars, in a series that paints nothing', () => {
  const { lib, view } = setup();
  const grid = gridOf(lib);
  const times = timesOf(grid);
  assert.equal(times.type, 'Line');
  assert.equal(times.options.color, 'transparent');
  assert.equal(times.options.lastValueVisible, false);
  assert.equal(times.options.priceLineVisible, false);
  view.setMode('candles');
  const drawn = run(100, 159);
  view.setBars(drawn);
  const expected = whitespace(drawn, 0, grid.pane.width);
  assert.deepEqual(times.data, expected.data);
  assert.ok(expected.lead > 0);
  // Its view is the shown chart's fitted one (bars 0 to 59 of 60), moved by the times before the bars.
  assert.deepEqual(grid.ranges.at(-1), { from: expected.lead, to: expected.lead + 59 });
  view.setMode('line');
  assert.equal(grid.removed.includes(times), false);
  assert.equal(timesOf(grid), times);
});

test('with empty plot after the newest bar the times run through it, and the view keeps the space', () => {
  const { lib, view } = setup();
  const grid = gridOf(lib);
  view.setMode('line');
  view.setRightOffset(60);
  const drawn = run(100, 159);
  view.setBars(drawn);
  const expected = whitespace(drawn, 60, grid.pane.width);
  assert.deepEqual(timesOf(grid).data, expected.data);
  assert.deepEqual(grid.ranges.at(-1), { from: expected.lead, to: expected.lead + 59 + 60 });
  // The shown chart keeps its own fit and space; the grid chart gets no space of its own to keep.
  assert.deepEqual(spaceOf(lib.charts[0]), [60]);
  assert.deepEqual(spaceOf(grid), []);
});

test('a new bar slides the times with the bars: the same view, one bar later', () => {
  const { lib, view } = setup();
  const grid = gridOf(lib);
  view.setMode('candles');
  view.setRightOffset(30.5);
  view.setBars(run(100, 159));
  const range = grid.ranges.at(-1);
  const before = timesOf(grid).data;
  view.setBars(run(101, 160));
  assert.deepEqual(grid.ranges.at(-1), range);
  assert.deepEqual(
    timesOf(grid).data,
    before.map((point) => ({ time: point.time + 1 })),
  );
});

test('under two bars the grid chart holds no times, and its view is the bars\' alone', () => {
  const { lib, view } = setup();
  const grid = gridOf(lib);
  view.setMode('line');
  view.setBars(run(100, 100));
  assert.deepEqual(timesOf(grid).data, []);
  assert.deepEqual(grid.ranges.at(-1), { from: 0, to: 0 });
  view.setBars([]);
  assert.deepEqual(timesOf(grid).data, []);
});

test('a newest bar appended by updateLast fits both charts again, so they still share one scale', () => {
  const { lib, view, chart } = setup();
  const grid = gridOf(lib);
  view.setMode('line');
  view.setBars(run(100, 109));
  const [fits, ranges] = [chart.fits, grid.ranges.length];
  view.updateLast(bar(109, 1, 1, 1, 30)); // the same bar: nothing moves
  assert.deepEqual([chart.fits, grid.ranges.length], [fits, ranges]);
  view.updateLast(bar(110, 1, 1, 1, 31));
  assert.deepEqual([chart.fits, grid.ranges.length], [fits + 1, ranges + 1]);
  const expected = whitespace(run(100, 110), 0, grid.pane.width);
  assert.deepEqual(timesOf(grid).data, expected.data);
  assert.deepEqual(grid.ranges.at(-1), { from: expected.lead, to: expected.lead + 10 });
});

test('the grid chart holds its price axis at the shown chart\'s width', () => {
  const { lib, view, chart } = setup();
  const grid = gridOf(lib);
  view.setMode('line');
  view.setBars(BARS);
  assert.deepEqual(grid.applied.at(-1), { rightPriceScale: { minimumWidth: 78 } });
  chart.scaleWidth = 91; // the live-price label grew
  for (const handler of chart.sizeHandlers) handler();
  assert.deepEqual(grid.applied.at(-1), { rightPriceScale: { minimumWidth: 91 } });
  chart.scaleWidth = 0; // not laid out yet: nothing is written
  const count = grid.applied.length;
  for (const handler of chart.sizeHandlers) handler();
  assert.equal(grid.applied.length, count);
});

test('destroy removes the grid chart and stops the width sync', () => {
  const { lib, view, chart } = setup();
  view.destroy();
  assert.equal(gridOf(lib).gone, true);
  assert.equal(chart.sizeHandlers.size, 0);
});

// A window resize or a phone turned: the library keeps the bar spacing, so each chart fits its bars
// to the new width again at once instead of waiting for the next bar; the grid chart takes the times
// its new bar spacing needs and lines its view up again.
test('a new size fits each chart\'s bars again, the shown chart and the grid chart each on its own event', () => {
  const { lib, view, chart } = setup();
  const grid = gridOf(lib);
  assert.equal(grid.sizeHandlers.size, 1);
  view.setMode('line');
  const drawn = run(100, 219);
  view.setBars(drawn);
  const [shownFits, gridRanges] = [chart.fits, grid.ranges.length];
  for (const handler of chart.sizeHandlers) handler();
  assert.equal(chart.fits, shownFits + 1);
  assert.equal(grid.ranges.length, gridRanges);
  grid.pane = { width: 300, height: 400 }; // narrower bars: marks further apart, a longer margin
  for (const handler of grid.sizeHandlers) handler();
  assert.equal(grid.ranges.length, gridRanges + 1);
  assert.equal(chart.fits, shownFits + 1);
  const expected = whitespace(drawn, 0, 300);
  assert.deepEqual(timesOf(grid).data, expected.data);
  assert.deepEqual(grid.ranges.at(-1), { from: expected.lead, to: expected.lead + 119 });
});

test('a new size refits nothing while the chart has no bars or no series', () => {
  const { lib, view, chart } = setup();
  const grid = gridOf(lib);
  for (const handler of [...chart.sizeHandlers, ...grid.sizeHandlers]) handler();
  view.setMode('line'); // a series, still no bars
  const [shownFits, gridRanges] = [chart.fits, grid.ranges.length];
  for (const handler of [...chart.sizeHandlers, ...grid.sizeHandlers]) handler();
  assert.deepEqual([chart.fits, grid.ranges.length], [shownFits, gridRanges]);
});

test('after destroy a size event refits nothing, and both charts are unsubscribed', () => {
  const { lib, view, chart } = setup();
  const grid = gridOf(lib);
  view.setMode('line');
  view.setBars(BARS);
  const handlers = [...chart.sizeHandlers, ...grid.sizeHandlers];
  view.destroy();
  assert.equal(grid.sizeHandlers.size, 0);
  const [shownFits, gridRanges] = [chart.fits, grid.ranges.length];
  for (const handler of handlers) handler(); // a late event already queued
  assert.deepEqual([chart.fits, grid.ranges.length], [shownFits, gridRanges]);
});

test('line mode draws each close in the trend color and fits the bars to the width', () => {
  const { view, chart, shown } = setup();
  view.setMode('line');
  view.setBars(BARS);
  assert.equal(shown().type, 'Line');
  assert.deepEqual(shown().options, { color: TREND_COLORS.flat, lineWidth: 2, priceLineVisible: false });
  assert.deepEqual(shown().data, [
    { time: 100, value: 11 },
    { time: 101, value: 12 },
  ]);
  assert.equal(chart.fits, 2); // once for setMode, once for setBars
});

test('candle mode draws open, high, low and close, green up and red down', () => {
  const { view, shown } = setup();
  view.setMode('candles');
  view.setBars(BARS);
  assert.equal(shown().type, 'Candlestick');
  assert.deepEqual(shown().options, {
    upColor: '#34D399',
    downColor: '#F87171',
    wickUpColor: '#34D399',
    wickDownColor: '#F87171',
    borderVisible: false,
    priceLineVisible: false,
  });
  assert.deepEqual(shown().data, BARS);
});

test('switching mode replaces the series and re-sends the bars; the same mode again does nothing', () => {
  const { view, chart, shown } = setup();
  view.setMode('line');
  view.setBars(BARS);
  const line = shown();
  view.setMode('candles');
  assert.deepEqual(chart.removed, [line]);
  assert.equal(shown().type, 'Candlestick');
  assert.deepEqual(shown().data, BARS);
  view.setMode('candles');
  assert.equal(chart.series.length, 2);
});

test('updateLast sends only the newest bar, and never one older than it', () => {
  const { view, shown } = setup();
  view.setMode('line');
  view.setBars(BARS);
  view.updateLast(bar(101, 11, 14, 10, 14));
  view.updateLast(bar(102, 14, 14, 14, 14));
  view.updateLast(bar(100, 1, 1, 1, 1)); // Lightweight Charts throws on an older time
  assert.deepEqual(shown().updates, [
    { time: 101, value: 14 },
    { time: 102, value: 14 },
  ]);
  view.setMode('candles'); // the redraw shows the updated bars
  assert.deepEqual(
    shown().data.map((b) => [b.time, b.close]),
    [
      [100, 11],
      [101, 14],
      [102, 14],
    ],
  );
});

test('the line takes the trend color and keeps it across a mode swap', () => {
  const { view, shown } = setup();
  view.setMode('line');
  view.setTrend('up');
  assert.equal(shown().options.color, '#34D399');
  view.setTrend('down');
  assert.equal(shown().options.color, '#F87171');
  view.setMode('candles');
  view.setTrend('up'); // candles keep their colors; the line remembers the trend
  assert.equal(shown().options.color, undefined);
  view.setMode('line');
  assert.equal(shown().options.color, '#34D399');
  view.setTrend('flat');
  assert.equal(shown().options.color, '#8E949E');
  view.setTrend('up');
  view.setTrend('sideways'); // anything unknown is flat
  assert.equal(shown().options.color, '#8E949E');
});

// The drawing fades in (styles.css: .chart-canvas.is-blank is hidden, and showing it is an opacity
// transition) when the chart goes from nothing drawn to drawn. Ordinary redraws never touch it.
const blank = (canvas) => canvas.classList.contains('is-blank');

// Records whether the div was hidden at each style flush the view asks for.
function watchFlushes(canvas) {
  const seen = [];
  Object.defineProperty(canvas, 'offsetWidth', {
    get() {
      seen.push(blank(canvas));
      return 0;
    },
  });
  return seen;
}

test('the chart div stays hidden until it has bars to draw, then shows', () => {
  const { view, canvas } = setup();
  const flushes = watchFlushes(canvas);
  view.setMode('line');
  assert.equal(blank(canvas), true);
  view.setBars([]);
  assert.equal(blank(canvas), true);
  // The one bar live trades make while the history loads is not a drawing yet.
  view.setBars([BARS[0]]);
  assert.equal(blank(canvas), true);
  view.setBars(BARS);
  assert.equal(blank(canvas), false);
  assert.deepEqual(flushes, []); // the hidden state was on screen before, so the show is a fade
});

test('new bars, a refill and a zoom on a drawn chart do not fade it again', () => {
  const { view, canvas } = setup();
  view.setMode('line');
  view.setBars(BARS);
  const flushes = watchFlushes(canvas);
  view.updateLast(bar(102, 12, 14, 11, 13));
  view.updateLast(bar(102, 12, 15, 11, 14));
  view.setBars([...BARS, bar(102, 12, 15, 11, 14)]);
  view.setBars(BARS.slice(-2));
  view.setTrend('down');
  view.setDim(true);
  view.setDim(false);
  assert.equal(blank(canvas), false);
  assert.deepEqual(flushes, []);
});

test('a new size or source starts from empty and fades in again', () => {
  const { view, canvas } = setup();
  view.setMode('candles');
  view.setBars(BARS);
  view.setBars([]);
  assert.equal(blank(canvas), true);
  view.updateLast(bar(200, 1, 2, 1, 2));
  assert.equal(blank(canvas), true);
  view.updateLast(bar(201, 2, 3, 2, 3));
  assert.equal(blank(canvas), false);
});

test('a swap of line and candles on a drawn chart fades the new look in', () => {
  const { view, canvas } = setup();
  view.setMode('line');
  view.setBars(BARS);
  const flushes = watchFlushes(canvas);
  view.setMode('candles');
  // Hidden for one style pass, then shown: the opacity transition runs from 0.
  assert.deepEqual(flushes, [true]);
  assert.equal(blank(canvas), false);
  view.setMode('candles'); // no change
  assert.deepEqual(flushes, [true]);
});

test('a swap of line and candles with nothing drawn stays hidden, without a style pass', () => {
  const { view, canvas } = setup();
  const flushes = watchFlushes(canvas);
  view.setMode('line');
  view.setMode('candles');
  assert.equal(blank(canvas), true);
  assert.deepEqual(flushes, []);
});

test('bars that arrive before the first mode show once the mode draws them', () => {
  const { view, canvas } = setup();
  const flushes = watchFlushes(canvas);
  view.setBars(BARS);
  assert.equal(blank(canvas), true); // nothing can be drawn without a series
  view.setMode('line');
  assert.equal(blank(canvas), false);
  assert.deepEqual(flushes, []);
});

// While the history loads, the few bars live trades make (several a second on the 1s size) are a
// half-drawn chart: it stays hidden until the history is there, then fades in.
test('while history loads the chart stays hidden, and shows when it is done', () => {
  const { view, canvas } = setup();
  view.setLoading(true);
  view.setMode('line');
  view.setBars(BARS);
  view.updateLast(bar(102, 12, 13, 11, 12));
  assert.equal(blank(canvas), true);
  view.setLoading(false);
  assert.equal(blank(canvas), false);
});

test('a history that fails shows what live trades drew', () => {
  const { view, canvas } = setup();
  view.setMode('line');
  view.setLoading(true);
  view.setBars(BARS);
  view.setLoading(false); // History unavailable, retrying
  assert.equal(blank(canvas), false);
});

test('a refill of a drawn chart (history loading again) keeps it shown', () => {
  const { view, canvas } = setup();
  view.setMode('line');
  view.setBars(BARS);
  const flushes = watchFlushes(canvas);
  view.setLoading(true);
  view.setBars(BARS);
  view.setLoading(false);
  view.setBars([...BARS, bar(102, 12, 15, 11, 14)]);
  assert.equal(blank(canvas), false);
  assert.deepEqual(flushes, []);
});

test('a swap of line and candles while history loads stays hidden', () => {
  const { view, canvas } = setup();
  view.setMode('line');
  view.setLoading(true);
  view.setBars(BARS);
  view.setMode('candles');
  assert.equal(blank(canvas), true);
});

test('setDim dims the chart div', () => {
  const { view, canvas } = setup();
  view.setDim(true);
  assert.equal(canvas.classList.contains('is-dim'), true);
  view.setDim(false);
  assert.equal(canvas.classList.contains('is-dim'), false);
});

test('destroy removes the chart and its div, and later calls do nothing', () => {
  const { view, chart, canvas, shown } = setup();
  view.setMode('line');
  view.setBars(BARS);
  view.destroy();
  assert.equal(chart.gone, true);
  assert.equal(canvas.removed, true);
  view.setMode('candles');
  view.setBars(BARS);
  view.updateLast(bar(102, 1, 1, 1, 1));
  view.setTrend('up');
  view.setDim(true);
  view.destroy();
  assert.equal(chart.series.length, 1);
  assert.deepEqual(shown().updates, []);
  assert.equal(shown().options.color, TREND_COLORS.flat);
  assert.equal(canvas.classList.contains('is-dim'), false);
});

// Hover. `at` builds bars whose close is their time minus 89; `pointer` is a real move at a screen
// spot over the pane spot of that logical index (x = 10 * logical + 5, as the fake places bars),
// `reemit` the library re-sending the crosshair after a redraw, `LEAVE` the pointer leaving. The
// readout is written at the next animation frame: `frame()` runs it.
const at = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => bar(from + i, 1, 1, 1, from + i - 89)); // close 11 at time 100
const pointer = (logical, screenX = 10, screenY = 10) => ({
  point: { x: 10 * logical + 5, y: 1 },
  logical: Math.round(logical), // the library's own index is a whole bar
  sourceEvent: { screenX, screenY },
});
const reemit = (logical) => ({ point: { x: 10 * logical + 5, y: 1 }, logical: Math.round(logical), sourceEvent: undefined });
const LEAVE = { point: undefined, logical: undefined, sourceEvent: undefined };
const send = (chart, param) => { for (const handler of chart.handlers) handler(param); };
const pxOf = (value) => Number.parseFloat(value);

// What styles.css gets to see: the canvas's two state classes, the tag's text and the --hover-* values.
function readout(canvas) {
  const tag = canvas.children.find((child) => child.classList.contains('chart-hover-tag'));
  const property = (name) => canvas.style.getPropertyValue(`--hover-${name}`);
  return {
    shown: canvas.classList.contains('is-hovering'),
    candles: canvas.classList.contains('is-candles'),
    text: tag.textContent,
    x: property('x'),
    y: property('y'),
    scaleW: property('scale-w'),
    mask: property('mask'),
    color: property('color'),
  };
}
const positionWrites = (canvas) => canvas.writes.filter((name) => name === '--hover-x').length;

test('hover pieces sit beside the library\'s element, hidden until a real move', () => {
  const { view, chart, canvas } = setup();
  assert.equal(readout(canvas).color, '#8E949E'); // the flat trend color before any setTrend
  view.setMode('line');
  view.setBars(at(100, 104));
  assert.deepEqual(
    canvas.children.map((child) => child.className),
    ['chart-grid', 'chart-hover-dot', 'chart-hover-tag'],
  );
  assert.equal(chart.chartElement().classList.contains('chart-lib'), true);
  assert.equal(chart.handlers.size, 1);
  assert.equal(readout(canvas).shown, false);
});

test('a real move over the line puts the dot at the pointer, on the line between the two bars', () => {
  const { view, chart, canvas, frame } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  send(chart, pointer(2.4)); // x 29: four tenths of the way from bar 2 (x 25, close 13) to bar 3 (x 35, close 14)
  assert.equal(readout(canvas).shown, false); // nothing is written before the frame
  frame();
  assert.deepEqual(readout(canvas), {
    shown: true,
    candles: false,
    text: formatPrice(13.4),
    x: '29px', // the pointer's own x
    y: '866px', // between bar 2's y (870) and bar 3's (860)
    scaleW: '78px',
    mask: hoverMask({ edgeX: 29, paneWidth: 1042, paneHeight: 592 }), // the dim starts at the dot
    color: '#8E949E',
  });
  assert.equal(canvas.flushes, 1); // one style flush before is-hovering, so the first placement does not glide
  send(chart, pointer(3.75, 11));
  frame();
  assert.equal(readout(canvas).x, '42.5px');
  assert.equal(readout(canvas).y, '852.5px');
  assert.equal(readout(canvas).text, formatPrice(14.75));
  assert.equal(canvas.flushes, 1); // no flush while shown
});

test('every pixel of pointer travel moves the dot and the price along the segment', () => {
  const { view, chart, canvas, frame } = setup();
  view.setMode('line');
  view.setBars([bar(100, 1, 1, 1, 100), bar(101, 1, 1, 1, 90)]); // x 5 to 15, y 0 to 100
  let last = null;
  for (let x = 5; x <= 15; x += 1) {
    send(chart, { point: { x, y: 1 }, logical: 0, sourceEvent: { screenX: x, screenY: 1 } });
    frame();
    const hover = readout(canvas);
    assert.equal(pxOf(hover.x), x);
    assert.equal(pxOf(hover.y), (x - 5) * 10);
    assert.equal(hover.text, formatPrice(100 - (x - 5)));
    if (last !== null) assert.notEqual(hover.text, last);
    last = hover.text;
  }
});

test('left of the first bar and right of the last, the dot stays on that bar', () => {
  const { view, chart, canvas, frame } = setup();
  view.setMode('line');
  view.setBars(at(100, 104)); // bars at x 5 to 45
  send(chart, { point: { x: 2, y: 1 }, logical: 0, sourceEvent: { screenX: 2, screenY: 1 } });
  frame();
  assert.deepEqual([readout(canvas).x, readout(canvas).y, readout(canvas).text], ['5px', '890px', formatPrice(11)]);
  send(chart, { point: { x: 300, y: 1 }, logical: 4, sourceEvent: { screenX: 300, screenY: 1 } });
  frame();
  assert.deepEqual([readout(canvas).x, readout(canvas).y, readout(canvas).text], ['45px', '850px', formatPrice(15)]);
  assert.equal(readout(canvas).mask, hoverMask({ edgeX: 45, paneWidth: 1042, paneHeight: 592 }));
});

test('one bar: the dot sits on it wherever the pointer is', () => {
  const { view, chart, canvas, frame } = setup();
  view.setMode('line');
  view.setBars(at(100, 100));
  send(chart, pointer(3.3));
  frame();
  assert.deepEqual([readout(canvas).shown, readout(canvas).x, readout(canvas).text], [true, '5px', formatPrice(11)]);
});

test('two moves before a frame cost one write, from the newest pointer position', () => {
  const { view, chart, canvas, frame, frames } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  send(chart, pointer(1.2, 11));
  send(chart, pointer(2.4, 12));
  assert.equal(frames.pending(), 1);
  assert.equal(positionWrites(canvas), 0);
  frame();
  assert.equal(positionWrites(canvas), 1);
  assert.equal(readout(canvas).x, '29px');
  // New trades in the same frame wait for it too.
  view.updateLast(bar(104, 1, 1, 1, 16));
  view.updateLast(bar(104, 1, 1, 1, 17));
  send(chart, pointer(2.5, 13));
  assert.equal(frames.pending(), 1);
  frame();
  assert.equal(positionWrites(canvas), 2);
  frame(); // nothing more was asked for
  assert.equal(positionWrites(canvas), 2);
});

test('a still pointer keeps its x; bars moving under it carry the dot\'s y and the tag along the line', () => {
  const { view, chart, canvas, frame } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  send(chart, pointer(2)); // x 25, on bar 2 (close 13)
  frame();
  send(chart, pointer(3)); // the same screen spot (10, 10): a re-sent move, the pointer has not moved
  send(chart, reemit(4)); // the library re-sending after a redraw
  frame();
  assert.deepEqual([readout(canvas).x, readout(canvas).text], ['25px', formatPrice(13)]);
  view.setBars(at(101, 105)); // a new bar shifted the series: bar 2 is time 103 now
  frame();
  assert.deepEqual([readout(canvas).x, readout(canvas).y, readout(canvas).text], ['25px', '860px', formatPrice(14)]);
  send(chart, pointer(3, 11));
  frame();
  assert.equal(readout(canvas).text, formatPrice(15));
});

test('a new trade under a still pointer moves the dot\'s y and the tag with the newest segment', () => {
  const { view, chart, canvas, frame } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  send(chart, pointer(3.5)); // x 40: halfway from bar 3 (close 14) to bar 4 (close 15)
  frame();
  assert.equal(readout(canvas).text, formatPrice(14.5));
  view.updateLast(bar(104, 1, 1, 1, 20));
  frame();
  assert.deepEqual([readout(canvas).x, readout(canvas).y, readout(canvas).text], ['40px', '830px', formatPrice(17)]);
  view.updateLast(bar(105, 1, 1, 1, 21)); // a new bar further right: x 40 is still between bars 3 and 4
  frame();
  assert.equal(readout(canvas).text, formatPrice(17));
});

test('a resize under a still pointer keeps the dot at the pointer and puts it on the moved line', () => {
  const { view, chart, canvas, frame } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  send(chart, pointer(2)); // x 25
  frame();
  chart.scale = 8; // bars at x 8 * index + 5: x 25 is halfway from bar 2 (21) to bar 3 (29)
  chart.pane = { width: 900, height: 500 };
  for (const handler of chart.sizeHandlers) handler();
  frame();
  assert.deepEqual([readout(canvas).x, readout(canvas).y, readout(canvas).text], ['25px', '865px', formatPrice(13.5)]);
  assert.equal(readout(canvas).mask, hoverMask({ edgeX: 25, paneWidth: 900, paneHeight: 500 }));
});

test('leaving the pane hides the readout at once, and a frame already asked for shows nothing', () => {
  const { view, chart, canvas, frame } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  send(chart, pointer(2));
  frame();
  assert.equal(readout(canvas).shown, true);
  send(chart, pointer(2.5, 11));
  send(chart, LEAVE);
  assert.equal(readout(canvas).shown, false);
  frame();
  assert.equal(readout(canvas).shown, false);
  view.updateLast(bar(104, 1, 1, 1, 30)); // a trade after leaving brings nothing back
  frame();
  assert.equal(readout(canvas).shown, false);
});

test('hovering an empty chart shows nothing', () => {
  const { view, chart, canvas, frame } = setup();
  view.setMode('line');
  view.setBars([]); // history is still loading
  assert.doesNotThrow(() => {
    send(chart, pointer(0));
    frame();
  });
  assert.equal(readout(canvas).shown, false);
});

test('setMode hides the readout, and a re-sent move at the same spot keeps it hidden', () => {
  const { view, chart, canvas, frame } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  send(chart, pointer(2));
  frame();
  assert.equal(readout(canvas).shown, true);
  view.setMode('candles');
  frame();
  assert.equal(readout(canvas).shown, false);
  send(chart, pointer(2)); // Chrome re-sends the last move at the same spot
  frame();
  assert.equal(readout(canvas).shown, false);
  send(chart, pointer(2, 14));
  frame();
  assert.equal(readout(canvas).shown, true);
  assert.equal(readout(canvas).candles, true);
});

test('a missing coordinate hides the readout instead of writing NaN', () => {
  const { view, chart, canvas, frame } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  chart.noCoordinates = true;
  send(chart, pointer(2.5));
  frame();
  const hover = readout(canvas);
  assert.equal(hover.shown, false);
  for (const value of [hover.x, hover.y, hover.scaleW, hover.mask, hover.color]) {
    assert.doesNotMatch(value, /NaN|null|undefined/);
  }
});

test('setTrend recolors the dot and the tag, even while hidden', () => {
  const { view, chart, canvas, frame } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  view.setTrend('up'); // before any move
  assert.equal(readout(canvas).color, '#34D399');
  send(chart, pointer(2));
  frame();
  view.setTrend('down');
  assert.equal(readout(canvas).color, '#F87171');
  view.setMode('candles');
  view.setTrend('up'); // the candles keep green and red; the dot and the tag still follow the trend
  assert.equal(readout(canvas).color, '#34D399');
});

test('the readout keeps working on a dimmed chart', () => {
  const { view, chart, canvas, frame } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  view.setDim(true); // the source is down; the history it shows stays true
  send(chart, pointer(2));
  frame();
  assert.equal(readout(canvas).shown, true);
  assert.equal(readout(canvas).text, formatPrice(13));
});

test('destroy unsubscribes, drops a frame already asked for, and a late event does nothing', () => {
  const { view, chart, canvas, frames, frame } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  const [handler] = chart.handlers;
  send(chart, pointer(2));
  view.destroy();
  assert.equal(chart.handlers.size, 0);
  assert.equal(frames.pending(), 0);
  assert.doesNotThrow(() => handler(pointer(2, 15))); // a move already on its way when solo closed
  frame();
  assert.equal(readout(canvas).shown, false);
  assert.equal(positionWrites(canvas), 0);
});

// Candles keep the readout on the hovered candle, as before: no dot, the tag on its close and the
// dim from halfway to the next candle, pinned to the candle's time while the pointer is still.
test('candles show no dot, dim after the hovered candle and read its close', () => {
  const { view, chart, canvas, frame } = setup();
  view.setMode('candles');
  view.setBars(at(100, 104));
  send(chart, pointer(1.3)); // the library rounds to candle 1
  frame();
  const hover = readout(canvas);
  assert.equal(hover.shown, true);
  assert.equal(hover.candles, true); // styles.css draws no dot on is-candles
  assert.equal(hover.text, formatPrice(12));
  assert.equal(hover.x, '15px'); // the candle's own x, not the pointer's
  assert.equal(hover.y, '880px');
  assert.equal(hover.mask, hoverMask({ edgeX: 20, paneWidth: 1042, paneHeight: 592 })); // halfway from 15 to 25
});

test('on candles a still pointer never re-picks the candle', () => {
  const { view, chart, canvas, frame } = setup();
  view.setMode('candles');
  view.setBars(at(100, 104));
  send(chart, pointer(2));
  send(chart, pointer(3)); // the same screen spot (10, 10): a re-sent move
  frame();
  assert.equal(readout(canvas).text, formatPrice(13));
  send(chart, reemit(4)); // the bars moved under the still pointer
  frame();
  assert.equal(readout(canvas).text, formatPrice(13));
  send(chart, pointer(3, 11));
  frame();
  assert.equal(readout(canvas).text, formatPrice(14));
});

test('on candles setBars that appends or trims keeps the pinned time and places it again', () => {
  const { view, chart, canvas, frame } = setup();
  view.setMode('candles');
  view.setBars(at(100, 104));
  send(chart, pointer(2)); // time 102
  frame();
  view.setBars(at(101, 105)); // one appended, one trimmed: time 102 is bar 1 now
  frame();
  const hover = readout(canvas);
  assert.equal(hover.shown, true);
  assert.equal(hover.text, formatPrice(13));
  assert.equal(hover.x, '15px');
  view.setBars(at(102, 106));
  frame();
  assert.equal(readout(canvas).x, '5px');
});

test('on candles setBars without the pinned time hides the readout until the next real move', () => {
  const { view, chart, canvas, frame } = setup();
  view.setMode('candles');
  view.setBars(at(100, 104));
  send(chart, pointer(0)); // time 100
  frame();
  assert.equal(readout(canvas).shown, true);
  view.setBars(at(101, 105)); // time 100 trimmed away
  frame();
  assert.equal(readout(canvas).shown, false);
  send(chart, reemit(0));
  frame();
  assert.equal(readout(canvas).shown, false);
  send(chart, pointer(0)); // the same spot again
  frame();
  assert.equal(readout(canvas).shown, false);
  send(chart, pointer(0, 12));
  frame();
  assert.equal(readout(canvas).shown, true);
  assert.equal(readout(canvas).text, formatPrice(12));
});

test('on candles updateLast keeps the pin and updates the tag only for the pinned candle', () => {
  const { view, chart, canvas, frame } = setup();
  view.setMode('candles');
  view.setBars(at(100, 104));
  send(chart, pointer(9)); // clamped to the newest candle, time 104
  frame();
  view.updateLast(bar(104, 1, 1, 1, 20));
  frame();
  assert.equal(readout(canvas).text, formatPrice(20));
  view.updateLast(bar(105, 1, 1, 1, 21)); // a new candle: the pin stays on time 104
  frame();
  assert.equal(readout(canvas).text, formatPrice(20));
  assert.equal(readout(canvas).x, '45px');
  send(chart, pointer(1, 13));
  view.updateLast(bar(105, 1, 1, 1, 22));
  frame();
  assert.equal(readout(canvas).text, formatPrice(12));
});

test('on candles a library re-emit places the pinned readout again', () => {
  const { view, chart, canvas, frame } = setup();
  view.setMode('candles');
  view.setBars(at(100, 104));
  send(chart, pointer(2));
  frame();
  chart.scale = 8; // the chart was resized under the still pointer
  chart.pane = { width: 900, height: 500 };
  send(chart, reemit(2));
  frame();
  assert.equal(readout(canvas).x, '21px');
  assert.equal(readout(canvas).mask, hoverMask({ edgeX: 25, paneWidth: 900, paneHeight: 500 })); // halfway from 21 to 29
});

// ---- High/low marks. WALK: line closes 51, 57, 46, 49 (high bar 1, low bar 2); candle highs
// peak at 58 (bar 1) and lows bottom at 45 (bar 2). In the fake, x = 10 * index + 5 and
// y = 1000 - 10 * price, inside the 1042 × 592 pane.
const WALK = [bar(100, 50, 52, 48, 51), bar(101, 51, 58, 50, 57), bar(102, 57, 57, 45, 46), bar(103, 46, 50, 46, 49)];
const TAG = { width: 60, height: 20 };

function markOf(canvas, kind) {
  const node = canvas.children.find((child) => child.classList.contains(`chart-mark-${kind}`));
  if (node === undefined) return undefined;
  const property = (name) => node.style.getPropertyValue(`--mark-${name}`);
  return {
    node,
    shown: !node.hidden,
    text: node.textContent,
    x: property('x'),
    y: property('y'),
    caret: property('caret'),
    push: property('push'),
    lead: property('lead'),
    below: node.classList.contains('is-below'),
    led: node.classList.contains('is-led'),
  };
}

test('high/low marks are off until asked for, and the chart draws as before', () => {
  const { view, canvas } = setup({ box: TAG });
  view.setMode('line');
  view.setBars(WALK);
  assert.equal(markOf(canvas, 'high'), undefined);
  assert.deepEqual(
    canvas.children.map((child) => child.className),
    ['chart-grid', 'chart-hover-dot', 'chart-hover-tag'],
  );
});

test('on, two tags sit after the library\'s element and under the hover readout, at the line\'s high and low', () => {
  const { view, canvas } = setup({ box: TAG });
  view.setMode('line');
  view.setBars(WALK);
  view.setHighLow(true);
  assert.deepEqual(
    canvas.children.map((child) => child.className.replace(' is-below', '')),
    ['chart-grid', 'chart-mark chart-mark-high', 'chart-mark chart-mark-low', 'chart-hover-dot', 'chart-hover-tag'],
  );
  const high = markOf(canvas, 'high');
  assert.deepEqual({ ...high, node: null }, {
    node: null,
    shown: true,
    text: formatPrice(57),
    x: '0px', // centred on x 15, shifted in to the pane's left edge
    y: `${430 - MARK_GAP - 20}px`, // above the point
    caret: '15px', // still pointing at x 15
    push: '0px', // no settled bead in its way
    lead: `${MARK_GAP}px`,
    below: false,
    led: false,
  });
  const low = markOf(canvas, 'low');
  assert.equal(low.text, formatPrice(46));
  assert.equal(low.y, `${540 + MARK_GAP}px`); // below the point
  assert.equal(low.caret, '25px');
  assert.equal(low.below, true);
});

test('candles mark the highest high and the lowest low', () => {
  const { view, canvas } = setup({ box: TAG });
  view.setHighLow(true);
  view.setMode('candles');
  view.setBars(WALK);
  assert.equal(markOf(canvas, 'high').text, formatPrice(58));
  assert.equal(markOf(canvas, 'high').y, `${420 - MARK_GAP - 20}px`);
  assert.equal(markOf(canvas, 'low').text, formatPrice(45));
  view.setMode('line'); // a mode swap places them again, from the closes
  assert.equal(markOf(canvas, 'high').text, formatPrice(57));
});

test('a tag near the right edge shifts left of the price axis; one with no room above goes below', () => {
  const { view, chart, canvas } = setup({ box: TAG });
  chart.scale = 300; // the low (bar 2) is at x 605
  chart.pane = { width: 620, height: 592 };
  view.setHighLow(true);
  view.setMode('candles');
  view.setBars([bar(100, 50, 99.5, 48, 51), ...WALK.slice(1)]); // a high at y 5
  const low = markOf(canvas, 'low');
  assert.equal(low.x, '560px');
  assert.equal(low.caret, '45px');
  const high = markOf(canvas, 'high');
  assert.equal(high.below, true);
  assert.equal(high.y, `${5 + MARK_GAP}px`);
  assert.ok(Number.parseFloat(high.caret) <= 60 - CARET_INSET);
});

test('a newest bar that makes a new high moves the mark there', () => {
  const { view, canvas } = setup({ box: TAG });
  view.setHighLow(true);
  view.setMode('line');
  view.setBars(WALK);
  view.updateLast(bar(103, 46, 59, 46, 59));
  assert.equal(markOf(canvas, 'high').text, formatPrice(59));
  assert.equal(markOf(canvas, 'high').x, '5px'); // centred on bar 3 at x 35
  view.updateLast(bar(104, 59, 59, 45.5, 45.5)); // a new bar, the new low
  assert.equal(markOf(canvas, 'low').text, formatPrice(45.5));
  assert.equal(markOf(canvas, 'low').x, '15px'); // centred on bar 4 at x 45
});

test('the marks follow a change of the chart\'s size', () => {
  const { view, chart, canvas } = setup({ box: TAG });
  view.setHighLow(true);
  view.setMode('line');
  view.setBars(WALK);
  chart.scale = 100; // the high, bar 1, is at x 105 now
  for (const handler of chart.sizeHandlers) handler();
  assert.equal(markOf(canvas, 'high').x, '75px');
});

test('no marks for under 2 bars, a flat line, or coordinates the library cannot give', () => {
  const { view, chart, canvas } = setup({ box: TAG });
  view.setHighLow(true);
  view.setMode('line');
  view.setBars(WALK.slice(0, 1));
  assert.equal(markOf(canvas, 'high').shown, false);
  assert.equal(markOf(canvas, 'low').shown, false);
  view.setBars([bar(100, 1, 9, 1, 50), bar(101, 1, 9, 1, 50)]);
  assert.equal(markOf(canvas, 'high').shown, false);
  view.setBars(WALK);
  assert.equal(markOf(canvas, 'high').shown, true);
  chart.noCoordinates = true;
  view.setBars(WALK);
  assert.equal(markOf(canvas, 'high').shown, false);
  assert.doesNotMatch(markOf(canvas, 'high').y, /NaN|null|undefined/);
});

test('turned off the marks hide and stay put; turned on again they are placed at once', () => {
  const { view, canvas } = setup({ box: TAG });
  view.setMode('line');
  view.setBars(WALK);
  view.setHighLow(true);
  view.setHighLow(false);
  assert.equal(markOf(canvas, 'high').shown, false);
  assert.equal(markOf(canvas, 'low').shown, false);
  view.updateLast(bar(103, 46, 70, 46, 70));
  assert.equal(markOf(canvas, 'high').text, formatPrice(57)); // not placed while off
  view.setHighLow(true);
  assert.equal(markOf(canvas, 'high').shown, true);
  assert.equal(markOf(canvas, 'high').text, formatPrice(70));
});

test('a tag is measured only when its text changes', () => {
  const { view, canvas } = setup({ box: TAG });
  view.setHighLow(true);
  view.setMode('line');
  view.setBars(WALK);
  const { node } = markOf(canvas, 'high');
  const flushes = node.flushes;
  assert.ok(flushes > 0);
  view.setBars(WALK);
  view.updateLast(bar(103, 46, 50, 46, 49));
  assert.equal(node.flushes, flushes);
  view.updateLast(bar(103, 46, 60, 46, 60));
  assert.ok(node.flushes > flushes);
});

test('hovering leaves the marks as they are', () => {
  const { view, chart, canvas, frame } = setup({ box: TAG });
  view.setHighLow(true);
  view.setMode('line');
  view.setBars(WALK);
  const before = { ...markOf(canvas, 'high'), node: null };
  send(chart, pointer(2));
  frame();
  assert.equal(readout(canvas).shown, true);
  assert.deepEqual({ ...markOf(canvas, 'high'), node: null }, before);
});

test('after destroy setHighLow does nothing', () => {
  const { view, canvas } = setup({ box: TAG });
  view.destroy();
  view.setHighLow(true);
  assert.equal(markOf(canvas, 'high'), undefined);
});

// ---- Averages: two thin lines on the shown chart only, never in the price range.
const liveSeries = (chart) => chart.series.filter((series) => !chart.removed.includes(series));
const points = (times, value) => times.map((time, index) => ({ time, value: value + index }));
const LINES = { fast: points([100, 101, 102, 103], 50), slow: points([100, 101, 102, 103], 52) };

test('averages are two 1 px lines, amber and violet, with no label, no price line and no say in the range', () => {
  const { lib, view, chart } = setup();
  view.setMode('line');
  view.setBars(WALK);
  view.setAverageLines(LINES);
  const [main, fast, slow] = liveSeries(chart);
  assert.equal(main.options.lineWidth, 2);
  assert.equal(fast.options.color, '#FBBF24');
  assert.equal(slow.options.color, '#A78BFA');
  for (const line of [fast, slow]) {
    assert.equal(line.type, 'Line');
    assert.equal(line.options.lineWidth, 1);
    assert.equal(line.options.priceLineVisible, false);
    assert.equal(line.options.lastValueVisible, false);
    assert.equal(line.options.crosshairMarkerVisible, false);
    assert.equal(line.options.autoscaleInfoProvider(), null); // the grid chart's range stays the same
  }
  assert.deepEqual(fast.data, LINES.fast);
  assert.deepEqual(slow.data, LINES.slow);
  assert.equal(liveSeries(gridOf(lib)).length, 2); // the grid chart never gets them: its times and bars only
});

test('null takes the averages away; they come back when sent again', () => {
  const { view, chart } = setup();
  view.setMode('line');
  view.setBars(WALK);
  view.setAverageLines(LINES);
  const [, fast, slow] = liveSeries(chart);
  view.setAverageLines(null);
  assert.deepEqual(chart.removed, [fast, slow]);
  assert.equal(liveSeries(chart).length, 1);
  view.setAverageLines(null); // already gone: nothing
  assert.equal(chart.removed.length, 2);
  view.setAverageLines(LINES);
  assert.equal(liveSeries(chart).length, 3);
});

test('a mode swap keeps the averages', () => {
  const { view, chart } = setup();
  view.setMode('line');
  view.setBars(WALK);
  view.setAverageLines(LINES);
  const [line, fast, slow] = liveSeries(chart);
  view.setMode('candles');
  assert.deepEqual(chart.removed, [line]);
  assert.deepEqual(liveSeries(chart).slice(0, 2), [fast, slow]);
  assert.deepEqual(fast.data, LINES.fast);
});

// The averages paint under the price line or the candles: the library paints a pane's series in
// their order, and a series added later goes on top.
test('averages switched on after the bars paint under the main series', () => {
  const { view, chart } = setup();
  view.setMode('line');
  view.setBars(WALK);
  view.setAverageLines(LINES);
  const [main, fast, slow] = liveSeries(chart);
  assert.deepEqual(chart.order, [fast, slow, main]);
  // Later sends of the points change nothing about the order.
  const calls = chart.orderCalls.length;
  view.setAverageLines(LINES);
  assert.equal(chart.orderCalls.length, calls);
  assert.deepEqual(chart.order, [fast, slow, main]);
});

test('a mode swap while the averages are on keeps them under the new main series', () => {
  const { view, chart } = setup();
  view.setMode('line');
  view.setBars(WALK);
  view.setAverageLines(LINES);
  const [, fast, slow] = liveSeries(chart);
  view.setMode('candles');
  const candles = liveSeries(chart).at(-1);
  assert.equal(candles.type, 'Candlestick');
  assert.deepEqual(chart.order, [fast, slow, candles]);
  view.setMode('line');
  assert.deepEqual(chart.order, [fast, slow, liveSeries(chart).at(-1)]);
});

test('averages sent before any mode still end up under the main series once it comes', () => {
  const { view, chart } = setup();
  view.setAverageLines(LINES);
  view.setMode('line');
  const [fast, slow, main] = liveSeries(chart);
  assert.equal(main.options.lineWidth, 2);
  assert.deepEqual(chart.order, [fast, slow, main]);
});

test('with the averages off the order is never touched', () => {
  const { view, chart } = setup();
  view.setMode('line');
  view.setBars(WALK);
  view.setMode('candles');
  assert.deepEqual(chart.orderCalls, []);
});

test('average points at times the chart does not draw are left out, so the time scale stays the bars\'', () => {
  const { lib, view, chart } = setup();
  view.setMode('line');
  view.setBars(WALK);
  view.setAverageLines({ fast: points([99, 100, 103, 104], 1), slow: [] });
  const [, fast] = liveSeries(chart);
  assert.deepEqual(fast.data.map((point) => point.time), [100, 103]);
  // New bars: the averages lose their stale points before the bars are drawn, never after.
  lib.events.length = 0;
  view.setBars([bar(102, 1, 1, 1, 1), bar(103, 1, 1, 1, 1), bar(104, 1, 1, 1, 1)]);
  assert.deepEqual(fast.data.map((point) => point.time), [103]);
  const order = lib.events.map(([, series]) => series);
  assert.ok(order.indexOf(fast) < order.indexOf(liveSeries(chart)[0]));
});

test('updateAverageLines moves only the newest points, for the newest bar', () => {
  const { view, chart } = setup();
  view.setMode('line');
  assert.doesNotThrow(() => view.updateAverageLines({ fast: { time: 103, value: 1 }, slow: null })); // none yet
  view.setBars(WALK);
  view.setAverageLines(LINES);
  const [, fast, slow] = liveSeries(chart);
  view.updateAverageLines({ fast: { time: 103, value: 60 }, slow: { time: 103, value: 61 } });
  view.updateAverageLines({ fast: { time: 102, value: 1 }, slow: null }); // not the newest bar
  view.updateAverageLines({ fast: null, slow: { time: 103, value: 62 } });
  assert.deepEqual(fast.updates, [{ time: 103, value: 60 }]);
  assert.deepEqual(slow.updates, [
    { time: 103, value: 61 },
    { time: 103, value: 62 },
  ]);
  view.updateLast(bar(104, 1, 1, 1, 1)); // a new bar: its points may follow
  view.updateAverageLines({ fast: { time: 104, value: 63 }, slow: null });
  assert.deepEqual(fast.updates.at(-1), { time: 104, value: 63 });
});

test('after destroy the averages calls do nothing', () => {
  const { view, chart } = setup();
  view.setMode('line');
  view.destroy();
  view.setAverageLines(LINES);
  view.updateAverageLines({ fast: { time: 103, value: 1 }, slow: null });
  assert.equal(chart.series.length, 1);
});

// ---- Whale pops. Times in ms; WALK's bars start at 100 s, 101 s, 102 s and 103 s.
const MIN = 100000;
const pop = (key, more = {}) => ({ key, coin: 'BTC-USD', side: 'buy', usd: MIN, price: 50, time: 101500, ...more });
const px = (value) => `${Math.round(value * 10) / 10}px`;

function popOf(canvas, key) {
  // The fake's remove() only marks a node; a removed pop is gone from the page.
  const node = canvas.children.find((child) => child.dataset.key === key && !child.removed);
  if (node === undefined) return undefined;
  const [circle, label] = node.children;
  const property = (name) => node.style.getPropertyValue(`--pop-${name}`);
  return {
    node,
    circle,
    side: node.dataset.side,
    label: label.textContent,
    x: property('x'),
    y: property('y'),
    size: property('size'),
    state: ['is-new', 'is-settled', 'is-off', 'is-label-left'].filter((name) => node.classList.contains(name)),
  };
}

function popSetup(options = {}) {
  const context = setup({ box: TAG, ...options });
  context.view.setMode('line');
  context.view.setBars(WALK);
  context.clock.advance(102000); // half a second after the pop below
  return context;
}

test('a pop is a circle at its bar and price, sized by its dollars, with the amount beside it', () => {
  const { view, canvas } = popSetup();
  view.setPops([pop('a')], MIN);
  const shown = popOf(canvas, 'a');
  assert.equal(shown.node.className.split(' ')[0], 'chart-pop');
  assert.equal(shown.circle.className, 'chart-pop-circle');
  assert.equal(shown.side, 'buy');
  assert.equal(shown.label, formatUsdShort(MIN));
  assert.equal(shown.x, '15px'); // bar 1 holds 101.5 s
  assert.equal(shown.y, '500px'); // price 50
  assert.equal(shown.size, '18px');
  assert.deepEqual(shown.state, ['is-new']);
  // After the library's element, under the hover readout.
  assert.deepEqual(canvas.children.slice(-2).map((child) => child.className), ['chart-hover-dot', 'chart-hover-tag']);
});

test('one element per pop, kept across calls so its animation never restarts', () => {
  const { view, canvas } = popSetup();
  view.setPops([pop('a')], MIN);
  const first = popOf(canvas, 'a').node;
  view.setPops([pop('a', { usd: 400000 }), pop('b', { side: 'sell', time: 102100 })], MIN);
  const grown = popOf(canvas, 'a');
  assert.equal(grown.node, first);
  assert.equal(grown.label, formatUsdShort(400000));
  assert.equal(grown.size, px(popDiameter(400000, MIN)));
  assert.equal(popOf(canvas, 'b').side, 'sell');
  assert.equal(popOf(canvas, 'b').x, '25px');
  view.setPops([pop('b', { side: 'sell', time: 102100 })], MIN);
  assert.equal(first.removed, true);
  assert.equal(popOf(canvas, 'a'), undefined);
  view.setPops([], MIN);
  assert.equal(canvas.children.filter((child) => child.classList.contains('chart-pop') && !child.removed).length, 0);
});

test('8 s after the pop\'s own time it settles; a pop already older than that starts settled', () => {
  const { view, canvas, clock } = popSetup();
  view.setPops([pop('a')], MIN);
  assert.equal(POP_SETTLE_MS, 8000);
  clock.advance(7499); // 101.5 s + 8 s = 109.5 s
  assert.deepEqual(popOf(canvas, 'a').state, ['is-new']);
  clock.advance(1);
  assert.ok(popOf(canvas, 'a').state.includes('is-settled'));
  view.setPops([pop('a'), pop('old', { time: 100000 })], MIN);
  assert.deepEqual(popOf(canvas, 'old').state, ['is-settled']); // no pop-in for an old one
});

test('a pop before the first drawn bar, or priced outside the pane, is not shown until it fits again', () => {
  const { view, canvas } = popSetup();
  // Its own candle (101 s) is far above the pane, so the pop is too, even held inside that candle.
  view.setBars([WALK[0], bar(101, 200, 210, 200, 205), ...WALK.slice(2)]);
  view.setPops([pop('early', { time: 99500 }), pop('high', { price: 205 })], MIN);
  assert.ok(popOf(canvas, 'early').state.includes('is-off'));
  assert.ok(popOf(canvas, 'high').state.includes('is-off'));
  const node = popOf(canvas, 'early').node;
  view.setBars([bar(99, 50, 50, 50, 50), ...WALK]); // zoomed out: its bar is in view again
  assert.equal(popOf(canvas, 'early').node, node);
  assert.equal(popOf(canvas, 'early').state.includes('is-off'), false);
  assert.equal(popOf(canvas, 'early').x, '5px');
});

test('the amount flips left of the circle near the right edge', () => {
  const { view, chart, canvas } = popSetup();
  view.setPops([pop('a')], MIN);
  assert.equal(popOf(canvas, 'a').state.includes('is-label-left'), false);
  chart.pane = { width: 80, height: 592 }; // 15 + 9 + gap + 60 runs past 80
  for (const handler of chart.sizeHandlers) handler();
  assert.ok(popOf(canvas, 'a').state.includes('is-label-left'));
});

test('pops follow size, mode, new bars and a new minimum', () => {
  const { view, chart, canvas } = popSetup();
  view.setPops([pop('a')], MIN);
  chart.scale = 20;
  for (const handler of chart.sizeHandlers) handler();
  assert.equal(popOf(canvas, 'a').x, '25px');
  chart.scale = 30;
  view.setMode('candles');
  assert.equal(popOf(canvas, 'a').x, '35px');
  chart.scale = 40;
  view.updateLast(bar(103, 46, 50, 46, 49));
  assert.equal(popOf(canvas, 'a').x, '45px');
  view.setPops([pop('a')], 25000);
  assert.equal(popOf(canvas, 'a').size, px(popDiameter(MIN, 25000)));
});

// Two pops in one bar would draw their amounts on top of each other: only the newest keeps it.
const labelHidden = (canvas, key) => popOf(canvas, key).node.classList.contains('is-label-hidden');

test('pops in one bar: only the newest shows its amount; pops in other bars keep theirs', () => {
  const { view, canvas } = popSetup();
  view.setPops([pop('a'), pop('b', { time: 101800 }), pop('c', { time: 102200 })], MIN);
  assert.equal(labelHidden(canvas, 'a'), true); // bar 1, older than b
  assert.equal(labelHidden(canvas, 'b'), false); // bar 1, the newest there
  assert.equal(labelHidden(canvas, 'c'), false); // bar 2, alone
  assert.equal(popOf(canvas, 'a').label, formatUsdShort(MIN)); // the text stays, only hidden
  // The newer one gone: the older one shows its amount again.
  view.setPops([pop('a'), pop('c', { time: 102200 })], MIN);
  assert.equal(labelHidden(canvas, 'a'), false);
});

test('a settled pop does not hide a newer neighbour, nor is hidden by one', () => {
  const { view, canvas, clock } = popSetup();
  view.setPops([pop('old', { time: 101000 })], MIN);
  clock.advance(7000); // 'old' settles at 109 s
  assert.ok(popOf(canvas, 'old').node.classList.contains('is-settled'));
  view.setPops([pop('old', { time: 101000 }), pop('new', { time: 101900 })], MIN);
  assert.equal(labelHidden(canvas, 'new'), false);
  assert.equal(labelHidden(canvas, 'old'), false); // already faded by is-settled
});

test('the bar a pop lands in follows new bars: zoomed out, two bars become one', () => {
  const { view, canvas } = popSetup();
  view.setPops([pop('a'), pop('b', { time: 102200 })], MIN);
  assert.equal(labelHidden(canvas, 'a'), false);
  // One bar from 100 s on (a wider size): both pops are in it now.
  view.setBars([bar(100, 50, 58, 45, 49)]);
  assert.equal(labelHidden(canvas, 'a'), true);
  assert.equal(labelHidden(canvas, 'b'), false);
});

test('destroy stops the settle timers, and later pops do nothing', () => {
  const { view, canvas, clock } = popSetup();
  view.setPops([pop('a')], MIN);
  assert.equal(clock.pending(), 1);
  view.destroy();
  assert.equal(clock.pending(), 0);
  view.setPops([pop('b')], MIN);
  assert.equal(popOf(canvas, 'b'), undefined);
});

test('a settled bubble keeps a little of its size: the dot size is written beside the fresh one', () => {
  const { view, canvas } = popSetup();
  view.setPops([pop('a', { usd: 1000000 }), pop('b', { time: 102200 })], MIN);
  const dot = (key) => popOf(canvas, key).node.style.getPropertyValue('--pop-dot');
  assert.equal(dot('a'), px(settledDiameter(1000000, MIN))); // 14 px
  assert.equal(dot('b'), px(settledDiameter(MIN, MIN))); // 8 px
});

// ---- Hover over a bubble: the bubble lifts (is-hovered) and one card says what the order was.
// Pop 'a' sits at x 15, y 500 (bar 1, price 50) with an 18 px circle; the fake lays every element
// out at TAG's 60 x 20, the card too.
const facts = (more = {}) => ({
  amount: 2,
  fills: 3,
  average: 50,
  low: 49.5,
  high: 50.25,
  firstTime: 101400,
  ...more,
});
const fullPop = (key, more = {}) => pop(key, { ...facts(), ...more });
const over = (x, y) => ({ point: { x, y }, logical: Math.round((x - 5) / 10), sourceEvent: { screenX: x, screenY: y } });

function cardOf(canvas) {
  const node = canvas.children.find((child) => child.classList.contains('chart-pop-card') && !child.removed);
  if (node === undefined) return undefined;
  const texts = {};
  const walk = (element) => {
    for (const name of [
      'chart-pop-card-side',
      'chart-pop-card-usd',
      'chart-pop-card-amount',
      'chart-pop-card-price-label',
      'chart-pop-card-price',
      'chart-pop-card-swept',
      'chart-pop-card-time',
      'chart-pop-card-note',
    ]) {
      if (element.classList.contains(name)) texts[name.replace('chart-pop-card-', '')] = element.textContent;
    }
    for (const child of element.children ?? []) walk(child);
  };
  walk(node);
  const sweptRow = (function find(element) {
    if (element.classList.contains('chart-pop-card-swept-row')) return element;
    for (const child of element.children ?? []) {
      const found = find(child);
      if (found !== null) return found;
    }
    return null;
  })(node);
  return {
    node,
    shown: node.classList.contains('is-shown'),
    side: node.dataset.side,
    x: node.style.getPropertyValue('--card-x'),
    y: node.style.getPropertyValue('--card-y'),
    texts,
    sweptHidden: sweptRow === null ? null : sweptRow.hidden,
  };
}
const hovered = (canvas) =>
  canvas.children.filter((child) => child.classList.contains('chart-pop') && child.classList.contains('is-hovered') && !child.removed).map((child) => child.dataset.key);

test('no card until a bubble is first hovered: a chart with pops and no hover adds nothing else', () => {
  const { view, canvas, chart, frame } = popSetup();
  view.setPops([fullPop('a')], MIN);
  assert.equal(cardOf(canvas), undefined);
  send(chart, over(400, 100)); // the pointer on bare chart
  frame();
  assert.equal(cardOf(canvas), undefined);
  assert.deepEqual(hovered(canvas), []);
});

test('the pointer on a bubble lifts it and shows the card beside it, with the order\'s facts', () => {
  const { view, canvas, chart, frame, clock } = popSetup({ callbacks: { symbol: 'SOL' } });
  view.setPops([fullPop('a')], MIN);
  send(chart, over(18, 503));
  frame();
  assert.deepEqual(hovered(canvas), ['a']);
  const card = cardOf(canvas);
  assert.equal(card.shown, true);
  assert.equal(card.side, 'buy');
  const text = popCard(fullPop('a'), { symbol: 'SOL', now: clock.now() });
  assert.deepEqual(card.texts, {
    side: text.sideText,
    usd: text.usd,
    amount: text.amount,
    'price-label': text.priceLabel,
    price: text.price,
    swept: text.swept,
    time: text.time,
    note: text.note,
  });
  assert.equal(card.texts.amount, '2.0 SOL'); // priced near $50: one decimal
  assert.equal(card.sweptHidden, false);
  const at = placePopCard({ x: 15, y: 500, radius: (18 / 2) * POP_LIFT, width: 60, height: 20, paneWidth: 1042, paneHeight: 592 });
  assert.equal(card.x, px(at.left));
  assert.equal(card.y, px(at.top));
  // Hidden from screen readers, like the bubbles; after the pops, under the hover readout.
  assert.equal(card.node.getAttribute('aria-hidden'), 'true');
  assert.equal(popOf(canvas, 'a').node.getAttribute('aria-hidden'), 'true');
  assert.deepEqual(canvas.children.slice(-2).map((child) => child.className), ['chart-hover-dot', 'chart-hover-tag']);
  // The chart's own hover readout carries on under it.
  assert.equal(canvas.classList.contains('is-hovering'), true);
});

test('one fill: no swept row', () => {
  const { view, canvas, chart, frame } = popSetup();
  view.setPops([fullPop('a', { fills: 1, low: 50, high: 50 })], MIN);
  send(chart, over(15, 500));
  frame();
  assert.equal(cardOf(canvas).sweptHidden, true);
  assert.equal(cardOf(canvas).texts['price-label'], 'Price');
});

test('moving off the bubble, or out of the pane, ends the hover', () => {
  const { view, canvas, chart, frame } = popSetup();
  view.setPops([fullPop('a')], MIN);
  send(chart, over(15, 500));
  frame();
  send(chart, over(15, 530)); // 30 px below the centre
  frame();
  assert.deepEqual(hovered(canvas), []);
  assert.equal(cardOf(canvas).shown, false);
  send(chart, over(15, 500));
  frame();
  assert.equal(cardOf(canvas).shown, true);
  send(chart, LEAVE); // at once, no frame needed
  assert.deepEqual(hovered(canvas), []);
  assert.equal(cardOf(canvas).shown, false);
});

test('a small settled bubble is hit within 14 px; the nearest of two wins', () => {
  const { view, canvas, chart, frame, clock } = popSetup();
  view.setPops([fullPop('a'), fullPop('b', { time: 102200, price: 51 })], MIN);
  clock.advance(9000); // both settled: 8 px beads
  send(chart, over(15 - 13, 500)); // 13 px left of a's 8 px bead
  frame();
  assert.deepEqual(hovered(canvas), ['a']);
  // b sits at x 25, y 490: from (21, 494) a is 8.5 px away, b 5.7 px.
  send(chart, over(21, 494));
  frame();
  assert.deepEqual(hovered(canvas), ['b']);
  assert.equal(cardOf(canvas).texts.price, popCard(fullPop('b', { price: 51 }), {}).price);
});

test('moving from one bubble to another swaps the card\'s content at the new place, one card', () => {
  const { view, canvas, chart, frame } = popSetup();
  view.setPops([fullPop('a'), fullPop('b', { time: 103100, price: 45, side: 'sell' })], MIN);
  send(chart, over(15, 500));
  frame();
  const first = cardOf(canvas).node;
  send(chart, over(35, 550));
  frame();
  assert.deepEqual(hovered(canvas), ['b']);
  const card = cardOf(canvas);
  assert.equal(card.node, first);
  assert.equal(card.shown, true);
  assert.equal(card.side, 'sell');
  assert.equal(card.texts.side, 'Sell');
  assert.equal(canvas.children.filter((child) => child.classList.contains('chart-pop-card')).length, 1);
});

test('a live order growing under the pointer updates the card in place; a pop that goes ends the hover', () => {
  const { view, canvas, chart, frame } = popSetup();
  view.setPops([fullPop('a')], MIN);
  send(chart, over(15, 500));
  frame();
  view.setPops([fullPop('a', { usd: 250000, amount: 5, fills: 7 })], MIN);
  const card = cardOf(canvas);
  assert.equal(card.shown, true);
  assert.equal(card.texts.usd, '$250,000');
  assert.match(card.texts.swept, /^7 fills/);
  view.setPops([], MIN);
  assert.equal(cardOf(canvas).shown, false);
});

test('a still pointer: a bubble that moves away under it lets go, one that moves under it takes it', () => {
  const { view, canvas, chart, frame } = popSetup();
  view.setPops([fullPop('a')], MIN);
  send(chart, over(15, 500));
  frame();
  chart.scale = 30; // the bars spread: the bubble moves to x 35
  for (const handler of chart.sizeHandlers) handler();
  assert.deepEqual(hovered(canvas), []);
  chart.scale = 10;
  for (const handler of chart.sizeHandlers) handler();
  assert.deepEqual(hovered(canvas), ['a']);
});

test('the card stays inside the plot: left of a bubble near the right edge', () => {
  const { view, canvas, chart, frame } = popSetup();
  view.setPops([fullPop('a')], MIN);
  chart.pane = { width: 90, height: 592 };
  for (const handler of chart.sizeHandlers) handler();
  send(chart, over(15, 500));
  frame();
  // Right: 15 + 10.08 + 12 + 60 runs past 84; left: 15 - 10.08 - 12 - 60 is past 6. The right is roomier.
  const at = placePopCard({ x: 15, y: 500, radius: 9 * POP_LIFT, width: 60, height: 20, paneWidth: 90, paneHeight: 592 });
  assert.equal(cardOf(canvas).x, px(at.left));
});

// The chart's hover tag covers the price axis column (78 px in the fake) and overhangs the plot by
// whatever it is wider (60 px in the fake: no overhang). A hovered bubble that reaches it hides the
// tag while it is hovered; the dot and the dim stay. Pop 'a' at price 57 sits on bar 1's close, the
// line's y under the pointer at x 15.
test("a hovered bubble that meets the chart's hover price tag hides that tag; elsewhere the tag stays", () => {
  const { view, canvas, chart, frame } = popSetup();
  view.setPops([fullPop('a', { price: 57 })], MIN);
  send(chart, over(15, 430));
  frame();
  assert.deepEqual(hovered(canvas), ['a']);
  assert.equal(canvas.classList.contains('is-hovering'), true);
  assert.equal(canvas.classList.contains('is-tag-covered'), false); // the tag starts at x 1042
  chart.pane = { width: 26, height: 592 }; // the tag starts at x 26: 15 + 9 × 1.12 + 3 reaches it
  for (const handler of chart.sizeHandlers) handler();
  frame();
  assert.equal(canvas.classList.contains('is-tag-covered'), true);
  send(chart, over(15, 470)); // off the bubble: the tag comes back
  frame();
  assert.equal(canvas.classList.contains('is-tag-covered'), false);
});

test('destroy with a hovered bubble takes the card with the canvas', () => {
  const { view, canvas, chart, frame } = popSetup();
  view.setPops([fullPop('a')], MIN);
  send(chart, over(15, 500));
  frame();
  view.destroy();
  assert.equal(canvas.removed, true);
  send(chart, over(15, 500)); // unsubscribed: nothing happens
});

// ---- The high/low tags and the settled beads (slice 10b). On WALK's line the low is bar 2 (x 25,
// close 46, y 540) and the high bar 1 (x 15, close 57, y 430). A pop of ten times the minimum
// settles to a 14 px bead (radius 7). --mark-y is the tag's place with no bead in its way,
// --mark-push how far it stepped out past the beads (styles.css eases that step), --mark-lead the
// gap it had before the step (the hairline spans it plus the step).
const BIG = 10 * MIN;
const onLow = (key, more = {}) => pop(key, { side: 'sell', usd: BIG, price: 46, time: 102500, ...more });
const onHigh = (key, more = {}) => pop(key, { side: 'buy', usd: BIG, price: 57, time: 101500, ...more });

function marksSetup() {
  const context = popSetup();
  context.view.setHighLow(true);
  return context;
}

test('a fresh bubble on the low leaves its tag in place; once it settles the tag steps down past the bead', () => {
  const { view, canvas, clock } = marksSetup();
  view.setPops([onLow('s')], MIN);
  assert.ok(popOf(canvas, 's').state.includes('is-new'));
  const fresh = markOf(canvas, 'low');
  assert.equal(fresh.y, `${540 + MARK_GAP}px`);
  assert.equal(fresh.push, '0px'); // a fresh bubble never pushes: the tag shows over it
  clock.advance(8500); // 102.5 s + 8 s
  assert.ok(popOf(canvas, 's').state.includes('is-settled'));
  const settled = markOf(canvas, 'low');
  assert.equal(settled.y, `${540 + MARK_GAP}px`); // its place with nothing in the way stays
  assert.equal(settled.push, `${540 + 7 + BEAD_CLEARANCE - (540 + MARK_GAP)}px`); // just past the bead
  assert.equal(settled.lead, `${MARK_GAP}px`);
  assert.equal(settled.caret, markOf(canvas, 'low').caret); // still at the bar
  assert.equal(settled.below, true);
  assert.equal(settled.led, false); // 10 px from its point: no hairline yet
});

test("a settled buy on the high steps the high's tag up past it", () => {
  const { view, canvas, clock } = marksSetup();
  view.setPops([onHigh('b')], MIN);
  clock.advance(8000); // 101.5 s + 8 s
  const high = markOf(canvas, 'high');
  assert.equal(high.y, `${430 - MARK_GAP - 20}px`);
  assert.equal(high.push, `${430 - MARK_GAP - 20 - (430 - 7 - BEAD_CLEARANCE - 20)}px`);
  assert.equal(high.below, false);
  assert.equal(markOf(canvas, 'low').push, '0px'); // the other tag is not touched
});

test("settled beads stacked under the low's tag: it steps past both, and past 10 px a hairline joins it to its point", () => {
  const { view, canvas, clock } = marksSetup();
  // The second bead lies 10 px under the first, at its bar's own low (45, y 550: a bead is held
  // inside its bar, so one asked for lower sits there), in the way once the tag has stepped once.
  view.setPops([onLow('s1'), onLow('s2', { time: 102600, price: 44.8 })], MIN);
  clock.advance(8600); // both settled
  const low = markOf(canvas, 'low');
  const top = 550 + 7 + BEAD_CLEARANCE;
  assert.equal(low.push, `${top - (540 + MARK_GAP)}px`);
  assert.equal(low.lead, `${MARK_GAP}px`);
  assert.equal(low.led, true);
});

test('the step goes when the bead goes, or when its bar leaves the view', () => {
  const { view, canvas, clock } = marksSetup();
  view.setPops([onLow('s')], MIN);
  clock.advance(8500);
  assert.notEqual(markOf(canvas, 'low').push, '0px');
  view.setPops([], MIN);
  assert.equal(markOf(canvas, 'low').push, '0px');
  assert.equal(markOf(canvas, 'low').led, false);
  view.setPops([onLow('s')], MIN); // already settled now
  assert.notEqual(markOf(canvas, 'low').push, '0px');
  // Bars from 103 s on: the bead's bar (102 s) has left the view; the low is now bar 1 (y 550).
  view.setBars([bar(103, 46, 50, 46, 49), bar(104, 49, 50, 44, 45)]);
  assert.ok(popOf(canvas, 's').state.includes('is-off'));
  assert.equal(markOf(canvas, 'low').y, `${550 + MARK_GAP}px`);
  assert.equal(markOf(canvas, 'low').push, '0px');
});

test('a chart that did not change writes nothing new to the tags, beads or not', () => {
  const { view, canvas, clock } = marksSetup();
  view.setPops([onLow('s')], MIN);
  clock.advance(8500);
  const { node } = markOf(canvas, 'low');
  const writes = node.writes.length;
  view.updateLast(WALK[3]); // the same newest bar again
  view.setPops([onLow('s')], MIN);
  assert.equal(node.writes.length, writes);
});

// ---- Alerts: a dashed line and a tag per level, DOM over the chart. In the fake, y = 1000 - 10 *
// price, so price 50 is at y 500 in the 1042 x 592 pane; tags are 60 x 20.
const alert = (id, price) => ({ id, coin: 'SOL-USD', price });

function alertOf(canvas, id) {
  const node = canvas.children.find((child) => child.dataset.id === id && !child.removed);
  if (node === undefined) return undefined;
  const [line, tag] = node.children;
  const [bell, price, arrow, button] = tag.children;
  const property = (name) => node.style.getPropertyValue(`--alert-${name}`);
  return {
    node,
    line,
    tag,
    bell,
    button,
    text: price.textContent,
    arrow: arrow.textContent,
    pin: node.dataset.pin ?? null,
    off: node.classList.contains('is-off'),
    y: property('y'),
    width: property('w'),
    x: property('x'),
    top: property('top'),
  };
}

function alertSetup(callbacks = {}) {
  const context = setup({ box: TAG, callbacks });
  context.view.setMode('line');
  context.view.setBars(WALK);
  return context;
}

test('with no alerts the chart draws as before, and adds nothing', () => {
  const { view, chart, canvas } = alertSetup();
  view.setAlerts([]);
  assert.deepEqual(
    canvas.children.map((child) => child.className),
    ['chart-grid', 'chart-hover-dot', 'chart-hover-tag'],
  );
  assert.equal(chart.dblHandlers.size, 0); // no callbacks given: no double-click either
  assert.equal(liveSeries(chart).length, 1);
});

test('an alert is a dashed line across the plot at its level and a tag at the right end, under the hover readout', () => {
  const { view, chart, lib, canvas } = alertSetup();
  view.setAlerts([alert('a', 50)]);
  const shown = alertOf(canvas, 'a');
  assert.equal(shown.node.className, 'chart-alert');
  assert.equal(shown.line.className, 'chart-alert-line');
  assert.equal(shown.tag.className, 'chart-alert-tag');
  assert.equal(shown.bell.className, 'chart-alert-bell');
  assert.equal(shown.bell.getAttribute('aria-hidden'), 'true');
  assert.equal(shown.text, formatPrice(50));
  assert.equal(shown.arrow, '');
  assert.equal(shown.pin, null);
  assert.equal(shown.off, false);
  assert.equal(shown.y, '500px');
  assert.equal(shown.width, '1042px'); // the plot only, never over the price axis
  assert.equal(shown.x, `${1042 - 60 - ALERT_EDGE_PX}px`);
  assert.equal(shown.top, '490px'); // centred on the line
  assert.equal(shown.button.tag, 'button');
  assert.equal(shown.button.type, 'button');
  assert.equal(shown.button.className, 'chart-alert-remove');
  assert.equal(shown.button.textContent, '×');
  assert.equal(shown.button.getAttribute('aria-label'), 'Remove the alert at $50.00');
  assert.deepEqual(canvas.children.slice(-2).map((child) => child.className), ['chart-hover-dot', 'chart-hover-tag']);
  // DOM only: no series and no price line, so neither chart's price range can move.
  assert.equal(liveSeries(chart).length, 1);
  assert.equal(liveSeries(gridOf(lib)).length, 2); // its times and its bars
});

test('a level above or below the view pins its tag to that edge with an arrow, and draws no line', () => {
  const { view, canvas } = alertSetup();
  view.setAlerts([alert('up', 200), alert('down', 10)]);
  const above = alertOf(canvas, 'up');
  assert.equal(above.pin, 'top');
  assert.equal(above.arrow, '▲');
  assert.equal(above.top, `${ALERT_EDGE_PX}px`);
  const below = alertOf(canvas, 'down');
  assert.equal(below.pin, 'bottom');
  assert.equal(below.arrow, '▼');
  assert.equal(below.top, `${592 - 20 - ALERT_EDGE_PX}px`);
  assert.equal(below.button.getAttribute('aria-label'), 'Remove the alert at $10.00');
});

test('several pinned tags at one edge sit side by side', () => {
  const { view, canvas } = alertSetup();
  view.setAlerts([alert('far', 300), alert('near', 200)]);
  assert.equal(alertOf(canvas, 'near').x, `${1042 - ALERT_EDGE_PX - 60}px`);
  assert.equal(alertOf(canvas, 'far').x, `${1042 - ALERT_EDGE_PX - 60 - ALERT_TAG_GAP_PX - 60}px`);
});

test('elements are kept per alert across calls; a gone alert is removed', () => {
  const { view, canvas } = alertSetup();
  view.setAlerts([alert('a', 50), alert('b', 55)]);
  const first = alertOf(canvas, 'a').node;
  view.setAlerts([alert('a', 50), alert('b', 55), alert('c', 45)]);
  assert.equal(alertOf(canvas, 'a').node, first);
  view.setAlerts([alert('b', 55)]);
  assert.equal(first.removed, true);
  assert.equal(alertOf(canvas, 'a'), undefined);
  view.setAlerts([]);
  assert.equal(canvas.children.filter((child) => child.className === 'chart-alert' && !child.removed).length, 0);
});

test('bad entries are skipped', () => {
  const { view, canvas } = alertSetup();
  assert.doesNotThrow(() => view.setAlerts([null, { id: 'x' }, { id: 'y', price: -1 }, { price: 5 }, alert('ok', 50)]));
  assert.deepEqual(
    canvas.children.filter((child) => child.className === 'chart-alert').map((child) => child.dataset.id),
    ['ok'],
  );
  assert.doesNotThrow(() => view.setAlerts(null));
});

test('the tag\'s remove button asks to remove that alert', () => {
  const removed = [];
  const { view, canvas } = alertSetup({ onAlertRemove: (id) => removed.push(id) });
  view.setAlerts([alert('a', 50)]);
  alertOf(canvas, 'a').button.fire('click');
  assert.deepEqual(removed, ['a']);
});

// ---- Focus when a tag goes. Its × is a button; removing the tag that held the focus would drop a
// keyboard user on <body>.

// A document whose elements take focus, for the tests below.
function focusDoc(box) {
  const doc = {
    activeElement: null,
    createElement(tag) {
      const node = fakeNode(tag, box);
      node.focus = () => {
        doc.activeElement = node;
      };
      node.blur = () => {
        if (doc.activeElement === node) doc.activeElement = null;
      };
      return node;
    },
  };
  return doc;
}

// Like the page: the × asks main.js, which removes the alert and sends the list back.
function focusSetup(start) {
  const doc = focusDoc(TAG);
  let list = start;
  const gone = [];
  const context = setup({
    box: TAG,
    doc,
    callbacks: {
      onAlertRemove: (id) => {
        list = list.filter((entry) => entry.id !== id);
        context.view.setAlerts(list);
      },
      onAlertFocusGone: () => gone.push('chips'),
    },
  });
  context.view.setMode('line');
  context.view.setBars(WALK);
  context.view.setAlerts(list);
  // A keyboard press: the button has focus and the click has no pointer detail.
  const pressFromKeyboard = (id) => {
    const { button } = alertOf(context.canvas, id);
    button.focus();
    button.fire('click', { detail: 0 });
  };
  return { ...context, doc, gone, pressFromKeyboard };
}

test("a tag removed from the keyboard hands the focus to the next tag's ×", () => {
  const { canvas, doc, gone, pressFromKeyboard } = focusSetup([alert('a', 50), alert('b', 52), alert('c', 54)]);
  pressFromKeyboard('b');
  assert.equal(alertOf(canvas, 'b'), undefined);
  assert.equal(doc.activeElement, alertOf(canvas, 'c').button);
  assert.deepEqual(gone, []);
});

test('the last tag in order hands the focus back to the one before it', () => {
  const { canvas, doc, pressFromKeyboard } = focusSetup([alert('a', 50), alert('b', 52)]);
  pressFromKeyboard('b');
  assert.equal(doc.activeElement, alertOf(canvas, 'a').button);
});

test("the only tag hands the focus to the chart's chips (onAlertFocusGone)", () => {
  const { gone, pressFromKeyboard } = focusSetup([alert('a', 50)]);
  pressFromKeyboard('a');
  assert.deepEqual(gone, ['chips']);
});

test('a tag the library cannot place (hidden) never takes the focus', () => {
  const { chart, gone, pressFromKeyboard } = focusSetup([alert('a', 50), alert('b', 52), alert('c', 54)]);
  chart.noCoordinates = true; // a and c are hidden once placed again
  pressFromKeyboard('b');
  assert.deepEqual(gone, ['chips']);
});

test('a × pressed with the mouse moves no focus', () => {
  const { canvas, doc, gone } = focusSetup([alert('a', 50), alert('b', 52)]);
  const { button } = alertOf(canvas, 'a');
  button.focus(); // the browser focuses a clicked button
  button.fire('click', { detail: 1 });
  assert.equal(alertOf(canvas, 'a'), undefined);
  assert.equal(doc.activeElement, null);
  assert.deepEqual(gone, []);
});

test('a tag that goes without the focus (fired, or removed in the panel) moves no focus', () => {
  const { canvas, doc, view, gone } = focusSetup([alert('a', 50), alert('b', 52)]);
  const elsewhere = doc.createElement('button');
  elsewhere.focus();
  view.setAlerts([alert('b', 52)]);
  assert.equal(doc.activeElement, elsewhere);
  view.setAlerts([]);
  assert.equal(doc.activeElement, elsewhere);
  assert.deepEqual(gone, []);
  assert.equal(alertOf(canvas, 'b'), undefined);
});

test('a tag that fires while its × has the focus hands it on too', () => {
  const { canvas, doc, view } = focusSetup([alert('a', 50), alert('b', 52)]);
  alertOf(canvas, 'a').button.focus();
  view.setAlerts([alert('b', 52)]);
  assert.equal(doc.activeElement, alertOf(canvas, 'b').button);
});

test('alerts follow size, mode, new bars and the newest bar', () => {
  const { view, chart, canvas } = alertSetup();
  view.setAlerts([alert('a', 50)]);
  chart.pane = { width: 800, height: 400 }; // 500 is now below the plot
  for (const handler of chart.sizeHandlers) handler();
  assert.equal(alertOf(canvas, 'a').pin, 'bottom');
  assert.equal(alertOf(canvas, 'a').x, `${800 - ALERT_EDGE_PX - 60}px`);
  chart.pane = { width: 1042, height: 592 };
  view.setMode('candles');
  assert.equal(alertOf(canvas, 'a').pin, null);
  assert.equal(alertOf(canvas, 'a').y, '500px');
  chart.pane = { width: 900, height: 592 };
  view.setBars(WALK);
  assert.equal(alertOf(canvas, 'a').width, '900px');
  chart.pane = { width: 700, height: 592 };
  view.updateLast(bar(103, 46, 50, 46, 49));
  assert.equal(alertOf(canvas, 'a').width, '700px');
});

test('an alert the library cannot place is hidden, never written as NaN; before any series, too', () => {
  const { view, chart, canvas } = alertSetup();
  view.setAlerts([alert('a', 50)]);
  chart.noCoordinates = true;
  view.setBars(WALK);
  const hidden = alertOf(canvas, 'a');
  assert.equal(hidden.off, true);
  for (const value of [hidden.y, hidden.x, hidden.top, hidden.width]) assert.doesNotMatch(value, /NaN|null|undefined/);
  chart.noCoordinates = false;
  view.setBars(WALK);
  assert.equal(alertOf(canvas, 'a').off, false);

  const early = setup({ box: TAG });
  early.view.setAlerts([alert('b', 50)]);
  assert.equal(alertOf(early.canvas, 'b').off, true);
  early.view.setMode('line');
  early.view.setBars(WALK);
  assert.equal(alertOf(early.canvas, 'b').off, false);
});

test('a tag is measured only when its text changes', () => {
  const { view, chart, canvas } = alertSetup();
  view.setAlerts([alert('a', 50)]);
  const { tag } = alertOf(canvas, 'a');
  const flushes = tag.flushes;
  assert.ok(flushes > 0);
  view.setBars(WALK);
  view.setAlerts([alert('a', 50)]);
  assert.equal(tag.flushes, flushes);
  chart.pane = { width: 1042, height: 300 }; // pinned now: the arrow is new text
  for (const handler of chart.sizeHandlers) handler();
  assert.ok(tag.flushes > flushes);
});

test('a double-click in the plot asks for an alert at that height\'s price, rounded as shown', () => {
  const requested = [];
  const { chart } = alertSetup({ onAlertRequest: (price) => requested.push(price) });
  assert.equal(chart.dblHandlers.size, 1);
  const dbl = (point) => {
    for (const handler of chart.dblHandlers) handler({ point });
  };
  dbl({ x: 300, y: 436.17 }); // price 56.383
  assert.deepEqual(requested, [56.38]);
  dbl(undefined); // on an axis: the library gives no point
  dbl({ x: 1043, y: 100 }); // right of the plot
  dbl({ x: 10, y: 593 }); // under the plot
  dbl({ x: Number.NaN, y: 100 });
  chart.noCoordinates = true;
  dbl({ x: 10, y: 100 });
  assert.deepEqual(requested, [56.38]);
});

test('a double-click before any series, or after destroy, asks nothing', () => {
  const requested = [];
  const { view, chart } = setup({ callbacks: { onAlertRequest: (price) => requested.push(price) } });
  const [handler] = chart.dblHandlers;
  handler({ point: { x: 10, y: 100 } });
  view.destroy();
  assert.equal(chart.dblHandlers.size, 0);
  handler({ point: { x: 10, y: 100 } });
  assert.deepEqual(requested, []);
});

test('after destroy setAlerts does nothing', () => {
  const { view, canvas } = alertSetup();
  view.destroy();
  view.setAlerts([alert('a', 50)]);
  assert.equal(alertOf(canvas, 'a'), undefined);
});

// The newest bar's place (option newestBar): setRightOffset leaves that many bar widths of empty
// plot after the newest bar. Lightweight Charts' fitContent fits the bars and that space to the
// width, and keeps the space when a bar is appended; both charts get the same, so they keep one time
// scale.
const offsetsOf = (chart) => chart.timeScaleApplied.map((options) => options.rightOffset);

test('setRightOffset gives the shown chart the space, lines the grid chart up with it, each at once', () => {
  const { lib, view, chart } = setup();
  const grid = gridOf(lib);
  view.setMode('line');
  view.setBars(BARS);
  const [shownFits, gridRanges] = [chart.fits, grid.ranges.length];
  view.setRightOffset(150);
  assert.deepEqual(offsetsOf(chart), [150]);
  assert.deepEqual(offsetsOf(grid), []); // its view is set whole, from the shown chart's
  assert.deepEqual([chart.fits, grid.ranges.length], [shownFits + 1, gridRanges + 1]);
  const lead = gridWhitespace(BARS, { rightOffset: 150, plotWidth: grid.pane.width }).before.length;
  assert.deepEqual(grid.ranges.at(-1), { from: lead, to: lead + 1 + 150 });
  // Bars drawn later fit with the space the library keeps: it is not sent again.
  view.setBars([...BARS, bar(102, 12, 14, 11, 13)]);
  assert.deepEqual([chart.fits, grid.ranges.length], [shownFits + 2, gridRanges + 2]);
  assert.deepEqual(offsetsOf(chart), [150]);
});

test('the space asked for before any bars is set, and the first bars fit with it', () => {
  const { lib, view, chart } = setup();
  view.setRightOffset(60);
  assert.deepEqual(offsetsOf(chart), [60]);
  assert.deepEqual(gridOf(lib).ranges, []); // nothing to line up yet
  assert.equal(chart.fits, 0); // nothing to fit yet
  view.setMode('candles');
  view.setBars(BARS);
  assert.equal(chart.fits, 2);
  const lead = gridWhitespace(BARS, { rightOffset: 60, plotWidth: gridOf(lib).pane.width }).before.length;
  assert.deepEqual(gridOf(lib).ranges.at(-1), { from: lead, to: lead + 1 + 60 });
});

test('the same space again changes nothing; a bad one is none', () => {
  const { view, chart } = setup();
  view.setMode('line');
  view.setBars(BARS);
  view.setRightOffset(0); // the library's own default: nothing to change
  assert.deepEqual(offsetsOf(chart), []);
  view.setRightOffset(12.5);
  const fits = chart.fits;
  view.setRightOffset(12.5);
  assert.equal(chart.fits, fits);
  for (const bad of [-1, Number.NaN, Infinity, '5', null, undefined]) view.setRightOffset(bad);
  assert.deepEqual(offsetsOf(chart), [12.5, 0]);
});

test('the space stays through a mode swap and a new size, which only fit again', () => {
  const { lib, view, chart } = setup();
  const grid = gridOf(lib);
  view.setMode('line');
  view.setBars(BARS);
  view.setRightOffset(30);
  const fits = chart.fits;
  view.setMode('candles');
  for (const handler of chart.sizeHandlers) handler();
  for (const handler of grid.sizeHandlers) handler();
  assert.equal(chart.fits, fits + 2);
  assert.deepEqual(offsetsOf(chart), [30]);
  const lead = gridWhitespace(BARS, { rightOffset: 30, plotWidth: grid.pane.width }).before.length;
  assert.deepEqual(grid.ranges.slice(-2), [
    { from: lead, to: lead + 1 + 30 },
    { from: lead, to: lead + 1 + 30 },
  ]);
});

test('a new space places the overlays and the hover readout again', () => {
  const { view, chart, canvas, frame } = setup({ box: TAG });
  view.setMode('line');
  view.setBars(WALK);
  view.setHighLow(true);
  send(chart, pointer(1));
  frame();
  const before = markOf(canvas, 'high').caret;
  const hoverY = readout(canvas).y; // the line's dot keeps the pointer's x and moves along the line
  chart.scale = 5; // the bars moved: the space after them changed their spacing
  view.setRightOffset(20);
  assert.notEqual(markOf(canvas, 'high').caret, before);
  frame();
  assert.notEqual(readout(canvas).y, hoverY);
});

test('in the empty space right of the newest bar the readout stays on the newest bar, and a double-click asks for that height\'s price', () => {
  const requested = [];
  const { view, chart, canvas, frame } = setup({ callbacks: { onAlertRequest: (price) => requested.push(price) } });
  view.setMode('line');
  view.setRightOffset(100);
  view.setBars(at(100, 104)); // bars at x 5 to 45, then empty plot
  send(chart, { point: { x: 700, y: 300 }, logical: 69, sourceEvent: { screenX: 700, screenY: 300 } });
  frame();
  assert.deepEqual([readout(canvas).x, readout(canvas).text], ['45px', formatPrice(15)]);
  view.setMode('candles');
  send(chart, { point: { x: 701, y: 300 }, logical: 69, sourceEvent: { screenX: 701, screenY: 300 } });
  frame();
  assert.deepEqual([readout(canvas).x, readout(canvas).text], ['45px', formatPrice(15)]);
  for (const handler of chart.dblHandlers) handler({ point: { x: 700, y: 436.17 } });
  assert.deepEqual(requested, [56.38]);
});

test('after destroy setRightOffset does nothing', () => {
  const { view, chart } = setup();
  view.destroy();
  view.setRightOffset(40);
  assert.deepEqual(offsetsOf(chart), []);
});

// ---- Slice 10c: the price a bubble is drawn at on this chart's source, and the live edge.
test('a pop is drawn at its drawPrice when it has one (another exchange shifted onto this source); the card keeps its own prices', () => {
  const { view, canvas, chart, frame, clock } = popSetup();
  view.setPops([fullPop('a', { venue: 'bybit', market: 'perp', price: 50, drawPrice: 53 })], MIN);
  assert.equal(popOf(canvas, 'a').y, '470px'); // 1000 - 53 * 10
  send(chart, over(18, 473));
  frame();
  const card = cardOf(canvas);
  const text = popCard(fullPop('a', { venue: 'bybit', market: 'perp', price: 50 }), { now: clock.now() });
  assert.equal(card.texts.price, text.price);
  assert.equal(card.texts.note, text.note);
  assert.match(text.note, /Bybit perpetuals/);
  // A new drawPrice for the same pop (the chart's source changed) moves it at once.
  view.setPops([fullPop('a', { venue: 'bybit', market: 'perp', price: 50, drawPrice: 56 })], MIN);
  assert.equal(popOf(canvas, 'a').y, '440px');
  // No drawPrice, or a broken one: its own price.
  view.setPops([fullPop('a', { price: 50, drawPrice: Number.NaN })], MIN);
  assert.equal(popOf(canvas, 'a').y, '500px');
});

test('a pop whose second has no bar yet waits off the chart, then sits on its own bar, never an earlier one', () => {
  const { view, canvas } = popSetup();
  view.setPops([pop('edge', { time: 104200 })], MIN); // WALK's newest bar is 103 s to 104 s
  assert.ok(popOf(canvas, 'edge').state.includes('is-off'));
  view.setBars([...WALK, bar(104, 49, 50, 48, 50)]);
  assert.equal(popOf(canvas, 'edge').state.includes('is-off'), false);
  assert.equal(popOf(canvas, 'edge').x, '45px'); // bar 4
});

test("a bubble is held inside its own candle's low to high", () => {
  const { view, canvas } = popSetup(); // bar 1 (101 s) runs from 50 to 58
  view.setPops([pop('above', { drawPrice: 60 }), pop('below', { price: 47 }), pop('in', { drawPrice: 55 })], MIN);
  assert.equal(popOf(canvas, 'above').y, '420px'); // 58
  assert.equal(popOf(canvas, 'below').y, '500px'); // 50
  assert.equal(popOf(canvas, 'in').y, '450px');
});
