// The stats column under each row's 24h change: what each line says, and when it is drawn. No DOM;
// the clock and timers are injected. view.js draws a line from the shape these return, and the
// options decide which lines are on.
//
// A line is { label, start, track, end }: a short dim label, the text left of the track, the track
// ({ kind: 'dot' | 'split', at }, at from 0 to 1, or null for an empty track), and the text right
// of it. A line with no track or no end leaves them null (or out), and the start text then takes
// the whole width; the holdings line (holdings.js, drawn by its own painter) is one of those.
import { PLACEHOLDER, formatPrice } from './format.js';

// The screen order of the lines, top to bottom. A new line adds its key here.
export const STAT_ORDER = Object.freeze(['dayRange', 'pressure', 'holdings']);

// A key's place in STAT_ORDER; a key not in it goes last.
const statRank = (key) => {
  const rank = STAT_ORDER.indexOf(key);
  return rank === -1 ? STAT_ORDER.length : rank;
};

// The key of the line a new line goes in front of, so the lines on screen keep STAT_ORDER whatever
// order they were switched on in: of the keys already there (`present`, in any order), the nearest
// one after `key`. Null puts the new line last.
export function nextStatKey(present, key) {
  let next = null;
  for (const other of present) {
    if (statRank(other) <= statRank(key)) continue;
    if (next === null || statRank(other) < statRank(next)) next = other;
  }
  return next;
}

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);

// Where the price sits between the 24h low and high: 0 at the low, 1 at the high, clamped. Null
// without a real range (both ends known, high above low) or without a price.
export function rangePosition(price, low, high) {
  if (!isNumber(price) || !isNumber(low) || !isNumber(high) || high <= low) return null;
  return Math.min(1, Math.max(0, (price - low) / (high - low)));
}

// `24h  $43,900.12  ├──●──┤  $52,100.00`, or null (hidden) until the low and the high are both
// known and apart.
export function dayRangeLine(quote) {
  const { price, low, high } = quote ?? {};
  if (!isNumber(low) || !isNumber(high) || low <= 0 || high <= low) return null;
  return {
    label: '24h',
    start: formatPrice(low),
    track: { kind: 'dot', at: rangePosition(price, low, high) },
    end: formatPrice(high),
  };
}

// `60s  Buy 62%  ██████░░░░  38% Sell`. The two shares are whole percents that add up to 100. With
// no trade in the window: dashes and an empty track.
export function pressureLine(reading) {
  const ratio = reading?.ratio;
  if (!isNumber(ratio) || ratio < 0 || ratio > 1) {
    return { label: '60s', start: `Buy ${PLACEHOLDER}`, track: { kind: 'split', at: null }, end: `${PLACEHOLDER} Sell` };
  }
  const buy = Math.round(ratio * 100);
  return { label: '60s', start: `Buy ${buy}%`, track: { kind: 'split', at: ratio }, end: `${100 - buy}% Sell` };
}

// The pressure line repaints at most this often.
export const PRESSURE_PAINT_MS = 1000;

// When each line is drawn. The day range follows the painted price (quote() from the repaint gate,
// so at most 4 a second); the pressure line is drawn for every coin once a second, by its own timer
// that runs only while the option is on. Turning a line off takes it away from every row at once;
// turning the day range on draws the last known range at once. options() returns the current
// options; render(id, key, line) draws (line null removes it); readPressure(id, now) gives a coin's
// { buy, sell, ratio }. A drawing that throws is logged once and costs only itself.
export function createStatsPainter({
  ids,
  options,
  render,
  readPressure,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  logger = console,
}) {
  const quotes = new Map(); // id -> the last { price, low, high } painted
  let pressureTimer = null;
  let failed = false;

  function draw(id, key, line) {
    try {
      render(id, key, line);
    } catch (error) {
      if (!failed) logger.error('[crypto-wall] the stats column failed:', error);
      failed = true;
    }
  }

  function drawPressure() {
    const time = now();
    for (const id of ids) {
      let reading = null;
      try {
        reading = readPressure(id, time);
      } catch (error) {
        if (!failed) logger.error('[crypto-wall] the stats column failed:', error);
        failed = true;
      }
      draw(id, 'pressure', pressureLine(reading));
    }
  }

  // The next paint is set before this one draws, so a drawing that throws cannot stop the timer.
  function tick() {
    pressureTimer = setTimer(tick, PRESSURE_PAINT_MS);
    drawPressure();
  }

  function startPressure() {
    if (pressureTimer !== null) return;
    tick();
  }

  function stopPressure() {
    if (pressureTimer !== null) clearTimer(pressureTimer);
    pressureTimer = null;
    for (const id of ids) draw(id, 'pressure', null);
  }

  return {
    // Draws the lines that are on when the wall starts.
    start() {
      if (options().pressure) startPressure();
    },
    // A coin's painted price with its 24h low and high (numbers or null).
    quote(id, quote) {
      quotes.set(id, quote);
      if (options().dayRange) draw(id, 'dayRange', dayRangeLine(quote));
    },
    // Call from the options store's subscribe.
    optionsChanged(next, key) {
      if (key === 'dayRange') {
        for (const id of ids) draw(id, 'dayRange', next.dayRange ? dayRangeLine(quotes.get(id)) : null);
      }
      if (key === 'pressure') {
        if (next.pressure) startPressure();
        else stopPressure();
      }
    },
  };
}
