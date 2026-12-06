import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BEAD_CLEARANCE, CARET_INSET, MARK_GAP, MARK_LEAD_PX, highLowMarks, placeTag } from '../src/marks.js';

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
    push: 0,
    lead: MARK_GAP,
  });
  assert.deepEqual(placeTag({ ...PANE, x: 400, y: 200, side: 'below' }), {
    left: 370,
    top: 200 + MARK_GAP,
    side: 'below',
    caret: 30,
    push: 0,
    lead: MARK_GAP,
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

// Settled whale beads (slice 10b): a bead sits on the price its order swept to, so a sell on the
// low's wick tip lies where the low's tag would go. The tag steps further out from its point, just
// past the beads, with its caret still at the point's x; `push` is how far it moved, `lead` the gap
// left between the point and the tag.
const POINT = { ...PANE, x: 400, y: 200 };

test('a settled bead on the low steps its tag down just past the bead, the caret still at the bar', () => {
  const at = placeTag({ ...POINT, side: 'below', beads: [{ x: 400, y: 200, radius: 7 }] });
  const top = 200 + 7 + BEAD_CLEARANCE;
  assert.deepEqual(at, { left: 370, top, side: 'below', caret: 30, push: top - (200 + MARK_GAP), lead: top - 200 });
});

test('a settled bead on the high steps its tag up just past the bead', () => {
  const at = placeTag({ ...POINT, side: 'above', beads: [{ x: 400, y: 200, radius: 7 }] });
  const top = 200 - 7 - BEAD_CLEARANCE - 20;
  assert.deepEqual(at, { left: 370, top, side: 'above', caret: 30, push: 200 - MARK_GAP - 20 - top, lead: 200 - (top + 20) });
});

test('any bead inside the tag\'s place pushes it, also one at a neighbouring bar', () => {
  // The tag would take x 370 to 430 and y 206 to 226.
  const at = placeTag({ ...POINT, side: 'below', beads: [{ x: 380, y: 214, radius: 4 }] });
  assert.equal(at.top, 214 + 4 + BEAD_CLEARANCE);
  assert.equal(at.caret, 30);
  assert.equal(at.left, 370);
});

test('beads that only come near the tag leave it where it was', () => {
  const plain = placeTag({ ...POINT, side: 'below' });
  for (const bead of [
    { x: 400, y: 200, radius: 4 }, // an 8 px bead on the point: it ends 2 px above the tag
    { x: 400, y: 200, radius: 6 }, // its edge just touches the tag's top
    { x: 300, y: 214, radius: 7 }, // left of the tag
    { x: 400, y: 240, radius: 7 }, // under it
  ]) {
    assert.deepEqual(placeTag({ ...POINT, side: 'below', beads: [bead] }), plain, JSON.stringify(bead));
  }
});

test('stacked beads: the tag steps past each in turn, whatever their order', () => {
  const beads = [{ x: 400, y: 200, radius: 7 }, { x: 400, y: 212, radius: 7 }];
  const at = placeTag({ ...POINT, side: 'below', beads });
  assert.equal(at.top, 212 + 7 + BEAD_CLEARANCE);
  assert.equal(at.lead, 212 + 7 + BEAD_CLEARANCE - 200);
  assert.ok(at.lead > MARK_LEAD_PX); // far enough from its point for the hairline
  assert.deepEqual(placeTag({ ...POINT, side: 'below', beads: [...beads].reverse() }), at);
});

test('no room past the beads on its side: the tag goes to the other side, clear of them too', () => {
  // Below, the tag would end at 502 in a 500 px pane; above, it steps up past the same bead.
  const at = placeTag({ ...POINT, y: 465, side: 'below', beads: [{ x: 400, y: 465, radius: 14 }] });
  assert.equal(at.side, 'above');
  assert.equal(at.top, 465 - 14 - BEAD_CLEARANCE - 20);
  assert.equal(at.push, 465 - MARK_GAP - 20 - at.top);
  assert.equal(at.lead, 14 + BEAD_CLEARANCE);
});

test('no room past the beads on either side: it keeps its side, pushed as far as the pane allows', () => {
  const at = placeTag({ ...POINT, paneHeight: 60, y: 30, side: 'below', beads: [{ x: 400, y: 30, radius: 10 }] });
  assert.equal(at.side, 'below');
  assert.equal(at.top, 40); // the pane's bottom
  assert.equal(at.push, 40 - (30 + MARK_GAP));
  assert.equal(at.lead, 10);
});

test('beads that are not beads are passed over', () => {
  const plain = placeTag({ ...POINT, side: 'below' });
  const junk = [null, 'bead', { x: Number.NaN, y: 200, radius: 7 }, { x: 400, y: 200, radius: -7 }, { x: 400, y: 200 }];
  assert.deepEqual(placeTag({ ...POINT, side: 'below', beads: junk }), plain);
  assert.deepEqual(placeTag({ ...POINT, side: 'below', beads: null }), plain);
});

test('the hairline starts past 10 px of gap', () => {
  assert.equal(MARK_LEAD_PX, 10);
  assert.ok(MARK_GAP <= MARK_LEAD_PX); // a tag that was not pushed never has one
});
