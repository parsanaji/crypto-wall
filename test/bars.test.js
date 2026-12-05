import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADVANCE_GRACE_MS, createSeries } from '../src/bars.js';

const T0 = Date.UTC(2026, 9, 14); // midnight: a bucket boundary for every size
const S0 = T0 / 1000;
const trade = (offsetMs, price) => ({ price, time: T0 + offsetMs });
const bar = (time, open, high, low, close) => ({ time, open, high, low, close });
const flat = (time, price) => bar(time, price, price, price, price);

test('the first trade opens a bar at the start of its second', () => {
  const series = createSeries({ intervalSec: 1, cap: 10 });
  assert.equal(series.fold(trade(400, 100)), 'added');
  assert.deepEqual(series.bars(), [flat(S0, 100)]);
});

test('trades inside the forming bar move its high, low and close, not its open', () => {
  const series = createSeries({ intervalSec: 1, cap: 10 });
  series.fold(trade(100, 100));
  assert.equal(series.fold(trade(300, 105)), 'updated');
  assert.equal(series.fold(trade(600, 98)), 'updated');
  assert.equal(series.fold(trade(999, 101)), 'updated');
  assert.deepEqual(series.bars(), [bar(S0, 100, 105, 98, 101)]);
});

test('a trade in the next bucket closes the bar and opens a new one at its own price', () => {
  const series = createSeries({ intervalSec: 1, cap: 10 });
  series.fold(trade(100, 100));
  series.fold(trade(900, 102));
  assert.equal(series.fold(trade(1000, 103)), 'added');
  assert.deepEqual(series.bars(), [bar(S0, 100, 102, 100, 102), flat(S0 + 1, 103)]);
});

test('quiet buckets between two trades become flat bars at the last close', () => {
  const series = createSeries({ intervalSec: 1, cap: 10 });
  series.fold(trade(0, 100));
  series.fold(trade(3500, 104));
  assert.deepEqual(series.bars(), [flat(S0, 100), flat(S0 + 1, 100), flat(S0 + 2, 100), flat(S0 + 3, 104)]);
});

test('larger sizes bucket by their own length', () => {
  const series = createSeries({ intervalSec: 60, cap: 10 });
  series.fold(trade(59_999, 100));
  series.fold(trade(125_000, 101));
  assert.deepEqual(
    series.bars().map((b) => b.time),
    [S0, S0 + 60, S0 + 120],
  );
});

test('advanceTo fills only buckets that ended at least the grace period ago', () => {
  const series = createSeries({ intervalSec: 1, cap: 10 });
  series.fold(trade(200, 100));
  assert.equal(ADVANCE_GRACE_MS, 1000);
  assert.equal(series.advanceTo(T0 + 2999), 0); // second 1 ended 999 ms ago
  assert.equal(series.advanceTo(T0 + 3000), 1);
  assert.deepEqual(series.last(), flat(S0 + 1, 100));
  assert.equal(series.advanceTo(T0 + 5000), 2);
  assert.equal(series.size(), 4);
});

test('advanceTo does nothing before the first trade or with a bad time', () => {
  const series = createSeries({ intervalSec: 1, cap: 10 });
  assert.equal(series.advanceTo(T0 + 60_000), 0);
  series.fold(trade(0, 100));
  assert.equal(series.advanceTo(NaN), 0);
  assert.equal(series.size(), 1);
});

test('a trade older than the forming bar is dropped and reported late', () => {
  const series = createSeries({ intervalSec: 1, cap: 10 });
  series.fold(trade(0, 100));
  series.fold(trade(2000, 101));
  const before = series.bars();
  assert.equal(series.fold(trade(1500, 999)), 'late');
  assert.deepEqual(series.bars(), before);
});

test('trades without a positive price or a real time are ignored', () => {
  const series = createSeries({ intervalSec: 1, cap: 10 });
  const bad = [
    null,
    {},
    { price: 0, time: T0 },
    { price: -1, time: T0 },
    { price: NaN, time: T0 },
    { price: 100, time: NaN },
    { price: '100', time: T0 },
  ];
  for (const value of bad) assert.equal(series.fold(value), 'ignored');
  assert.equal(series.size(), 0);
});

test('trades timed outside 2009 to 2100 are ignored', () => {
  const outside = [
    Number('9223372036854775807'), // a malformed Binance T: past 2^53 the gap fill never advances
    0,
    Date.UTC(2008, 11, 31, 23, 59, 59, 999),
    Date.UTC(2100, 0, 1),
  ];
  for (const time of outside) {
    assert.equal(createSeries({ intervalSec: 1, cap: 10 }).fold({ price: 100, time }), 'ignored', `time ${time}`);
  }
  assert.equal(createSeries({ intervalSec: 1, cap: 10 }).fold({ price: 100, time: Date.UTC(2009, 0, 1) }), 'added');
  assert.equal(createSeries({ intervalSec: 1, cap: 10 }).fold({ price: 100, time: Date.UTC(2100, 0, 1) - 1 }), 'added');

  const series = createSeries({ intervalSec: 1, cap: 800 });
  series.fold(trade(0, 100));
  assert.equal(series.fold({ price: 101, time: Number('9223372036854775807') }), 'ignored');
  assert.deepEqual(series.bars(), [flat(S0, 100)]);
});

test('past the cap the oldest bars are dropped', () => {
  const series = createSeries({ intervalSec: 1, cap: 3 });
  for (let second = 0; second < 5; second += 1) series.fold(trade(second * 1000, 100 + second));
  assert.deepEqual(
    series.bars().map((b) => b.close),
    [102, 103, 104],
  );
});

test('a gap longer than the cap fills at most cap bars and leaves no hole', () => {
  const series = createSeries({ intervalSec: 1, cap: 5 });
  series.fold(trade(0, 100));
  series.fold(trade(8 * 3600 * 1000, 120)); // the laptop slept for 8 hours
  const times = series.bars().map((b) => b.time);
  assert.equal(times.length, 5);
  for (let i = 1; i < times.length; i += 1) assert.equal(times[i] - times[i - 1], 1);
  assert.equal(series.last().close, 120);
});

test('replaceWith takes history oldest first, fills its gaps and keeps the newest bars', () => {
  const series = createSeries({ intervalSec: 60, cap: 4 });
  series.fold(trade(0, 1)); // replaced by the history
  series.replaceWith([
    bar(S0, 10, 12, 9, 11),
    bar(S0 + 120, 11, 13, 10, 12),
    bar(S0 + 180, 12, 14, 11, 13),
    bar(S0 + 240, 13, 15, 12, 14),
  ]);
  assert.deepEqual(series.bars(), [
    flat(S0 + 60, 11),
    bar(S0 + 120, 11, 13, 10, 12),
    bar(S0 + 180, 12, 14, 11, 13),
    bar(S0 + 240, 13, 15, 12, 14),
  ]);
});

test('replaceWith skips bad, duplicate and out-of-order rows', () => {
  const series = createSeries({ intervalSec: 1, cap: 10 });
  series.replaceWith([
    flat(S0, 1),
    null,
    flat(S0, 2),
    flat(S0 - 1, 3),
    { time: S0 + 1, open: 4, high: NaN, low: 4, close: 4 },
    flat(S0 + 1, 5),
  ]);
  assert.deepEqual(series.bars(), [flat(S0, 1), flat(S0 + 1, 5)]);
});

test('replaceWith skips rows timed outside 2009 to 2100', () => {
  const series = createSeries({ intervalSec: 1, cap: 10 });
  series.replaceWith([flat(0, 1), flat(S0, 2), flat(Date.UTC(2100, 0, 1) / 1000, 3), flat(9223372036854775, 4)]);
  assert.deepEqual(series.bars(), [flat(S0, 2)]);
});

test('a history gap longer than the cap keeps only the bars after it', () => {
  const series = createSeries({ intervalSec: 1, cap: 3 });
  series.replaceWith([flat(S0, 1), flat(S0 + 100, 2), flat(S0 + 101, 3)]);
  assert.deepEqual(series.bars(), [flat(S0 + 100, 2), flat(S0 + 101, 3)]);
});

test('trades buffered during a history load fold on top of it', () => {
  const series = createSeries({ intervalSec: 1, cap: 10 });
  series.replaceWith([flat(S0, 100), flat(S0 + 1, 101)]);
  assert.equal(series.fold(trade(1500, 103)), 'updated'); // inside the newest history bar
  assert.equal(series.fold(trade(500, 99)), 'late'); // already counted by the history
  assert.equal(series.fold(trade(2100, 104)), 'added');
  assert.deepEqual(series.bars(), [flat(S0, 100), bar(S0 + 1, 101, 103, 101, 103), flat(S0 + 2, 104)]);
});

test('bars and last are copies the caller cannot change', () => {
  const series = createSeries({ intervalSec: 1, cap: 10 });
  series.fold(trade(0, 100));
  series.bars()[0].close = 1;
  series.last().close = 2;
  assert.equal(series.last().close, 100);
  assert.equal(createSeries({ intervalSec: 1, cap: 10 }).last(), null);
});
