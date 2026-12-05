import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TREND_COLORS, createChartView } from '../src/chart-view.js';
import { formatClock, formatPrice } from '../src/format.js';
import { hoverMask } from '../src/hover.js';

const bar = (time, open, high, low, close) => ({ time, open, high, low, close });
const BARS = [bar(100, 10, 12, 9, 11), bar(101, 11, 13, 10, 12)];

// Just enough of a DOM element: a class list, children, text, inline custom properties, and an
// offsetWidth that counts the style flushes the renderer asks for.
function fakeNode(tag) {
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
    style: {
      setProperty: (name, value) => properties.set(name, String(value)),
      getPropertyValue: (name) => properties.get(name) ?? '',
    },
    get offsetWidth() {
      node.flushes += 1;
      return 0;
    },
    append(...nodes) {
      node.children.push(...nodes);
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
  const createChart = (element, options) => {
    const libraryElement = fakeNode('div');
    const chart = {
      element,
      options,
      series: [],
      removed: [],
      fits: 0,
      gone: false,
      handlers: new Set(),
      pane: { width: 1042, height: 592 },
      scale: 10,
      noCoordinates: false,
      addSeries(definition, seriesOptions) {
        const series = {
          type: definition.type,
          options: { ...seriesOptions },
          data: null,
          updates: [],
          setData(data) {
            series.data = data;
          },
          update(point) {
            series.updates.push(point);
          },
          applyOptions(next) {
            Object.assign(series.options, next);
          },
          priceToCoordinate: (price) => (chart.noCoordinates ? null : 1000 - price * 10),
        };
        chart.series.push(series);
        return series;
      },
      removeSeries(series) {
        chart.removed.push(series);
      },
      subscribeCrosshairMove(handler) {
        chart.handlers.add(handler);
      },
      unsubscribeCrosshairMove(handler) {
        chart.handlers.delete(handler);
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
      timeScale: () => ({
        fitContent() {
          chart.fits += 1;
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
    createChart,
    LineSeries: { type: 'Line' },
    CandlestickSeries: { type: 'Candlestick' },
    ColorType: { Solid: 'solid' },
    CrosshairMode: { Hidden: 'hidden' },
  };
}

// Just enough of document.createElement for the renderer's divs.
function fakeDoc() {
  return { createElement: (tag) => fakeNode(tag) };
}

function setup() {
  const lib = fakeLib();
  const children = [];
  const container = { children, append: (...nodes) => children.push(...nodes) };
  const view = createChartView(container, { lib, doc: fakeDoc() });
  const chart = lib.charts[0];
  return { lib, view, chart, children, canvas: children[0], shown: () => chart.series.at(-1) };
}

test('the chart gets a div of its own and a transparent, fixed look', () => {
  const { lib, chart, children, canvas } = setup();
  assert.equal(lib.charts.length, 2); // the shown chart and the grid chart under it
  assert.deepEqual(children, [canvas]);
  assert.equal(canvas.tag, 'div');
  assert.equal(canvas.className, 'chart-canvas');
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

test('clock times on the time axis are local; dates are left to the library', () => {
  const { chart } = setup();
  const label = chart.options.timeScale.tickMarkFormatter;
  const time = Date.UTC(2026, 9, 14, 17, 45, 30) / 1000;
  assert.equal(label(time, 4), formatClock(time * 1000)); // TimeWithSeconds
  assert.equal(label(time, 3), formatClock(time * 1000).slice(0, 5)); // Time
  for (const dateType of [0, 1, 2]) assert.equal(label(time, dateType), null); // Year, Month, DayOfMonth
});

// The grid chart: under the shown chart, outside the hover mask, so hovering dims only the series.
const gridOf = (lib) => lib.charts[1];

test('the grid chart sits first in the div and draws the grid with no labels or credit', () => {
  const { lib, canvas } = setup();
  const grid = gridOf(lib);
  const layer = canvas.children[0];
  assert.equal(layer.className, 'chart-grid');
  assert.equal(grid.element, layer);
  const { options } = grid;
  assert.equal(options.autoSize, true);
  assert.equal(options.grid.vertLines.color, 'rgba(255,255,255,0.06)');
  assert.equal(options.grid.horzLines.color, 'rgba(255,255,255,0.06)');
  assert.equal(options.layout.textColor, 'transparent');
  assert.equal(options.layout.attributionLogo, false);
  // Same scales as the shown chart, so its grid lines land on the shown chart's ticks.
  assert.deepEqual(options.timeScale, lib.charts[0].options.timeScale);
  assert.deepEqual(options.rightPriceScale, lib.charts[0].options.rightPriceScale);
  assert.equal(options.layout.fontFamily, lib.charts[0].options.layout.fontFamily);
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
  assert.equal(grid.fits, 2);

  view.updateLast(bar(102, 12, 14, 11, 13));
  assert.deepEqual(line.updates, [{ time: 102, value: 13 }]);

  view.setMode('candles');
  assert.deepEqual(grid.removed, [line]);
  const candles = grid.series.at(-1);
  assert.equal(candles.type, 'Candlestick');
  for (const key of ['upColor', 'downColor', 'wickUpColor', 'wickDownColor']) assert.equal(candles.options[key], 'transparent');
  assert.equal(candles.options.borderVisible, false);
  assert.equal(candles.options.lastValueVisible, false);
  assert.deepEqual(candles.data, lib.charts[0].series.at(-1).data); // high and low too: same price range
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
// spot, `reemit` the library re-sending the crosshair after a redraw, `LEAVE` the pointer leaving.
const at = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => bar(from + i, 1, 1, 1, from + i - 89)); // close 11 at time 100
const pointer = (logical, screenX = 10, screenY = 10) => ({ point: { x: 1, y: 1 }, logical, sourceEvent: { screenX, screenY } });
const reemit = (logical) => ({ point: { x: 1, y: 1 }, logical, sourceEvent: undefined });
const LEAVE = { point: undefined, logical: undefined, sourceEvent: undefined };
const send = (chart, param) => { for (const handler of chart.handlers) handler(param); };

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

test('a real move over the line shows the dot, the dim and the tag for the nearest bar', () => {
  const { view, chart, canvas } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  send(chart, pointer(2.4));
  assert.deepEqual(readout(canvas), {
    shown: true,
    candles: false,
    text: formatPrice(13),
    x: '25px', // bar 2 at scale 10
    y: '870px', // close 13
    scaleW: '78px',
    mask: hoverMask({ edgeX: 25, paneWidth: 1042, paneHeight: 592 }),
    color: '#8E949E',
  });
  assert.equal(canvas.flushes, 1); // one style flush before is-hovering, so the first placement does not glide
  send(chart, pointer(3, 11));
  assert.equal(readout(canvas).text, formatPrice(14));
  assert.equal(canvas.flushes, 1); // no flush while shown
});

test('candles show no dot, dim after the hovered candle and read its close', () => {
  const { view, chart, canvas } = setup();
  view.setMode('candles');
  view.setBars(at(100, 104));
  send(chart, pointer(1));
  const hover = readout(canvas);
  assert.equal(hover.shown, true);
  assert.equal(hover.candles, true); // styles.css draws no dot on is-candles
  assert.equal(hover.text, formatPrice(12));
  assert.equal(hover.mask, hoverMask({ edgeX: 20, paneWidth: 1042, paneHeight: 592 })); // halfway from 15 to 25
});

test('leaving the pane hides the readout', () => {
  const { view, chart, canvas } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  send(chart, pointer(2));
  assert.equal(readout(canvas).shown, true);
  send(chart, LEAVE);
  assert.equal(readout(canvas).shown, false);
});

test('hovering an empty chart shows nothing', () => {
  const { view, chart, canvas } = setup();
  view.setMode('line');
  view.setBars([]); // history is still loading
  assert.doesNotThrow(() => send(chart, pointer(0)));
  assert.equal(readout(canvas).shown, false);
});

test('a still pointer never re-picks the bar', () => {
  const { view, chart, canvas } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  send(chart, pointer(2));
  send(chart, pointer(3)); // the same screen spot (10, 10): a re-sent move
  assert.equal(readout(canvas).text, formatPrice(13));
  send(chart, reemit(4)); // the bars moved under the still pointer
  assert.equal(readout(canvas).text, formatPrice(13));
  send(chart, pointer(3, 11));
  assert.equal(readout(canvas).text, formatPrice(14));
});

test('setBars that appends or trims keeps the pinned time and places it again', () => {
  const { view, chart, canvas } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  send(chart, pointer(2)); // time 102
  view.setBars(at(101, 105)); // one appended, one trimmed: time 102 is bar 1 now
  const hover = readout(canvas);
  assert.equal(hover.shown, true);
  assert.equal(hover.text, formatPrice(13));
  assert.equal(hover.x, '15px');
  view.setBars(at(102, 106));
  assert.equal(readout(canvas).x, '5px');
});

test('setBars without the pinned time hides the readout until the next real move', () => {
  const { view, chart, canvas } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  send(chart, pointer(0)); // time 100
  assert.equal(readout(canvas).shown, true);
  view.setBars(at(101, 105)); // time 100 trimmed away
  assert.equal(readout(canvas).shown, false);
  send(chart, reemit(0));
  assert.equal(readout(canvas).shown, false);
  send(chart, pointer(0)); // the same spot again
  assert.equal(readout(canvas).shown, false);
  send(chart, pointer(0, 12));
  assert.equal(readout(canvas).shown, true);
  assert.equal(readout(canvas).text, formatPrice(12));
});

test('updateLast keeps the pin and updates the tag only for the pinned bar', () => {
  const { view, chart, canvas } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  send(chart, pointer(9)); // clamped to the newest bar, time 104
  view.updateLast(bar(104, 1, 1, 1, 20));
  assert.equal(readout(canvas).text, formatPrice(20));
  view.updateLast(bar(105, 1, 1, 1, 21)); // a new bar: the pin stays on time 104
  assert.equal(readout(canvas).text, formatPrice(20));
  assert.equal(readout(canvas).x, '45px');
  send(chart, pointer(1, 13));
  view.updateLast(bar(105, 1, 1, 1, 22));
  assert.equal(readout(canvas).text, formatPrice(12));
});

test('setMode hides the readout, and a re-sent move at the same spot keeps it hidden', () => {
  const { view, chart, canvas } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  send(chart, pointer(2));
  assert.equal(readout(canvas).shown, true);
  view.setMode('candles');
  assert.equal(readout(canvas).shown, false);
  send(chart, pointer(2)); // Chrome re-sends the last move at the same spot
  assert.equal(readout(canvas).shown, false);
  send(chart, pointer(2, 14));
  assert.equal(readout(canvas).shown, true);
  assert.equal(readout(canvas).candles, true);
});

test('a library re-emit places the pinned readout again', () => {
  const { view, chart, canvas } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  send(chart, pointer(2));
  chart.scale = 8; // the chart was resized under the still pointer
  chart.pane = { width: 900, height: 500 };
  send(chart, reemit(2));
  assert.equal(readout(canvas).x, '21px');
  assert.equal(readout(canvas).mask, hoverMask({ edgeX: 21, paneWidth: 900, paneHeight: 500 }));
});

test('a missing coordinate hides the readout instead of writing NaN', () => {
  const { view, chart, canvas } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  chart.noCoordinates = true;
  send(chart, pointer(2));
  const hover = readout(canvas);
  assert.equal(hover.shown, false);
  for (const value of [hover.x, hover.y, hover.scaleW, hover.mask, hover.color]) {
    assert.doesNotMatch(value, /NaN|null|undefined/);
  }
});

test('setTrend recolors the dot and the tag, even while hidden', () => {
  const { view, chart, canvas } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  view.setTrend('up'); // before any move
  assert.equal(readout(canvas).color, '#34D399');
  send(chart, pointer(2));
  view.setTrend('down');
  assert.equal(readout(canvas).color, '#F87171');
  view.setMode('candles');
  view.setTrend('up'); // the candles keep green and red; the dot and the tag still follow the trend
  assert.equal(readout(canvas).color, '#34D399');
});

test('the readout keeps working on a dimmed chart', () => {
  const { view, chart, canvas } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  view.setDim(true); // the source is down; the history it shows stays true
  send(chart, pointer(2));
  assert.equal(readout(canvas).shown, true);
  assert.equal(readout(canvas).text, formatPrice(13));
});

test('destroy unsubscribes, and a late event does nothing', () => {
  const { view, chart, canvas } = setup();
  view.setMode('line');
  view.setBars(at(100, 104));
  const [handler] = chart.handlers;
  view.destroy();
  assert.equal(chart.handlers.size, 0);
  assert.doesNotThrow(() => handler(pointer(2, 15))); // a move already on its way when solo closed
  assert.equal(readout(canvas).shown, false);
});
