// The chart's zoom: how much of a size's bars the solo chart shows, the span label for the chips,
// and the wheel steps. Pure, no DOM: view.js feeds the wheel in, main.js keeps the level, and the
// chart controller cuts the bars it draws to zoomBars().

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

// One level in or out, held at both ends; an unknown direction stays put.
export function stepZoom(level, direction) {
  const current = normalizeZoom(level);
  if (direction === 'in') return Math.min(current + 1, MAX_LEVEL);
  if (direction === 'out') return Math.max(current - 1, 0);
  return current;
}

// At most one decimal and no trailing ".0": 5, 2.5, 3.1.
const short = (value) => String(Math.round(value * 10) / 10);

// The time the shown bars cover: minutes under an hour, hours under two days, days beyond.
export function zoomSpanLabel(interval, level) {
  const seconds = zoomBars(interval, level) * interval.seconds;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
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
