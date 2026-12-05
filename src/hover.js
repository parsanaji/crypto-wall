// The arithmetic behind the solo chart's hover readout (hover spec section 4): which bar a logical
// index from the library points at, where a pinned bar time went after the bars moved, what tells a
// real pointer move from a library re-emit, and the mask that dims the plot right of the hovered
// bar. Pure: no DOM, no library, no globals. chart-view.js does the drawing.

// How much of the plot right of the hovered bar shows through: 28 % (hover spec section 2).
export const HOVER_DIM = 0.28;

// The bar nearest to a logical index, clamped to the first and the last bar. Null when there are
// no bars or the library gave no index.
export function barIndexAt(count, logical) {
  if (count < 1 || !Number.isFinite(logical)) return null;
  return Math.min(Math.max(Math.round(logical), 0), count - 1);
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
