// The high/low marks on the solo chart (feature pack 10): which drawn bar holds the highest price
// and which the lowest, and where a small price tag goes so that it points at its bar, stays inside
// the plot and (slice 10b) is never under a settled whale bead: a sell that swept the book ends on
// the low's wick tip, a buy on the high's, right where the tag would go, so the tag steps further
// out past the beads, its caret still at its bar. Pure: no DOM, no library. chart-view.js draws the
// tags.

// Pixels between the point and the tag; the tag's caret sits in this gap.
export const MARK_GAP = 6;
// The caret stays this far from either end of the tag, clear of its rounded corners.
export const CARET_INSET = 8;
// Pixels between a settled bead's edge and a tag that stepped clear of it.
export const BEAD_CLEARANCE = 3;
// A tag further than this from its point (pushed out past beads) gets a hairline from its caret to
// the point, so it still reads as that bar's price.
export const MARK_LEAD_PX = 10;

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

// Whether a bead's circle overlaps a box ({ left, right, top, bottom }); touching is not overlapping.
function overlaps(bead, box) {
  const nearestX = clamp(bead.x, box.left, box.right);
  const nearestY = clamp(bead.y, box.top, box.bottom);
  return Math.hypot(bead.x - nearestX, bead.y - nearestY) < bead.radius;
}

// The tag's top on one side once it has stepped out past every bead in its way: each step moves it
// out to just past the beads it overlaps (BEAD_CLEARANCE from their edge), until it overlaps none.
// Every step moves it outward, so this ends within one step per bead.
function clearOf(beads, side, top, { left, width, height }) {
  let at = top;
  for (let step = 0; step <= beads.length; step += 1) {
    const box = { left, right: left + width, top: at, bottom: at + height };
    const hit = beads.filter((bead) => overlaps(bead, box));
    if (hit.length === 0) break;
    at =
      side === 'below'
        ? Math.max(...hit.map((bead) => bead.y + bead.radius + BEAD_CLEARANCE))
        : Math.min(...hit.map((bead) => bead.y - bead.radius - BEAD_CLEARANCE)) - height;
  }
  return at;
}

// Where a tag of `width` × `height` goes for a point at (x, y) in a pane of paneWidth × paneHeight
// (the plot only, so never over the price axis on its right): centred on x and shifted inward near
// either edge, on the asked side of the point ('above' or 'below') with `gap` between, or on the
// other side when the asked one has no room. With room on neither side it keeps its side, inside
// the pane. `caret` is where the point is, from the tag's left edge, kept clear of the corners.
//
// `beads` are the settled whale beads in view ({ x, y, radius }; anything else is passed over): a
// tag that would overlap one steps further out from its point, just past it (and past any it then
// meets), and the side's room is judged with that step. `push` is how far it stepped (0 with no bead
// in the way) and `lead` the gap left between the point and the tag's near edge.
// Null when a number is missing or the point is outside the pane.
export function placeTag({ x, y, width, height, paneWidth, paneHeight, side, gap = MARK_GAP, beads = [] }) {
  if (![x, y, width, height, paneWidth, paneHeight, gap].every(isNumber)) return null;
  if (x < 0 || x > paneWidth || y < 0 || y > paneHeight) return null;
  const left = clamp(x - width / 2, 0, Math.max(0, paneWidth - width));
  const inWay = (Array.isArray(beads) ? beads : []).filter(
    (bead) => bead !== null && typeof bead === 'object' && isNumber(bead.x) && isNumber(bead.y) && isNumber(bead.radius) && bead.radius > 0,
  );
  const tag = { left, width, height };
  const place = (where) => {
    const plain = where === 'above' ? y - gap - height : y + gap;
    const top = clearOf(inWay, where, plain, tag);
    const fits = where === 'above' ? top >= 0 : top + height <= paneHeight;
    return { side: where, plain, top, fits };
  };
  const asked = place(side === 'below' ? 'below' : 'above');
  let chosen = asked;
  if (!asked.fits) {
    const other = place(asked.side === 'above' ? 'below' : 'above');
    if (other.fits) chosen = other;
  }
  const lowest = Math.max(0, paneHeight - height);
  const top = clamp(chosen.top, 0, lowest);
  const plain = clamp(chosen.plain, 0, lowest);
  const inset = Math.min(CARET_INSET, width / 2);
  return {
    left,
    top,
    side: chosen.side,
    caret: clamp(x - left, inset, width - inset),
    push: Math.abs(top - plain),
    lead: chosen.side === 'above' ? y - (top + height) : top - y,
  };
}
