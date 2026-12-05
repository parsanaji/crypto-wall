// Whale pops (feature pack 6): big orders on Coinbase. createWhaleTracker adds up the fills one
// order makes (they share the taker's order id, since one big order sweeps many prices) and reports
// a pop once the order's dollars reach the chosen minimum, then reports it again, updated, as more
// of its fills arrive; it keeps each coin's newest pops for the session (the trade Coinbase replays
// on every connect is left out, so an old order never pops twice). createWhalePops follows the
// options and decides what a pop does (show it, tick). The rest is the arithmetic of a pop on the
// chart: its size, the bar it belongs to, the side its amount goes, which amounts in one bar stay
// shown. Pure: no DOM, no clock of its own; times come with the trades, and the coordinator's clock
// is injected.

// The orders remembered while their fills add up. Fills of one order arrive together, so a couple
// of hundred recent takers is plenty, and memory stays bounded however long the wall runs.
export const WHALE_TAKERS = 200;
// Pops kept per coin, so a coin shown alone later still shows the session's recent ones.
export const WHALE_POPS_KEPT = 40;
// A pop's label fades and its circle shrinks to a dot this long after the pop's own time.
export const POP_SETTLE_MS = 8000;
// Circle diameters: the minimum size, ten times it (and more), and the dot a settled pop becomes.
export const POP_MIN_PX = 18;
export const POP_MAX_PX = 64;
export const POP_DOT_PX = 8;
// Pixels between a circle's edge and its amount.
export const POP_LABEL_GAP = 6;

const SIDES = new Set(['buy', 'sell']);
const isPositive = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0;
const isTime = (value) => typeof value === 'number' && Number.isFinite(value);

// A replayed trade (Coinbase's last trade before the subscribe, sent again on every connect) may
// already have been counted, so it never pops or adds to an order.
function usable(trade) {
  return (
    trade !== null &&
    typeof trade === 'object' &&
    trade.replay !== true &&
    typeof trade.id === 'string' &&
    isPositive(trade.price) &&
    isPositive(trade.size) &&
    isTime(trade.time) &&
    SIDES.has(trade.side)
  );
}

const copy = ({ key, coin, side, usd, price, time }) => ({ key, coin, side, usd, price, time });

export function createWhaleTracker({ minUsd = 100000 } = {}) {
  let minimum = isPositive(minUsd) ? minUsd : 100000;
  // `${coin} ${taker}` -> the order so far: { key, coin, side, usd, price, time, popped }. A Map
  // keeps insertion order, and a taker seen again is moved to the end, so the first entry is
  // always the one seen longest ago.
  let takers = new Map();
  let logs = new Map(); // coin -> its pops, oldest first
  let alone = 0; // numbers the pops of trades that have no taker id

  function remember(id, order) {
    takers.delete(id);
    takers.set(id, order);
    while (takers.size > WHALE_TAKERS) takers.delete(takers.keys().next().value);
  }

  function log(order) {
    const list = logs.get(order.coin) ?? [];
    list.push(order);
    if (list.length > WHALE_POPS_KEPT) list.splice(0, list.length - WHALE_POPS_KEPT);
    logs.set(order.coin, list);
  }

  return {
    // A Coinbase trade of any coin. Returns null, or a pop { key, coin, side, usd, price, time,
    // fresh }: fresh the first time an order reaches the minimum, not fresh (same key, new total,
    // the newest fill's price and time) for each later fill of it.
    push(trade) {
      if (!usable(trade)) return null;
      const usd = trade.price * trade.size;
      const id = typeof trade.taker === 'string' && trade.taker !== '' ? `${trade.id} ${trade.taker}` : null;
      let order = id === null ? undefined : takers.get(id);
      if (order === undefined) {
        alone += id === null ? 1 : 0;
        const key = id === null ? `${trade.id} #${alone}` : id;
        order = { key, coin: trade.id, side: trade.side, usd: 0, popped: false };
      }
      order.usd += usd;
      order.price = trade.price;
      order.time = trade.time;
      if (id !== null) remember(id, order);
      if (order.popped) return { ...copy(order), fresh: false };
      if (order.usd < minimum) return null;
      order.popped = true;
      log(order);
      return { ...copy(order), fresh: true };
    },
    // A coin's pops, oldest first, as copies.
    pops: (coin) => (logs.get(coin) ?? []).map(copy),
    // Every coin's pops, for the debug handle.
    all: () => Object.fromEntries([...logs].map(([coin, list]) => [coin, list.map(copy)])),
    // For trades from now on. A value that is not a positive number keeps the last good one.
    setMinUsd(value) {
      if (isPositive(value)) minimum = value;
    },
    clear() {
      takers = new Map();
      logs = new Map();
    },
    takers: () => takers.size,
  };
}

// At most one tick a second, however many pops arrive.
export const TICK_GAP_MS = 1000;

// The wall's whale pops, following the options live: while `whalePops` is off no trade is tracked,
// and turning it off forgets every order and empties the logs. A pop is shown through show(pop);
// a new one (fresh) also ticks through play('tick') when `sound` is on, at most once a second.
// options() returns the current options; now() is this computer's clock. A show or a sound that
// throws is logged once and costs only itself.
export function createWhalePops({ options, show, play, now = () => Date.now(), logger = console }) {
  const tracker = createWhaleTracker({ minUsd: options().whaleMinUsd });
  let tickedAt = -Infinity;
  let failed = false;

  function guarded(fn) {
    try {
      fn();
    } catch (error) {
      if (!failed) logger.error('[crypto-wall] whale pops failed:', error);
      failed = true;
    }
  }

  return {
    // Every Coinbase trade, of every coin. Returns the pop it made or updated, or null.
    push(trade) {
      if (!options().whalePops) return null;
      const pop = tracker.push(trade);
      if (pop === null) return null;
      guarded(() => show(pop));
      if (pop.fresh && options().sound) {
        const time = now();
        if (time - tickedAt >= TICK_GAP_MS) {
          tickedAt = time;
          guarded(() => play('tick'));
        }
      }
      return pop;
    },
    pops: (coin) => tracker.pops(coin),
    logs: () => tracker.all(),
    // Call from the options store's subscribe.
    optionsChanged(next, key) {
      if (key === 'whaleMinUsd') tracker.setMinUsd(next.whaleMinUsd);
      if (key === 'whalePops' && !next.whalePops) tracker.clear();
    },
  };
}

// A circle's diameter in px: POP_MIN_PX at the minimum, POP_MAX_PX at ten times it, on a
// square-root scale between (so area grows with dollars), clamped at both ends. A pop below the
// current minimum (it was raised later) is the smallest size.
export function popDiameter(usd, minUsd) {
  if (!isPositive(usd) || !isPositive(minUsd)) return POP_MIN_PX;
  const step = (Math.sqrt(usd / minUsd) - 1) / (Math.sqrt(10) - 1);
  return POP_MIN_PX + (POP_MAX_PX - POP_MIN_PX) * Math.min(1, Math.max(0, step));
}

// The drawn bar that holds a time in ms: the last bar whose time (seconds) * 1000 is at or before
// it. -1 when it is before the first bar (its bar has left the view) or not a time.
export function barIndexAtTime(bars, timeMs) {
  if (!isTime(timeMs) || bars.length === 0 || bars[0].time * 1000 > timeMs) return -1;
  let low = 0;
  let high = bars.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (bars[middle].time * 1000 <= timeMs) low = middle;
    else high = middle - 1;
  }
  return low;
}

// The amount goes right of the circle, or left of it when it would run past the plot's right edge
// (into the price axis).
export function popLabelSide({ x, diameter, labelWidth, paneWidth, gap = POP_LABEL_GAP }) {
  return x + diameter / 2 + gap + labelWidth > paneWidth ? 'left' : 'right';
}

// Pops in the same bar draw their amounts on top of each other. Among the pops of one bar whose
// amount still shows (not settled), only the newest keeps it (the later in the list on a tie); the
// others show as circles alone, and still settle to dots at their own time. `pops` is
// [{ key, bar, time, settled }], bar the drawn bar's index (-1 or null: not on the chart). Returns
// the keys whose amount is hidden.
export function hiddenPopLabels(pops) {
  const newest = new Map(); // bar -> the pop that keeps its amount
  const hidden = new Set();
  for (const pop of Array.isArray(pops) ? pops : []) {
    if (pop === null || typeof pop !== 'object' || pop.settled) continue;
    if (!Number.isInteger(pop.bar) || pop.bar < 0 || !isTime(pop.time)) continue;
    const kept = newest.get(pop.bar);
    if (kept === undefined) {
      newest.set(pop.bar, pop);
    } else if (pop.time >= kept.time) {
      hidden.add(kept.key);
      newest.set(pop.bar, pop);
    } else {
      hidden.add(pop.key);
    }
  }
  return hidden;
}
