// The stacked rows' faint 24h line (charts spec section 5, slice D). sparklinePath is pure: bars in,
// an SVG path out. createSparklineView implements the renderer interface (charts spec section 7)
// for a row: it turns what a chart controller draws into a path and hands it to onPath. No DOM.

export const SPARKLINE_POINTS = 288; // 24 hours of 5m closes
export const SPARKLINE_BOX = Object.freeze({ width: 1000, height: 100 });
const INSET = 0.05; // the highest and lowest close stay this far (of the height) inside the box

const round = (value) => Math.round(value * 10) / 10;

// A line through each bar's close on a fixed scale of `slots` slots: the newest close at the right
// edge, each older one a slot further left. A full day (288 bars of 5m) spans the box; a short
// series (the first live trade before history, or history still retrying) sits at the right edge
// instead of stretching a few minutes across the whole row. A flat series is a level line across
// the middle from its first slot; fewer than two closes draw nothing.
export function sparklinePath(bars, { width, height, slots = SPARKLINE_POINTS }) {
  const closes = bars.map((bar) => bar.close).filter((close) => Number.isFinite(close));
  if (closes.length < 2) return '';
  const step = width / (slots - 1);
  const xOf = (index) => width - (closes.length - 1 - index) * step;
  const low = Math.min(...closes);
  const high = Math.max(...closes);
  if (low === high) return `M${round(xOf(0))} ${round(height / 2)}L${round(width)} ${round(height / 2)}`;
  const top = height * INSET;
  const span = height - 2 * top;
  return closes
    .map((close, index) => {
      const y = height - top - ((close - low) / (high - low)) * span;
      return `${index === 0 ? 'M' : 'L'}${round(xOf(index))} ${round(y)}`;
    })
    .join('');
}

// setBars draws at once; updateLast redraws at most once per `minGapMs` (the newest close changes
// with every trade, and a 24h line does not need more). Mode, trend and dim are no-ops: the row's
// CSS colors and dims the line.
export function createSparklineView({ onPath, now = () => Date.now(), minGapMs = 1000 }) {
  let bars = [];
  let drawnAt = -Infinity;
  let destroyed = false;

  function draw() {
    drawnAt = now();
    onPath(sparklinePath(bars, SPARKLINE_BOX));
  }

  return {
    setMode() {},
    setTrend() {},
    setDim() {},

    setBars(next) {
      if (destroyed) return;
      bars = next.slice(-SPARKLINE_POINTS).map((bar) => ({ ...bar }));
      draw();
    },

    updateLast(bar) {
      if (destroyed) return;
      const newest = bars[bars.length - 1];
      if (newest !== undefined && bar.time < newest.time) return;
      if (newest !== undefined && bar.time === newest.time) bars[bars.length - 1] = { ...bar };
      else bars = [...bars, { ...bar }].slice(-SPARKLINE_POINTS);
      if (now() - drawnAt >= minGapMs) draw();
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      bars = [];
      onPath('');
    },
  };
}
