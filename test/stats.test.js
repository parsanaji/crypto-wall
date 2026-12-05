import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STAT_ORDER, createStatsPainter, dayRangeLine, nextStatKey, pressureLine, rangePosition } from '../src/stats.js';
import { createFakeClock } from './helpers/fakes.js';

test('the lines are listed in their screen order', () => {
  assert.deepEqual(STAT_ORDER, ['dayRange', 'pressure', 'holdings']);
});

test('a new line goes in front of the nearest later line, whatever order the lines came in', () => {
  assert.equal(nextStatKey([], 'pressure'), null);
  assert.equal(nextStatKey(['holdings'], 'pressure'), 'holdings');
  // The case that went wrong: holdings first, then pressure, then the day range.
  assert.equal(nextStatKey(['holdings', 'pressure'], 'dayRange'), 'pressure');
  assert.equal(nextStatKey(['pressure', 'holdings'], 'dayRange'), 'pressure');
  assert.equal(nextStatKey(['dayRange', 'holdings'], 'pressure'), 'holdings');
  assert.equal(nextStatKey(['dayRange', 'pressure'], 'holdings'), null);
  assert.equal(nextStatKey(new Map([['holdings', 1], ['dayRange', 2]]).keys(), 'pressure'), 'holdings');
});

test('a key the order does not list goes last, and every listed key goes in front of it', () => {
  assert.equal(nextStatKey(['dayRange', 'holdings'], 'other'), null);
  assert.equal(nextStatKey(['other'], 'holdings'), 'other');
});

test('the place of the price between the low and the high, from 0 to 1', () => {
  assert.equal(rangePosition(75, 50, 100), 0.5);
  assert.equal(rangePosition(50, 50, 100), 0);
  assert.equal(rangePosition(100, 50, 100), 1);
  assert.equal(rangePosition(60, 50, 100), 0.2);
});

test('a price outside the range sits at its end', () => {
  assert.equal(rangePosition(40, 50, 100), 0);
  assert.equal(rangePosition(140, 50, 100), 1);
});

test('no place without a real range or a real price', () => {
  assert.equal(rangePosition(75, 100, 100), null);
  assert.equal(rangePosition(75, 100, 50), null);
  for (const bad of [Number.NaN, Infinity, null, undefined, '75']) {
    assert.equal(rangePosition(bad, 50, 100), null, `price ${bad}`);
    assert.equal(rangePosition(75, bad, 100), null, `low ${bad}`);
    assert.equal(rangePosition(75, 50, bad), null, `high ${bad}`);
  }
});

test('the day range line: 24h, the low, a dot at the price, the high', () => {
  assert.deepEqual(dayRangeLine({ price: 48000, low: 43900.12, high: 52100 }), {
    label: '24h',
    start: '$43,900.12',
    track: { kind: 'dot', at: (48000 - 43900.12) / (52100 - 43900.12) },
    end: '$52,100.00',
  });
});

test('the day range line hides until the low and the high are known and apart', () => {
  assert.equal(dayRangeLine({ price: 100, low: null, high: 120 }), null);
  assert.equal(dayRangeLine({ price: 100, low: 90, high: null }), null);
  assert.equal(dayRangeLine({ price: 100, low: 100, high: 100 }), null);
  assert.equal(dayRangeLine({ price: 100, low: 120, high: 90 }), null);
  assert.equal(dayRangeLine({ price: 100, low: 0, high: 90 }), null);
  assert.equal(dayRangeLine(null), null);
  assert.equal(dayRangeLine(undefined), null);
});

test('a day range with no price yet shows the ends with no dot', () => {
  assert.deepEqual(dayRangeLine({ price: undefined, low: 90, high: 110 }).track, { kind: 'dot', at: null });
});

test('the pressure line: Buy and Sell shares that add up to 100, and the split', () => {
  assert.deepEqual(pressureLine({ buy: 620, sell: 380, ratio: 0.62 }), {
    label: '60s',
    start: 'Buy 62%',
    track: { kind: 'split', at: 0.62 },
    end: '38% Sell',
  });
  const half = pressureLine({ buy: 1, sell: 1, ratio: 0.625 });
  assert.equal(half.start, 'Buy 63%');
  assert.equal(half.end, '37% Sell');
  assert.equal(pressureLine({ buy: 1, sell: 0, ratio: 1 }).end, '0% Sell');
});

test('with no trades in the window the pressure line is dashes and an empty track', () => {
  for (const reading of [{ buy: 0, sell: 0, ratio: null }, null, undefined, { ratio: Number.NaN }, { ratio: 2 }]) {
    assert.deepEqual(pressureLine(reading), {
      label: '60s',
      start: 'Buy —',
      track: { kind: 'split', at: null },
      end: '— Sell',
    });
  }
});

// The stats column's painting: which lines are drawn, and when.
function painter(options = {}) {
  const clock = createFakeClock();
  let current = { dayRange: false, pressure: false, ...options };
  const drawn = [];
  const readings = new Map();
  const stats = createStatsPainter({
    ids: ['BTC-USD', 'SOL-USD'],
    options: () => current,
    render: (id, key, line) => drawn.push({ at: clock.now(), id, key, line }),
    readPressure: (id, now) => readings.get(id)?.(now) ?? { buy: 0, sell: 0, ratio: null },
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  const change = (key, value) => {
    current = { ...current, [key]: value };
    stats.optionsChanged(current, key);
  };
  return { clock, stats, drawn, readings, change };
}

const QUOTE = { price: 48000, low: 43900.12, high: 52100 };

test('with both lines off nothing is drawn and no timer runs', () => {
  const { clock, stats, drawn } = painter();
  stats.start();
  stats.quote('BTC-USD', QUOTE);
  clock.advance(5000);
  assert.deepEqual(drawn, []);
  assert.equal(clock.pending(), 0);
});

test('the day range is drawn with every painted price while it is on', () => {
  const { stats, drawn } = painter({ dayRange: true });
  stats.start();
  stats.quote('BTC-USD', QUOTE);
  stats.quote('BTC-USD', { ...QUOTE, price: 52100 });
  assert.deepEqual(
    drawn.map(({ id, key, line }) => [id, key, line.track.at]),
    [
      ['BTC-USD', 'dayRange', rangePosition(48000, 43900.12, 52100)],
      ['BTC-USD', 'dayRange', 1],
    ],
  );
});

test('turning the day range on draws the last known range at once; off takes the line away', () => {
  const { stats, drawn, change } = painter();
  stats.start();
  stats.quote('BTC-USD', QUOTE);
  change('dayRange', true);
  assert.deepEqual(drawn.map(({ id, key }) => [id, key]), [['BTC-USD', 'dayRange'], ['SOL-USD', 'dayRange']]);
  assert.equal(drawn[0].line.start, '$43,900.12');
  assert.equal(drawn[1].line, null); // no range known for SOL yet: hidden
  drawn.length = 0;
  change('dayRange', false);
  assert.deepEqual(drawn.map(({ id, key, line }) => [id, key, line]), [
    ['BTC-USD', 'dayRange', null],
    ['SOL-USD', 'dayRange', null],
  ]);
  drawn.length = 0;
  stats.quote('BTC-USD', QUOTE);
  assert.deepEqual(drawn, []);
});

test('a range that is not known is drawn as no line', () => {
  const { stats, drawn } = painter({ dayRange: true });
  stats.start();
  stats.quote('BTC-USD', { price: 1, low: null, high: null });
  assert.deepEqual(drawn.map(({ line }) => line), [null]);
});

test('pressure is drawn for every coin at once, then once a second, only while it is on', () => {
  const { clock, stats, drawn, readings, change } = painter();
  readings.set('BTC-USD', () => ({ buy: 62, sell: 38, ratio: 0.62 }));
  stats.start();
  change('pressure', true);
  assert.deepEqual(
    drawn.map(({ at, id, line }) => [at, id, line.start]),
    [
      [0, 'BTC-USD', 'Buy 62%'],
      [0, 'SOL-USD', 'Buy —'],
    ],
  );
  clock.advance(999);
  assert.equal(drawn.length, 2);
  clock.advance(1);
  assert.equal(drawn.length, 4);
  clock.advance(3000);
  assert.equal(drawn.length, 10);
  change('pressure', false);
  assert.deepEqual(drawn.slice(-2).map(({ key, line }) => [key, line]), [
    ['pressure', null],
    ['pressure', null],
  ]);
  const count = drawn.length;
  clock.advance(10000);
  assert.equal(drawn.length, count);
  assert.equal(clock.pending(), 0);
});

test('a line that is on at start is drawn at start', () => {
  const { clock, stats, drawn } = painter({ pressure: true });
  stats.start();
  assert.equal(drawn.length, 2);
  clock.advance(1000);
  assert.equal(drawn.length, 4);
});

test('the pressure is read at the clock time of each paint', () => {
  const { clock, stats, readings } = painter({ pressure: true });
  const asked = [];
  readings.set('BTC-USD', (now) => {
    asked.push(now);
    return { buy: 0, sell: 0, ratio: null };
  });
  stats.start();
  clock.advance(2000);
  assert.deepEqual(asked, [0, 1000, 2000]);
});

test('a drawing that throws is logged once and the line keeps its timer', () => {
  const clock = createFakeClock();
  const logged = [];
  let calls = 0;
  const stats = createStatsPainter({
    ids: ['BTC-USD'],
    options: () => ({ dayRange: true, pressure: true }),
    render: () => {
      calls += 1;
      throw new Error('no row');
    },
    readPressure: () => ({ buy: 0, sell: 0, ratio: null }),
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    logger: { error: (...args) => logged.push(args) },
  });
  assert.doesNotThrow(() => stats.start());
  assert.doesNotThrow(() => stats.quote('BTC-USD', QUOTE));
  clock.advance(3000);
  assert.ok(calls >= 5);
  assert.equal(logged.length, 1);
});
