// Loads the bars a chart starts from, oldest first. No network of its own: fetch is injected, and
// an aborted signal (a switch, or the controller's 10 s timeout) rejects the load.
import { createSeries } from './bars.js';
import { klinesUrl, parseKlines } from './binance.js';
import { candlesUrl, parseCandles, parseTrades, tradesUrl } from './coinbase.js';

export const TRADE_HISTORY_MS = 600_000; // 1s history reaches back 10 minutes
export const MAX_TRADE_PAGES = 10;

async function getJson(fetchImpl, url, signal) {
  signal?.throwIfAborted();
  const response = await fetchImpl(url, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`);
  const body = await response.json();
  if (!Array.isArray(body)) throw new Error(`unexpected history body from ${url}`);
  return body;
}

// Coinbase has no 1s candles: page back through trades (newest first) and fold them into 1s bars.
async function loadTradeBars({ coin, interval, fetchImpl, signal, now }) {
  const since = now() - TRADE_HISTORY_MS;
  const trades = [];
  let cursor = null;
  for (let page = 0; page < MAX_TRADE_PAGES; page += 1) {
    const result = parseTrades(await getJson(fetchImpl, tradesUrl(coin.id, cursor), signal));
    trades.unshift(...result.trades);
    if (result.cursor === null || result.trades.length === 0 || result.trades[0].time <= since) break;
    cursor = result.cursor;
  }
  trades.sort((a, b) => a.time - b.time);
  const series = createSeries({ intervalSec: interval.seconds, cap: interval.shown });
  for (const trade of trades) series.fold(trade);
  return series.bars();
}

export async function loadHistory({
  source,
  coin,
  interval,
  fetchImpl = (...args) => globalThis.fetch(...args),
  signal,
  now = () => Date.now(),
}) {
  if (source === 'binance') {
    if (typeof coin.binance !== 'string') throw new Error(`${coin.id} has no Binance symbol`);
    return parseKlines(await getJson(fetchImpl, klinesUrl(coin.binance, interval.binance, interval.shown), signal));
  }
  if (interval.coinbaseGranularity === null) return loadTradeBars({ coin, interval, fetchImpl, signal, now });
  // The newest `shown` buckets, the forming one included: at most 300, Coinbase's limit per answer.
  const bucketMs = interval.coinbaseGranularity * 1000;
  const end = now();
  const start = (Math.floor(end / bucketMs) - (interval.shown - 1)) * bucketMs;
  return parseCandles(await getJson(fetchImpl, candlesUrl(coin.id, interval.coinbaseGranularity, start, end), signal));
}
