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

// Coinbase timestamps carry microseconds. Date.parse is only specified for milliseconds.
function toEpochMs(value) {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value.replace(/(\.\d{3})\d+/, '$1'));
  return Number.isNaN(ms) ? null : ms;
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
    };
  }
  // One message per trade. `last_match` is the newest trade before the subscription, sent once.
  if (message.type === 'match' || message.type === 'last_match') {
    const price = toPositiveNumber(message.price);
    const time = toEpochMs(message.time);
    if (typeof message.product_id !== 'string' || price === null || time === null) return null;
    return { kind: 'trade', id: message.product_id, price, time };
  }
  if (message.type === 'heartbeat') return { kind: 'heartbeat' };
  if (message.type === 'error') {
    const parts = [message.message, message.reason].filter((part) => typeof part === 'string' && part !== '');
    return { kind: 'error', message: parts.join(': ') || 'unknown error' };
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
