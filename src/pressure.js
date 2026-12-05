// Buy/sell pressure for one coin: taker buy dollars against taker sell dollars over the last 60 s.
// Pure: no DOM, no clock; the caller passes each trade's time and the time to read at. Trades are
// summed into one-second buckets, so memory stays at about 60 small entries however busy the market.
//
// A trade or a reading more than CLOCK_STEP_MS older than the newest trade means this computer's
// clock was set back (a time sync after sleep): the sums start over from that time, as pacing.js
// does with a clock that steps backwards, rather than dropping every trade as late and reading
// nothing until the clock catches up. A trade only a little late still counts.

export const PRESSURE_WINDOW_MS = 60000;
export const CLOCK_STEP_MS = 5000;
const BUCKET_MS = 1000;
const WINDOW_BUCKETS = PRESSURE_WINDOW_MS / BUCKET_MS;

const isTime = (value) => typeof value === 'number' && Number.isFinite(value);
const isUsd = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0;

export function createPressure() {
  const buckets = new Map(); // second -> { buy, sell }
  let newestSecond = -Infinity;
  let newestTime = -Infinity; // the newest trade's time in ms

  // The oldest second still inside a window that ends in `second`.
  const firstSecond = (second) => second - WINDOW_BUCKETS + 1;

  function prune() {
    const first = firstSecond(newestSecond);
    for (const second of buckets.keys()) {
      if (second < first) buckets.delete(second);
    }
  }

  // Starts over when `time` is well before the newest trade: the clock was set back.
  function followClock(time) {
    if (time >= newestTime - CLOCK_STEP_MS) return;
    buckets.clear();
    newestSecond = -Infinity;
    newestTime = -Infinity;
  }

  return {
    // side is the taker's side, 'buy' or 'sell'; usd is the trade's price times its size.
    add(side, usd, time) {
      if ((side !== 'buy' && side !== 'sell') || !isUsd(usd) || !isTime(time)) return;
      followClock(time);
      newestTime = Math.max(newestTime, time);
      const second = Math.floor(time / BUCKET_MS);
      if (second > newestSecond) {
        newestSecond = second;
        prune();
      }
      if (second < firstSecond(newestSecond)) return; // arrived too late to count
      const bucket = buckets.get(second) ?? { buy: 0, sell: 0 };
      bucket[side] += usd;
      buckets.set(second, bucket);
    },
    // { buy, sell, ratio } over the 60 s that end at `now`; ratio = buy / (buy + sell), or null
    // when no trade falls in the window. A `now` well before the newest trade starts the sums over.
    read(now) {
      let buy = 0;
      let sell = 0;
      if (isTime(now)) {
        followClock(now);
        const last = Math.floor(now / BUCKET_MS);
        const first = firstSecond(last);
        for (const [second, bucket] of buckets) {
          if (second < first || second > last) continue;
          buy += bucket.buy;
          sell += bucket.sell;
        }
      }
      const total = buy + sell;
      return { buy, sell, ratio: total > 0 ? buy / total : null };
    },
    size: () => buckets.size,
  };
}
