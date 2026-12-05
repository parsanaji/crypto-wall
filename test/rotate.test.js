import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAUSE_MS, createRotator, nextCoin } from '../src/rotate.js';
import { createFakeClock } from './helpers/fakes.js';

const IDS = ['BTC-USD', 'SOL-USD', 'ZEC-USD'];

// ---- nextCoin: pure.

test('the next coin in list order, wrapping round', () => {
  assert.equal(nextCoin(IDS, 'BTC-USD'), 'SOL-USD');
  assert.equal(nextCoin(IDS, 'SOL-USD'), 'ZEC-USD');
  assert.equal(nextCoin(IDS, 'ZEC-USD'), 'BTC-USD');
});

test('from all coins shown, or an unknown coin, the first coin', () => {
  assert.equal(nextCoin(IDS, null), 'BTC-USD');
  assert.equal(nextCoin(IDS, 'DOGE-USD'), 'BTC-USD');
  assert.equal(nextCoin(['BTC-USD', 'SOL-USD'], 'SOL-USD'), 'BTC-USD');
});

test('fewer than two coins: nothing to rotate to', () => {
  assert.equal(nextCoin(['BTC-USD'], null), null);
  assert.equal(nextCoin(['BTC-USD'], 'BTC-USD'), null);
  assert.equal(nextCoin([], null), null);
  assert.equal(nextCoin(null, null), null);
});

// ---- The rotator, on a fake clock.

function setup({ ids = IDS, rotate = true, rotateSeconds = 30, solo = null } = {}) {
  const clock = createFakeClock();
  let options = { rotate, rotateSeconds };
  let current = solo;
  let allowed = true;
  const shown = [];
  const rotator = createRotator({
    ids,
    options: () => options,
    current: () => current,
    show: (id) => {
      shown.push(id);
      current = id;
    },
    canRun: () => allowed,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  return {
    clock,
    rotator,
    shown,
    setOptions(next, key) {
      options = { ...options, ...next };
      rotator.optionsChanged(options, key);
    },
    setAllowed(value) {
      allowed = value;
    },
    setCurrent(id) {
      current = id;
    },
  };
}

test('the pause is a minute', () => {
  assert.equal(PAUSE_MS, 60000);
});

test('on: every rotateSeconds the next coin, round and round', () => {
  const { clock, rotator, shown } = setup();
  rotator.start();
  clock.advance(29999);
  assert.deepEqual(shown, []);
  clock.advance(1);
  assert.deepEqual(shown, ['BTC-USD']);
  clock.advance(30000 * 3);
  assert.deepEqual(shown, ['BTC-USD', 'SOL-USD', 'ZEC-USD', 'BTC-USD']);
  assert.equal(clock.pending(), 1); // one timer at most
});

test('it takes the coin on screen from the getter, so a hand-picked coin goes on from there', () => {
  const { clock, rotator, shown, setCurrent } = setup();
  rotator.start();
  setCurrent('ZEC-USD');
  clock.advance(30000);
  assert.deepEqual(shown, ['BTC-USD']);
});

test('off: start does nothing and no timer runs', () => {
  const { clock, rotator, shown } = setup({ rotate: false });
  rotator.start();
  assert.equal(clock.pending(), 0);
  clock.advance(600000);
  assert.deepEqual(shown, []);
  assert.deepEqual(rotator.snapshot(), { running: false, nextAt: null, pausedUntil: null });
});

test('activity pauses it: the next step comes a minute after the newest activity, then the rhythm', () => {
  const { clock, rotator, shown } = setup();
  rotator.start(); // step due at 30 s
  clock.advance(20000);
  rotator.activity(); // at 20 s: nothing before 80 s
  assert.equal(rotator.snapshot().pausedUntil, 80000);
  clock.advance(40000); // 60 s
  rotator.activity(); // at 60 s: nothing before 120 s
  clock.advance(59999);
  assert.deepEqual(shown, []);
  clock.advance(1); // 120 s
  assert.deepEqual(shown, ['BTC-USD']);
  clock.advance(30000); // 150 s: the normal rhythm again
  assert.deepEqual(shown, ['BTC-USD', 'SOL-USD']);
  assert.equal(clock.pending(), 1);
});

test('activity long before the step does not delay it', () => {
  const { clock, rotator, shown } = setup({ rotateSeconds: 120 });
  rotator.start(); // due at 120 s
  rotator.activity(); // at 0: paused until 60 s
  clock.advance(120000);
  assert.deepEqual(shown, ['BTC-USD']);
});

test('canRun false skips the step and keeps the rhythm', () => {
  const { clock, rotator, shown, setAllowed } = setup();
  rotator.start();
  setAllowed(false);
  clock.advance(30000);
  assert.deepEqual(shown, []);
  assert.equal(rotator.snapshot().nextAt, 60000);
  setAllowed(true);
  clock.advance(30000);
  assert.deepEqual(shown, ['BTC-USD']);
  assert.equal(rotator.snapshot().nextAt, 90000);
});

test('turning it on starts the wait; off stops it', () => {
  const { clock, rotator, shown, setOptions } = setup({ rotate: false });
  rotator.start();
  clock.advance(10000);
  setOptions({ rotate: true }, 'rotate');
  assert.equal(rotator.snapshot().running, true);
  assert.equal(rotator.snapshot().nextAt, 40000);
  clock.advance(30000);
  assert.deepEqual(shown, ['BTC-USD']);
  setOptions({ rotate: false }, 'rotate');
  assert.equal(clock.pending(), 0);
  assert.deepEqual(rotator.snapshot(), { running: false, nextAt: null, pausedUntil: null });
  clock.advance(600000);
  assert.deepEqual(shown, ['BTC-USD']);
});

test('the press that turns it on does not pause it', () => {
  const { clock, rotator, shown, setOptions } = setup({ rotate: false });
  rotator.start();
  rotator.activity(); // the R key or the switch's click
  setOptions({ rotate: true }, 'rotate');
  clock.advance(30000);
  assert.deepEqual(shown, ['BTC-USD']);
});

test('a new rotateSeconds restarts the wait', () => {
  const { clock, rotator, shown, setOptions } = setup();
  rotator.start();
  clock.advance(20000);
  setOptions({ rotateSeconds: 15 }, 'rotateSeconds');
  assert.equal(rotator.snapshot().nextAt, 35000);
  clock.advance(15000);
  assert.deepEqual(shown, ['BTC-USD']);
  clock.advance(15000);
  assert.deepEqual(shown, ['BTC-USD', 'SOL-USD']);
  assert.equal(clock.pending(), 1);
});

test('other options and a new rotateSeconds while off change nothing', () => {
  const { clock, rotator, setOptions } = setup({ rotate: false });
  rotator.start();
  setOptions({ rotateSeconds: 60 }, 'rotateSeconds');
  setOptions({ sound: true }, 'sound');
  assert.equal(clock.pending(), 0);
  const on = setup();
  on.rotator.start();
  on.setOptions({ sound: true }, 'sound');
  assert.equal(on.rotator.snapshot().nextAt, 30000);
});

test('a step that finds the option off shows nothing and stops the timer', () => {
  const { clock, rotator, shown, setOptions } = setup();
  rotator.start();
  setOptions({ rotate: false }, 'sound'); // changed without the rotate key reaching the rotator
  clock.advance(30000);
  assert.deepEqual(shown, []);
  assert.equal(clock.pending(), 0);
  assert.equal(rotator.snapshot().running, false);
});

test('fewer than two coins: never runs', () => {
  const { clock, rotator, shown } = setup({ ids: ['BTC-USD'] });
  rotator.start();
  clock.advance(600000);
  assert.deepEqual(shown, []);
  assert.equal(clock.pending(), 0);
  assert.equal(rotator.snapshot().running, false);
  assert.equal(rotator.stepNow(), false);
});

test('stop ends it; start begins again', () => {
  const { clock, rotator, shown } = setup();
  rotator.start();
  rotator.stop();
  assert.equal(clock.pending(), 0);
  clock.advance(600000);
  assert.deepEqual(shown, []);
  rotator.start();
  clock.advance(30000);
  assert.deepEqual(shown, ['BTC-USD']);
});

test('the snapshot says when the next step is due and until when it is paused', () => {
  const { clock, rotator } = setup();
  rotator.start();
  clock.advance(5000);
  rotator.activity();
  assert.deepEqual(rotator.snapshot(), { running: true, nextAt: 30000, pausedUntil: 65000 });
  clock.advance(25000); // the step at 30 s waits for the pause
  assert.deepEqual(rotator.snapshot(), { running: true, nextAt: 65000, pausedUntil: 65000 });
  clock.advance(35000);
  assert.deepEqual(rotator.snapshot(), { running: true, nextAt: 95000, pausedUntil: null });
});

test('stepNow runs one step at once, ignoring the pause, then the rhythm starts again from there', () => {
  const { clock, rotator, shown, setAllowed } = setup();
  rotator.start();
  clock.advance(10000);
  rotator.activity();
  assert.equal(rotator.stepNow(), true);
  assert.deepEqual(shown, ['BTC-USD']);
  assert.equal(rotator.snapshot().nextAt, 40000);
  assert.equal(clock.pending(), 1);
  setAllowed(false);
  assert.equal(rotator.stepNow(), false);
  assert.deepEqual(shown, ['BTC-USD']);
});

test('stepNow does nothing while the option is off', () => {
  const { rotator, shown } = setup({ rotate: false });
  assert.equal(rotator.stepNow(), false);
  assert.deepEqual(shown, []);
});
