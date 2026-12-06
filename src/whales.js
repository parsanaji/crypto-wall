// Whale pops (feature pack 6; slice 9b; slice 10c): big orders on Coinbase and on the big
// exchanges (venues.js: Binance, Bybit, OKX, Hyperliquid, Kraken). createWhaleTracker adds up the
// fills one order makes (on Coinbase they share the taker's order id; elsewhere the parser's
// `taker` ties them: the same exchange, market, side and order time) and reports a pop once the
// order's dollars reach the chosen minimum, then reports it again, updated, as more of its fills
// arrive; each pop carries its exchange and market and the order's facts (dollars, coin amount,
// fills, average, lowest and highest fill, first and newest time); it keeps each coin's newest pops
// for the session (a trade an exchange replays on connect is left out, so an old order never pops
// twice). It also keeps the last trade price of every exchange market of every coin, so each order
// notes its own market's price just before it and the chart sources' (Coinbase, Binance spot)
// then: popDrawPrice says where it falls on either source's chart, since markets differ by a few
// dollars and a bubble belongs on the candle of its moment. createWhalePops follows the options and
// decides what a pop does (show it, tick). The rest is the arithmetic of a pop on the chart: its
// size fresh and settled, the bar it belongs to, the side its amount goes, which amounts in one bar
// stay shown, which bubble the pointer is on, where the hover card goes and what it and the row's
// chip say, whether a hovered bubble reaches the chart's hover price tag. Pure: no DOM, no clock of
// its own; times come with the trades, and the coordinator's clock is injected.
import { formatCoinAmount, formatPrice, formatUsdShort, formatUsdWhole, formatWhen } from './format.js';
import { VENUE_NAMES, venueName, venueText } from './venues.js';

// The orders remembered while their fills add up. Fills of one order arrive together, so the
// orders of about the last second of all six exchanges is plenty (every trade of theirs starts
// one), and memory stays bounded however long the wall runs.
export const WHALE_TAKERS = 1000;
// Pops kept per coin, so a coin shown alone later still shows the session's recent ones.
export const WHALE_POPS_KEPT = 150;
// The chart sources whose price each order notes (chart-controller.js's sources).
const CHART_SOURCES = ['coinbase', 'binance'];
const MARKETS = new Set(['spot', 'perp']);
// A pop's label fades and its circle shrinks to a dot this long after the pop's own time.
export const POP_SETTLE_MS = 8000;
// Circle diameters: the minimum size, ten times it (and more), and the bead a settled pop becomes,
// from POP_DOT_PX at the minimum to POP_DOT_MAX_PX at ten times it.
export const POP_MIN_PX = 18;
export const POP_MAX_PX = 64;
export const POP_DOT_PX = 8;
export const POP_DOT_MAX_PX = 14;
// Pixels between a circle's edge and its amount.
export const POP_LABEL_GAP = 6;
// Hover: a bubble is hit within its radius, and never less than this far from its centre, so the
// small settled ones are easy to hit. The hovered one keeps the hover this much past it, so a
// pointer on the edge never flickers.
export const POP_HIT_MIN_PX = 14;
export const POP_HIT_SLACK_PX = 2;
// How much a hovered bubble grows (styles.css lifts it by the same scale): fresh and settled.
export const POP_LIFT = 1.12;
export const POP_DOT_LIFT = 1.5;
// The hover card: pixels between it and the lifted bubble's edge, and kept clear of the plot's edges.
export const POP_CARD_GAP = 12;
export const POP_CARD_INSET = 6;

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
    SIDES.has(trade.side) &&
    (trade.venue === undefined || Object.hasOwn(VENUE_NAMES, trade.venue)) &&
    (trade.market === undefined || MARKETS.has(trade.market))
  );
}

// A pop as handed out: `venue` and `market` say where it traded; `price` and `time` are the
// newest fill's; `amount` is the coins traded, `average` the dollars per coin, `low` and `high` the
// lowest and highest fill price, `firstTime` the first fill's time; `before` is its market's last
// price before its first fill (that fill's own price when none was known) and `sources` the chart
// sources' last prices then ({ coinbase, binance }, null when not known), for popDrawPrice.
const copy = ({ key, coin, venue, market, side, usd, price, time, amount, fills, low, high, firstTime, before, sources }) => ({
  key,
  coin,
  venue,
  market,
  side,
  usd,
  price,
  time,
  amount,
  fills,
  average: usd / amount,
  low,
  high,
  firstTime,
  before,
  sources: { ...sources },
});

export function createWhaleTracker({ minUsd = 100000 } = {}) {
  let minimum = isPositive(minUsd) ? minUsd : 100000;
  // `${coin} ${taker}` -> the order so far: { key, coin, side, usd, amount, fills, low, high,
  // firstTime, price, time, popped }. A Map
  // keeps insertion order, and a taker seen again is moved to the end, so the first entry is
  // always the one seen longest ago.
  let takers = new Map();
  let logs = new Map(); // coin -> its pops, oldest first
  let alone = 0; // numbers the pops of trades that have no taker id
  let last = new Map(); // `${coin} ${venue} ${market}` -> its last trade price
  const lastPrice = (coin, venue, market) => last.get(`${coin} ${venue} ${market}`) ?? null;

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
    // A trade of any coin from any exchange (no venue: Coinbase spot). Returns null, or a pop
    // { key, coin, venue, market, side, usd, price, time, amount, fills, average, low, high,
    // firstTime, before, sources, fresh }: fresh the first time an order reaches the minimum, not
    // fresh (same key, new totals, the newest fill's price and time) for each later fill of it.
    push(trade) {
      if (!usable(trade)) return null;
      const venue = trade.venue ?? 'coinbase';
      const market = trade.market ?? 'spot';
      const usd = trade.price * trade.size;
      // Coinbase's keys stay as they were; another exchange's name its market and side, since its
      // order id is only a time.
      const place = venue === 'coinbase' && market === 'spot' ? '' : `${venue}:${market} `;
      const taken = typeof trade.taker === 'string' && trade.taker !== '';
      const id = !taken ? null : place === '' ? `${trade.id} ${trade.taker}` : `${place}${trade.id} ${trade.side} ${trade.taker}`;
      let order = id === null ? undefined : takers.get(id);
      const priceKey = `${trade.id} ${venue} ${market}`;
      if (order === undefined) {
        alone += id === null ? 1 : 0;
        const key = id === null ? `${place}${trade.id} #${alone}` : id;
        const sources = {};
        for (const source of CHART_SOURCES) sources[source] = lastPrice(trade.id, source, 'spot');
        order = {
          key,
          coin: trade.id,
          venue,
          market,
          before: last.get(priceKey) ?? trade.price,
          sources,
          side: trade.side,
          usd: 0,
          amount: 0,
          fills: 0,
          low: trade.price,
          high: trade.price,
          firstTime: trade.time,
          popped: false,
        };
      }
      order.usd += usd;
      order.amount += trade.size;
      order.fills += 1;
      order.low = Math.min(order.low, trade.price);
      order.high = Math.max(order.high, trade.price);
      order.price = trade.price;
      order.time = trade.time;
      last.set(priceKey, trade.price);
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
    // A market's last trade price of a coin, or null.
    lastPrice,
    // For trades from now on. A value that is not a positive number keeps the last good one.
    setMinUsd(value) {
      if (isPositive(value)) minimum = value;
    },
    clear() {
      takers = new Map();
      logs = new Map();
      last = new Map();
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
    // Every trade of every coin from every exchange. Returns the pop it made or updated, or null.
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
    lastPrice: (coin, venue, market) => tracker.lastPrice(coin, venue, market),
    // Call from the options store's subscribe.
    optionsChanged(next, key) {
      if (key === 'whaleMinUsd') tracker.setMinUsd(next.whaleMinUsd);
      if (key === 'whalePops' && !next.whalePops) tracker.clear();
    },
  };
}

// Where an order sits between the minimum (0) and ten times it (1), on a square-root scale (so area
// grows with dollars), clamped at both ends. A pop below the current minimum (it was raised later),
// or anything that is not a size, is 0.
function sizeStep(usd, minUsd) {
  if (!isPositive(usd) || !isPositive(minUsd)) return 0;
  const step = (Math.sqrt(usd / minUsd) - 1) / (Math.sqrt(10) - 1);
  return Math.min(1, Math.max(0, step));
}

// A fresh circle's diameter in px: POP_MIN_PX at the minimum, POP_MAX_PX at ten times it.
export function popDiameter(usd, minUsd) {
  return POP_MIN_PX + (POP_MAX_PX - POP_MIN_PX) * sizeStep(usd, minUsd);
}

// A settled bubble's diameter in px: POP_DOT_PX at the minimum, POP_DOT_MAX_PX at ten times it, so
// a big order still looks bigger once it has settled.
export function settledDiameter(usd, minUsd) {
  return POP_DOT_PX + (POP_DOT_MAX_PX - POP_DOT_PX) * sizeStep(usd, minUsd);
}

// The drawn bar that holds a time in ms: the last bar whose time (seconds) * 1000 is at or before
// it. -1 when it is before the first bar (its bar has left the view) or not a time, and, given the
// bar size in seconds, when it is past the newest bar's end: its bar does not exist yet (the chart
// source has not traded in it), and an earlier bar is never its place.
export function barIndexAtTime(bars, timeMs, barSec = null) {
  if (!isTime(timeMs) || bars.length === 0 || bars[0].time * 1000 > timeMs) return -1;
  if (isPositive(barSec) && (bars[bars.length - 1].time + barSec) * 1000 <= timeMs) return -1;
  let low = 0;
  let high = bars.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (bars[middle].time * 1000 <= timeMs) low = middle;
    else high = middle - 1;
  }
  return low;
}

// The price a bubble is drawn at, held inside its own bar's low to high: an order from another
// exchange, shifted onto this chart (popDrawPrice), can land a few dollars past the candle of its
// second, since two markets never move by exactly the same amount within it; it belongs on that
// candle. As it is without a bar with a low and a high, or for a price that is not a number.
export function priceInBar(price, bar) {
  if (!isTime(price) || bar === null || typeof bar !== 'object' || !isPositive(bar.low) || !isPositive(bar.high)) return price;
  return Math.min(bar.high, Math.max(bar.low, price));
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

// The bubble the pointer is on: `pointer` { x, y } in the pane (null: not over it), `bubbles`
// [{ key, x, y, radius }] the placed ones, `current` the key hovered so far. A bubble is in reach
// within its radius and never less than POP_HIT_MIN_PX from its centre; the current one keeps the
// hover POP_HIT_SLACK_PX further. Of those in reach the nearest centre wins, a tie going to the later
// one in the list (drawn on top). Returns its key, or null.
export function hoveredPop(pointer, bubbles, current = null) {
  if (pointer === null || typeof pointer !== 'object' || !isTime(pointer.x) || !isTime(pointer.y)) return null;
  let best = null;
  let bestDistance = Infinity;
  for (const bubble of Array.isArray(bubbles) ? bubbles : []) {
    if (bubble === null || typeof bubble !== 'object') continue;
    const { key, x, y, radius } = bubble;
    if (typeof key !== 'string' || !isTime(x) || !isTime(y) || !isTime(radius)) continue;
    const reach = Math.max(radius, POP_HIT_MIN_PX) + (key === current ? POP_HIT_SLACK_PX : 0);
    const distance = Math.hypot(pointer.x - x, pointer.y - y);
    if (distance > reach || distance > bestDistance) continue;
    best = key;
    bestDistance = distance;
  }
  return best;
}

// The hover card's top left corner in the pane, beside a bubble at x, y whose drawn (lifted) radius
// is `radius`: right of it when the card fits there, else left of it when it fits there, else on
// the roomier side, held inside the plot. Vertically centred on the bubble, shifted to stay inside
// the plot (from the top when it is taller than the plot). Beside it, it never covers the bubble
// unless the plot is too narrow for either side. Null for a position that is not a number.
export function placePopCard({ x, y, radius, width, height, paneWidth, paneHeight, gap = POP_CARD_GAP, inset = POP_CARD_INSET }) {
  if (![x, y, radius, width, height, paneWidth, paneHeight].every(isTime)) return null;
  const rightLeft = x + radius + gap;
  const leftLeft = x - radius - gap - width;
  const rightRoom = paneWidth - inset - rightLeft;
  const leftRoom = x - radius - gap - inset;
  let side;
  if (rightRoom >= width) side = 'right';
  else if (leftLeft >= inset) side = 'left';
  else side = rightRoom >= leftRoom ? 'right' : 'left';
  const wanted = side === 'right' ? rightLeft : leftLeft;
  const left = Math.max(inset, Math.min(wanted, paneWidth - inset - width));
  const top = Math.max(inset, Math.min(y - height / 2, paneHeight - inset - height));
  return { left, top, side };
}

// Whether a bubble's circle ({ x, y, radius }), grown by `margin`, touches a box ({ left, top, right,
// bottom }): the chart's hover price tag, which a hovered bubble at the newest bar can reach.
export function popMeetsBox(bubble, box, margin = 3) {
  if (bubble === null || typeof bubble !== 'object' || box === null || typeof box !== 'object') return false;
  const { x, y, radius } = bubble;
  if (![x, y, radius, box.left, box.top, box.right, box.bottom].every(isTime)) return false;
  const nearestX = Math.min(Math.max(x, box.left), box.right);
  const nearestY = Math.min(Math.max(y, box.top), box.bottom);
  return Math.hypot(x - nearestX, y - nearestY) <= radius + margin;
}

// What the hover card says about a pop, each line as text: the side, the exact dollars, the coin
// amount with `symbol` (else the id's first part), the price (the average for several fills), the
// range swept and the fills (null for one fill), the order's time (its first fill, local, with the
// date when it is not `now`'s day) and what it was.
export function popCard(pop, { symbol, now } = {}) {
  const sell = pop.side === 'sell';
  const coinSymbol = typeof symbol === 'string' && symbol !== '' ? symbol : String(pop.coin).split('-')[0];
  const fills = Number.isInteger(pop.fills) && pop.fills > 0 ? pop.fills : 1;
  const average = isPositive(pop.average) ? pop.average : pop.price;
  let swept = null;
  if (fills > 1) {
    const low = formatPrice(pop.low);
    const high = formatPrice(pop.high);
    swept = low === high ? `${fills} fills · one price` : `${fills} fills · ${low} to ${high}`;
  }
  return {
    side: sell ? 'sell' : 'buy',
    sideText: sell ? 'Sell' : 'Buy',
    usd: formatUsdWhole(pop.usd),
    amount: formatCoinAmount(isPositive(pop.amount) ? pop.amount : pop.usd / pop.price, average, coinSymbol),
    priceLabel: fills > 1 ? 'Avg price' : 'Price',
    price: formatPrice(average),
    swept,
    time: formatWhen(isTime(pop.firstTime) ? pop.firstTime : pop.time, now),
    note: `Market ${sell ? 'sell' : 'buy'} on ${venueText(pop.venue, pop.market)}`,
  };
}

// The row's chip for a pop: `Buy $1.2M · Bybit`.
export function popChip(pop) {
  return `${pop.side === 'sell' ? 'Sell' : 'Buy'} ${formatUsdShort(pop.usd)} · ${venueName(pop.venue)}`;
}

// Where a pop is drawn on a chart of `source` ('coinbase' or 'binance'): an order of that very
// market at its own price; any other at that source's price at the order's moment plus the order's
// own move (its newest fill's price minus its market's price just before it), since exchanges'
// prices differ by a few dollars to tens of dollars and a perpetual differs from spot. Its own
// price when the source's price then is not known. The card always shows the real prices.
export function popDrawPrice(pop, source) {
  const own = pop?.price;
  if ((pop?.venue ?? 'coinbase') === source && (pop?.market ?? 'spot') === 'spot') return own;
  const at = pop?.sources?.[source];
  if (!CHART_SOURCES.includes(source) || !isPositive(at) || !isPositive(pop?.before) || !isPositive(own)) return own;
  return at + (own - pop.before);
}
