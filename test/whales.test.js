import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  POP_MAX_PX,
  POP_MIN_PX,
  POP_SETTLE_MS,
  WHALE_POPS_KEPT,
  WHALE_TAKERS,
  barIndexAtTime,
  createWhalePops,
  createWhaleTracker,
  hiddenPopLabels,
  popDiameter,
  popLabelSide,
} from '../src/whales.js';

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);
// A Coinbase trade worth `usd` at `price`, as coinbase.js parses it.
const trade = ({ id = 'BTC-USD', usd, price = 100000, time = 1000, side = 'buy', taker = null }) => ({
  kind: 'trade',
  id,
  price,
  time,
  size: usd / price,
  side,
  taker,
});

test('the design numbers', () => {
  assert.equal(WHALE_POPS_KEPT, 40);
  assert.ok(WHALE_TAKERS >= 100 && WHALE_TAKERS <= 500);
  assert.equal(POP_SETTLE_MS, 8000);
  assert.equal(POP_MIN_PX, 18);
  assert.equal(POP_MAX_PX, 64);
});

test('one trade at or over the minimum pops at once; under it, nothing', () => {
  const whales = createWhaleTracker({ minUsd: 100000 });
  assert.equal(whales.push(trade({ usd: 99999 })), null);
  const pop = whales.push(trade({ usd: 100000, price: 50000, time: 2000, side: 'sell' }));
  assert.equal(typeof pop.key, 'string');
  const { key, ...rest } = pop;
  assert.equal(typeof key, 'string');
  near(rest.usd, 100000);
  assert.deepEqual({ ...rest, usd: 0 }, { coin: 'BTC-USD', side: 'sell', usd: 0, price: 50000, time: 2000, fresh: true });
});

test('fills of one taker add up: the pop comes when the total first reaches the minimum, then updates', () => {
  const whales = createWhaleTracker({ minUsd: 100000 });
  assert.equal(whales.push(trade({ usd: 40000, price: 100, time: 1000, taker: 'a' })), null);
  assert.equal(whales.push(trade({ usd: 40000, price: 101, time: 1001, taker: 'a' })), null);
  const pop = whales.push(trade({ usd: 40000, price: 102, time: 1002, taker: 'a' }));
  assert.equal(pop.fresh, true);
  near(pop.usd, 120000);
  assert.equal(pop.price, 102); // the newest fill's price and time
  assert.equal(pop.time, 1002);
  const update = whales.push(trade({ usd: 30000, price: 103, time: 1003, taker: 'a' }));
  assert.equal(update.fresh, false);
  assert.equal(update.key, pop.key);
  near(update.usd, 150000);
  assert.equal(update.price, 103);
  assert.equal(update.time, 1003);
});

test('different takers, and trades with no taker, stand alone', () => {
  const whales = createWhaleTracker({ minUsd: 100000 });
  assert.equal(whales.push(trade({ usd: 60000, taker: 'a' })), null);
  assert.equal(whales.push(trade({ usd: 60000, taker: 'b' })), null);
  assert.equal(whales.push(trade({ usd: 60000 })), null);
  assert.equal(whales.push(trade({ usd: 60000 })), null);
  const one = whales.push(trade({ usd: 200000 }));
  const two = whales.push(trade({ usd: 200000 }));
  assert.notEqual(one.key, two.key); // each untaken trade is its own pop
  assert.equal(two.fresh, true);
});

test('the same taker id on another coin is another order', () => {
  const whales = createWhaleTracker({ minUsd: 100000 });
  whales.push(trade({ usd: 60000, taker: 'a' }));
  assert.equal(whales.push(trade({ id: 'SOL-USD', usd: 60000, taker: 'a' })), null);
});

test('a trade with no size or no side, or a broken one, is ignored', () => {
  const whales = createWhaleTracker({ minUsd: 25000 });
  const big = trade({ usd: 1000000 });
  for (const broken of [
    { ...big, size: null },
    { ...big, side: null },
    { ...big, side: 'hold' },
    { ...big, size: -1 },
    { ...big, price: Number.NaN },
    { ...big, time: null },
    { ...big, id: undefined },
    null,
    'trade',
  ]) {
    assert.equal(whales.push(broken), null, JSON.stringify(broken));
  }
  assert.deepEqual(whales.pops('BTC-USD'), []);
});

// Coinbase sends its last trade again on every connect (`last_match`, coinbase.js marks it replay):
// after a reconnect a big old trade would pop a second time.
test('a replayed trade is not counted: it neither pops nor adds to an order', () => {
  const whales = createWhaleTracker({ minUsd: 100000 });
  assert.equal(whales.push({ ...trade({ usd: 500000 }), replay: true }), null);
  assert.deepEqual(whales.pops('BTC-USD'), []);
  assert.equal(whales.push({ ...trade({ usd: 60000, taker: 'a' }), replay: true }), null);
  assert.equal(whales.push({ ...trade({ usd: 60000, taker: 'a' }), replay: false }), null); // 60K alone
  assert.equal(whales.push(trade({ usd: 60000, taker: 'a' })).fresh, true); // 120K, the replay left out
});

test('a replayed trade shows nothing and never ticks', () => {
  const shown = [];
  const played = [];
  const pops = createWhalePops({
    options: () => ({ whalePops: true, whaleMinUsd: 100000, sound: true }),
    show: (pop) => shown.push(pop),
    play: (name) => played.push(name),
    now: () => 0,
  });
  assert.equal(pops.push({ ...trade({ usd: 900000 }), replay: true }), null);
  assert.deepEqual(shown, []);
  assert.deepEqual(played, []);
});

test('each coin keeps its own pops, oldest first, updated in place, the newest 40', () => {
  const whales = createWhaleTracker({ minUsd: 100000 });
  whales.push(trade({ usd: 100000, time: 1, taker: 'first' }));
  whales.push(trade({ id: 'SOL-USD', usd: 100000, price: 50, time: 2 }));
  whales.push(trade({ usd: 200000, time: 3 }));
  whales.push(trade({ usd: 50000, time: 4, price: 99000, taker: 'first' })); // the first pop grows
  const btc = whales.pops('BTC-USD');
  assert.equal(btc.length, 2);
  near(btc[0].usd, 150000);
  assert.equal(btc[0].time, 4);
  assert.equal(btc[0].price, 99000);
  assert.equal(btc[1].time, 3);
  assert.equal(whales.pops('SOL-USD').length, 1);
  assert.deepEqual(whales.pops('ZEC-USD'), []);
  assert.equal('fresh' in btc[0], false); // the log holds pops, not events
  btc[0].usd = 1; // a copy: the log is not changed through it
  near(whales.pops('BTC-USD')[0].usd, 150000);

  for (let time = 10; time < 60; time += 1) whales.push(trade({ usd: 100000, time }));
  const kept = whales.pops('BTC-USD');
  assert.equal(kept.length, 40);
  assert.equal(kept[0].time, 20);
  assert.equal(kept.at(-1).time, 59);
  assert.deepEqual(Object.keys(whales.all()).sort(), ['BTC-USD', 'SOL-USD']);
});

test('only the recent takers are remembered, the oldest forgotten first', () => {
  const whales = createWhaleTracker({ minUsd: 100000 });
  whales.push(trade({ usd: 60000, taker: 'old' }));
  for (let index = 0; index < WHALE_TAKERS; index += 1) whales.push(trade({ usd: 1, taker: `t${index}` }));
  // 'old' was forgotten: its next fill starts a new total.
  assert.equal(whales.push(trade({ usd: 60000, taker: 'old' })), null);
  assert.equal(whales.takers(), WHALE_TAKERS);
});

test('a taker seen again counts as recent', () => {
  const whales = createWhaleTracker({ minUsd: 100000 });
  whales.push(trade({ usd: 60000, taker: 'busy' }));
  for (let index = 0; index < WHALE_TAKERS - 1; index += 1) whales.push(trade({ usd: 1, taker: `t${index}` }));
  whales.push(trade({ usd: 1, taker: 'busy' }));
  whales.push(trade({ usd: 1, taker: 'one-more' }));
  assert.notEqual(whales.push(trade({ usd: 40000, taker: 'busy' })), null);
});

test('a new minimum counts for trades from then on', () => {
  const whales = createWhaleTracker({ minUsd: 100000 });
  whales.push(trade({ usd: 30000, taker: 'a' }));
  whales.setMinUsd(50000);
  assert.equal(whales.push(trade({ usd: 30000, taker: 'a' })).fresh, true);
  whales.setMinUsd(1000000);
  assert.equal(whales.push(trade({ usd: 500000 })), null);
  whales.setMinUsd(-5); // not a size: the last good one stays
  assert.equal(whales.push(trade({ usd: 500000 })), null);
});

test('clear forgets every taker and empties the logs', () => {
  const whales = createWhaleTracker({ minUsd: 100000 });
  whales.push(trade({ usd: 60000, taker: 'a' }));
  whales.push(trade({ usd: 200000 }));
  whales.clear();
  assert.deepEqual(whales.all(), {});
  assert.equal(whales.push(trade({ usd: 60000, taker: 'a' })), null);
});

test('a circle is 18 px at the minimum and 64 px at ten times it, on a square-root scale', () => {
  assert.equal(popDiameter(100000, 100000), 18);
  assert.equal(popDiameter(1000000, 100000), 64);
  near(popDiameter(400000, 100000), 18 + 46 / (Math.sqrt(10) - 1)); // √4 − 1 = 1 step of √10 − 1
  assert.equal(popDiameter(50000000, 100000), 64);
  assert.equal(popDiameter(50000, 100000), 18); // a pop from before the minimum was raised
  assert.equal(popDiameter(Number.NaN, 100000), 18);
  assert.equal(popDiameter(500000, 0), 18);
});

test('a pop belongs to the last bar that starts at or before its time', () => {
  const bars = [{ time: 100 }, { time: 160 }, { time: 220 }];
  assert.equal(barIndexAtTime(bars, 99999), -1); // before the first bar: not in view
  assert.equal(barIndexAtTime(bars, 100000), 0);
  assert.equal(barIndexAtTime(bars, 159999), 0);
  assert.equal(barIndexAtTime(bars, 160000), 1);
  assert.equal(barIndexAtTime(bars, 999999), 2); // after the newest bar started: the newest bar
  assert.equal(barIndexAtTime([], 1000), -1);
  assert.equal(barIndexAtTime(bars, Number.NaN), -1);
});

test('the amount sits right of the circle, or left of it near the right edge', () => {
  assert.equal(popLabelSide({ x: 500, diameter: 20, labelWidth: 40, paneWidth: 1000 }), 'right');
  // 950 + 10 + gap + 40 runs past 1000.
  assert.equal(popLabelSide({ x: 950, diameter: 20, labelWidth: 40, paneWidth: 1000 }), 'left');
});

// The coordinator: options, show and the tick.
function pops(options = {}) {
  let current = { whalePops: true, whaleMinUsd: 100000, sound: false, ...options };
  let time = 0;
  const shown = [];
  const played = [];
  const logged = [];
  const watch = createWhalePops({
    options: () => current,
    show: (pop) => shown.push(pop),
    play: (name) => played.push(name),
    now: () => time,
    logger: { error: (...args) => logged.push(args) },
  });
  const change = (key, value) => {
    current = { ...current, [key]: value };
    watch.optionsChanged(current, key);
  };
  return { watch, shown, played, logged, change, advance: (ms) => (time += ms) };
}

test('a pop is shown; with whale pops off nothing is tracked', () => {
  const { watch, shown, change } = pops({ whalePops: false });
  assert.equal(watch.push(trade({ usd: 60000, taker: 'a' })), null);
  assert.equal(watch.push(trade({ usd: 500000 })), null);
  assert.deepEqual(shown, []);
  assert.deepEqual(watch.logs(), {});
  change('whalePops', true);
  // The fill seen while off was never counted.
  assert.equal(watch.push(trade({ usd: 60000, taker: 'a' })), null);
  const pop = watch.push(trade({ usd: 500000 }));
  assert.deepEqual(shown, [pop]);
  assert.equal(watch.pops('BTC-USD').length, 1);
});

test('turning whale pops off empties the logs', () => {
  const { watch, change } = pops();
  watch.push(trade({ usd: 500000 }));
  change('whalePops', false);
  assert.deepEqual(watch.logs(), {});
  change('whalePops', true);
  assert.deepEqual(watch.pops('BTC-USD'), []);
});

test('the minimum follows the option live', () => {
  const { watch, change } = pops();
  assert.equal(watch.push(trade({ usd: 50000 })), null);
  change('whaleMinUsd', 25000);
  assert.notEqual(watch.push(trade({ usd: 50000 })), null);
});

test('with sound on a new pop ticks, at most once a second; an update never does', () => {
  const { watch, played, change, advance } = pops({ sound: true });
  watch.push(trade({ usd: 500000 }));
  watch.push(trade({ usd: 500000 }));
  assert.deepEqual(played, ['tick']);
  advance(999);
  watch.push(trade({ usd: 500000 }));
  assert.deepEqual(played, ['tick']);
  advance(1);
  watch.push(trade({ usd: 60000, taker: 'a' }));
  watch.push(trade({ usd: 60000, taker: 'a' })); // fresh: ticks
  assert.equal(played.length, 2);
  advance(5000);
  watch.push(trade({ usd: 60000, taker: 'a' })); // an update of the same pop: silent
  assert.equal(played.length, 2);
  change('sound', false);
  watch.push(trade({ usd: 500000 }));
  assert.equal(played.length, 2);
});

test('a failing show or sound is logged once and does not stop the other', () => {
  const logged = [];
  const played = [];
  const watch = createWhalePops({
    options: () => ({ whalePops: true, whaleMinUsd: 100000, sound: true }),
    show: () => {
      throw new Error('no row');
    },
    play: (name) => played.push(name),
    now: () => 0,
    logger: { error: (...args) => logged.push(args) },
  });
  assert.notEqual(watch.push(trade({ usd: 500000 })), null);
  assert.notEqual(watch.push(trade({ usd: 500000 })), null);
  assert.deepEqual(played, ['tick']);
  assert.equal(logged.length, 1);
});

// ---- Labels in one bar: only the newest pop that still shows its amount keeps it.
const placed = (key, bar, time, settled = false) => ({ key, bar, time, settled });

test('two pops in one bar: the older one loses its amount, the newer keeps it', () => {
  assert.deepEqual([...hiddenPopLabels([placed('a', 3, 1000), placed('b', 3, 1500)])], ['a']);
  // The list order does not matter, the pop times do.
  assert.deepEqual([...hiddenPopLabels([placed('b', 3, 1500), placed('a', 3, 1000)])], ['a']);
});

test('pops in different bars all keep their amounts', () => {
  assert.equal(hiddenPopLabels([placed('a', 1, 1000), placed('b', 2, 1500), placed('c', 3, 900)]).size, 0);
});

test('three in one bar: only the newest keeps its amount; the same time goes to the later one in the list', () => {
  const hidden = hiddenPopLabels([placed('a', 5, 2000), placed('b', 5, 3000), placed('c', 5, 1000)]);
  assert.deepEqual([...hidden].sort(), ['a', 'c']);
  assert.deepEqual([...hiddenPopLabels([placed('a', 5, 2000), placed('b', 5, 2000)])], ['a']);
});

test('a settled pop (its amount already faded) takes no part: a newer settled one hides nothing', () => {
  // 'a' still shows its amount; 'b' in the same bar has settled, so 'a' keeps it.
  assert.equal(hiddenPopLabels([placed('a', 2, 1000), placed('b', 2, 2000, true)]).size, 0);
  assert.equal(hiddenPopLabels([placed('a', 2, 1000, true), placed('b', 2, 2000)]).size, 0);
});

test('pops not in a drawn bar are left out; an empty or broken list hides nothing', () => {
  assert.equal(hiddenPopLabels([placed('a', -1, 1000), placed('b', -1, 2000)]).size, 0);
  assert.equal(hiddenPopLabels([placed('a', null, 1000), placed('b', null, 2000)]).size, 0);
  assert.equal(hiddenPopLabels([]).size, 0);
  assert.equal(hiddenPopLabels(null).size, 0);
  assert.equal(hiddenPopLabels([null, placed('a', 1, 1)]).size, 0);
});
