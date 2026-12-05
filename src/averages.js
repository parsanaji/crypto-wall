// The averages overlay (feature pack 18): exponential moving averages of the closes, over 9 and 21
// bars, and the point lists the chart draws them from. Pure: no DOM, no clock. The chart controller
// runs them over every bar its series holds (200 more than are shown, which warms them up) and
// hands the view only the part in view; chart-view.js draws the two lines.

export const FAST_PERIOD = 9;
export const SLOW_PERIOD = 21;

const isValue = (value) => typeof value === 'number' && Number.isFinite(value);

function smoothing(period) {
  if (!Number.isInteger(period) || period < 1) {
    throw new RangeError(`an average needs a whole period of at least 1, not ${period}`);
  }
  return 2 / (period + 1);
}

// One step: the average after `value`, from the average before it. Nothing before (null): the
// value seeds it. A value that is not a number carries the previous average, so one bad bar does
// not break the line.
export function nextEma(previous, value, period) {
  const k = smoothing(period);
  if (!isValue(value)) return previous;
  if (previous === null) return value;
  return value * k + previous * (1 - k);
}

// One average per input, oldest first. Inputs before the first number have no average yet (null).
export function ema(values, period) {
  smoothing(period);
  const out = [];
  let previous = null;
  for (const value of values) {
    previous = nextEma(previous, value, period);
    out.push(previous);
  }
  return out;
}

const points = (bars, values, from) => {
  const list = [];
  for (let index = from; index < bars.length; index += 1) {
    if (values[index] !== null) list.push({ time: bars[index].time, value: values[index] });
  }
  return list;
};

// The chart's two lines ({ time, value } points) for the newest `shown` bars, computed over all of
// them, and `before`: the averages at the bar before the newest, with the newest bar's time, from
// which newestAverages updates the last point when only the newest bar changed. A bar with no
// average yet is left out of the lists.
export function averageLines(bars, shown = bars.length) {
  if (bars.length === 0) return { fast: [], slow: [], before: null };
  const closes = bars.map((bar) => bar.close);
  const fast = ema(closes, FAST_PERIOD);
  const slow = ema(closes, SLOW_PERIOD);
  const from = Math.max(0, bars.length - Math.max(0, shown));
  const last = bars.length - 1;
  return {
    fast: points(bars, fast, from),
    slow: points(bars, slow, from),
    before: { time: bars[last].time, fast: last > 0 ? fast[last - 1] : null, slow: last > 0 ? slow[last - 1] : null },
  };
}

// The newest points again after the newest bar changed (its close moved). Null when `bar` is not
// the bar `before` was taken for: the caller then computes the lines again in full. A point with
// no average is null.
export function newestAverages(before, bar) {
  if (before === null || bar === null || bar.time !== before.time) return null;
  const point = (previous, period) => {
    const value = nextEma(previous, bar.close, period);
    return value === null ? null : { time: bar.time, value };
  };
  return { fast: point(before.fast, FAST_PERIOD), slow: point(before.slow, SLOW_PERIOD) };
}
