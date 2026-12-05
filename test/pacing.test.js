import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REPAINT_INTERVAL_MS, TINT_FLIP_MS, createRepaintGate, createTintLimiter } from '../src/pacing.js';
import { createFakeClock } from './helpers/fakes.js';

function setupGate() {
  const clock = createFakeClock();
  const paints = [];
  const gate = createRepaintGate({
    paint: (value) => paints.push({ at: clock.now(), value }),
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  return { clock, paints, gate };
}

function setupTint() {
  const clock = createFakeClock();
  return { clock, tint: createTintLimiter({ now: clock.now }) };
}

test('the first price paints immediately', () => {
  const { gate, paints } = setupGate();
  gate.push(100);
  assert.deepEqual(paints, [{ at: 0, value: 100 }]);
});

test('prices inside the next 250 ms are held and the newest paints when it ends', () => {
  const { clock, gate, paints } = setupGate();
  gate.push(100);
  clock.advance(50);
  gate.push(101);
  clock.advance(50);
  gate.push(102);
  clock.advance(149);
  assert.equal(paints.length, 1);
  clock.advance(1);
  assert.deepEqual(paints, [
    { at: 0, value: 100 },
    { at: 250, value: 102 },
  ]);
  clock.advance(1000);
  assert.equal(paints.length, 2);
});

test('a price after a quiet spell paints immediately again', () => {
  const { clock, gate, paints } = setupGate();
  gate.push(100);
  clock.advance(REPAINT_INTERVAL_MS);
  gate.push(101);
  assert.deepEqual(paints.at(-1), { at: 250, value: 101 });
});

test('a fast stream repaints at most 4 times per second and the last price lands', () => {
  const { clock, gate, paints } = setupGate();
  for (let ms = 0; ms < 1000; ms += 10) {
    gate.push(ms);
    clock.advance(10);
  }
  clock.advance(REPAINT_INTERVAL_MS);
  const gaps = paints.slice(1).map((paint, index) => paint.at - paints[index].at);
  assert.ok(gaps.every((gap) => gap >= REPAINT_INTERVAL_MS), `gaps were ${gaps}`);
  assert.equal(paints.length, 5);
  assert.equal(paints.at(-1).value, 990);
});

test('cancel drops the held price and its timer', () => {
  const { clock, gate, paints } = setupGate();
  gate.push(100);
  gate.push(101);
  gate.cancel();
  assert.equal(clock.pending(), 0);
  clock.advance(1000);
  assert.equal(paints.length, 1);
});

test('a clock that steps backwards cannot hold a price longer than one interval', () => {
  const { clock, gate, paints } = setupGate();
  clock.advance(10000);
  gate.push(100);
  clock.jump(-9000);
  gate.push(101);
  clock.advance(REPAINT_INTERVAL_MS);
  assert.equal(paints.at(-1).value, 101);
});

test('a rise tints up and a fall tints down', () => {
  const { clock, tint } = setupTint();
  assert.equal(tint.next(100, 101), 'up');
  clock.advance(TINT_FLIP_MS);
  assert.equal(tint.next(101, 100), 'down');
});

test('an unchanged or unknown price leaves the tint alone', () => {
  const { tint } = setupTint();
  assert.equal(tint.next(100, 100), null);
  assert.equal(tint.next(null, 100), null);
  assert.equal(tint.next(100, NaN), null);
});

test('a flip inside 500 ms is skipped, then allowed once 500 ms have passed', () => {
  const { clock, tint } = setupTint();
  assert.equal(tint.next(100, 101), 'up');
  clock.advance(100);
  assert.equal(tint.next(101, 100), null);
  assert.equal(tint.next(100, 102), 'up');
  clock.advance(TINT_FLIP_MS - 100);
  assert.equal(tint.next(102, 101), 'down');
});

test('the tint flips at most twice per second in a choppy market', () => {
  const { clock, tint } = setupTint();
  let price = 100;
  let shown = null;
  let flips = 0;
  for (let ms = 0; ms < 3000; ms += 50) {
    const step = (ms / 50) % 2 === 0 ? 1 : -1;
    const result = tint.next(price, price + step);
    price += step;
    if (result !== null && result !== shown) {
      shown = result;
      flips += 1;
    }
    clock.advance(50);
  }
  assert.ok(flips <= 6, `${flips} flips in 3 s`);
  assert.ok(flips >= 4, `${flips} flips in 3 s`);
});

test('a clock that steps backwards does not freeze the tint', () => {
  const { clock, tint } = setupTint();
  clock.advance(10000);
  assert.equal(tint.next(100, 101), 'up');
  clock.jump(-9000);
  assert.equal(tint.next(101, 100), 'down');
});
