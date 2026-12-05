// The chart's zoom: how much of a size's bars the solo chart shows, where its newest bar sits (the
// option newestBar: at the right edge, at two thirds of the plot or in the middle, with empty plot
// after it), the span label for the chips, and the wheel steps. Pure, no DOM: view.js feeds the
// wheel in, main.js keeps the level, and the chart controller cuts the bars it draws and asks for
// the empty space after them with newestBarLayout().

// Fractions of interval.shown, from the whole view (level 0) to a tenth of it (level 4). Fewer bars
// means wider candles and, since the price axis fits the bars in view, a taller price range.
export const ZOOM_LEVELS = Object.freeze([1, 0.6, 0.4, 0.2, 0.1]);

const MAX_LEVEL = ZOOM_LEVELS.length - 1;
const LINE_PX = 34; // a wheel delta in lines (deltaMode 1): a 3-line notch, Firefox's unit, is one step
const DELTA_LINE = 1;
const DELTA_PAGE = 2;

// A whole level from 0 to 4; anything else (a word, a fraction, a saved value gone bad) is 0.
export function normalizeZoom(value) {
  return Number.isInteger(value) && value >= 0 && value <= MAX_LEVEL ? value : 0;
}

export function zoomBars(interval, level) {
  return Math.round(interval.shown * ZOOM_LEVELS[normalizeZoom(level)]);
}

// Where the newest bar's centre sits, as a share of the plot's width (the option newestBar).
export const NEWEST_BAR_SHARES = Object.freeze({ right: 1, 'two-thirds': 2 / 3, middle: 0.5 });
// The fewest bars a place left of the right edge draws, however small the zoom level's count.
export const MIN_SHOWN_BARS = 10;

// One of NEWEST_BAR_SHARES' places; anything else (a saved value gone bad) is the right edge.
export function normalizeNewestBar(value) {
  return typeof value === 'string' && Object.hasOwn(NEWEST_BAR_SHARES, value) ? value : 'right';
}

// The bars drawn at a zoom level with the newest bar at `newestBar`: the level's count at the right
// edge, that share of it elsewhere (rounded), never fewer than MIN_SHOWN_BARS nor more than the
// level's count. The rest of the level's width stays empty plot, so the bar spacing is the same at
// every place.
export function shownBars(interval, level, newestBar = 'right') {
  const width = zoomBars(interval, level);
  const share = NEWEST_BAR_SHARES[normalizeNewestBar(newestBar)];
  if (share === 1) return width;
  return Math.min(width, Math.max(MIN_SHOWN_BARS, Math.round(width * share)));
}

// What the chart draws when its series holds `loaded` bars: { bars, rightOffset }, the newest
// `bars` of them and the empty logical space (in bar widths, Lightweight Charts' rightOffset) right
// of the newest one. With every bar the place wants, the two fill the zoom level's width exactly.
// With fewer (history still loading, or an exchange that had fewer), the chart stretches them to
// the width as it does at the right edge, so the space shrinks in the same proportion and the
// newest bar keeps its place. Nothing loaded, or a count that is not a number: nothing at all.
export function newestBarLayout(interval, level, newestBar, loaded) {
  const wanted = shownBars(interval, level, newestBar);
  const count = typeof loaded === 'number' && Number.isFinite(loaded) ? Math.floor(loaded) : 0;
  const bars = Math.min(Math.max(count, 0), wanted);
  if (bars === 0) return { bars: 0, rightOffset: 0 };
  return { bars, rightOffset: ((zoomBars(interval, level) - wanted) * bars) / wanted };
}

// One level in or out, held at both ends; an unknown direction stays put.
export function stepZoom(level, direction) {
  const current = normalizeZoom(level);
  if (direction === 'in') return Math.min(current + 1, MAX_LEVEL);
  if (direction === 'out') return Math.max(current - 1, 0);
  return current;
}

// At most one decimal and no trailing ".0": 5, 2.5, 3.1.
const short = (value) => String(Math.round(value * 10) / 10);

// The time the shown bars cover: seconds under a minute, minutes under an hour, hours under two
// days, days beyond. It counts the bars drawn with the newest bar at its place.
export function zoomSpanLabel(interval, level, newestBar = 'right') {
  const seconds = shownBars(interval, level, newestBar) * interval.seconds;
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) return `${short(seconds / 60)}m`;
  if (seconds < 48 * 3600) return `${short(seconds / 3600)}h`;
  return `${short(seconds / 86400)}d`;
}

// Wheel events to zoom steps. A mouse notch is about 100 px, but a trackpad sends dozens of small
// deltas per swipe, so the pixels add up and each step needs `threshold` of them: one swipe moves
// a level or two, not all five. A step uses up the whole total, so one big delta never banks a
// second step, and a change of direction starts the count again.
export function createWheelStepper({ threshold = 100 } = {}) {
  let total = 0;
  return {
    // Wheel up (negative deltaY) is 'in', down is 'out'; null until the total reaches a step.
    push(deltaY, deltaMode = 0) {
      if (!Number.isFinite(deltaY) || deltaY === 0) return null;
      let pixels = deltaY;
      if (deltaMode === DELTA_LINE) pixels = deltaY * LINE_PX;
      if (deltaMode === DELTA_PAGE) pixels = Math.sign(deltaY) * threshold;
      if (total !== 0 && Math.sign(total) !== Math.sign(pixels)) total = 0;
      total += pixels;
      if (Math.abs(total) < threshold) return null;
      const step = total < 0 ? 'in' : 'out';
      total = 0;
      return step;
    },
  };
}
