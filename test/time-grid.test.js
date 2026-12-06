import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LABEL_ROOM_PX, MIN_BAR_SPACING, barStep, gridMargin, gridWhitespace } from '../src/time-grid.js';

const DAY = 86400;
const bars = (first, count, step) => Array.from({ length: count }, (_, i) => ({ time: first + i * step }));

test('room for one label: twice the widest label Lightweight Charts lays out at 12 px', () => {
  // The library keeps marks at least ceil(5 * (12 + 4) / 8 * 8 / spacing) bars apart: 80 px.
  assert.equal(LABEL_ROOM_PX, 160);
  assert.equal(MIN_BAR_SPACING, 0.5); // the library's narrowest bar
});

test('a bar step is the smallest gap between two bars in a row; under two bars there is none', () => {
  assert.equal(barStep(bars(100, 5, 1)), 1);
  assert.equal(barStep([{ time: 0 }, { time: 60 }, { time: 180 }, { time: 240 }]), 60); // a missing bar
  assert.equal(barStep([{ time: 100 }]), null);
  assert.equal(barStep([]), null);
  assert.equal(barStep([{ time: 5 }, { time: 5 }]), null); // no gap that is a step
});

// The margin reaches the nearest clock or calendar step whose every mark the library keeps (its
// marks are at least the label room apart), past the edge, plus the label room itself.
test('1s: a minute is the step every mark of which is kept', () => {
  assert.equal(gridMargin(1, 7.5), 60 + 22); // 1800 px for 240 bars: marks at least 22 bars apart
  assert.equal(gridMargin(1, 30), 60 + 6);
  assert.equal(gridMargin(1, 2), 300 + 80); // 80 bars apart: a minute is too close, five are not
});

test('1m: half hours; 1h: three, six or twelve hours; past a day the calendar', () => {
  assert.equal(gridMargin(60, 15), 30 + 11); // five minutes (5 bars) is under 11 bars
  assert.equal(gridMargin(60, 60), 5 + 3);
  assert.equal(gridMargin(3600, 60), 3 + 3);
  assert.equal(gridMargin(3600, 15), 43200 / 3600 + 11);
  assert.equal(gridMargin(3600, 6), 31 * 24 + 27); // a day (24 bars) is under 27 bars: a month
  assert.equal(gridMargin(3600, 0.5), 31 * 24 + 320); // a month is the first step 320 bars long
});

test('1d: a month, counted at its longest; very narrow bars a year', () => {
  assert.equal(gridMargin(DAY, 6), 31 + 27); // the shortest month, 28 bars, is at least 27
  assert.equal(gridMargin(DAY, 60), 31 + 3);
  assert.equal(gridMargin(DAY, 1), 366 + 160);
  assert.equal(gridMargin(DAY, 0.1), 366 + 1600); // past every step: a year all the same
});

test('a spacing that is not a positive number counts as the narrowest bar', () => {
  for (const bad of [0, -3, Number.NaN, Infinity, null, undefined, '7']) {
    assert.equal(gridMargin(1, bad), gridMargin(1, MIN_BAR_SPACING));
  }
});

test('whitespace times: the margin before the oldest bar, the empty part and the margin after the newest', () => {
  const drawn = bars(1000, 120, 1);
  const { before, after } = gridWhitespace(drawn, { rightOffset: 120, plotWidth: 1800 });
  const margin = gridMargin(1, 1800 / 240);
  assert.equal(before.length, margin);
  assert.equal(before[0], 1000 - margin);
  assert.equal(before.at(-1), 999);
  assert.equal(after.length, 120 + margin);
  assert.equal(after[0], 1120);
  assert.equal(after.at(-1), 1119 + 120 + margin);
  for (const list of [before, after]) for (let i = 1; i < list.length; i += 1) assert.equal(list[i] - list[i - 1], 1);
});

test('a part of a bar of empty plot counts as a whole one; at the right edge only the margin follows', () => {
  const drawn = bars(0, 50, 60);
  const width = 1000;
  const part = gridWhitespace(drawn, { rightOffset: 12.4, plotWidth: width });
  assert.equal(part.after.length, 13 + gridMargin(60, width / 62.4));
  const edge = gridWhitespace(drawn, { rightOffset: 0, plotWidth: width });
  assert.equal(edge.after.length, gridMargin(60, width / 50));
  assert.equal(edge.after[0], 49 * 60 + 60);
});

test('no width yet: the margin for the narrowest bar; under two bars no whitespace at all', () => {
  const drawn = bars(0, 10, 1);
  assert.equal(gridWhitespace(drawn, { rightOffset: 0, plotWidth: 0 }).before.length, gridMargin(1, MIN_BAR_SPACING));
  assert.deepEqual(gridWhitespace([{ time: 5 }], { rightOffset: 4, plotWidth: 900 }), { before: [], after: [] });
  assert.deepEqual(gridWhitespace([], {}), { before: [], after: [] });
  // A bad space after the bars is none.
  assert.equal(gridWhitespace(drawn, { rightOffset: -4, plotWidth: 100 }).after.length, gridMargin(1, 10));
});
