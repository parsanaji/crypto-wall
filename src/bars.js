// Folds trades into fixed-size bars. Pure: no clock, no DOM, no network.
// A trade is { price, time } with time in ms, the exchange's trade time. A bar is
// { time, open, high, low, close } with time = the bucket start in whole seconds (UTC).
// Quiet buckets become flat bars: the chart spaces bars by index, so a missing bar would squash
// the time axis.

export const ADVANCE_GRACE_MS = 1000;

const isPrice = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0;

// Times outside 2009 to 2100 are malformed rows. Past 2^53 a bucket step no longer changes the number,
// so the gap fills below would never end and run the tab out of memory.
const MIN_SEC = Date.UTC(2009, 0, 1) / 1000;
const MAX_SEC = Date.UTC(2100, 0, 1) / 1000;
const isTimeIn = (value, unitsPerSec) =>
  typeof value === 'number' && value >= MIN_SEC * unitsPerSec && value < MAX_SEC * unitsPerSec;

function isTrade(trade) {
  return trade !== null && typeof trade === 'object' && isPrice(trade.price) && isTimeIn(trade.time, 1000);
}

function isBar(bar) {
  return (
    bar !== null &&
    typeof bar === 'object' &&
    isTimeIn(bar.time, 1) &&
    isPrice(bar.open) &&
    isPrice(bar.high) &&
    isPrice(bar.low) &&
    isPrice(bar.close)
  );
}

const flatBar = (time, price) => ({ time, open: price, high: price, low: price, close: price });

export function createSeries({ intervalSec, cap }) {
  const bucketMs = intervalSec * 1000;
  let bars = [];

  const bucketOf = (ms) => Math.floor(ms / bucketMs) * intervalSec;

  function trim() {
    if (bars.length > cap) bars = bars.slice(bars.length - cap);
  }

  // Appends flat bars after the newest bar, up to but not including `untilTime`. A gap longer than
  // the cap only gets its newest `cap` buckets: older ones would be trimmed at once anyway.
  function fillUntil(untilTime) {
    const last = bars[bars.length - 1];
    let added = 0;
    for (let time = Math.max(last.time + intervalSec, untilTime - cap * intervalSec); time < untilTime; time += intervalSec) {
      bars.push(flatBar(time, last.close));
      added += 1;
    }
    return added;
  }

  return {
    fold(trade) {
      if (!isTrade(trade)) return 'ignored';
      const time = bucketOf(trade.time);
      const last = bars[bars.length - 1];
      if (last !== undefined && time < last.time) return 'late';
      if (last !== undefined && time === last.time) {
        last.high = Math.max(last.high, trade.price);
        last.low = Math.min(last.low, trade.price);
        last.close = trade.price;
        return 'updated';
      }
      if (last !== undefined) fillUntil(time);
      bars.push(flatBar(time, trade.price));
      trim();
      return 'added';
    },

    // Fills buckets that ended at least ADVANCE_GRACE_MS before `ms`, so quiet stretches still march.
    advanceTo(ms) {
      if (bars.length === 0 || !Number.isFinite(ms)) return 0;
      const added = fillUntil(bucketOf(ms - ADVANCE_GRACE_MS));
      trim();
      return added;
    },

    // History, oldest first, becomes the series. Gaps get flat bars; bad, duplicate and
    // out-of-order rows are skipped; a gap longer than the cap drops everything before it.
    replaceWith(history) {
      let next = [];
      for (const bar of Array.isArray(history) ? history : []) {
        if (!isBar(bar)) continue;
        const prev = next[next.length - 1];
        if (prev !== undefined && bar.time <= prev.time) continue;
        if (prev !== undefined && (bar.time - prev.time) / intervalSec > cap) {
          next = [];
        } else if (prev !== undefined) {
          for (let time = prev.time + intervalSec; time < bar.time; time += intervalSec) next.push(flatBar(time, prev.close));
        }
        next.push({ time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close });
      }
      bars = next.length > cap ? next.slice(next.length - cap) : next;
    },

    bars: () => bars.map((bar) => ({ ...bar })),
    last() {
      const bar = bars[bars.length - 1];
      return bar === undefined ? null : { ...bar };
    },
    size: () => bars.length,
  };
}
