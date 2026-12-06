import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatPrice } from '../src/format.js';
import {
  POP_CARD_GAP,
  POP_CARD_INSET,
  POP_DOT_MAX_PX,
  POP_DOT_PX,
  POP_HIT_MIN_PX,
  POP_HIT_SLACK_PX,
  POP_MAX_PX,
  POP_MIN_PX,
  POP_SETTLE_MS,
  WHALE_POPS_KEPT,
  WHALE_TAKERS,
  barIndexAtTime,
  createWhalePops,
  createWhaleTracker,
  hiddenPopLabels,
  hoveredPop,
  placePopCard,
  popCard,
  popChip,
  popDrawPrice,
  priceInBar,
  popMeetsBox,
  popDiameter,
  popLabelSide,
  settledDiameter,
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
  assert.equal(WHALE_POPS_KEPT, 150);
  // Six exchanges' trades interleave: enough orders in flight for about a second of all of them.
  assert.ok(WHALE_TAKERS >= 500 && WHALE_TAKERS <= 2000);
  assert.equal(POP_SETTLE_MS, 8000);
  assert.equal(POP_MIN_PX, 18);
  assert.equal(POP_MAX_PX, 64);
  assert.equal(POP_DOT_PX, 8);
  assert.equal(POP_DOT_MAX_PX, 14);
  assert.equal(POP_HIT_MIN_PX, 14);
  assert.ok(POP_HIT_SLACK_PX > 0 && POP_HIT_SLACK_PX <= 4);
  assert.ok(POP_CARD_GAP >= 8 && POP_CARD_INSET >= 4);
});

test('one trade at or over the minimum pops at once; under it, nothing', () => {
  const whales = createWhaleTracker({ minUsd: 100000 });
  assert.equal(whales.push(trade({ usd: 99999 })), null);
  const pop = whales.push(trade({ usd: 100000, price: 50000, time: 2000, side: 'sell' }));
  assert.equal(typeof pop.key, 'string');
  const { key, ...rest } = pop;
  assert.equal(typeof key, 'string');
  near(rest.usd, 100000);
  near(rest.amount, 2);
  near(rest.average, 50000);
  assert.deepEqual(
    { ...rest, usd: 0, amount: 0, average: 0 },
    {
      coin: 'BTC-USD',
      venue: 'coinbase',
      market: 'spot',
      side: 'sell',
      usd: 0,
      price: 50000,
      time: 2000,
      amount: 0,
      fills: 1,
      average: 0,
      low: 50000,
      high: 50000,
      firstTime: 2000,
      // Its market's price just before it (the small trade's 100,000), and the chart sources'
      // prices at that moment (Binance's not known).
      before: 100000,
      sources: { coinbase: 100000, binance: null },
      fresh: true,
    },
  );
});

// What the hover card tells: the order's coin amount, its fills, the average and the range it swept.
test('a pop carries the order\'s full facts: amount, fills, average, lowest and highest fill, first time', () => {
  const whales = createWhaleTracker({ minUsd: 80000 });
  // 0.5 + 0.4 + 0.3 coins at 100,000, 99,800 and 100,200.
  assert.equal(whales.push({ ...trade({ usd: 50000, price: 100000, time: 5000, taker: 'a' }), size: 0.5 }), null);
  const pop = whales.push({ ...trade({ usd: 0, price: 99800, time: 5004, taker: 'a' }), size: 0.4 });
  assert.equal(pop.fresh, true);
  near(pop.usd, 50000 + 39920);
  near(pop.amount, 0.9);
  assert.equal(pop.fills, 2);
  near(pop.average, (50000 + 39920) / 0.9);
  assert.equal(pop.low, 99800);
  assert.equal(pop.high, 100000);
  assert.equal(pop.firstTime, 5000);
  assert.equal(pop.price, 99800); // still the newest fill's price and time
  assert.equal(pop.time, 5004);
  const update = whales.push({ ...trade({ usd: 0, price: 100200, time: 5009, taker: 'a' }), size: 0.3 });
  assert.equal(update.fresh, false);
  near(update.amount, 1.2);
  assert.equal(update.fills, 3);
  near(update.usd, 50000 + 39920 + 30060);
  near(update.average, update.usd / 1.2);
  assert.equal(update.low, 99800);
  assert.equal(update.high, 100200);
  assert.equal(update.firstTime, 5000);
  assert.equal(update.time, 5009);
  // The log holds the same facts.
  const [logged] = whales.pops('BTC-USD');
  assert.equal(logged.fills, 3);
  near(logged.amount, 1.2);
  assert.equal(logged.high, 100200);
  assert.equal(whales.all()['BTC-USD'][0].firstTime, 5000);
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

  for (let time = 10; time < 170; time += 1) whales.push(trade({ usd: 100000, time }));
  const kept = whales.pops('BTC-USD');
  assert.equal(kept.length, 150);
  assert.equal(kept[0].time, 20);
  assert.equal(kept.at(-1).time, 169);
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

// A settled bubble keeps a little of its size, so a five-million order still looks bigger than a
// hundred-thousand one: 8 px at the minimum, 14 px at ten times it, on the same square-root scale.
test('a settled bubble is 8 px at the minimum and 14 px at ten times it', () => {
  assert.equal(settledDiameter(100000, 100000), 8);
  assert.equal(settledDiameter(1000000, 100000), 14);
  near(settledDiameter(400000, 100000), 8 + 6 / (Math.sqrt(10) - 1));
  assert.equal(settledDiameter(50000000, 100000), 14);
  assert.equal(settledDiameter(50000, 100000), 8);
  assert.equal(settledDiameter(Number.NaN, 100000), 8);
  assert.equal(settledDiameter(500000, 0), 8);
  // Always smaller than the fresh circle of the same order.
  for (const usd of [100000, 300000, 1000000]) assert.ok(settledDiameter(usd, 100000) < popDiameter(usd, 100000));
});

test('a pop belongs to the last bar that starts at or before its time', () => {
  const bars = [{ time: 100 }, { time: 160 }, { time: 220 }];
  assert.equal(barIndexAtTime(bars, 99999), -1); // before the first bar: not in view
  assert.equal(barIndexAtTime(bars, 100000), 0);
  assert.equal(barIndexAtTime(bars, 159999), 0);
  assert.equal(barIndexAtTime(bars, 160000), 1);
  assert.equal(barIndexAtTime(bars, 999999), 2); // without the bar size: the newest bar
  // With the bar size (60 s here), a time past the newest bar's end has no bar yet: -1 until the
  // chart source trades in it (or the series marches on), never an earlier bar.
  assert.equal(barIndexAtTime(bars, 279999, 60), 2);
  assert.equal(barIndexAtTime(bars, 280000, 60), -1);
  assert.equal(barIndexAtTime(bars, 159999, 60), 0);
  assert.equal(barIndexAtTime(bars, 160000, Number.NaN), 1); // a bar size that is not one is ignored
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

// ---- Hover: which bubble the pointer is on. Bubbles are { key, x, y, radius } in pane pixels.
const bubble = (key, x, y, radius) => ({ key, x, y, radius });

test('the pointer inside a bubble hovers it; outside every bubble, none', () => {
  const list = [bubble('a', 100, 100, 30), bubble('b', 300, 100, 20)];
  assert.equal(hoveredPop({ x: 120, y: 110 }, list), 'a');
  assert.equal(hoveredPop({ x: 300, y: 119 }, list), 'b'); // 19 px from the centre, radius 20
  assert.equal(hoveredPop({ x: 300, y: 120 }, list), 'b'); // on the edge counts
  assert.equal(hoveredPop({ x: 300, y: 121 }, list), null);
  assert.equal(hoveredPop({ x: 200, y: 100 }, list), null);
});

test('a small bubble is hit within 14 px of its centre, however small it is drawn', () => {
  const list = [bubble('dot', 100, 100, 4)];
  assert.equal(hoveredPop({ x: 114, y: 100 }, list), 'dot');
  assert.equal(hoveredPop({ x: 110, y: 110 }, list), null); // 14.1 px away
  assert.equal(hoveredPop({ x: 115, y: 100 }, list), null);
});

test('several in reach: the nearest centre wins; a tie goes to the later one (drawn on top)', () => {
  const big = bubble('big', 100, 100, 32);
  const dot = bubble('dot', 110, 100, 4);
  assert.equal(hoveredPop({ x: 110, y: 100 }, [big, dot]), 'dot'); // right on the dot
  assert.equal(hoveredPop({ x: 96, y: 100 }, [big, dot]), 'big');
  assert.equal(hoveredPop({ x: 105, y: 100 }, [big, dot]), 'dot'); // a tie: the later one
  assert.equal(hoveredPop({ x: 105, y: 100 }, [dot, big]), 'big');
});

// The hovered one lets go only a little past its edge, so a pointer resting on the edge (or a
// bubble that moves by a fraction of a pixel under it) never flickers in and out.
test('the hovered bubble keeps the hover up to 2 px past its edge', () => {
  const list = [bubble('a', 100, 100, 20)];
  assert.equal(hoveredPop({ x: 121, y: 100 }, list), null);
  assert.equal(hoveredPop({ x: 121, y: 100 }, list, 'a'), 'a');
  assert.equal(hoveredPop({ x: 100 + 20 + POP_HIT_SLACK_PX, y: 100 }, list, 'a'), 'a');
  assert.equal(hoveredPop({ x: 100 + 20 + POP_HIT_SLACK_PX + 0.5, y: 100 }, list, 'a'), null);
  // A nearer bubble still takes it over.
  const two = [bubble('a', 100, 100, 20), bubble('b', 140, 100, 20)];
  assert.equal(hoveredPop({ x: 121, y: 100 }, two, 'a'), 'b');
});

test('no pointer, no bubbles or broken entries: no hover', () => {
  assert.equal(hoveredPop(null, [bubble('a', 0, 0, 10)]), null);
  assert.equal(hoveredPop({ x: Number.NaN, y: 0 }, [bubble('a', 0, 0, 10)]), null);
  assert.equal(hoveredPop({ x: 0, y: 0 }, []), null);
  assert.equal(hoveredPop({ x: 0, y: 0 }, null), null);
  assert.equal(hoveredPop({ x: 0, y: 0 }, [null, bubble('a', Number.NaN, 0, 10), { key: 'b' }]), null);
});

// ---- The card's place: beside the bubble, inside the plot, never over the bubble.
const card = (more) => placePopCard({ x: 300, y: 200, radius: 20, width: 180, height: 120, paneWidth: 1000, paneHeight: 600, ...more });

test('the card goes right of the bubble, centred on it, when there is room', () => {
  assert.deepEqual(card(), { left: 300 + 20 + POP_CARD_GAP, top: 140, side: 'right' });
});

test('near the right edge the card goes left of the bubble', () => {
  const at = card({ x: 850 });
  assert.equal(at.side, 'left');
  assert.equal(at.left, 850 - 20 - POP_CARD_GAP - 180);
  // Exactly fits on the right: stays right.
  const fits = card({ x: 1000 - POP_CARD_INSET - 180 - POP_CARD_GAP - 20 });
  assert.equal(fits.side, 'right');
});

test('near the top or the bottom the card shifts to stay inside, still beside the bubble', () => {
  assert.equal(card({ y: 10 }).top, POP_CARD_INSET);
  assert.equal(card({ y: 595 }).top, 600 - POP_CARD_INSET - 120);
  assert.equal(card({ y: 10 }).left, 300 + 20 + POP_CARD_GAP);
});

test('never over the bubble: the card\'s box keeps clear of the bubble on either side', () => {
  for (const x of [30, 200, 500, 820, 990]) {
    const at = card({ x });
    const clear = at.left >= x + 20 || at.left + 180 <= x - 20;
    assert.ok(clear, `x ${x}: ${JSON.stringify(at)}`);
    assert.ok(at.left >= POP_CARD_INSET && at.left + 180 <= 1000 - POP_CARD_INSET, `x ${x} inside`);
  }
});

test('a plot too narrow for either side: the roomier side, kept inside the plot', () => {
  const at = placePopCard({ x: 140, y: 100, radius: 20, width: 180, height: 80, paneWidth: 260, paneHeight: 300 });
  assert.equal(at.side, 'left');
  assert.equal(at.left, POP_CARD_INSET);
  const tall = placePopCard({ x: 100, y: 50, radius: 10, width: 100, height: 400, paneWidth: 600, paneHeight: 300 });
  assert.equal(tall.top, POP_CARD_INSET); // taller than the plot: from the top
  assert.equal(placePopCard({ x: Number.NaN, y: 0, radius: 1, width: 1, height: 1, paneWidth: 9, paneHeight: 9 }), null);
});

// ---- The card's text.
const order = (more = {}) => ({
  key: 'k',
  coin: 'BTC-USD',
  side: 'buy',
  usd: 1243512.4,
  price: 97431.8,
  time: new Date(2026, 11, 5, 14, 2, 11, 300).getTime(),
  amount: 12.76543,
  fills: 14,
  average: 97412.33,
  low: 97400.1,
  high: 97431.8,
  firstTime: new Date(2026, 11, 5, 14, 2, 11, 200).getTime(),
  ...more,
});
const NOW = new Date(2026, 11, 5, 14, 2, 30).getTime();

test('the card says exactly what the order was', () => {
  assert.deepEqual(popCard(order(), { symbol: 'BTC', now: NOW }), {
    side: 'buy',
    sideText: 'Buy',
    usd: '$1,243,512',
    amount: '12.7654 BTC',
    priceLabel: 'Avg price',
    price: '$97,412.33',
    swept: '14 fills · $97,400.10 to $97,431.80',
    time: '14:02:11',
    note: 'Market buy on Coinbase',
  });
});

test('one fill: its price, no range; a sell says so', () => {
  const text = popCard(
    order({ side: 'sell', fills: 1, low: 97400.1, high: 97400.1, average: 97400.1, amount: 1.2 }),
    { symbol: 'BTC', now: NOW },
  );
  assert.equal(text.sideText, 'Sell');
  assert.equal(text.priceLabel, 'Price');
  assert.equal(text.price, formatPrice(97400.1));
  assert.equal(text.swept, null);
  assert.equal(text.note, 'Market sell on Coinbase');
});

test('several fills at one price: no range, the count and "one price"', () => {
  const text = popCard(order({ fills: 3, low: 97400.1, high: 97400.104 }), { symbol: 'BTC', now: NOW });
  assert.equal(text.swept, '3 fills · one price');
  assert.equal(text.priceLabel, 'Avg price');
});

test('the date shows when the order was not today; the symbol falls back to the id\'s first part', () => {
  const yesterday = new Date(2026, 11, 4, 23, 59, 58).getTime();
  const text = popCard(order({ coin: 'SOL-USD', firstTime: yesterday, time: yesterday, amount: 1204.5321, average: 141.2 }), { now: NOW });
  assert.equal(text.time, 'Dec 4, 23:59:58');
  assert.equal(text.amount, '1,204.53 SOL');
});

test('the time is the order\'s first fill', () => {
  const text = popCard(order({ firstTime: new Date(2026, 11, 5, 14, 2, 9).getTime() }), { symbol: 'BTC', now: NOW });
  assert.equal(text.time, '14:02:09');
});

// ---- The chart's hover price tag sits over the price axis and can overhang the plot: a hovered
// bubble at the newest bar can reach under it.
test('a bubble meets a box when its circle (plus a small margin) touches it', () => {
  const box = { left: 100, top: 40, right: 180, bottom: 60 };
  assert.equal(popMeetsBox({ x: 80, y: 50, radius: 15 }, box), false); // 80 + 15 + 3 = 98
  assert.equal(popMeetsBox({ x: 84, y: 50, radius: 15 }, box), true); // 84 + 18 = 102
  assert.equal(popMeetsBox({ x: 84, y: 50, radius: 15 }, box, 0), false); // 99 without the margin
  assert.equal(popMeetsBox({ x: 140, y: 90, radius: 10 }, box), false); // 30 below, 13 reach
  assert.equal(popMeetsBox({ x: 140, y: 72, radius: 10 }, box), true); // 12 below
  // Near a corner the distance is to the corner.
  assert.equal(popMeetsBox({ x: 90, y: 30, radius: 10 }, box), false); // 14.1 px from (100, 40)
  assert.equal(popMeetsBox({ x: 92, y: 32, radius: 10 }, box), true); // 11.3 px
  assert.equal(popMeetsBox({ x: Number.NaN, y: 0, radius: 1 }, box), false);
  assert.equal(popMeetsBox(null, box), false);
});

// ---- Slice 10c: pops from the big exchanges, and where each is drawn on the chart's own source.
// A trade from another exchange, as venues.js parses it: `taker` is what ties one order's fills.
const venueTrade = ({ venue = 'bybit', market = 'spot', ...rest }) => ({ ...trade(rest), venue, market });

test('a pop carries its exchange and market; a trade without them is Coinbase spot', () => {
  const whales = createWhaleTracker({ minUsd: 100000 });
  const coinbase = whales.push(trade({ usd: 200000, taker: 'a' }));
  assert.equal(coinbase.venue, 'coinbase');
  assert.equal(coinbase.market, 'spot');
  const bybit = whales.push(venueTrade({ venue: 'bybit', market: 'perp', usd: 200000, taker: '1000' }));
  assert.equal(bybit.venue, 'bybit');
  assert.equal(bybit.market, 'perp');
  assert.deepEqual(whales.pops('BTC-USD').map((pop) => `${pop.venue} ${pop.market}`), ['coinbase spot', 'bybit perp']);
  // An exchange or market the wall does not know is not counted.
  assert.equal(whales.push(venueTrade({ venue: 'bitmex', usd: 900000, taker: '1' })), null);
  assert.equal(whales.push(venueTrade({ market: 'option', usd: 900000, taker: '1' })), null);
});

test('one order on another exchange is the run of fills with one market, side and order time', () => {
  const whales = createWhaleTracker({ minUsd: 100000 });
  assert.equal(whales.push(venueTrade({ usd: 60000, price: 100, time: 7, taker: '7' })), null);
  const pop = whales.push(venueTrade({ usd: 60000, price: 101, time: 7, taker: '7' }));
  assert.equal(pop.fresh, true);
  assert.equal(pop.fills, 2);
  // The same time on the other side, another market or another exchange is another order.
  assert.equal(whales.push(venueTrade({ usd: 60000, side: 'sell', time: 7, taker: '7' })), null);
  assert.equal(whales.push(venueTrade({ usd: 60000, market: 'perp', time: 7, taker: '7' })), null);
  assert.equal(whales.push(venueTrade({ venue: 'okx', usd: 60000, time: 7, taker: '7' })), null);
  // Keys stay unique across exchanges, even for the same order id.
  const okx = whales.push(venueTrade({ venue: 'okx', usd: 60000, time: 7, taker: '7' }));
  assert.notEqual(okx.key, pop.key);
  const coinbase = whales.push(trade({ usd: 200000, taker: '7' }));
  assert.ok(new Set([pop.key, okx.key, coinbase.key]).size === 3);
});

test("each order notes its market's price just before it and the chart sources' prices then", () => {
  const whales = createWhaleTracker({ minUsd: 100000 });
  // Small trades set the last prices: Coinbase 100,000; Binance spot 100,060; Bybit perp 100,020.
  whales.push(trade({ usd: 10, price: 100000 }));
  whales.push(venueTrade({ venue: 'binance', usd: 10, price: 100060, taker: '1' }));
  whales.push(venueTrade({ venue: 'bybit', market: 'perp', usd: 10, price: 100020, taker: '2' }));
  // A Bybit perpetual buy sweeping from 100,025 to 100,045.
  whales.push(venueTrade({ venue: 'bybit', market: 'perp', usd: 60000, price: 100025, taker: '3' }));
  const pop = whales.push(venueTrade({ venue: 'bybit', market: 'perp', usd: 60000, price: 100045, taker: '3' }));
  assert.equal(pop.before, 100020);
  assert.deepEqual(pop.sources, { coinbase: 100000, binance: 100060 });
  assert.equal(pop.price, 100045);
  // Later trades on the sources do not change what the order noted.
  whales.push(trade({ usd: 10, price: 99000 }));
  const grown = whales.push(venueTrade({ venue: 'bybit', market: 'perp', usd: 60000, price: 100050, taker: '3' }));
  assert.deepEqual(grown.sources, { coinbase: 100000, binance: 100060 });
  assert.equal(grown.before, 100020);
  // Prices are per coin.
  const sol = whales.push(venueTrade({ id: 'SOL-USD', venue: 'okx', usd: 200000, price: 150, taker: '4' }));
  assert.deepEqual(sol.sources, { coinbase: null, binance: null });
  assert.equal(sol.before, 150);
  // A replayed trade sets no price.
  whales.push({ ...trade({ id: 'SOL-USD', usd: 10, price: 1 }), replay: true });
  assert.equal(whales.push(venueTrade({ id: 'SOL-USD', venue: 'kraken', usd: 200000, price: 151, taker: '5' })).sources.coinbase, null);
});

test('the drawn price: exact on its own chart source, shifted by the gap between markets on another', () => {
  const pop = { venue: 'bybit', market: 'perp', price: 100045, before: 100020, sources: { coinbase: 100000, binance: 100060 } };
  // Its own move (25 up from its market's price) from each source's price at that moment.
  assert.equal(popDrawPrice(pop, 'coinbase'), 100025);
  assert.equal(popDrawPrice(pop, 'binance'), 100085);
  // A Coinbase order on the Coinbase chart and a Binance spot order on the Binance chart: exact.
  const coinbase = { venue: 'coinbase', market: 'spot', price: 99990, before: 100000, sources: { coinbase: 100000, binance: 100060 } };
  assert.equal(popDrawPrice(coinbase, 'coinbase'), 99990);
  assert.equal(popDrawPrice(coinbase, 'binance'), 100050);
  const binance = { venue: 'binance', market: 'spot', price: 100070, before: 100060, sources: { coinbase: 100000, binance: 100060 } };
  assert.equal(popDrawPrice(binance, 'binance'), 100070);
  assert.equal(popDrawPrice(binance, 'coinbase'), 100010);
  // A source's price unknown, or a pop from before slice 10c: its own price.
  assert.equal(popDrawPrice({ ...pop, sources: { coinbase: null, binance: 100060 } }, 'coinbase'), 100045);
  assert.equal(popDrawPrice({ price: 5, side: 'buy' }, 'binance'), 5);
  assert.equal(popDrawPrice({ ...pop, before: null }, 'coinbase'), 100045);
  assert.equal(popDrawPrice(pop, 'kraken'), 100045); // not a chart source
});

test('the card and the chip name the exchange', () => {
  assert.equal(popCard(order({ venue: 'binance', market: 'spot' }), { now: NOW }).note, 'Market buy on Binance');
  assert.equal(popCard(order({ venue: 'bybit', market: 'perp', side: 'sell' }), { now: NOW }).note, 'Market sell on Bybit perpetuals');
  assert.equal(popCard(order({ venue: 'hyperliquid', market: 'perp' }), { now: NOW }).note, 'Market buy on Hyperliquid perpetuals');
  assert.equal(popCard(order({ venue: 'okx', market: 'spot', side: 'sell' }), { now: NOW }).note, 'Market sell on OKX');
  assert.equal(popCard(order({ venue: 'kraken', market: 'spot' }), { now: NOW }).note, 'Market buy on Kraken');
  // The price lines stay the order's own, on its own exchange.
  assert.equal(popCard(order({ venue: 'binance', market: 'spot', drawPrice: 1 }), { now: NOW }).price, '$97,412.33');
  assert.equal(popChip(order({ venue: 'bybit', market: 'perp', usd: 1200000 })), 'Buy $1.2M · Bybit');
  assert.equal(popChip(order({ side: 'sell', usd: 250000 })), 'Sell $250K · Coinbase');
});

test('the coordinator hands on trades of every exchange', () => {
  const { watch, shown } = pops();
  watch.push(venueTrade({ venue: 'hyperliquid', market: 'perp', usd: 500000, taker: '9 x' }));
  assert.equal(shown.length, 1);
  assert.equal(shown[0].venue, 'hyperliquid');
  assert.equal(watch.logs()['BTC-USD'][0].venue, 'hyperliquid');
});

test("the last trade price of an exchange's market, for the debug handle", () => {
  const { watch } = pops();
  assert.equal(watch.lastPrice('BTC-USD', 'okx', 'perp'), null);
  watch.push(venueTrade({ venue: 'okx', market: 'perp', usd: 10, price: 100030, taker: '1' }));
  assert.equal(watch.lastPrice('BTC-USD', 'okx', 'perp'), 100030);
  assert.equal(watch.lastPrice('BTC-USD', 'okx', 'spot'), null);
});

test("a drawn price is held inside its own bar's low to high, so a bubble never floats off its candle", () => {
  const candle = { time: 100, open: 50, high: 58, low: 45, close: 49 };
  assert.equal(priceInBar(50, candle), 50);
  assert.equal(priceInBar(60, candle), 58);
  assert.equal(priceInBar(40, candle), 45);
  assert.equal(priceInBar(50, null), 50); // no bar: as it is
  assert.equal(priceInBar(50, { time: 1, high: Number.NaN, low: 45 }), 50);
  assert.equal(priceInBar(Number.NaN, candle), Number.NaN);
});
