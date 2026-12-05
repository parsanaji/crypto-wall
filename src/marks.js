// The high/low marks on the solo chart (feature pack 10): which drawn bar holds the highest price
// and which the lowest, and where a small price tag goes so that it points at its bar and stays
// inside the plot. Pure: no DOM, no library. chart-view.js draws the tags.

// Pixels between the point and the tag; the tag's caret sits in this gap.
export const MARK_GAP = 6;
// The caret stays this far from either end of the tag, clear of its rounded corners.
export const CARET_INSET = 8;

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);

// The bar with the highest value and the bar with the lowest, as { index, time, price } each:
// candles use each bar's high and low, the line its close for both, since that is all it draws.
// On a tie the newest bar wins. Null with under 2 usable bars, or when high and low are the same
// price (a flat line has nothing to mark).
export function highLowMarks(bars, mode) {
  const candles = mode === 'candles';
  let high = null;
  let low = null;
  let usable = 0;
  bars.forEach((bar, index) => {
    const top = candles ? bar?.high : bar?.close;
    const bottom = candles ? bar?.low : bar?.close;
    if (!isNumber(top) || !isNumber(bottom)) return;
    usable += 1;
    if (high === null || top >= high.price) high = { index, time: bar.time, price: top };
    if (low === null || bottom <= low.price) low = { index, time: bar.time, price: bottom };
  });
  if (usable < 2 || high.price === low.price) return null;
  return { high, low };
}

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

// Where a tag of `width` × `height` goes for a point at (x, y) in a pane of paneWidth × paneHeight
// (the plot only, so never over the price axis on its right): centred on x and shifted inward near
// either edge, on the asked side of the point ('above' or 'below') with `gap` between, or on the
// other side when the asked one has no room. With room on neither side it keeps its side, inside
// the pane. `caret` is where the point is, from the tag's left edge, kept clear of the corners.
// Null when a number is missing or the point is outside the pane.
export function placeTag({ x, y, width, height, paneWidth, paneHeight, side, gap = MARK_GAP }) {
  if (![x, y, width, height, paneWidth, paneHeight, gap].every(isNumber)) return null;
  if (x < 0 || x > paneWidth || y < 0 || y > paneHeight) return null;
  const left = clamp(x - width / 2, 0, Math.max(0, paneWidth - width));
  const aboveTop = y - gap - height;
  const belowTop = y + gap;
  const fits = { above: aboveTop >= 0, below: belowTop + height <= paneHeight };
  const asked = side === 'below' ? 'below' : 'above';
  const other = asked === 'above' ? 'below' : 'above';
  const chosen = fits[asked] || !fits[other] ? asked : other;
  const top = clamp(chosen === 'above' ? aboveTop : belowTop, 0, Math.max(0, paneHeight - height));
  const inset = Math.min(CARET_INSET, width / 2);
  return { left, top, side: chosen, caret: clamp(x - left, inset, width - inset) };
}
