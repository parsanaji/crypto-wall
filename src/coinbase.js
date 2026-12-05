// The only file that knows Coinbase's message format.

export const COINBASE_URL = 'wss://ws-feed.exchange.coinbase.com';
export const COINBASE_REST_URL = 'https://api.exchange.coinbase.com';

export function subscribeMessage(ids) {
  return JSON.stringify({
    type: 'subscribe',
    product_ids: ids,
    channels: ['ticker', 'heartbeat', 'matches'],
  });
}

// Coinbase sends numbers as strings. Anything that is not a positive finite number becomes null.
function toPositiveNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value !== 'string' || value.trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

// Volume can truly be zero, so zero stays a number; anything else bad becomes null.
function toNonNegativeNumber(value) {
  if (value === '0' || value === 0) return 0;
  return toPositiveNumber(value);
}

// Coinbase's `side` names the maker's order. The taker is the side that moved the price, so it is
// the opposite: a maker sell filled by a taker buy is a buy.
const TAKER_SIDE = { buy: 'sell', sell: 'buy' };

function takerSide(makerSide) {
  return typeof makerSide === 'string' && Object.hasOwn(TAKER_SIDE, makerSide) ? TAKER_SIDE[makerSide] : null;
}

const toOrderId = (value) => (typeof value === 'string' && value !== '' ? value : null);

// Coinbase timestamps carry microseconds. Date.parse is only specified for milliseconds.
function toEpochMs(value) {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value.replace(/(\.\d{3})\d+/, '$1'));
  return Number.isNaN(ms) ? null : ms;
}

// A subscribe that names a product Coinbase does not list (a coin delisted since it was saved, or a
// saved list edited by hand) is answered, once per channel, with
// { type: 'error', message: 'Failed to subscribe', reason: 'FAKE-USD is not a valid product' };
// the other products are subscribed as usual. Returns that product id, or null for any other error.
const REJECTED_REASON = /^([A-Z0-9]+-[A-Z0-9]+) is not a valid product$/;

export function rejectedProduct(message, reason) {
  if (message !== 'Failed to subscribe' || typeof reason !== 'string') return null;
  return REJECTED_REASON.exec(reason)?.[1] ?? null;
}

// Turns one raw socket message into a tick, a trade, a heartbeat, an error, or null for anything else.
export function parseMessage(raw) {
  if (typeof raw !== 'string') return null;
  let message;
  try {
    message = JSON.parse(raw);
  } catch {
    return null;
  }
  if (message === null || typeof message !== 'object') return null;

  if (message.type === 'ticker') {
    const price = toPositiveNumber(message.price);
    if (typeof message.product_id !== 'string' || price === null) return null;
    return {
      kind: 'tick',
      id: message.product_id,
      price,
      open24h: toPositiveNumber(message.open_24h),
      time: toEpochMs(message.time),
      low24h: toPositiveNumber(message.low_24h),
      high24h: toPositiveNumber(message.high_24h),
      volume24h: toNonNegativeNumber(message.volume_24h),
    };
  }
  // One message per trade. `last_match` is the newest trade before the subscription, sent on every
  // connect, so after a reconnect it is a trade already seen: `replay` marks it (sums that count
  // trades as they happen leave it out; the charts fold it like any other). Size, side and taker are
  // extras: a trade without them still moves the price and the chart.
  if (message.type === 'match' || message.type === 'last_match') {
    const price = toPositiveNumber(message.price);
    const time = toEpochMs(message.time);
    if (typeof message.product_id !== 'string' || price === null || time === null) return null;
    return {
      kind: 'trade',
      id: message.product_id,
      price,
      time,
      size: toPositiveNumber(message.size),
      side: takerSide(message.side),
      taker: toOrderId(message.taker_order_id),
      replay: message.type === 'last_match',
    };
  }
  if (message.type === 'heartbeat') return { kind: 'heartbeat' };
  if (message.type === 'error') {
    const parts = [message.message, message.reason].filter((part) => typeof part === 'string' && part !== '');
    return {
      kind: 'error',
      message: parts.join(': ') || 'unknown error',
      rejected: rejectedProduct(message.message, message.reason),
    };
  }
  return null;
}

// Candle history. Coinbase caches answers without start and end for minutes, so both are always
// sent. At most 300 candles fit in one answer.
export function candlesUrl(id, granularity, startMs, endMs) {
  const start = new Date(startMs).toISOString();
  const end = new Date(endMs).toISOString();
  return `${COINBASE_REST_URL}/products/${id}/candles?granularity=${granularity}&start=${start}&end=${end}`;
}

// Rows are [time_s, low, high, open, close, volume], newest first. Returns bars oldest first and
// skips any row that is not a whole-second time plus four positive prices.
export function parseCandles(rows) {
  if (!Array.isArray(rows)) return [];
  const bars = [];
  for (const row of rows) {
    if (!Array.isArray(row) || !Number.isInteger(row[0])) continue;
    const low = toPositiveNumber(row[1]);
    const high = toPositiveNumber(row[2]);
    const open = toPositiveNumber(row[3]);
    const close = toPositiveNumber(row[4]);
    if (low === null || high === null || open === null || close === null) continue;
    bars.push({ time: row[0], open, high, low, close });
  }
  return bars.sort((a, b) => a.time - b.time);
}

// Trade history, newest first, 1000 per page. `after` pages to older trades.
export function tradesUrl(id, after = null) {
  const url = `${COINBASE_REST_URL}/products/${id}/trades?limit=1000`;
  return after === null ? url : `${url}&after=${after}`;
}

// One page of trades. Returns the usable ones oldest first, and the cursor for the next older
// page: the smallest trade_id in the page (what `after` expects), or null for an empty page.
export function parseTrades(rows) {
  if (!Array.isArray(rows)) return { trades: [], cursor: null };
  const trades = [];
  let cursor = null;
  for (const row of rows) {
    if (row === null || typeof row !== 'object') continue;
    if (Number.isInteger(row.trade_id) && row.trade_id > 0 && (cursor === null || row.trade_id < cursor)) {
      cursor = row.trade_id;
    }
    const price = toPositiveNumber(row.price);
    const time = toEpochMs(row.time);
    if (price !== null && time !== null) trades.push({ price, time, id: row.trade_id });
  }
  // One order that sweeps several prices fills them all in the same millisecond: trade_id keeps
  // those in exchange order.
  trades.sort((a, b) => a.time - b.time || a.id - b.id);
  return { trades: trades.map(({ price, time }) => ({ price, time })), cursor };
}

// ---- The catalog of coins the wall can show (coins.js): Coinbase's products and currency names.
export const PRODUCTS_URL = `${COINBASE_REST_URL}/products`;
export const CURRENCIES_URL = `${COINBASE_REST_URL}/currencies`;

// A symbol the wall can use as a product id's base: capital letters and digits.
const SYMBOL = /^[A-Z0-9]{1,15}$/;

// The products a visitor can add: quoted in USD, online, trading, and not a dollar stablecoin
// (USDT-USD and the like sit at $1.00 and are no use on the wall). Returns [{ id, symbol }] in the
// order given; anything else in the list is skipped.
export function parseUsdProducts(rows) {
  if (!Array.isArray(rows)) return [];
  const products = [];
  for (const row of rows) {
    if (row === null || typeof row !== 'object') continue;
    const symbol = row.base_currency;
    if (row.quote_currency !== 'USD' || row.status !== 'online') continue;
    if (row.trading_disabled === true || row.fx_stablecoin === true) continue;
    if (typeof symbol !== 'string' || !SYMBOL.test(symbol) || row.id !== `${symbol}-USD`) continue;
    products.push({ id: row.id, symbol });
  }
  return products;
}

// Currency id to its name (`ETH` to `Ethereum`). An empty or missing name is left out.
export function parseCurrencyNames(rows) {
  const names = new Map();
  if (!Array.isArray(rows)) return names;
  for (const row of rows) {
    if (row === null || typeof row !== 'object' || typeof row.id !== 'string') continue;
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    if (name !== '') names.set(row.id, name);
  }
  return names;
}
