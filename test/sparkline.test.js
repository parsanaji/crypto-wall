import { test } from 'node:test';
import assert from 'node:assert/strict';
import { intervalById } from '../src/intervals.js';
import {
  EMPTY_SHAPE,
  SPARKLINE_BOX,
  SPARKLINE_POINTS,
  TREND_WINDOWS,
  createSparklineView,
  sparklinePath,
  sparklineShape,
  trendWindow,
} from '../src/sparkline.js';

const BOX = { width: 1000, height: 100 };
const bar = (time, close) => ({ time, open: close, high: close, low: close, close });
const bars = (closes) => closes.map((close, index) => bar(1000 + index * 300, close));

test('a full series runs from the left edge to the right edge', () => {
  assert.equal(sparklinePath(bars([1, 2, 3]), { ...BOX, slots: 3 }), 'M0 95L500 50L1000 5');
  assert.equal(sparklinePath(bars([30, 10, 20]), { ...BOX, slots: 3 }), 'M0 5L500 95L1000 50');
});

test('a short series sits at the right edge, one slot per bar', () => {
  assert.equal(sparklinePath(bars([1, 2, 3]), { ...BOX, slots: 5 }), 'M500 95L750 50L1000 5');
  assert.equal(sparklinePath(bars([1, 2]), BOX), 'M996.5 95L1000 5'); // 288 slots by default
});

test('a flat series is a level line across the middle, from its first slot to the right edge', () => {
  assert.equal(sparklinePath(bars([7, 7, 7, 7]), { ...BOX, slots: 4 }), 'M0 50L1000 50');
  assert.equal(sparklinePath(bars([7, 7, 7, 7]), { ...BOX, slots: 7 }), 'M500 50L1000 50');
});

test('a single bar or none draws nothing', () => {
  assert.equal(sparklinePath(bars([42]), BOX), '');
  assert.equal(sparklinePath([], BOX), '');
});

test('coordinates are rounded to one decimal', () => {
  assert.equal(sparklinePath(bars([1, 3, 2, 4]), { width: 10, height: 10, slots: 4 }), 'M0 9.5L3.3 3.5L6.7 6.5L10 0.5');
});

// ---- The trend line's windows (option trendLine).

test('each window draws whole bars of a chart size, and its bars cover exactly the window', () => {
  assert.deepEqual(Object.keys(TREND_WINDOWS), ['1h', '4h', '24h', '7d', '30d']);
  const expected = {
    '1h': { interval: '1m', bars: 60, label: '1H', seconds: 3600 },
    '4h': { interval: '1m', bars: 240, label: '4H', seconds: 4 * 3600 },
    '24h': { interval: '5m', bars: 288, label: '24H', seconds: 86400 },
    '7d': { interval: '1h', bars: 168, label: '7D', seconds: 7 * 86400 },
    '30d': { interval: '1d', bars: 30, label: '30D', seconds: 30 * 86400 },
  };
  for (const [id, want] of Object.entries(expected)) {
    const window = TREND_WINDOWS[id];
    assert.equal(window.id, id);
    assert.equal(window.interval, want.interval, id);
    assert.equal(window.bars, want.bars, id);
    assert.equal(window.label, want.label, id);
    const interval = intervalById(window.interval);
    assert.notEqual(interval, null, id);
    assert.equal(window.bars * interval.seconds, want.seconds, id);
    // One Coinbase answer holds at most 300 candles, and the chart controller loads `shown` of them.
    assert.ok(interval.coinbaseGranularity !== null && window.bars <= interval.shown && interval.shown <= 300, id);
    assert.ok(Object.isFrozen(window), id);
  }
  assert.ok(Object.isFrozen(TREND_WINDOWS));
  assert.equal(TREND_WINDOWS['24h'].bars, SPARKLINE_POINTS);
});

test('trendWindow finds a window by id; off, unknown and inherited names are none', () => {
  assert.equal(trendWindow('7d'), TREND_WINDOWS['7d']);
  for (const id of ['off', '2h', '', null, undefined, '__proto__', 'toString', 24]) {
    assert.equal(trendWindow(id), null, String(id));
  }
});

// ---- The shape: line, area under it and direction.

test('the shape has the line, the area closed down to the bottom, and the direction', () => {
  assert.deepEqual(sparklineShape(bars([1, 2, 3]), { ...BOX, slots: 3 }), {
    line: 'M0 95L500 50L1000 5',
    area: 'M0 95L500 50L1000 5L1000 100L0 100Z',
    direction: 'up',
  });
  assert.equal(sparklineShape(bars([30, 10, 20]), { ...BOX, slots: 3 }).direction, 'down');
});

test('a short series closes its area at its own first slot, not at the left edge', () => {
  assert.deepEqual(sparklineShape(bars([1, 2, 3]), { ...BOX, slots: 5 }), {
    line: 'M500 95L750 50L1000 5',
    area: 'M500 95L750 50L1000 5L1000 100L500 100Z',
    direction: 'up',
  });
});

test('the direction is the newest close against the first close of the window, whatever lies between', () => {
  assert.equal(sparklineShape(bars([5, 9, 1, 5.1]), BOX).direction, 'up');
  assert.equal(sparklineShape(bars([5, 1, 9, 4.9]), BOX).direction, 'down');
  assert.equal(sparklineShape(bars([5, 9, 1, 5]), BOX).direction, 'flat');
  // A close that is not a number is skipped, for the line and for the direction.
  assert.equal(sparklineShape([bar(1, Number.NaN), ...bars([2, 1])], BOX).direction, 'down');
});

test('a flat series is a level line with its area under it, and flat', () => {
  assert.deepEqual(sparklineShape(bars([7, 7, 7, 7]), { ...BOX, slots: 4 }), {
    line: 'M0 50L1000 50',
    area: 'M0 50L1000 50L1000 100L0 100Z',
    direction: 'flat',
  });
});

test('fewer than two closes draw nothing and say flat', () => {
  assert.deepEqual(sparklineShape(bars([42]), BOX), EMPTY_SHAPE);
  assert.deepEqual(sparklineShape([], BOX), EMPTY_SHAPE);
  assert.deepEqual(sparklineShape([bar(1, Number.NaN), bar(2, 4)], BOX), EMPTY_SHAPE);
  assert.deepEqual(EMPTY_SHAPE, { line: '', area: '', direction: 'flat' });
  assert.ok(Object.isFrozen(EMPTY_SHAPE));
});

// ---- The renderer.

test('the view draws the last 288 bars across the whole 1000 by 100 box by default', () => {
  const shapes = [];
  const view = createSparklineView({ onDraw: (shape) => shapes.push(shape), now: () => 0 });
  assert.equal(SPARKLINE_POINTS, 288);
  assert.deepEqual(SPARKLINE_BOX, { width: 1000, height: 100 });
  const series = bars(Array.from({ length: 300 }, (_, index) => (index < 12 ? 1000 : 1 + index)));
  view.setBars(series);
  assert.equal(shapes.length, 1);
  assert.deepEqual(shapes[0], sparklineShape(series.slice(-288), SPARKLINE_BOX));
  assert.equal(shapes[0].line.split('L').length, 288);
  assert.ok(shapes[0].line.startsWith('M0 '), shapes[0].line.slice(0, 20)); // a full day starts at the left edge
  assert.equal(shapes[0].direction, 'up'); // from the first of the 288, not of the 300
});

test('the view draws as many bars as its window has, on that many slots', () => {
  const shapes = [];
  const view = createSparklineView({ onDraw: (shape) => shapes.push(shape), slots: 30, now: () => 0 });
  const series = bars(Array.from({ length: 300 }, (_, index) => 300 - index));
  view.setBars(series);
  assert.deepEqual(shapes[0], sparklineShape(series.slice(-30), { ...SPARKLINE_BOX, slots: 30 }));
  assert.equal(shapes[0].line.split('L').length, 30);
  assert.ok(shapes[0].line.startsWith('M0 '));
  assert.equal(shapes[0].direction, 'down');
  // A live bar past the newest one drops the oldest, so the line keeps 30 bars.
  view.updateLast(bar(1000 + 300 * 300, 500));
  view.updateLast(bar(1000 + 301 * 300, 501)); // held: drawn at most once a second
  assert.equal(shapes.length, 1);
  const short = createSparklineView({ onDraw: (shape) => shapes.push(shape), slots: 60, now: () => 0 });
  short.setBars(bars([1, 2]));
  assert.equal(shapes.at(-1).line, 'M983.1 95L1000 5'); // 1000 / 59 per slot
});

test('setBars draws at once; updateLast at most once a second, always with the newest bar', () => {
  let time = 0;
  const lines = [];
  const view = createSparklineView({ onDraw: (shape) => lines.push(shape.line), now: () => time });
  view.setBars(bars([1, 2]));
  time = 400;
  view.updateLast(bar(1300, 3)); // 400 ms after the last draw: held
  assert.equal(lines.length, 1);
  time = 1000;
  view.updateLast(bar(1300, 0.5)); // a second after the last draw: drawn, with the newest close
  assert.deepEqual(lines, ['M996.5 95L1000 5', 'M996.5 5L1000 95']);
  time = 1500;
  view.setBars(bars([1, 2, 3])); // a new bar: drawn at once
  assert.equal(lines.length, 3);
  view.updateLast(bar(1900, 4)); // appended as a new newest bar, but held
  time = 2500;
  view.updateLast(bar(1900, 5));
  assert.equal(lines.at(-1), 'M989.5 95L993 72.5L996.5 50L1000 5');
});

test('mode, trend and dim change nothing; destroy clears the line and stops drawing', () => {
  const shapes = [];
  const view = createSparklineView({ onDraw: (shape) => shapes.push(shape), now: () => 0 });
  view.setMode('candles');
  view.setTrend('up');
  view.setDim(true);
  assert.deepEqual(shapes, []);
  view.setBars(bars([1, 2]));
  view.destroy();
  view.setBars(bars([3, 4]));
  view.updateLast(bar(5000, 9));
  view.destroy();
  assert.equal(shapes.length, 2);
  assert.equal(shapes[0].line, 'M996.5 95L1000 5');
  assert.deepEqual(shapes[1], EMPTY_SHAPE);
});
