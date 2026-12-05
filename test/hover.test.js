import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOVER_DIM, barIndexAt, hoverMask, indexOfTime, pointOnLine, screenKey, segmentAround } from '../src/hover.js';

test('barIndexAt rounds to the nearest bar and clamps to the ends', () => {
  assert.equal(barIndexAt(5, 2.4), 2);
  assert.equal(barIndexAt(5, 2.6), 3);
  assert.equal(barIndexAt(5, -3), 0);
  assert.equal(barIndexAt(5, 9), 4);
});

test('barIndexAt gives null for no bars or no logical index', () => {
  assert.equal(barIndexAt(0, 1), null);
  assert.equal(barIndexAt(5, undefined), null);
  assert.equal(barIndexAt(5, Number.NaN), null);
});

test('indexOfTime finds a time after an append and a trim, and -1 once it is gone', () => {
  const at = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({ time: from + i }));
  assert.equal(indexOfTime(at(100, 104), 102), 2);
  assert.equal(indexOfTime(at(101, 105), 102), 1); // one appended, one trimmed
  assert.equal(indexOfTime(at(103, 107), 102), -1); // trimmed away
  assert.equal(indexOfTime([], 102), -1);
});

test('screenKey keys a real pointer event by its screen position, and nothing else', () => {
  assert.equal(screenKey({ screenX: 462, screenY: 399, localX: 400 }), '462,399');
  assert.equal(screenKey(undefined), null); // a library re-emit after a redraw
  assert.equal(screenKey(null), null);
});

test('hoverMask dims from the edge to the pane side and keeps both axes sharp', () => {
  assert.equal(HOVER_DIM, 0.28);
  assert.equal(
    hoverMask({ edgeX: 521.7366, paneWidth: 1042, paneHeight: 592 }),
    'linear-gradient(to right, #000 521.7px, rgba(0,0,0,0.28) 521.7px, rgba(0,0,0,0.28) 1042px, #000 1042px), ' +
      'linear-gradient(to bottom, transparent 592px, #000 592px)',
  );
});

test('hoverMask clamps an edge outside the pane', () => {
  assert.match(hoverMask({ edgeX: -9.7, paneWidth: 1042, paneHeight: 592 }), /^linear-gradient\(to right, #000 0px, rgba\(0,0,0,0.28\) 0px,/);
  assert.match(hoverMask({ edgeX: 1050, paneWidth: 1042, paneHeight: 592 }), /^linear-gradient\(to right, #000 1042px, rgba\(0,0,0,0.28\) 1042px,/);
});

// The line readout. In these, bar i sits at x = 10 * i + 5, as in chart-view's fake library.
const xOf = (i) => 10 * i + 5;

test('segmentAround finds the two bars on either side of the pointer', () => {
  assert.deepEqual(segmentAround(5, xOf, 27.5), { left: 2, right: 3 });
  assert.deepEqual(segmentAround(5, xOf, 25), { left: 2, right: 3 }); // on bar 2: t = 0 there
  assert.deepEqual(segmentAround(300, xOf, 2003.2), { left: 199, right: 200 });
});

test('segmentAround clamps left of the first bar and right of the last, and holds one bar', () => {
  assert.deepEqual(segmentAround(5, xOf, -40), { left: 0, right: 0 });
  assert.deepEqual(segmentAround(5, xOf, 5), { left: 0, right: 0 });
  assert.deepEqual(segmentAround(5, xOf, 45), { left: 4, right: 4 });
  assert.deepEqual(segmentAround(5, xOf, 900), { left: 4, right: 4 });
  assert.deepEqual(segmentAround(1, xOf, 300), { left: 0, right: 0 });
});

test('segmentAround gives null for no bars, no pointer, or bars the library cannot place', () => {
  assert.equal(segmentAround(0, xOf, 10), null);
  assert.equal(segmentAround(5, xOf, Number.NaN), null);
  assert.equal(segmentAround(5, xOf, undefined), null);
  assert.equal(segmentAround(5, () => null, 10), null);
  assert.equal(segmentAround(5, (i) => (i === 2 ? null : xOf(i)), 27), null);
});

test('pointOnLine puts the point at the pointer, on the straight segment, with the price in step', () => {
  const left = { x: 25, y: 870, close: 13 };
  const right = { x: 35, y: 850, close: 15 };
  assert.deepEqual(pointOnLine(27.5, left, right), { x: 27.5, y: 865, price: 13.5 });
  assert.deepEqual(pointOnLine(30, left, right), { x: 30, y: 860, price: 14 });
});

test('pointOnLine on a bar is that bar\'s close', () => {
  const left = { x: 25, y: 870, close: 13 };
  const right = { x: 35, y: 850, close: 15 };
  assert.deepEqual(pointOnLine(25, left, right), { x: 25, y: 870, price: 13 });
  assert.deepEqual(pointOnLine(35, left, right), { x: 35, y: 850, price: 15 });
});

test('pointOnLine clamps a pointer outside the segment to its end bar', () => {
  const left = { x: 5, y: 890, close: 11 };
  const right = { x: 45, y: 850, close: 15 };
  assert.deepEqual(pointOnLine(-30, left, left), { x: 5, y: 890, price: 11 }); // left of the first bar
  assert.deepEqual(pointOnLine(80, right, right), { x: 45, y: 850, price: 15 }); // right of the last bar
  assert.deepEqual(pointOnLine(2, left, right), { x: 5, y: 890, price: 11 });
  assert.deepEqual(pointOnLine(60, left, right), { x: 45, y: 850, price: 15 });
});

test('pointOnLine with one bar stays on it', () => {
  const only = { x: 5, y: 890, close: 11 };
  assert.deepEqual(pointOnLine(5, only, only), { x: 5, y: 890, price: 11 });
  assert.deepEqual(pointOnLine(400, only, only), { x: 5, y: 890, price: 11 });
});

test('pointOnLine gives null when a neighbour cannot be placed or the pointer is not a number', () => {
  const left = { x: 25, y: 870, close: 13 };
  const right = { x: 35, y: 850, close: 15 };
  assert.equal(pointOnLine(30, { ...left, y: null }, right), null);
  assert.equal(pointOnLine(30, left, { ...right, x: null }), null);
  assert.equal(pointOnLine(30, left, { ...right, close: Number.NaN }), null);
  assert.equal(pointOnLine(30, null, right), null);
  assert.equal(pointOnLine(Number.NaN, left, right), null);
});
