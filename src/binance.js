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

// `{ stream, data: { e: 'trade', s, p, T } }` becomes a trade; T is the trade time in ms.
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
  return { kind: 'trade', symbol: data.s, price, time: data.T };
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
