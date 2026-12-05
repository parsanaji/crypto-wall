// The chart sizes (charts spec section 6), in key order. `shown` is how many bars the chart shows;
// `coinbaseGranularity` is null where Coinbase has no candles (1s history comes from trade pages).
const size = (id, key, seconds, shown, coinbaseGranularity, binance) =>
  Object.freeze({ id, key, seconds, shown, coinbaseGranularity, binance });

export const INTERVALS = Object.freeze([
  size('1s', '1', 1, 600, null, '1s'),
  size('1m', '2', 60, 300, 60, '1m'),
  size('5m', '3', 300, 300, 300, '5m'),
  size('15m', '4', 900, 300, 900, '15m'),
  size('1h', '5', 3600, 300, 3600, '1h'),
  size('1d', '6', 86400, 300, 86400, '1d'),
]);

export function intervalById(id) {
  return INTERVALS.find((interval) => interval.id === id) ?? null;
}

export function intervalByKey(key) {
  return INTERVALS.find((interval) => interval.key === key) ?? null;
}
