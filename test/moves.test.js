import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CLOCK_STEP_MS,
  MOVE_COOLDOWN_MS,
  MOVE_SAMPLE_MS,
  MOVE_WINDOW_MS,
  createBigMoves,
  createMoveDetector,
} from '../src/moves.js';
import { createFakeClock } from './helpers/fakes.js';

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

test('the window, the cooldown and the thinning are the design numbers', () => {
  assert.equal(MOVE_WINDOW_MS, 60000);
  assert.equal(MOVE_COOLDOWN_MS, 60000);
  assert.equal(MOVE_SAMPLE_MS, 250);
});

test('a move smaller than the size reports nothing', () => {
  const moves = createMoveDetector({ percent: 0.5 });
  assert.equal(moves.push(100, 0), null);
  assert.equal(moves.push(100.4, 1000), null);
  assert.equal(moves.push(99.6, 2000), null);
});

test('a rise of at least the size from the oldest price in the window reports up, once', () => {
  const moves = createMoveDetector({ percent: 0.5 });
  moves.push(100, 0);
  moves.push(100.3, 10000);
  const move = moves.push(100.5, 20000);
  assert.equal(move.direction, 'up');
  near(move.percent, 0.5);
  assert.equal(moves.push(100.8, 21000), null);
});

test('a fall of at least the size reports down with the size of the fall', () => {
  const moves = createMoveDetector({ percent: 0.5 });
  moves.push(200, 0);
  const move = moves.push(198, 5000);
  assert.equal(move.direction, 'down');
  near(move.percent, 1);
});

test('only the last 60 s count: an older price has left the window', () => {
  const moves = createMoveDetector({ percent: 0.5 });
  moves.push(100, 0);
  // Exactly 60 s later the first price is still inside the window.
  assert.equal(moves.push(100.5, 60000).direction, 'up');

  const later = createMoveDetector({ percent: 0.5 });
  later.push(100, 0);
  assert.equal(later.push(100.6, 60001), null);
  // The window now starts at 100.6.
  assert.equal(later.push(100.9, 61000), null);
  assert.equal(later.push(101.2, 62000).direction, 'up');
});

test('after a report it stays quiet for 60 s, whichever way the price goes', () => {
  const moves = createMoveDetector({ percent: 0.5 });
  moves.push(100, 0);
  assert.equal(moves.push(100.5, 1000).direction, 'up');
  assert.equal(moves.push(102, 20000), null);
  assert.equal(moves.push(98, 40000), null);
  assert.equal(moves.push(98, 60999), null);
  assert.equal(moves.push(97, 61000).direction, 'down');
});

test('after the cooldown a new move is measured from the price that fired, not from before it', () => {
  const moves = createMoveDetector({ percent: 0.5 });
  moves.push(100, 0);
  assert.equal(moves.push(100.5, 1000).direction, 'up');
  // One long, slow climb: 0.4975% above the price that fired is not a new move.
  for (let time = 2000; time <= 61000; time += 1000) assert.equal(moves.push(100.5 + (time / 61000) * 0.5, time), null);
  assert.equal(moves.push(101.0, 61000), null);
  assert.equal(moves.push(101.01, 61000).direction, 'up');
});

test('the window starts again at the price that fired, so older prices never fire a second report', () => {
  // A cooldown shorter than the window shows it: without the fresh start, 100 at 0 s would still
  // be in the window when the cooldown ends.
  const moves = createMoveDetector({ percent: 0.5, cooldownMs: 30000 });
  moves.push(100, 0);
  assert.equal(moves.push(100.5, 1000).direction, 'up');
  assert.equal(moves.push(100.6, 31000), null);
  assert.equal(moves.push(101.01, 32000).direction, 'up');
});

test('a price that holds after a move never reports again', () => {
  const moves = createMoveDetector({ percent: 0.5 });
  moves.push(100, 0);
  assert.equal(moves.push(101, 1000).direction, 'up');
  for (let time = 2000; time <= 600000; time += 500) assert.equal(moves.push(101, time), null);
});

test('the size can change while it runs', () => {
  const moves = createMoveDetector({ percent: 1 });
  moves.push(100, 0);
  assert.equal(moves.push(100.5, 1000), null);
  moves.setPercent(0.25);
  assert.equal(moves.push(100.3, 2000).direction, 'up');
  // A size the option does not allow is not a size: the last good one stays.
  for (const bad of [0, -1, Number.NaN, Infinity, '0.5', null]) moves.setPercent(bad);
  const other = createMoveDetector({ percent: 0.25 });
  for (const bad of [0, -1, Number.NaN, Infinity, '0.5', null]) other.setPercent(bad);
  other.push(100, 0);
  assert.equal(other.push(100.25, 1000).direction, 'up');
});

test('a size that is not a number at the start falls back to 0.5%', () => {
  const moves = createMoveDetector({ percent: 'big' });
  moves.push(100, 0);
  assert.equal(moves.push(100.4, 1000), null);
  assert.equal(moves.push(100.5, 2000).direction, 'up');
});

test('bad prices and times are ignored, never thrown, and do not spoil the window', () => {
  const moves = createMoveDetector({ percent: 0.5 });
  moves.push(100, 0);
  for (const price of [Number.NaN, Infinity, -1, 0, '101', null, undefined]) {
    assert.equal(moves.push(price, 1000), null, String(price));
  }
  for (const time of [Number.NaN, Infinity, '1000', null, undefined]) {
    assert.equal(moves.push(150, time), null, String(time));
  }
  assert.equal(moves.push(100.5, 2000).direction, 'up');
});

test('a price a few seconds older than the newest one seen is ignored', () => {
  assert.equal(CLOCK_STEP_MS, 5000);
  const moves = createMoveDetector({ percent: 0.5 });
  moves.push(100, 10000);
  assert.equal(moves.push(90, 10000 - CLOCK_STEP_MS), null);
  assert.equal(moves.push(100.4, 11000), null);
  assert.equal(moves.push(100.5, 12000).direction, 'up');
});

// A time sync after sleep can set the clock back minutes. Before this, every later price was
// "older than the newest" until the clock caught up, so no pulse could fire for that long.
test('a clock set back more than a few seconds starts the coin over from the new time', () => {
  const clock = createFakeClock();
  const moves = createMoveDetector({ percent: 0.5 });
  clock.jump(600000);
  moves.push(100, clock.now());
  clock.jump(-5 * 60000); // set back five minutes
  assert.equal(moves.push(100, clock.now()), null); // the first price after the step starts the window
  clock.jump(10000);
  assert.equal(moves.push(100.5, clock.now()).direction, 'up');
});

test('a clock set back also ends a cooldown that would otherwise last minutes', () => {
  const clock = createFakeClock();
  const moves = createMoveDetector({ percent: 0.5 });
  clock.jump(600000);
  moves.push(100, clock.now());
  clock.jump(1000);
  assert.equal(moves.push(101, clock.now()).direction, 'up'); // quiet until 661 s
  clock.jump(-10 * 60000);
  moves.push(101, clock.now());
  clock.jump(1000);
  assert.equal(moves.push(102, clock.now()).direction, 'up');
});

test('memory stays small: at most one sample per 250 ms is kept', () => {
  const moves = createMoveDetector({ percent: 50 });
  for (let time = 0; time < 600000; time += 10) moves.push(100 + Math.sin(time) * 0.01, time);
  assert.ok(moves.size() <= MOVE_WINDOW_MS / MOVE_SAMPLE_MS + 1, `kept ${moves.size()}`);
  assert.ok(moves.size() >= 200, `kept ${moves.size()}`);
});

test('a price skipped by the thinning still counts as the newest price', () => {
  const moves = createMoveDetector({ percent: 0.5 });
  moves.push(100, 0);
  assert.equal(moves.push(100.5, 10).direction, 'up');
});

test('reset forgets the window and the cooldown', () => {
  const moves = createMoveDetector({ percent: 0.5 });
  moves.push(100, 0);
  assert.equal(moves.push(101, 1000).direction, 'up');
  moves.reset();
  assert.equal(moves.size(), 0);
  assert.equal(moves.push(101, 2000), null);
  assert.equal(moves.push(102, 3000).direction, 'up');
});

// The wall's big-move wiring: one detector per coin, the options, the pulse and the sound.
function bigMoves(options = {}) {
  let current = { bigMove: true, bigMovePercent: 0.5, sound: false, ...options };
  const pulses = [];
  const sounds = [];
  const watch = createBigMoves({
    ids: ['BTC-USD', 'SOL-USD'],
    options: () => current,
    pulse: (id, direction) => pulses.push([id, direction]),
    play: (name) => sounds.push(name),
  });
  const change = (key, value) => {
    current = { ...current, [key]: value };
    watch.optionsChanged(current, key);
  };
  return { watch, pulses, sounds, change };
}

test('a big move pulses its own row; another coin keeps its own window', () => {
  const { watch, pulses, sounds } = bigMoves();
  watch.push('BTC-USD', 100, 0);
  watch.push('SOL-USD', 50, 0);
  watch.push('SOL-USD', 50.1, 1000);
  watch.push('BTC-USD', 99.5, 1000);
  assert.deepEqual(pulses, [['BTC-USD', 'down']]);
  assert.deepEqual(sounds, []);
});

test('with sound on a big move also plays its direction', () => {
  const { watch, pulses, sounds } = bigMoves({ sound: true });
  watch.push('SOL-USD', 50, 0);
  watch.push('SOL-USD', 50.25, 1000);
  assert.deepEqual(pulses, [['SOL-USD', 'up']]);
  assert.deepEqual(sounds, ['up']);
});

test('with the big-move pulse off nothing is detected, pulsed or played', () => {
  const { watch, pulses, sounds, change } = bigMoves({ bigMove: false, sound: true });
  watch.push('BTC-USD', 100, 0);
  watch.push('BTC-USD', 110, 1000);
  assert.deepEqual(pulses, []);
  // Turned on, it starts from nothing: what came before does not fire.
  change('bigMove', true);
  watch.push('BTC-USD', 110, 2000);
  assert.deepEqual(pulses, []);
  watch.push('BTC-USD', 111, 3000);
  assert.deepEqual(pulses, [['BTC-USD', 'up']]);
  assert.deepEqual(sounds, ['up']);
});

test('turning the pulse off forgets every window', () => {
  const { watch, pulses, change } = bigMoves();
  watch.push('BTC-USD', 100, 0);
  change('bigMove', false);
  change('bigMove', true);
  watch.push('BTC-USD', 101, 1000);
  assert.deepEqual(pulses, []);
});

test('the size follows the option live', () => {
  const { watch, pulses, change } = bigMoves({ bigMovePercent: 1 });
  watch.push('BTC-USD', 100, 0);
  watch.push('BTC-USD', 100.5, 1000);
  assert.deepEqual(pulses, []);
  change('bigMovePercent', 0.25);
  watch.push('BTC-USD', 100.5, 2000);
  assert.deepEqual(pulses, [['BTC-USD', 'up']]);
});

test('fire runs the same pulse and sound as a detected move, for the debug handle', () => {
  const { watch, pulses, sounds, change } = bigMoves();
  watch.fire('SOL-USD', 'down');
  change('sound', true);
  watch.fire('BTC-USD', 'up');
  assert.deepEqual(pulses, [['SOL-USD', 'down'], ['BTC-USD', 'up']]);
  assert.deepEqual(sounds, ['up']);
  // Only a known coin and a direction.
  assert.equal(watch.fire('DOGE-USD', 'up'), false);
  assert.equal(watch.fire('BTC-USD', 'sideways'), false);
  assert.equal(pulses.length, 2);
});

test('an unknown coin or a bad price is ignored', () => {
  const { watch, pulses } = bigMoves();
  assert.doesNotThrow(() => watch.push('DOGE-USD', 1, 0));
  assert.doesNotThrow(() => watch.push('BTC-USD', Number.NaN, 0));
  assert.deepEqual(pulses, []);
});

test('a failing pulse does not stop the sound, and a failing sound does not stop the pulse', () => {
  const logged = [];
  const pulses = [];
  const watch = createBigMoves({
    ids: ['BTC-USD'],
    options: () => ({ bigMove: true, bigMovePercent: 0.5, sound: true }),
    pulse: () => {
      throw new Error('no row');
    },
    play: () => pulses.push('played'),
    logger: { error: (...args) => logged.push(args) },
  });
  assert.doesNotThrow(() => watch.fire('BTC-USD', 'up'));
  assert.deepEqual(pulses, ['played']);
  assert.equal(logged.length, 1);
});
