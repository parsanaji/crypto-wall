import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOVER_DIM, barIndexAt, hoverMask, indexOfTime, screenKey } from '../src/hover.js';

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
