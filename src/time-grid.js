// The time grid's reach: the times the grid chart's time scale holds beyond the drawn bars, so
// Lightweight Charts draws its vertical grid lines and time labels across the whole plot, also over
// the empty part right of the newest bar (the option newestBar), and so no line or label appears,
// vanishes or jumps inside the plot as bars come and go. Pure, no DOM: chart-view.js gives the times
// to the grid chart as whitespace (a time with no value) and lines its time scale up with the shown
// chart's.
//
// Why a margin: the library marks a time only where its time scale has a point, and it thins the
// marks (Lightweight Charts 5.2.1, the tick-mark builder) by weight, heaviest first (years, months,
// days, 12, 6, 3 and 1 hours, 30, 5 and 1 minutes, seconds), keeping a mark only when it is at
// least a label's room from the marks kept so far; marks of one weight are kept from the left. So
// which seconds marks show depends on the minute marks around them, and left of the first one in
// the time scale on its first point. Every mark of a step whose marks are a label's room apart or
// more is kept, wherever the time scale starts. With one such mark held past each end of the plot,
// every mark in view is decided by times that do not change as the window slides, and one that
// would be dropped for a heavier one arriving later is never shown in the first place.

// The room the library keeps between two marks is its widest label, 5 * (fontSize + 4) / 8 * 8 =
// 80 px at 12 px; twice that, so a narrower guess can never miss a mark it keeps.
export const LABEL_ROOM_PX = 160;
// The library's narrowest bar (timeScale.minBarSpacing), for a plot not laid out yet.
export const MIN_BAR_SPACING = 0.5;

const DAY = 86400;
// The library's mark steps in seconds, shortest and longest (months and years vary), finest first.
const STEPS = Object.freeze(
  [1, 60, 300, 1800, 3600, 10800, 21600, 43200, DAY]
    .map((seconds) => ({ shortest: seconds, longest: seconds }))
    .concat([
      { shortest: 28 * DAY, longest: 31 * DAY },
      { shortest: 365 * DAY, longest: 366 * DAY },
    ]),
);

// The smallest gap between two bars in a row (a bar's time step), null under two bars.
export function barStep(bars) {
  let step = null;
  for (let i = 1; i < bars.length; i += 1) {
    const gap = bars[i].time - bars[i - 1].time;
    if (gap > 0 && (step === null || gap < step)) step = gap;
  }
  return step;
}

// How many bars of time the grid chart holds past each end of the plot, for bars `step` seconds
// apart drawn `barSpacing` px apart: the longest of the first step whose marks are all kept, plus a
// label's room.
export function gridMargin(step, barSpacing) {
  const spacing = typeof barSpacing === 'number' && Number.isFinite(barSpacing) && barSpacing > 0 ? barSpacing : MIN_BAR_SPACING;
  const room = Math.ceil(LABEL_ROOM_PX / spacing);
  const kept = STEPS.find((each) => each.shortest / step >= room) ?? STEPS.at(-1);
  return Math.ceil(kept.longest / step) + room;
}

// The whitespace times around `bars` (oldest first, each with a time in seconds) for a plot
// `plotWidth` px wide holding them and `rightOffset` bar widths of empty plot after them: `before`
// the oldest bar and `after` the newest (the empty part, a part of a bar counted whole, then the
// margin), each a bar's step apart, oldest first. Under two bars there is no step: none.
export function gridWhitespace(bars, { rightOffset = 0, plotWidth = 0 } = {}) {
  const step = barStep(bars);
  if (step === null) return { before: [], after: [] };
  const space = typeof rightOffset === 'number' && Number.isFinite(rightOffset) && rightOffset > 0 ? rightOffset : 0;
  const width = typeof plotWidth === 'number' && Number.isFinite(plotWidth) && plotWidth > 0 ? plotWidth : 0;
  const margin = gridMargin(step, width > 0 ? width / (bars.length + space) : MIN_BAR_SPACING);
  const first = bars[0].time;
  const last = bars[bars.length - 1].time;
  const before = Array.from({ length: margin }, (_, i) => first - (margin - i) * step);
  const after = Array.from({ length: Math.ceil(space) + margin }, (_, i) => last + (i + 1) * step);
  return { before, after };
}
