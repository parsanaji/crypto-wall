import { test } from 'node:test';
import assert from 'node:assert/strict';
import { intervalById } from '../src/intervals.js';
import {
  ZOOM_LEVELS,
  createWheelStepper,
  normalizeZoom,
  stepZoom,
  zoomBars,
  zoomSpanLabel,
} from '../src/zoom.js';

const levels = [0, 1, 2, 3, 4];

test('five levels, from the whole view to a tenth of it', () => {
  assert.deepEqual(ZOOM_LEVELS, [1, 0.6, 0.4, 0.2, 0.1]);
  assert.ok(Object.isFrozen(ZOOM_LEVELS));
});

test('each level shows the newest part of the bars a size shows', () => {
  assert.deepEqual(
    levels.map((level) => zoomBars(intervalById('1s'), level)),
    [600, 360, 240, 120, 60],
  );
  assert.deepEqual(
    levels.map((level) => zoomBars(intervalById('1m'), level)),
    [300, 180, 120, 60, 30],
  );
});

test('a bad level counts as the whole view', () => {
  assert.equal(zoomBars(intervalById('1m'), 9), 300);
  assert.equal(zoomBars(intervalById('1m'), 'in'), 300);
});

test('the span label is the time the shown bars cover', () => {
  const label = (id, level) => zoomSpanLabel(intervalById(id), level);
  assert.deepEqual(
    levels.map((level) => label('1m', level)),
    ['5h', '3h', '2h', '1h', '30m'],
  );
  assert.deepEqual(
    levels.map((level) => label('1s', level)),
    ['10m', '6m', '4m', '2m', '1m'],
  );
  assert.equal(label('5m', 4), '2.5h');
  assert.equal(label('15m', 1), '45h');
  assert.equal(label('15m', 0), '3.1d'); // 75 h: two days and more are days
  assert.equal(label('1h', 0), '12.5d');
  assert.equal(label('1h', 4), '30h');
  assert.equal(label('1d', 0), '300d');
  assert.equal(label('1d', 4), '30d');
});

test('normalizeZoom keeps a whole level from 0 to 4 and turns anything else into 0', () => {
  for (const level of levels) assert.equal(normalizeZoom(level), level);
  for (const bad of ['2', 'in', NaN, 1.5, -1, 5, null, undefined, Infinity, {}, []]) {
    assert.equal(normalizeZoom(bad), 0, String(bad));
  }
});

test('stepZoom moves one level and stops at both ends', () => {
  assert.equal(stepZoom(0, 'in'), 1);
  assert.equal(stepZoom(3, 'in'), 4);
  assert.equal(stepZoom(4, 'in'), 4);
  assert.equal(stepZoom(2, 'out'), 1);
  assert.equal(stepZoom(0, 'out'), 0);
  assert.equal(stepZoom(2, 'sideways'), 2);
  assert.equal(stepZoom('junk', 'in'), 1); // a bad level steps from the whole view
});

test('one mouse wheel notch is one step: up zooms in, down zooms out', () => {
  const wheel = createWheelStepper();
  assert.equal(wheel.push(-100, 0), 'in');
  assert.equal(wheel.push(-100, 0), 'in');
  assert.equal(wheel.push(100, 0), 'out');
});

test('a trackpad sends many small deltas: one step per threshold, not one per event', () => {
  const wheel = createWheelStepper({ threshold: 100 });
  const results = Array.from({ length: 25 }, () => wheel.push(-10, 0));
  assert.equal(results.filter((step) => step === 'in').length, 2);
  assert.equal(results.filter((step) => step === null).length, 23);
  assert.equal(results[9], 'in'); // the tenth 10 px reaches 100
  assert.equal(results[19], 'in');
});

test('a big single delta is still one step', () => {
  const wheel = createWheelStepper();
  assert.equal(wheel.push(-450, 0), 'in');
  assert.equal(wheel.push(-10, 0), null); // nothing banked from the big one
});

test('flipping direction starts the count again', () => {
  const wheel = createWheelStepper();
  assert.equal(wheel.push(-90, 0), null);
  assert.equal(wheel.push(20, 0), null); // the 90 up is dropped, not cancelled out
  assert.equal(wheel.push(70, 0), null);
  assert.equal(wheel.push(10, 0), 'out');
});

test('line deltas count 34 px per line, so a 3-line notch is one step; a page delta is one full step', () => {
  const wheel = createWheelStepper();
  assert.equal(wheel.push(-1, 1), null); // 34 px
  assert.equal(wheel.push(-2, 1), 'in'); // 102 px
  assert.equal(wheel.push(3, 1), 'out'); // one notch the other way
  assert.equal(wheel.push(1, 2), 'out');
  assert.equal(wheel.push(-0.5, 2), 'in');
});

test('a zero or broken delta changes nothing', () => {
  const wheel = createWheelStepper();
  assert.equal(wheel.push(-60, 0), null);
  assert.equal(wheel.push(0, 0), null);
  assert.equal(wheel.push(NaN, 0), null);
  assert.equal(wheel.push(-40, 0), 'in');
});
