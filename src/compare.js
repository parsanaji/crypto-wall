// The compare view's arithmetic (feature pack 15): the sizes it offers, its saved state, the window
// every coin is measured over, each coin's line as percent change from its first bar in that
// window, the lines' colours (two coins with nearly the same accent are told apart), the legend, and
// the percent text. Pure, no DOM: compare-view.js draws, view.js shows the chips and the legend,
// main.js keeps the state and saves it here. The storage is injected (or null) and nothing here
// throws: a state that cannot be read or saved only means the default is shown.
import { INTERVALS, intervalById } from './intervals.js';
import { normalizeZoom, zoomBars } from './zoom.js';

export const COMPARE_KEY = 'crypto-wall.compare';
// Every chart size but 1s: its history comes from trade pages, too slow to load for every coin.
export const COMPARE_INTERVALS = Object.freeze(INTERVALS.filter((interval) => interval.id !== '1s'));
export const DEFAULT_COMPARE = Object.freeze({ on: false, interval: '5m', zoom: 0 });

const MINUS = '−'; // the wall's minus sign (format.js formatChange)
const NO_VALUE = '—';

const isCompareInterval = (id) => COMPARE_INTERVALS.some((interval) => interval.id === id);

// Each field falls back to its default on its own, so one bad value does not reset the others.
export function normalizeCompare(value) {
  const state = value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return {
    on: typeof state.on === 'boolean' ? state.on : DEFAULT_COMPARE.on,
    interval: isCompareInterval(state.interval) ? state.interval : DEFAULT_COMPARE.interval,
    zoom: normalizeZoom(state.zoom),
  };
}

export function readCompare(storage) {
  if (!storage) return { ...DEFAULT_COMPARE };
  try {
    const raw = storage.getItem(COMPARE_KEY);
    return normalizeCompare(typeof raw === 'string' ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_COMPARE };
  }
}

export function writeCompare(storage, state) {
  if (!storage) return false;
  try {
    storage.setItem(COMPARE_KEY, JSON.stringify(normalizeCompare(state)));
    return true;
  } catch {
    return false;
  }
}

// The window's first bar time: the newest bar over all coins, less the bars the zoom level shows
// (minus one, the newest itself). Null while no coin has a bar. `interval` is an intervals.js size.
export function compareWindowStart(newestTimes, interval, zoom) {
  const size = typeof interval === 'string' ? intervalById(interval) : interval;
  let newest = null;
  for (const time of Array.isArray(newestTimes) ? newestTimes : []) {
    if (Number.isFinite(time) && (newest === null || time > newest)) newest = time;
  }
  if (newest === null || size === null || size === undefined) return null;
  return newest - (zoomBars(size, zoom) - 1) * size.seconds;
}

const goodClose = (bar) =>
  bar !== null && typeof bar === 'object' && Number.isFinite(bar.time) && Number.isFinite(bar.close) && bar.close > 0;

// The change of `close` against `base`, in percent.
export const percentFrom = (base, close) => ((close - base) / base) * 100;

// One coin's line: [{ time, value }] for its bars at or after `start`, each the percent change of
// its close against the close of the first such bar (so the first point is 0). Coins trade at
// different moments, so each coin's base is its own first bar in the window. Bars without a finite
// positive close are skipped; no window or no bar in it gives an empty list.
export function comparePoints(bars, start) {
  if (!Array.isArray(bars) || !Number.isFinite(start)) return [];
  const points = [];
  let base = null;
  for (const bar of bars) {
    if (!goodClose(bar) || bar.time < start) continue;
    if (base === null) base = bar.close;
    points.push({ time: bar.time, value: percentFrom(base, bar.close) });
  }
  return points;
}

// The value of the last point at or before `time` (the newest point when `time` is null), or null.
export function percentAt(points, time = null) {
  if (!Array.isArray(points) || points.length === 0) return null;
  if (time === null || time === undefined) return points[points.length - 1].value;
  let found = null;
  for (const point of points) {
    if (point.time > time) break;
    found = point.value;
  }
  return found;
}

const rounded = (value) => Number(Math.abs(value).toFixed(2));

// 'up', 'down' or 'flat', as the two-decimal text reads: 0.004 shows 0.00%, so it is flat.
export function percentDirection(value) {
  if (!Number.isFinite(value) || rounded(value) === 0) return 'flat';
  return value > 0 ? 'up' : 'down';
}

// Per coin, in list order: { id, symbol, accent, percent, direction }. `points` maps each coin id to
// its line (a Map or a plain object); `time` reads every coin at its last point at or before that
// time (the hovered moment), null at its newest.
export function compareLegend(coins, points, time = null) {
  const lineOf = (id) => (points instanceof Map ? points.get(id) : points?.[id]);
  return (Array.isArray(coins) ? coins : []).map((coin) => {
    const percent = percentAt(lineOf(coin.id), time);
    return { id: coin.id, symbol: coin.symbol, accent: coin.accent, percent, direction: percentDirection(percent) };
  });
}

// ---- Line colours. Each line is drawn in its coin's accent, but two accents can be nearly the same
// (BTC #F7931A and ZEC #F4B728), and then their lines cannot be told apart. The compare view alone
// swaps one of them for a fallback colour; rows, glows and the Coins panel keep the real accents.

// Accents closer than this (straight RGB distance) read as one colour on a line: BTC/ZEC is about
// 39, BTC/DOGE about 62; SOL #14F195 and ETH #627EEA are far apart.
const TOO_CLOSE = 70;
// Tried in this order: light grey, violet, sky blue, pink. All read on the dark background and none
// is near another.
export const COMPARE_FALLBACK_COLORS = Object.freeze(['#E8EAED', '#A78BFA', '#38BDF8', '#F472B6']);

const HEX = /^#[0-9a-f]{6}$/i;
const channels = (hex) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));

// The straight distance between two #RRGGBB colours in RGB space; Infinity when either is not one.
export function colorDistance(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !HEX.test(a) || !HEX.test(b)) return Infinity;
  const [x, y] = [channels(a), channels(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

const tooClose = (a, b) => colorDistance(a, b) < TOO_CLOSE;

// The colour of each coin's line, in list order: coin id -> colour. A coin keeps its accent unless
// that accent is too close to a colour already given to an earlier coin; then it gets the first
// fallback that is not too close to any colour in use, the accents of the coins after it included
// (so the fallback does not push a later coin off its own accent). With no such fallback left it
// keeps its accent. Entries without a string id are skipped.
export function compareColors(coins) {
  const list = (Array.isArray(coins) ? coins : []).filter(
    (coin) => coin !== null && typeof coin === 'object' && typeof coin.id === 'string',
  );
  const colors = new Map();
  const given = [];
  list.forEach((coin, index) => {
    let color = coin.accent;
    if (given.some((used) => tooClose(used, color))) {
      const inUse = [...given, ...list.slice(index + 1).map((later) => later.accent)];
      color = COMPARE_FALLBACK_COLORS.find((fallback) => !inUse.some((used) => tooClose(used, fallback))) ?? color;
    }
    colors.set(coin.id, color);
    given.push(color);
  });
  return colors;
}

// `+1.23%`, `−0.40%`, `0.00%`; `—` for no value.
export function formatPercent(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return NO_VALUE;
  const magnitude = rounded(value).toFixed(2);
  const direction = percentDirection(value);
  if (direction === 'flat') return '0.00%';
  return `${direction === 'up' ? '+' : MINUS}${magnitude}%`;
}
