import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPARE_INTERVALS,
  COMPARE_FALLBACK_COLORS,
  COMPARE_KEY,
  DEFAULT_COMPARE,
  colorDistance,
  compareColors,
  compareLegend,
  comparePoints,
  compareWindowStart,
  formatPercent,
  normalizeCompare,
  percentDirection,
  readCompare,
  writeCompare,
} from '../src/compare.js';
import { INTERVALS, intervalById } from '../src/intervals.js';
import { ZOOM_LEVELS, zoomBars } from '../src/zoom.js';

const bar = (time, close) => ({ time, open: close, high: close, low: close, close });

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
}

// ---- Sizes and the saved state.

test('compare offers every chart size but 1s, in order', () => {
  assert.deepEqual(
    COMPARE_INTERVALS.map((interval) => interval.id),
    ['1m', '5m', '15m', '1h', '1d'],
  );
  assert.equal(COMPARE_INTERVALS.length, INTERVALS.length - 1);
});

test('the default: off, 5m, the whole view', () => {
  assert.equal(COMPARE_KEY, 'crypto-wall.compare');
  assert.deepEqual(DEFAULT_COMPARE, { on: false, interval: '5m', zoom: 0 });
  assert.deepEqual(readCompare(null), { on: false, interval: '5m', zoom: 0 });
  assert.deepEqual(readCompare(memoryStorage()), { on: false, interval: '5m', zoom: 0 });
});

test('each field falls back on its own', () => {
  assert.deepEqual(normalizeCompare({ on: 'yes', interval: '1h', zoom: 2 }), { on: false, interval: '1h', zoom: 2 });
  assert.deepEqual(normalizeCompare({ on: true, interval: '1s', zoom: 2 }), { on: true, interval: '5m', zoom: 2 });
  assert.deepEqual(normalizeCompare({ on: true, interval: '15m', zoom: 9 }), { on: true, interval: '15m', zoom: 0 });
  assert.deepEqual(normalizeCompare({ on: true, interval: 5, zoom: 1.5 }), { on: true, interval: '5m', zoom: 0 });
  assert.deepEqual(normalizeCompare(null), DEFAULT_COMPARE);
  assert.deepEqual(normalizeCompare('on'), DEFAULT_COMPARE);
  assert.deepEqual(normalizeCompare([]), DEFAULT_COMPARE);
});

test('a saved state round-trips', () => {
  const storage = memoryStorage();
  assert.equal(writeCompare(storage, { on: true, interval: '1d', zoom: 4 }), true);
  assert.deepEqual(JSON.parse(storage.data.get(COMPARE_KEY)), { on: true, interval: '1d', zoom: 4 });
  assert.deepEqual(readCompare(storage), { on: true, interval: '1d', zoom: 4 });
});

test('a bad saved value reads as the default; writing normalizes', () => {
  assert.deepEqual(readCompare(memoryStorage({ [COMPARE_KEY]: '{not json' })), DEFAULT_COMPARE);
  assert.deepEqual(readCompare(memoryStorage({ [COMPARE_KEY]: '42' })), DEFAULT_COMPARE);
  const storage = memoryStorage();
  writeCompare(storage, { on: 1, interval: '1s', zoom: -1, extra: 'x' });
  assert.deepEqual(JSON.parse(storage.data.get(COMPARE_KEY)), DEFAULT_COMPARE);
});

test('storage that throws or is missing never throws', () => {
  const broken = {
    getItem() {
      throw new Error('blocked');
    },
    setItem() {
      throw new Error('blocked');
    },
  };
  assert.deepEqual(readCompare(broken), DEFAULT_COMPARE);
  assert.equal(writeCompare(broken, { on: true, interval: '1m', zoom: 1 }), false);
  assert.equal(writeCompare(null, { on: true, interval: '1m', zoom: 1 }), false);
});

// ---- The window.

test('the window starts zoomBars - 1 bars before the newest bar over all coins', () => {
  const size = intervalById('5m');
  for (let level = 0; level < ZOOM_LEVELS.length; level += 1) {
    const expected = 3_000_000 - (zoomBars(size, level) - 1) * 300;
    assert.equal(compareWindowStart([2_999_700, 3_000_000, null], size, level), expected, `level ${level}`);
  }
  // 300 bars at level 0, 30 at level 4.
  assert.equal(compareWindowStart([3_000_000], size, 0), 3_000_000 - 299 * 300);
  assert.equal(compareWindowStart([3_000_000], size, 4), 3_000_000 - 29 * 300);
});

test('the window follows the size', () => {
  assert.equal(compareWindowStart([86400 * 100], intervalById('1d'), 0), 86400 * 100 - 299 * 86400);
  assert.equal(compareWindowStart([6000], intervalById('1m'), 3), 6000 - 59 * 60);
});

test('no window while no coin has a bar', () => {
  assert.equal(compareWindowStart([], intervalById('5m'), 0), null);
  assert.equal(compareWindowStart([null, undefined, Number.NaN], intervalById('5m'), 0), null);
});

// ---- Points.

test('points are the percent change from the first bar in the window; the first is 0', () => {
  const bars = [bar(100, 50), bar(200, 100), bar(300, 101), bar(400, 99)];
  assert.deepEqual(comparePoints(bars, 200), [
    { time: 200, value: 0 },
    { time: 300, value: 1 },
    { time: 400, value: -1 },
  ]);
  const all = comparePoints(bars, 0);
  assert.equal(all[0].value, 0);
  assert.equal(all[1].value, 100);
});

test('a coin whose first bar comes after the start takes its own first bar as the base', () => {
  const points = comparePoints([bar(500, 10), bar(600, 11)], 100);
  assert.equal(points[0].time, 500);
  assert.equal(points[0].value, 0);
  assert.ok(Math.abs(points[1].value - 10) < 1e-9);
});

test('bars without a finite positive close are skipped, also as the base', () => {
  const bars = [bar(100, 0), bar(200, Number.NaN), bar(300, 20), { time: 400, close: -5 }, bar(500, 22), { time: 600 }];
  const points = comparePoints(bars, 100);
  assert.deepEqual(
    points.map((point) => point.time),
    [300, 500],
  );
  assert.equal(points[0].value, 0);
  assert.ok(Math.abs(points[1].value - 10) < 1e-9);
});

test('no bar in the window, no bars, or no window: no points', () => {
  assert.deepEqual(comparePoints([bar(100, 1), bar(200, 2)], 300), []);
  assert.deepEqual(comparePoints([], 0), []);
  assert.deepEqual(comparePoints([bar(100, 1)], null), []);
  assert.deepEqual(comparePoints(null, 0), []);
});

// ---- Legend and text.

const COINS = [
  { id: 'BTC-USD', symbol: 'BTC', accent: '#F7931A' },
  { id: 'SOL-USD', symbol: 'SOL', accent: '#9945FF' },
  { id: 'ZEC-USD', symbol: 'ZEC', accent: '#F4B728' },
];

test('the legend gives each coin its newest percent and direction, in list order', () => {
  const points = new Map([
    ['BTC-USD', [{ time: 1, value: 0 }, { time: 2, value: 1.24 }]],
    ['SOL-USD', [{ time: 1, value: 0 }, { time: 2, value: -0.38 }]],
    ['ZEC-USD', [{ time: 1, value: 0 }, { time: 2, value: 0.001 }]],
  ]);
  assert.deepEqual(compareLegend(COINS, points), [
    { id: 'BTC-USD', symbol: 'BTC', accent: '#F7931A', percent: 1.24, direction: 'up' },
    { id: 'SOL-USD', symbol: 'SOL', accent: '#9945FF', percent: -0.38, direction: 'down' },
    { id: 'ZEC-USD', symbol: 'ZEC', accent: '#F4B728', percent: 0.001, direction: 'flat' },
  ]);
});

test('a coin without points has no percent', () => {
  const legend = compareLegend(COINS, new Map([['BTC-USD', []]]));
  assert.deepEqual(
    legend.map(({ percent, direction }) => [percent, direction]),
    [
      [null, 'flat'],
      [null, 'flat'],
      [null, 'flat'],
    ],
  );
  // A plain object of lists works too.
  assert.equal(compareLegend(COINS, { 'SOL-USD': [{ time: 5, value: 2 }] })[1].percent, 2);
});

test('at a time, the legend reads each coin at its last point at or before it', () => {
  const points = new Map([
    ['BTC-USD', [{ time: 10, value: 0 }, { time: 20, value: 1 }, { time: 30, value: 2 }]],
    ['SOL-USD', [{ time: 10, value: 0 }, { time: 30, value: -3 }]],
    ['ZEC-USD', [{ time: 25, value: 0 }, { time: 30, value: 5 }]],
  ]);
  assert.deepEqual(
    compareLegend(COINS, points, 20).map((entry) => entry.percent),
    [1, 0, null],
  );
  assert.deepEqual(
    compareLegend(COINS, points, 30).map((entry) => entry.percent),
    [2, -3, 5],
  );
  assert.deepEqual(
    compareLegend(COINS, points, 5).map((entry) => entry.percent),
    [null, null, null],
  );
});

test('directions follow what the text shows (two decimals)', () => {
  assert.equal(percentDirection(0.005), 'up');
  assert.equal(percentDirection(0.004), 'flat');
  assert.equal(percentDirection(-0.004), 'flat');
  assert.equal(percentDirection(-0.4), 'down');
  assert.equal(percentDirection(null), 'flat');
});

test('formatPercent: sign, two decimals, the wall minus sign, a dash for nothing', () => {
  assert.equal(formatPercent(1.234), '+1.23%');
  assert.equal(formatPercent(-0.4), '−0.40%');
  assert.equal(formatPercent(0), '0.00%');
  assert.equal(formatPercent(-0.001), '0.00%');
  assert.equal(formatPercent(0.004), '0.00%');
  assert.equal(formatPercent(12.5), '+12.50%');
  assert.equal(formatPercent(null), '—');
  assert.equal(formatPercent(undefined), '—');
  assert.equal(formatPercent(Number.NaN), '—');
  assert.equal(formatPercent(Infinity), '—');
});

// ---- Line colours: two coins whose accents are nearly the same get told apart.
const coin = (symbol, accent) => ({ id: `${symbol}-USD`, symbol, accent });
const BTC = coin('BTC', '#F7931A');
const SOL = coin('SOL', '#14F195');
const ZEC = coin('ZEC', '#F4B728');
const ETH = coin('ETH', '#627EEA');
const DOGE = coin('DOGE', '#C2A633');

test('colour distance is the straight RGB distance; BTC and ZEC are close, SOL and ETH far apart', () => {
  assert.equal(colorDistance('#000000', '#000000'), 0);
  assert.ok(Math.abs(colorDistance('#F7931A', '#F4B728') - 38.74) < 0.01);
  assert.ok(Math.abs(colorDistance('#F7931A', '#C2A633') - 61.6) < 0.01);
  assert.ok(colorDistance('#14F195', '#627EEA') > 100);
  assert.equal(colorDistance('#F7931A', 'orange'), Infinity);
});

test('BTC, SOL and ZEC: ZEC gets the first fallback colour, BTC and SOL keep their accents', () => {
  const colors = compareColors([BTC, SOL, ZEC]);
  assert.ok(colors instanceof Map);
  assert.deepEqual([...colors], [
    ['BTC-USD', '#F7931A'],
    ['SOL-USD', '#14F195'],
    ['ZEC-USD', COMPARE_FALLBACK_COLORS[0]],
  ]);
  assert.equal(COMPARE_FALLBACK_COLORS[0], '#E8EAED');
});

test('four distinct coins keep their accents', () => {
  const colors = compareColors([BTC, SOL, ETH, coin('XRP', '#E84142')]);
  assert.deepEqual([...colors.values()], ['#F7931A', '#14F195', '#627EEA', '#E84142']);
});

test('BTC and DOGE are close enough to change too', () => {
  assert.equal(compareColors([BTC, DOGE]).get('DOGE-USD'), COMPARE_FALLBACK_COLORS[0]);
});

test('three near-identical coins all come out different, and far enough apart', () => {
  const coins = [BTC, ZEC, coin('ORA', '#F5A020')];
  const colors = [...compareColors(coins).values()];
  assert.equal(colors[0], '#F7931A');
  assert.equal(new Set(colors).size, 3);
  for (let i = 0; i < colors.length; i += 1) {
    for (let j = i + 1; j < colors.length; j += 1) assert.ok(colorDistance(colors[i], colors[j]) >= 70);
  }
});

test('a fallback colour too close to a later coin\'s accent is skipped', () => {
  // The first fallback (#E8EAED, a light grey) would sit next to the grey coin coming after.
  const colors = compareColors([BTC, ZEC, coin('GRY', '#E0E0E0')]);
  assert.equal(colors.get('ZEC-USD'), COMPARE_FALLBACK_COLORS[1]);
  assert.equal(colors.get('GRY-USD'), '#E0E0E0');
});

test('one coin keeps its accent; an empty or broken list gives an empty map', () => {
  assert.deepEqual([...compareColors([ZEC])], [['ZEC-USD', '#F4B728']]);
  assert.equal(compareColors([]).size, 0);
  assert.equal(compareColors(null).size, 0);
  // An entry without an id is skipped; an accent that is not #RRGGBB is kept as it is.
  assert.deepEqual([...compareColors([null, { id: 'X-USD', accent: 'orange' }, BTC])], [
    ['X-USD', 'orange'],
    ['BTC-USD', '#F7931A'],
  ]);
});
