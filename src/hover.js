// The arithmetic behind the solo chart's hover readout (hover spec section 4): on the line, the two
// bars around the pointer's x and the point on the straight segment between them (the dot rides the
// line, and its price rolls with it); on candles, which bar a logical index from the library points
// at and where a pinned bar time went after the bars moved; what tells a real pointer move from a
// library re-emit; and the mask that dims the plot right of the dot. Pure: no DOM, no library, no
// globals. chart-view.js does the drawing.

// How much of the plot right of the hovered bar shows through: 28 % (hover spec section 2).
export const HOVER_DIM = 0.28;

// The bar nearest to a logical index, clamped to the first and the last bar. Null when there are
// no bars or the library gave no index.
export function barIndexAt(count, logical) {
  if (count < 1 || !Number.isFinite(logical)) return null;
  return Math.min(Math.max(Math.round(logical), 0), count - 1);
}

// The bars on either side of a pointer at x, as { left, right } indices, where xOf(index) is a bar's
// x on screen (rising with the index). On a bar, that bar is the left one. Left of the first bar or
// right of the last, and with one bar, both are that bar. Null with no bars, no pointer x, or a bar
// the library cannot place. A binary search: a few xOf calls even for thousands of bars.
export function segmentAround(count, xOf, x) {
  if (count < 1 || !Number.isFinite(x)) return null;
  const last = count - 1;
  const first = xOf(0);
  const end = xOf(last);
  if (!Number.isFinite(first) || !Number.isFinite(end)) return null;
  if (x <= first) return { left: 0, right: 0 };
  if (x >= end) return { left: last, right: last };
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    const at = xOf(mid);
    if (!Number.isFinite(at)) return null;
    if (at <= x) lo = mid;
    else hi = mid;
  }
  return { left: lo, right: hi };
}

const placed = (bar) =>
  bar !== null && typeof bar === 'object' && [bar.x, bar.y, bar.close].every(Number.isFinite);

// The point the line passes at a pointer's x, between two neighbouring bars' screen points
// ({ x, y, close }; the library draws a straight segment from one close to the next): { x, y, price },
// x the pointer's own and y and price in the same proportion along the segment. A pointer outside
// the segment, or one bar given twice, gives that bar's own point. Null when either bar has a
// coordinate the library could not give, or the pointer has no x.
export function pointOnLine(x, left, right) {
  if (!Number.isFinite(x) || !placed(left) || !placed(right)) return null;
  if (x <= left.x || right.x <= left.x) return { x: left.x, y: left.y, price: left.close };
  if (x >= right.x) return { x: right.x, y: right.y, price: right.close };
  const t = (x - left.x) / (right.x - left.x);
  return { x, y: left.y + t * (right.y - left.y), price: left.close + t * (right.close - left.close) };
}

// Where a pinned bar time sits now, after bars were appended or trimmed: its index, or -1 once it
// is gone.
export function indexOfTime(bars, time) {
  return bars.findIndex((bar) => bar.time === time);
}

// A real pointer move, keyed by its screen position, the way main.js keys the idle cursor. Null
// without an event, as when the library re-sends the crosshair after a redraw under a still pointer.
export function screenKey(sourceEvent) {
  if (sourceEvent === undefined || sourceEvent === null) return null;
  return `${sourceEvent.screenX},${sourceEvent.screenY}`;
}

const oneDecimal = (value) => Math.round(value * 10) / 10;

// The CSS mask for the library's element. Left of the edge stays at full strength, the plot from
// the edge to its right side shows at HOVER_DIM, and the price axis column past the plot is at full
// strength again; the second layer keeps the time axis band under the plot at full strength.
export function hoverMask({ edgeX, paneWidth, paneHeight }) {
  const edge = oneDecimal(Math.min(Math.max(edgeX, 0), paneWidth));
  const width = oneDecimal(paneWidth);
  const height = oneDecimal(paneHeight);
  const dim = `rgba(0,0,0,${HOVER_DIM})`;
  return (
    `linear-gradient(to right, #000 ${edge}px, ${dim} ${edge}px, ${dim} ${width}px, #000 ${width}px), ` +
    `linear-gradient(to bottom, transparent ${height}px, #000 ${height}px)`
  );
}
