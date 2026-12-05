import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARET_INSET, MARK_GAP, highLowMarks, placeTag } from '../src/marks.js';

const bar = (time, open, high, low, close) => ({ time, open, high, low, close });

test('candles: the bar with the highest high and the bar with the lowest low', () => {
  const bars = [bar(100, 10, 12, 9, 11), bar(101, 11, 15, 10, 12), bar(102, 12, 13, 7, 8)];
  assert.deepEqual(highLowMarks(bars, 'candles'), {
    high: { index: 1, time: 101, price: 15 },
    low: { index: 2, time: 102, price: 7 },
  });
});

test('line: the closes for both, since the line draws only them', () => {
  const bars = [bar(100, 10, 30, 1, 11), bar(101, 11, 12, 10, 14), bar(102, 12, 13, 9, 9)];
  assert.deepEqual(highLowMarks(bars, 'line'), {
    high: { index: 1, time: 101, price: 14 },
    low: { index: 2, time: 102, price: 9 },
  });
});

test('on a tie the newest bar wins', () => {
  const bars = [bar(100, 1, 5, 1, 5), bar(101, 1, 3, 1, 3), bar(102, 1, 5, 1, 5), bar(103, 1, 3, 1, 3)];
  assert.deepEqual(highLowMarks(bars, 'line'), {
    high: { index: 2, time: 102, price: 5 },
    low: { index: 3, time: 103, price: 3 },
  });
});

test('no marks under 2 bars, or when the high and the low are the same price', () => {
  assert.equal(highLowMarks([], 'line'), null);
  assert.equal(highLowMarks([bar(100, 1, 2, 0.5, 1)], 'candles'), null);
  assert.equal(highLowMarks([bar(100, 1, 1, 1, 4), bar(101, 1, 1, 1, 4)], 'line'), null);
  // A flat line can still have candles with wicks.
  assert.notEqual(highLowMarks([bar(100, 4, 5, 3, 4), bar(101, 4, 4, 4, 4)], 'candles'), null);
});

test('bars without usable prices are passed over', () => {
  const bars = [bar(100, 1, 1, 1, Number.NaN), bar(101, 1, 1, 1, 5), { time: 102 }, bar(103, 1, 1, 1, 2)];
  assert.deepEqual(highLowMarks(bars, 'line'), {
    high: { index: 1, time: 101, price: 5 },
    low: { index: 3, time: 103, price: 2 },
  });
  assert.equal(highLowMarks([bar(100, 1, 1, 1, 5), { time: 101 }], 'line'), null);
});

// placeTag: a 60 × 20 tag in a 1000 × 500 pane.
const PANE = { width: 60, height: 20, paneWidth: 1000, paneHeight: 500 };

test('a tag sits centred over its point, above or below it as asked', () => {
  assert.deepEqual(placeTag({ ...PANE, x: 400, y: 200, side: 'above' }), {
    left: 370,
    top: 200 - MARK_GAP - 20,
    side: 'above',
    caret: 30,
  });
  assert.deepEqual(placeTag({ ...PANE, x: 400, y: 200, side: 'below' }), {
    left: 370,
    top: 200 + MARK_GAP,
    side: 'below',
    caret: 30,
  });
});

test('near an edge the tag shifts inward and its caret keeps pointing at the point', () => {
  const left = placeTag({ ...PANE, x: 10, y: 200, side: 'above' });
  assert.equal(left.left, 0); // never clipped on the left
  assert.equal(left.caret, 10);
  // Right at the edge: as near the point as the rounded corner allows.
  assert.equal(placeTag({ ...PANE, x: 3, y: 200, side: 'above' }).caret, CARET_INSET);
  const right = placeTag({ ...PANE, x: 990, y: 200, side: 'above' });
  assert.equal(right.left, 940); // never over the price axis, which starts at the pane's width
  assert.equal(right.caret, 50);
  const corner = placeTag({ ...PANE, x: 999, y: 200, side: 'above' });
  assert.equal(corner.caret, 60 - CARET_INSET);
});

test('with no room above the high (or below the low) the tag goes on the other side', () => {
  assert.equal(placeTag({ ...PANE, x: 400, y: 20, side: 'above' }).side, 'below');
  assert.equal(placeTag({ ...PANE, x: 400, y: 26, side: 'above' }).side, 'above'); // exactly fits
  assert.equal(placeTag({ ...PANE, x: 400, y: 480, side: 'below' }).side, 'above');
  // Room on neither side: it keeps its side, inside the pane.
  const squeezed = placeTag({ ...PANE, paneHeight: 30, x: 400, y: 15, side: 'below' });
  assert.equal(squeezed.side, 'below');
  assert.equal(squeezed.top, 10);
});

test('a tag wider than the pane starts at its left edge', () => {
  assert.equal(placeTag({ ...PANE, paneWidth: 40, x: 20, y: 200, side: 'above' }).left, 0);
});

test('no place without real numbers or for a point outside the pane', () => {
  for (const change of [{ x: null }, { y: Number.NaN }, { width: undefined }, { paneHeight: Infinity }]) {
    assert.equal(placeTag({ ...PANE, x: 400, y: 200, side: 'above', ...change }), null, JSON.stringify(change));
  }
  assert.equal(placeTag({ ...PANE, x: -1, y: 200, side: 'above' }), null);
  assert.equal(placeTag({ ...PANE, x: 1001, y: 200, side: 'above' }), null);
  assert.equal(placeTag({ ...PANE, x: 400, y: -1, side: 'above' }), null);
  assert.equal(placeTag({ ...PANE, x: 400, y: 501, side: 'above' }), null);
});
