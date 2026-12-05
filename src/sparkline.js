// The stacked rows' trend line (charts spec section 5, slice D; slice 8b moved it right of the price
// and made its window an option). TREND_WINDOWS says what each window draws; sparklinePath and
// sparklineShape are pure: bars in, the SVG line, the area under it and the window's direction out.
// createSparklineView implements the renderer interface (charts spec section 7) for a row: it turns
// what a chart controller draws into a shape and hands it to onDraw. No DOM.

export const SPARKLINE_POINTS = 288; // 24 hours of 5m closes
export const SPARKLINE_BOX = Object.freeze({ width: 1000, height: 100 });
const INSET = 0.05; // the highest and lowest close stay this far (of the height) inside the box

// The windows the visitor can pick (option trendLine, besides 'off'), in the chips' order: the chart
// size (intervals.js) each loads and how many of its newest bars it draws. Every window is one
// Coinbase answer (at most 300 candles), and its bars cover exactly its span.
const trendWindowOf = (id, label, interval, bars) => Object.freeze({ id, label, interval, bars });
export const TREND_WINDOWS = Object.freeze({
  '1h': trendWindowOf('1h', '1H', '1m', 60),
  '4h': trendWindowOf('4h', '4H', '1m', 240),
  '24h': trendWindowOf('24h', '24H', '5m', SPARKLINE_POINTS),
  '7d': trendWindowOf('7d', '7D', '1h', 168),
  '30d': trendWindowOf('30d', '30D', '1d', 30),
});

// The window by id; null for 'off' or anything unknown (own keys only, so 'toString' is none).
export function trendWindow(id) {
  return typeof id === 'string' && Object.hasOwn(TREND_WINDOWS, id) ? TREND_WINDOWS[id] : null;
}

// Nothing to draw: fewer than two closes, or a line taken away.
export const EMPTY_SHAPE = Object.freeze({ line: '', area: '', direction: 'flat' });

const round = (value) => Math.round(value * 10) / 10;
const finiteCloses = (bars) => bars.map((bar) => bar.close).filter((close) => Number.isFinite(close));

// Each point of the line through the closes, on a fixed scale of `slots` slots: the newest close at
// the right edge, each older one a slot further left. A full window spans the box; a short series
// (the first live trade before history, or history still retrying) sits at the right edge instead
// of stretching a few minutes across the whole row. A flat series is a level line across the middle
// from its first slot; fewer than two closes give no points.
function points(closes, { width, height, slots }) {
  if (closes.length < 2) return [];
  const step = width / (slots - 1);
  const xOf = (index) => round(width - (closes.length - 1 - index) * step);
  const low = Math.min(...closes);
  const high = Math.max(...closes);
  if (low === high) return [[xOf(0), round(height / 2)], [round(width), round(height / 2)]];
  const top = height * INSET;
  const span = height - 2 * top;
  return closes.map((close, index) => [xOf(index), round(height - top - ((close - low) / (high - low)) * span)]);
}

const pathOf = (list) => list.map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${x} ${y}`).join('');

export function sparklinePath(bars, { width, height, slots = SPARKLINE_POINTS }) {
  return pathOf(points(finiteCloses(bars), { width, height, slots }));
}

// The line, the area under it (closed down to the box's bottom edge, from the line's first point to
// its last, for the fill that fades towards the bottom) and the window's direction: the newest close
// against the first, 'up', 'down' or 'flat' (equal, or fewer than two closes).
export function sparklineShape(bars, { width, height, slots = SPARKLINE_POINTS }) {
  const closes = finiteCloses(bars);
  const list = points(closes, { width, height, slots });
  if (list.length === 0) return EMPTY_SHAPE;
  const line = pathOf(list);
  const first = closes[0];
  const newest = closes[closes.length - 1];
  const direction = newest > first ? 'up' : newest < first ? 'down' : 'flat';
  return { line, area: `${line}L${list.at(-1)[0]} ${height}L${list[0][0]} ${height}Z`, direction };
}

// setBars draws at once; updateLast redraws at most once per `minGapMs` (the newest close changes
// with every trade, and a trend line does not need more). `slots` is the window's bar count: the
// newest that many bars are drawn on that many slots. Mode, trend and dim are no-ops: the row's
// CSS colors and dims the line.
export function createSparklineView({ onDraw, slots = SPARKLINE_POINTS, now = () => Date.now(), minGapMs = 1000 }) {
  let bars = [];
  let drawnAt = -Infinity;
  let destroyed = false;

  function draw() {
    drawnAt = now();
    onDraw(sparklineShape(bars, { ...SPARKLINE_BOX, slots }));
  }

  return {
    setMode() {},
    setTrend() {},
    setDim() {},

    setBars(next) {
      if (destroyed) return;
      bars = next.slice(-slots).map((bar) => ({ ...bar }));
      draw();
    },

    updateLast(bar) {
      if (destroyed) return;
      const newest = bars[bars.length - 1];
      if (newest !== undefined && bar.time < newest.time) return;
      if (newest !== undefined && bar.time === newest.time) bars[bars.length - 1] = { ...bar };
      else bars = [...bars, { ...bar }].slice(-slots);
      if (now() - drawnAt >= minGapMs) draw();
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      bars = [];
      onDraw(EMPTY_SHAPE);
    },
  };
}
