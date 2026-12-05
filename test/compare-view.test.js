import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPARE_FALLBACK_COLORS, compareColors, formatPercent } from '../src/compare.js';
import { createCompareView } from '../src/compare-view.js';
import { CHART_GRID, CHART_TEXT } from '../src/chart-view.js';
import { fakeDoc } from './helpers/fake-dom.js';

const COINS = [
  { id: 'BTC-USD', symbol: 'BTC', name: 'Bitcoin', accent: '#F7931A' },
  { id: 'SOL-USD', symbol: 'SOL', name: 'Solana', accent: '#9945FF' },
  { id: 'ZEC-USD', symbol: 'ZEC', name: 'Zcash', accent: '#F4B728' },
];

const bar = (time, close) => ({ time, open: close, high: close, low: close, close });
// `count` 5m bars ending at `end`, closes from `first` up by `step` each.
const bars5m = (end, count, first, step = 1) =>
  Array.from({ length: count }, (_, index) => bar(end - (count - 1 - index) * 300, first + index * step));

// A stand-in for window.LightweightCharts that records what the view asks of it.
function fakeLib() {
  const charts = [];
  const createChart = (element, options) => {
    const chart = {
      element,
      options,
      series: [],
      fits: 0,
      gone: false,
      handlers: new Set(),
      addSeries(definition, seriesOptions) {
        const series = {
          type: definition.type,
          options: { ...seriesOptions },
          data: null,
          sets: 0,
          updates: [],
          priceLines: [],
          setData(data) {
            series.sets += 1;
            series.data = data.map((point) => ({ ...point }));
          },
          update(point) {
            series.updates.push({ ...point });
          },
          applyOptions(next) {
            Object.assign(series.options, next);
          },
          createPriceLine(lineOptions) {
            const line = { options: { ...lineOptions } };
            series.priceLines.push(line);
            return line;
          },
          removePriceLine(line) {
            series.priceLines = series.priceLines.filter((entry) => entry !== line);
          },
        };
        chart.series.push(series);
        return series;
      },
      subscribeCrosshairMove(handler) {
        chart.handlers.add(handler);
      },
      unsubscribeCrosshairMove(handler) {
        chart.handlers.delete(handler);
      },
      sizeHandlers: new Set(),
      timeScale: () => ({
        fitContent() {
          chart.fits += 1;
        },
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
    ColorType: { Solid: 'solid' },
    CrosshairMode: { Hidden: 'hidden' },
    LineStyle: { Dashed: 2 },
  };
}

function fakeFrames() {
  let next = 1;
  const pending = new Map();
  return {
    requestFrame(fn) {
      const id = next;
      next += 1;
      pending.set(id, fn);
      return id;
    },
    cancelFrame(id) {
      pending.delete(id);
    },
    flush() {
      const due = [...pending.values()];
      pending.clear();
      for (const fn of due) fn();
    },
    count: () => pending.size,
  };
}

function setup({ coins = COINS, interval = '5m', zoom = 4 } = {}) {
  const lib = fakeLib();
  const doc = fakeDoc();
  const frames = fakeFrames();
  const box = doc.createElement('div');
  const legends = [];
  const view = createCompareView(box, {
    coins,
    interval,
    zoom,
    lib,
    doc,
    requestFrame: frames.requestFrame,
    cancelFrame: frames.cancelFrame,
    onLegend: (list) => legends.push(list),
  });
  const chart = lib.charts[0];
  const seriesOf = (id) => chart.series[coins.findIndex((coin) => coin.id === id)];
  const hover = (time, screenX = 10) =>
    [...chart.handlers].forEach((handler) => handler({ point: { x: 5, y: 5 }, time, sourceEvent: { screenX, screenY: 1 } }));
  const leave = () => [...chart.handlers].forEach((handler) => handler({ point: undefined }));
  // The library's time scale got a new size (the window was resized or the phone turned).
  const resize = () => [...chart.sizeHandlers].forEach((handler) => handler(800, 400));
  return { lib, doc, frames, box, view, chart, seriesOf, legends, hover, leave, resize };
}

const END = 3_000_000; // a 5m boundary
// zoom 4 on 5m: 30 bars in the window, starting 29 bars before the newest.
const START = END - 29 * 300;

test('one chart in a div of its own, with the solo chart look', () => {
  const { chart, box } = setup();
  assert.equal(box.children.length, 1);
  const canvas = box.children[0];
  assert.ok(canvas.classList.contains('chart-canvas'));
  assert.equal(chart.element, canvas);
  assert.equal(chart.options.autoSize, true);
  assert.equal(chart.options.layout.textColor, CHART_TEXT);
  assert.equal(chart.options.grid.vertLines.color, CHART_GRID);
  assert.equal(chart.options.grid.horzLines.color, CHART_GRID);
  assert.equal(chart.options.layout.attributionLogo, true);
  assert.equal(chart.options.handleScroll, false);
});

test('one 2 px line per coin in its accent, percent on the axis, no price line', () => {
  const { chart } = setup();
  assert.equal(chart.series.length, 3);
  const colors = compareColors(COINS);
  chart.series.forEach((series, index) => {
    assert.equal(series.type, 'Line');
    assert.equal(series.options.color, colors.get(COINS[index].id));
    assert.equal(series.options.lineWidth, 2);
    assert.equal(series.options.priceLineVisible, false);
    assert.equal(series.options.lastValueVisible, true);
    assert.equal(series.options.priceFormat.type, 'custom');
    assert.equal(series.options.priceFormat.formatter, formatPercent);
    assert.equal(series.options.priceFormat.formatter(1.5), '+1.50%');
  });
});

test('a coin whose accent is nearly an earlier coin\'s gets a colour of its own (ZEC beside BTC)', () => {
  const { seriesOf } = setup();
  assert.equal(seriesOf('BTC-USD').options.color, '#F7931A');
  assert.equal(seriesOf('SOL-USD').options.color, '#9945FF');
  assert.equal(seriesOf('ZEC-USD').options.color, COMPARE_FALLBACK_COLORS[0]);
});

test('setBars for two coins draws percent from the common start, each from its own first bar', () => {
  const { view, frames, seriesOf, chart } = setup();
  view.rendererFor('BTC-USD').setBars(bars5m(END, 40, 100)); // newest at END
  view.rendererFor('SOL-USD').setBars(bars5m(END - 300, 40, 50)); // one bar behind
  assert.equal(seriesOf('BTC-USD').data, null); // drawn on the next frame only
  frames.flush();
  const btc = seriesOf('BTC-USD').data;
  const sol = seriesOf('SOL-USD').data;
  assert.equal(btc.length, 30);
  assert.equal(btc[0].time, START);
  assert.equal(btc[0].value, 0);
  // BTC's first bar in the window is its 11th (close 110); its newest closes at 139.
  assert.ok(Math.abs(btc[29].value - ((139 - 110) / 110) * 100) < 1e-9);
  assert.equal(sol.length, 29);
  assert.equal(sol[0].time, START);
  assert.equal(sol[0].value, 0);
  assert.equal(sol.at(-1).time, END - 300);
  assert.deepEqual(seriesOf('ZEC-USD').data, []);
  assert.ok(chart.fits >= 1);
});

test('updateLast on the newest bar costs one update for that coin', () => {
  const { view, frames, seriesOf } = setup();
  const btc = view.rendererFor('BTC-USD');
  btc.setBars(bars5m(END, 40, 100));
  view.rendererFor('SOL-USD').setBars(bars5m(END, 40, 50));
  frames.flush();
  const sets = seriesOf('BTC-USD').sets;
  btc.updateLast(bar(END, 121));
  btc.updateLast(bar(END, 121)); // twice in one frame: still one paint
  assert.equal(frames.count(), 1);
  frames.flush();
  assert.equal(seriesOf('BTC-USD').sets, sets);
  assert.deepEqual(seriesOf('BTC-USD').updates, [{ time: END, value: 10 }]);
  assert.deepEqual(seriesOf('SOL-USD').updates, []);
});

test('a lagging coin catching up within the window is appended cheaply too', () => {
  const { view, frames, seriesOf } = setup();
  view.rendererFor('BTC-USD').setBars(bars5m(END, 40, 100));
  view.rendererFor('SOL-USD').setBars(bars5m(END - 300, 40, 50, 0)); // every close 50
  frames.flush();
  const sets = seriesOf('SOL-USD').sets;
  view.rendererFor('SOL-USD').updateLast(bar(END, 55));
  frames.flush();
  assert.equal(seriesOf('SOL-USD').sets, sets);
  assert.deepEqual(seriesOf('SOL-USD').updates, [{ time: END, value: 10 }]); // against its first bar in the window, 50
});

test('a new bar that moves the window recomputes every coin', () => {
  const { view, frames, seriesOf } = setup();
  view.rendererFor('BTC-USD').setBars(bars5m(END, 40, 100));
  view.rendererFor('SOL-USD').setBars(bars5m(END, 40, 50));
  frames.flush();
  view.rendererFor('BTC-USD').updateLast(bar(END + 300, 150));
  frames.flush();
  const btc = seriesOf('BTC-USD').data;
  const sol = seriesOf('SOL-USD').data;
  assert.equal(btc[0].time, START + 300);
  assert.equal(btc.at(-1).time, END + 300);
  assert.equal(sol[0].time, START + 300);
  assert.equal(sol[0].value, 0);
  assert.equal(seriesOf('BTC-USD').sets, 2);
  assert.equal(seriesOf('SOL-USD').sets, 2);
  assert.equal(seriesOf('BTC-USD').updates.length, 0);
});

test('an older bar or a bad close changes nothing', () => {
  const { view, frames, seriesOf } = setup();
  const btc = view.rendererFor('BTC-USD');
  btc.setBars(bars5m(END, 40, 100));
  frames.flush();
  btc.updateLast(bar(END - 600, 1));
  btc.updateLast(bar(END, Number.NaN));
  frames.flush();
  assert.deepEqual(seriesOf('BTC-USD').updates, []);
});

test('a coin with only its first bar in the window stays at 0 as that bar changes', () => {
  const { view, frames, seriesOf } = setup();
  view.rendererFor('BTC-USD').setBars(bars5m(END, 40, 100));
  const zec = view.rendererFor('ZEC-USD');
  zec.setBars([bar(END, 30)]);
  frames.flush();
  zec.updateLast(bar(END, 33));
  frames.flush();
  assert.deepEqual(seriesOf('ZEC-USD').updates, [{ time: END, value: 0 }]);
});

test('a dashed zero line sits on the first line that has points, without an axis label', () => {
  const { view, frames, seriesOf } = setup();
  view.rendererFor('SOL-USD').setBars(bars5m(END, 40, 50));
  frames.flush();
  assert.equal(seriesOf('BTC-USD').priceLines.length, 0);
  const [zero] = seriesOf('SOL-USD').priceLines;
  assert.equal(zero.options.price, 0);
  assert.equal(zero.options.lineStyle, 2);
  assert.equal(zero.options.axisLabelVisible, false);
  view.rendererFor('BTC-USD').setBars(bars5m(END, 40, 100));
  frames.flush();
  assert.equal(seriesOf('SOL-USD').priceLines.length, 0);
  assert.equal(seriesOf('BTC-USD').priceLines.length, 1);
});

test('the legend: each coin newest, sent when the numbers change, at most once a frame', () => {
  const { view, frames, legends } = setup();
  const btc = view.rendererFor('BTC-USD');
  btc.setBars(bars5m(END, 40, 100));
  view.rendererFor('SOL-USD').setBars(bars5m(END, 40, 50));
  frames.flush();
  assert.equal(legends.length, 1);
  assert.deepEqual(
    legends[0].map(({ symbol, accent, direction }) => [symbol, accent, direction]),
    [
      ['BTC', '#F7931A', 'up'],
      ['SOL', '#9945FF', 'up'],
      ['ZEC', '#F4B728', 'flat'],
    ],
  );
  assert.equal(legends[0][2].percent, null);
  btc.updateLast(bar(END, 139)); // same close: same numbers
  frames.flush();
  assert.equal(legends.length, 1);
  btc.updateLast(bar(END, 99));
  frames.flush();
  assert.equal(legends.length, 2);
  assert.equal(legends[1][0].percent, -10);
  assert.equal(legends[1][0].direction, 'down');
  assert.deepEqual(view.legend(), legends[1]);
});

test('the legend follows the crosshair and goes back to the newest when it leaves', () => {
  const { view, frames, legends, hover, leave } = setup();
  view.rendererFor('BTC-USD').setBars(bars5m(END, 40, 100));
  view.rendererFor('SOL-USD').setBars(bars5m(END, 40, 50));
  frames.flush();
  hover(START + 300); // the second bar in the window: BTC 111 against 110
  frames.flush();
  const hovered = legends.at(-1);
  assert.ok(Math.abs(hovered[0].percent - (1 / 110) * 100) < 1e-9);
  assert.ok(Math.abs(hovered[1].percent - (1 / 60) * 100) < 1e-9);
  leave();
  frames.flush();
  assert.ok(Math.abs(legends.at(-1)[0].percent - (29 / 110) * 100) < 1e-9);
});

test('a library re-emit (no pointer event) keeps the hovered time; endHover goes back to the newest', () => {
  const { view, frames, legends, hover, chart } = setup();
  view.rendererFor('BTC-USD').setBars(bars5m(END, 40, 100));
  frames.flush();
  hover(START);
  frames.flush();
  assert.equal(legends.at(-1)[0].percent, 0);
  for (const handler of chart.handlers) handler({ point: { x: 1, y: 1 }, time: END });
  frames.flush();
  assert.equal(legends.at(-1)[0].percent, 0);
  view.endHover();
  frames.flush();
  assert.ok(legends.at(-1)[0].percent > 0);
  // The same pointer position sent again is not a move.
  for (const handler of chart.handlers) handler({ point: { x: 1, y: 1 }, time: START, sourceEvent: { screenX: 10, screenY: 1 } });
  frames.flush();
  assert.ok(legends.at(-1)[0].percent > 0);
});

test('setDim from any coin dims the whole chart until none is dim', () => {
  const { view, box } = setup();
  const canvas = box.children[0];
  view.rendererFor('BTC-USD').setDim(true);
  view.rendererFor('SOL-USD').setDim(true);
  assert.ok(canvas.classList.contains('is-dim'));
  view.rendererFor('BTC-USD').setDim(false);
  assert.ok(canvas.classList.contains('is-dim'));
  view.rendererFor('SOL-USD').setDim(false);
  assert.ok(!canvas.classList.contains('is-dim'));
});

test('mode and trend change nothing: always lines in the accents', () => {
  const { view, chart } = setup();
  const btc = view.rendererFor('BTC-USD');
  btc.setMode('candles');
  btc.setTrend('down');
  assert.equal(chart.series.length, 3);
  assert.equal(chart.series[0].options.color, '#F7931A');
});

test('setZoom changes the window; setInterval forgets the old size bars', () => {
  const { view, frames, seriesOf } = setup();
  view.rendererFor('BTC-USD').setBars(bars5m(END, 40, 100));
  frames.flush();
  view.setZoom(3); // 60 bars: all 40 now
  frames.flush();
  assert.equal(seriesOf('BTC-USD').data.length, 40);
  assert.equal(seriesOf('BTC-USD').data[0].value, 0);
  view.setInterval('1h');
  frames.flush();
  assert.deepEqual(seriesOf('BTC-USD').data, []);
  view.rendererFor('BTC-USD').setBars([bar(3600 * 1000, 10), bar(3600 * 1001, 11)]);
  frames.flush();
  assert.equal(seriesOf('BTC-USD').data.length, 2);
  view.setInterval('1s'); // not offered: ignored
  frames.flush();
  assert.equal(seriesOf('BTC-USD').data.length, 2);
});

test('rendererFor gives the same renderer per coin, and a do-nothing one for an unknown coin', () => {
  const { view, frames } = setup();
  assert.equal(view.rendererFor('BTC-USD'), view.rendererFor('BTC-USD'));
  const unknown = view.rendererFor('DOGE-USD');
  unknown.setBars([bar(1, 1)]);
  unknown.updateLast(bar(2, 2));
  unknown.setDim(true);
  unknown.destroy();
  assert.equal(frames.count(), 0);
});

test('a renderer destroyed by its controller drops its line and ignores later calls', () => {
  const { view, frames, seriesOf } = setup();
  const sol = view.rendererFor('SOL-USD');
  sol.setBars(bars5m(END, 40, 50));
  frames.flush();
  sol.destroy();
  frames.flush();
  assert.deepEqual(seriesOf('SOL-USD').data, []);
  sol.setBars(bars5m(END, 40, 50));
  sol.updateLast(bar(END, 60));
  frames.flush();
  assert.deepEqual(seriesOf('SOL-USD').data, []);
  assert.deepEqual(seriesOf('SOL-USD').updates, []);
});

test('a new size of the chart fits the window to the new width again, once it has points', () => {
  const { view, frames, chart, resize } = setup();
  assert.equal(chart.sizeHandlers.size, 1);
  resize();
  assert.equal(chart.fits, 0); // nothing drawn yet: nothing to fit
  view.rendererFor('BTC-USD').setBars(bars5m(END, 40, 100));
  frames.flush();
  const fits = chart.fits;
  resize();
  assert.equal(chart.fits, fits + 1);
  view.destroy();
  assert.equal(chart.sizeHandlers.size, 0);
  resize();
  assert.equal(chart.fits, fits + 1);
});

test('destroy removes the chart and its listener; nothing is drawn after it', () => {
  const { view, frames, chart, box, seriesOf, legends } = setup();
  view.rendererFor('BTC-USD').setBars(bars5m(END, 40, 100));
  assert.equal(frames.count(), 1);
  view.destroy();
  assert.equal(frames.count(), 0); // the pending frame is cancelled
  assert.equal(chart.gone, true);
  assert.equal(chart.handlers.size, 0);
  assert.equal(box.children.length, 0);
  view.rendererFor('BTC-USD').setBars(bars5m(END, 40, 100));
  view.rendererFor('BTC-USD').updateLast(bar(END, 1));
  view.setZoom(1);
  view.endHover();
  assert.equal(frames.count(), 0);
  assert.equal(seriesOf('BTC-USD').data, null);
  assert.deepEqual(legends, []);
  view.destroy(); // twice is fine
});

test('one coin: one line', () => {
  const { chart, view, frames } = setup({ coins: [COINS[0]] });
  assert.equal(chart.series.length, 1);
  view.rendererFor('BTC-USD').setBars(bars5m(END, 3, 100));
  frames.flush();
  assert.equal(chart.series[0].data.length, 3);
});

// The lines fade in (styles.css: .chart-canvas.is-blank is hidden, and showing it is an opacity
// transition) when the chart goes from no line to a line; ordinary redraws never touch it.
const blank = (box) => box.children[0].classList.contains('is-blank');

test('the chart div stays hidden until a coin has a line, then shows', () => {
  const { view, frames, box } = setup();
  assert.equal(blank(box), true);
  view.rendererFor('BTC-USD').setBars([]);
  frames.flush();
  assert.equal(blank(box), true);
  // One bar is a point, not a line yet.
  view.rendererFor('BTC-USD').setBars([bar(END, 100)]);
  frames.flush();
  assert.equal(blank(box), true);
  view.rendererFor('BTC-USD').updateLast(bar(END + 300, 101));
  frames.flush();
  assert.equal(blank(box), false);
});

test('new bars, a refill and a zoom on a drawn chart keep it shown', () => {
  const { view, frames, box } = setup();
  const btc = view.rendererFor('BTC-USD');
  btc.setBars(bars5m(END, 40, 100));
  frames.flush();
  assert.equal(blank(box), false);
  const seen = [];
  const canvas = box.children[0];
  const toggle = canvas.classList.toggle;
  canvas.classList.toggle = (name, force) => {
    seen.push(force);
    return toggle(name, force);
  };
  btc.updateLast(bar(END, 121));
  frames.flush();
  btc.updateLast(bar(END + 300, 122));
  frames.flush();
  btc.setBars(bars5m(END + 300, 40, 100));
  frames.flush();
  view.setZoom(3);
  frames.flush();
  view.rendererFor('SOL-USD').setBars(bars5m(END + 300, 40, 50));
  frames.flush();
  assert.equal(blank(box), false);
  assert.ok(seen.every((force) => force === false));
});

test('a new size empties the chart and fades the new lines in', () => {
  const { view, frames, box } = setup();
  view.rendererFor('BTC-USD').setBars(bars5m(END, 40, 100));
  frames.flush();
  view.setInterval('1h');
  frames.flush();
  assert.equal(blank(box), true);
  view.rendererFor('BTC-USD').setBars([bar(3600 * 1000, 10), bar(3600 * 1001, 11)]);
  frames.flush();
  assert.equal(blank(box), false);
});

test('a coin whose history is loading does not show the chart with its few live bars', () => {
  const { view, frames, box } = setup();
  const btc = view.rendererFor('BTC-USD');
  const sol = view.rendererFor('SOL-USD');
  btc.setLoading(true);
  sol.setLoading(true);
  btc.setBars(bars5m(END, 3, 100));
  frames.flush();
  assert.equal(blank(box), true);
  sol.setLoading(false); // SOL's history is in, but SOL has no line yet
  assert.equal(blank(box), true);
  btc.setLoading(false);
  assert.equal(blank(box), false);
  // Loading again later (a refill after a reconnect) keeps the drawn chart shown.
  btc.setLoading(true);
  btc.setBars(bars5m(END, 40, 100));
  frames.flush();
  assert.equal(blank(box), false);
});
