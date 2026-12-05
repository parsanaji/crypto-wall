import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SPARKLINE_BOX, SPARKLINE_POINTS, createSparklineView, sparklinePath } from '../src/sparkline.js';

const BOX = { width: 1000, height: 100 };
const bar = (time, close) => ({ time, open: close, high: close, low: close, close });
const bars = (closes) => closes.map((close, index) => bar(1000 + index * 300, close));

test('a full series runs from the left edge to the right edge', () => {
  assert.equal(sparklinePath(bars([1, 2, 3]), { ...BOX, slots: 3 }), 'M0 95L500 50L1000 5');
  assert.equal(sparklinePath(bars([30, 10, 20]), { ...BOX, slots: 3 }), 'M0 5L500 95L1000 50');
});

test('a short series sits at the right edge, one slot per bar', () => {
  assert.equal(sparklinePath(bars([1, 2, 3]), { ...BOX, slots: 5 }), 'M500 95L750 50L1000 5');
  assert.equal(sparklinePath(bars([1, 2]), BOX), 'M996.5 95L1000 5'); // 288 slots by default
});

test('a flat series is a level line across the middle, from its first slot to the right edge', () => {
  assert.equal(sparklinePath(bars([7, 7, 7, 7]), { ...BOX, slots: 4 }), 'M0 50L1000 50');
  assert.equal(sparklinePath(bars([7, 7, 7, 7]), { ...BOX, slots: 7 }), 'M500 50L1000 50');
});

test('a single bar or none draws nothing', () => {
  assert.equal(sparklinePath(bars([42]), BOX), '');
  assert.equal(sparklinePath([], BOX), '');
});

test('coordinates are rounded to one decimal', () => {
  assert.equal(sparklinePath(bars([1, 3, 2, 4]), { width: 10, height: 10, slots: 4 }), 'M0 9.5L3.3 3.5L6.7 6.5L10 0.5');
});

test('the view draws the last 288 bars across the whole 1000 by 100 box', () => {
  const paths = [];
  const view = createSparklineView({ onPath: (d) => paths.push(d), now: () => 0 });
  assert.equal(SPARKLINE_POINTS, 288);
  assert.deepEqual(SPARKLINE_BOX, { width: 1000, height: 100 });
  const series = bars(Array.from({ length: 300 }, (_, index) => (index < 12 ? 1000 : 1 + index)));
  view.setBars(series);
  assert.equal(paths.length, 1);
  assert.equal(paths[0], sparklinePath(series.slice(-288), SPARKLINE_BOX));
  assert.equal(paths[0].split('L').length, 288);
  assert.ok(paths[0].startsWith('M0 '), paths[0].slice(0, 20)); // a full day starts at the left edge
});

test('setBars draws at once; updateLast at most once a second, always with the newest bar', () => {
  let time = 0;
  const paths = [];
  const view = createSparklineView({ onPath: (d) => paths.push(d), now: () => time });
  view.setBars(bars([1, 2]));
  time = 400;
  view.updateLast(bar(1300, 3)); // 400 ms after the last draw: held
  assert.equal(paths.length, 1);
  time = 1000;
  view.updateLast(bar(1300, 0.5)); // a second after the last draw: drawn, with the newest close
  assert.deepEqual(paths, ['M996.5 95L1000 5', 'M996.5 5L1000 95']);
  time = 1500;
  view.setBars(bars([1, 2, 3])); // a new bar: drawn at once
  assert.equal(paths.length, 3);
  view.updateLast(bar(1900, 4)); // appended as a new newest bar, but held
  time = 2500;
  view.updateLast(bar(1900, 5));
  assert.equal(paths.at(-1), 'M989.5 95L993 72.5L996.5 50L1000 5');
});

test('mode, trend and dim change nothing; destroy clears the line and stops drawing', () => {
  const paths = [];
  const view = createSparklineView({ onPath: (d) => paths.push(d), now: () => 0 });
  view.setMode('candles');
  view.setTrend('up');
  view.setDim(true);
  assert.deepEqual(paths, []);
  view.setBars(bars([1, 2]));
  view.destroy();
  view.setBars(bars([3, 4]));
  view.updateLast(bar(5000, 9));
  view.destroy();
  assert.deepEqual(paths, ['M996.5 95L1000 5', '']);
});
