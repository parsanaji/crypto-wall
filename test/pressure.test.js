import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLOCK_STEP_MS, PRESSURE_WINDOW_MS, createPressure } from '../src/pressure.js';
import { createFakeClock } from './helpers/fakes.js';

test('the window is 60 s', () => {
  assert.equal(PRESSURE_WINDOW_MS, 60000);
});

test('with no trades there is nothing to read', () => {
  assert.deepEqual(createPressure().read(0), { buy: 0, sell: 0, ratio: null });
});

test('taker buy dollars against taker sell dollars, and the buy share', () => {
  const pressure = createPressure();
  pressure.add('buy', 400, 1000);
  pressure.add('buy', 220, 1500);
  pressure.add('sell', 380, 2000);
  assert.deepEqual(pressure.read(2500), { buy: 620, sell: 380, ratio: 0.62 });
});

test('only buys, or only sells, read 1 and 0', () => {
  const buys = createPressure();
  buys.add('buy', 10, 0);
  assert.equal(buys.read(0).ratio, 1);
  const sells = createPressure();
  sells.add('sell', 10, 0);
  assert.equal(sells.read(0).ratio, 0);
});

test('trades older than the last 60 s drop out', () => {
  const pressure = createPressure();
  pressure.add('buy', 100, 0);
  pressure.add('sell', 300, 30000);
  assert.deepEqual(pressure.read(59999), { buy: 100, sell: 300, ratio: 0.25 });
  assert.deepEqual(pressure.read(60000), { buy: 0, sell: 300, ratio: 0 });
  assert.deepEqual(pressure.read(90000), { buy: 0, sell: 0, ratio: null });
});

test('a trade a few seconds late still counts', () => {
  assert.equal(CLOCK_STEP_MS, 5000);
  const pressure = createPressure();
  pressure.add('buy', 100, 100000);
  pressure.add('sell', 100, 100000 - CLOCK_STEP_MS);
  assert.deepEqual(pressure.read(100000), { buy: 100, sell: 100, ratio: 0.5 });
});

// A time sync after sleep can set the clock back minutes. Before this, every trade after it was
// dropped as late and the reading skipped the newer buckets as the future, so the bar read `Buy —`
// until the clock caught up.
test('a trade after the clock was set back starts the sums over from the new time', () => {
  const clock = createFakeClock();
  const pressure = createPressure();
  clock.jump(600000);
  pressure.add('buy', 900, clock.now());
  clock.jump(-5 * 60000);
  pressure.add('sell', 100, clock.now());
  pressure.add('buy', 300, clock.now() + 500);
  clock.jump(1000);
  assert.deepEqual(pressure.read(clock.now()), { buy: 300, sell: 100, ratio: 0.75 });
});

test('a reading after the clock was set back forgets the sums from before', () => {
  const clock = createFakeClock();
  const pressure = createPressure();
  clock.jump(600000);
  pressure.add('buy', 900, clock.now());
  clock.jump(-5 * 60000);
  assert.deepEqual(pressure.read(clock.now()), { buy: 0, sell: 0, ratio: null });
  assert.equal(pressure.size(), 0);
  pressure.add('sell', 100, clock.now());
  assert.deepEqual(pressure.read(clock.now()), { buy: 0, sell: 100, ratio: 0 });
});

test('a reading a few seconds behind the newest trade keeps the sums', () => {
  const pressure = createPressure();
  pressure.add('buy', 100, 100000);
  assert.deepEqual(pressure.read(100000 - CLOCK_STEP_MS), { buy: 0, sell: 0, ratio: null }); // the bucket is ahead
  assert.deepEqual(pressure.read(100000), { buy: 100, sell: 0, ratio: 1 });
});

test('anything that is not a taker side, a dollar amount and a time is skipped', () => {
  const pressure = createPressure();
  for (const side of ['BUY', 'maker', null, undefined, 1]) pressure.add(side, 100, 0);
  for (const usd of [0, -5, Number.NaN, Infinity, '100', null]) pressure.add('buy', usd, 0);
  for (const time of [Number.NaN, Infinity, '0', null, undefined]) pressure.add('sell', 100, time);
  assert.deepEqual(pressure.read(0), { buy: 0, sell: 0, ratio: null });
  assert.deepEqual(pressure.read(Number.NaN), { buy: 0, sell: 0, ratio: null });
});

test('memory stays small: trades are summed into one-second buckets', () => {
  const pressure = createPressure();
  for (let time = 0; time < 600000; time += 7) pressure.add(time % 2 === 0 ? 'buy' : 'sell', 10, time);
  assert.ok(pressure.size() <= PRESSURE_WINDOW_MS / 1000 + 1, `kept ${pressure.size()}`);
  const { ratio } = pressure.read(600000);
  assert.ok(ratio > 0.45 && ratio < 0.55, String(ratio));
});
