import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FAST_PERIOD, SLOW_PERIOD, averageLines, ema, newestAverages, nextEma } from '../src/averages.js';

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);
const flat = (time, close) => ({ time, open: close, high: close, low: close, close });

test('the two periods are 9 and 21', () => {
  assert.equal(FAST_PERIOD, 9);
  assert.equal(SLOW_PERIOD, 21);
});

test('ema gives one value per input, seeded with the first value', () => {
  // Period 3: k = 2 / 4 = 0.5.
  const values = ema([10, 20, 30, 30], 3);
  assert.equal(values.length, 4);
  assert.deepEqual(values, [10, 15, 22.5, 26.25]);
});

test('ema of an empty input is empty', () => {
  assert.deepEqual(ema([], 9), []);
});

test('a steady price has an average equal to it', () => {
  for (const value of ema(Array(50).fill(42), 21)) near(value, 42);
});

test('a bad value is skipped by carrying the previous average', () => {
  assert.deepEqual(ema([10, Number.NaN, 20, null, 'x', Infinity, 30], 3), [10, 10, 15, 15, 15, 15, 22.5]);
});

test('bad values before the first good one have no average yet', () => {
  assert.deepEqual(ema([null, Number.NaN, 10, 20], 3), [null, null, 10, 15]);
});

test('a period that is not a whole number of at least 1 is refused', () => {
  for (const period of [0, -3, 2.5, Number.NaN, '9']) {
    assert.throws(() => ema([1, 2, 3], period), RangeError, String(period));
  }
});

test('nextEma is one step of ema', () => {
  assert.equal(nextEma(10, 20, 3), 15);
  assert.equal(nextEma(null, 20, 3), 20); // nothing before: the value seeds it
  assert.equal(nextEma(10, Number.NaN, 3), 10); // a bad value carries the previous one
  assert.equal(nextEma(null, null, 3), null);
});

test('averageLines turns bars into the chart\'s two point lists, from the closes', () => {
  const bars = Array.from({ length: 30 }, (_, index) => flat(1000 + index, 100 + index));
  const { fast, slow } = averageLines(bars);
  const closes = bars.map((bar) => bar.close);
  assert.deepEqual(
    fast,
    ema(closes, 9).map((value, index) => ({ time: bars[index].time, value })),
  );
  assert.deepEqual(
    slow,
    ema(closes, 21).map((value, index) => ({ time: bars[index].time, value })),
  );
});

test('averageLines can cut the lists to the newest bars while warming up on all of them', () => {
  const bars = Array.from({ length: 40 }, (_, index) => flat(1000 + index, 100 + (index % 7)));
  const whole = averageLines(bars);
  const cut = averageLines(bars, 10);
  assert.deepEqual(cut.fast, whole.fast.slice(-10));
  assert.deepEqual(cut.slow, whole.slow.slice(-10));
  assert.deepEqual(averageLines(bars, 0).fast, []);
  assert.deepEqual(averageLines(bars, 500).fast, whole.fast); // more than there are: all of them
});

test('averageLines leaves out bars with no average yet', () => {
  const bars = [{ time: 1, close: null }, flat(2, 10), flat(3, 20)];
  assert.deepEqual(averageLines(bars).fast.map((point) => point.time), [2, 3]);
  assert.deepEqual(averageLines([]), { fast: [], slow: [], before: null });
});

test('the newest point can be updated from the values before it', () => {
  const bars = Array.from({ length: 30 }, (_, index) => flat(1000 + index, 100 + index));
  const { before } = averageLines(bars);
  assert.equal(before.time, 1029);
  // The newest bar's close changed: the update equals a full recompute.
  const changed = [...bars.slice(0, -1), flat(1029, 140)];
  const full = averageLines(changed);
  assert.deepEqual(newestAverages(before, flat(1029, 140)), {
    fast: full.fast.at(-1),
    slow: full.slow.at(-1),
  });
});

test('a single bar seeds its own averages; another bar time cannot be updated cheaply', () => {
  const { before } = averageLines([flat(5, 50)]);
  assert.deepEqual(newestAverages(before, flat(5, 60)), {
    fast: { time: 5, value: 60 },
    slow: { time: 5, value: 60 },
  });
  assert.equal(newestAverages(before, flat(6, 60)), null);
  assert.equal(newestAverages(null, flat(5, 60)), null);
});
