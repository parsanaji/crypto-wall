// The only file that knows Binance's formats. It uses the market-data-only domains:
// api.binance.com answers 451 from US networks, these do not. Prices are in USDT.

export const BINANCE_STREAM_URL = 'wss://data-stream.binance.vision';
export const BINANCE_REST_URL = 'https://data-api.binance.vision';

// Binance sends numbers as strings. Anything that is not a positive finite number becomes null.
function toPositiveNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value !== 'string' || value.trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

// One combined-stream socket per symbol; no subscribe message is needed.
export function streamUrl(symbol) {
  return `${BINANCE_STREAM_URL}/stream?streams=${symbol.toLowerCase()}@trade`;
}

// Order ids are whole numbers; they become strings so a taker id has one type on every feed.
const toOrderId = (value) => (Number.isSafeInteger(value) && value > 0 ? String(value) : null);

// `m` is true when the buyer was the maker, so the seller took the trade: a taker sell, whose
// order id is `a`. False means a taker buy, order `b`. Anything else leaves both unknown.
function takerOf(data) {
  if (data.m === true) return { side: 'sell', taker: toOrderId(data.a) };
  if (data.m === false) return { side: 'buy', taker: toOrderId(data.b) };
  return { side: null, taker: null };
}

// `{ stream, data: { e: 'trade', s, p, q, m, b, a, T } }` becomes a trade; T is the trade time in
// ms, q the size. Size, side and taker are extras: a trade without them still draws the chart.
export function parseStreamMessage(raw) {
  if (typeof raw !== 'string') return null;
  let message;
  try {
    message = JSON.parse(raw);
  } catch {
    return null;
  }
  const data = message !== null && typeof message === 'object' ? message.data : null;
  if (data === null || typeof data !== 'object' || data.e !== 'trade') return null;
  const price = toPositiveNumber(data.p);
  if (typeof data.s !== 'string' || price === null || !Number.isFinite(data.T)) return null;
  return { kind: 'trade', symbol: data.s, price, time: data.T, size: toPositiveNumber(data.q), ...takerOf(data) };
}

export function klinesUrl(symbol, interval, limit) {
  return `${BINANCE_REST_URL}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`;
}

// Rows are [openTime_ms, open, high, low, close, volume, closeTime_ms, ...] with prices as strings,
// oldest first. Returns bars with time in whole seconds, oldest first.
export function parseKlines(rows) {
  if (!Array.isArray(rows)) return [];
  const bars = [];
  for (const row of rows) {
    if (!Array.isArray(row) || !Number.isInteger(row[0])) continue;
    const open = toPositiveNumber(row[1]);
    const high = toPositiveNumber(row[2]);
    const low = toPositiveNumber(row[3]);
    const close = toPositiveNumber(row[4]);
    if (open === null || high === null || low === null || close === null) continue;
    bars.push({ time: Math.floor(row[0] / 1000), open, high, low, close });
  }
  return bars.sort((a, b) => a.time - b.time);
}

// ---- Whether a coin has a Binance USDT pair (coins.js asks when a coin is added on the page).
export function exchangeInfoUrl(pair) {
  return `${BINANCE_REST_URL}/api/v3/exchangeInfo?symbol=${pair}`;
}

// The pair when Binance lists it and it is trading now, else null. An unknown symbol is a 400 with
// `{ code, msg }`, which has no `symbols` and so is null too.
export function parseTradingPair(body, pair) {
  const symbols = body !== null && typeof body === 'object' ? body.symbols : null;
  if (!Array.isArray(symbols)) return null;
  const found = symbols.find((entry) => entry !== null && typeof entry === 'object' && entry.symbol === pair);
  return found !== undefined && found.status === 'TRADING' ? pair : null;
}
