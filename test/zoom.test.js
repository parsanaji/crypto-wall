import { test } from 'node:test';
import assert from 'node:assert/strict';
import { intervalById } from '../src/intervals.js';
import {
  MIN_SHOWN_BARS,
  NEWEST_BAR_SHARES,
  ZOOM_LEVELS,
  createWheelStepper,
  newestBarLayout,
  normalizeNewestBar,
  normalizeZoom,
  shownBars,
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

test('with the newest bar at the middle or at two thirds, the span label is the time those bars cover', () => {
  const label = (id, level, place) => zoomSpanLabel(intervalById(id), level, place);
  assert.deepEqual(
    levels.map((level) => label('1m', level, 'middle')),
    ['2.5h', '1.5h', '1h', '30m', '15m'],
  );
  assert.deepEqual(
    levels.map((level) => label('1m', level, 'two-thirds')),
    ['3.3h', '2h', '1.3h', '40m', '20m'],
  );
  // Under a minute the label counts seconds, and minutes keep one decimal, like hours.
  assert.deepEqual(
    levels.map((level) => label('1s', level, 'middle')),
    ['5m', '3m', '2m', '1m', '30s'],
  );
  assert.deepEqual(
    levels.map((level) => label('1s', level, 'two-thirds')),
    ['6.7m', '4m', '2.7m', '1.3m', '40s'],
  );
  assert.equal(label('1h', 0, 'middle'), '6.3d');
  assert.equal(label('1m', 1, 'right'), '3h');
  assert.equal(label('1m', 1, 'sideways'), '3h'); // a bad value is the right edge
});

test('the newest bar\'s places: the right edge, two thirds of the width, the middle', () => {
  assert.deepEqual(NEWEST_BAR_SHARES, { right: 1, 'two-thirds': 2 / 3, middle: 0.5 });
  assert.ok(Object.isFrozen(NEWEST_BAR_SHARES));
  for (const place of Object.keys(NEWEST_BAR_SHARES)) assert.equal(normalizeNewestBar(place), place);
  for (const bad of ['Middle', 'left', '', null, undefined, 0.5, {}, 'toString', '__proto__']) {
    assert.equal(normalizeNewestBar(bad), 'right', String(bad));
  }
});

test('the bars shown: all of the zoom level\'s at the right edge, half at the middle, two thirds at two thirds', () => {
  const counts = (id, place) => levels.map((level) => shownBars(intervalById(id), level, place));
  assert.deepEqual(counts('1s', 'right'), [600, 360, 240, 120, 60]);
  assert.deepEqual(counts('1s', 'middle'), [300, 180, 120, 60, 30]);
  assert.deepEqual(counts('1s', 'two-thirds'), [400, 240, 160, 80, 40]);
  assert.deepEqual(counts('1m', 'right'), [300, 180, 120, 60, 30]);
  assert.deepEqual(counts('1m', 'middle'), [150, 90, 60, 30, 15]);
  assert.deepEqual(counts('1m', 'two-thirds'), [200, 120, 80, 40, 20]);
  assert.deepEqual(counts('1h', 'middle'), counts('1m', 'middle')); // every size but 1s shows 300 bars
  assert.equal(shownBars(intervalById('1m'), 2), 120); // no place given: the right edge
  assert.equal(shownBars(intervalById('1m'), 2, 'nowhere'), 120);
  assert.equal(shownBars(intervalById('1m'), 9, 'middle'), 150); // a bad level is the whole view
});

test('never fewer bars than the minimum, and never more than the zoom level shows', () => {
  const tiny = { id: 'tiny', seconds: 60, shown: 12 };
  assert.equal(MIN_SHOWN_BARS, 10);
  assert.equal(shownBars(tiny, 0, 'middle'), 10); // half of 12 is 6: held at 10
  assert.equal(shownBars(tiny, 0, 'two-thirds'), 10); // 8, held at 10
  assert.equal(shownBars(tiny, 2, 'middle'), 5); // the level shows 5 in all: never more
  assert.equal(shownBars(tiny, 4, 'middle'), 1);
});

// What the chart is given: the bars to draw and the empty logical space right of the newest one.
// Bar spacing stays what the zoom level gives at the right edge: the bars and the space together
// fill exactly as many bar widths, so a candle is as wide at the middle as at the right edge.
test('the layout: the bars drawn and the empty space after them fill the zoom level\'s width', () => {
  for (const id of ['1s', '1m', '5m', '15m', '1h', '1d']) {
    const interval = intervalById(id);
    for (const level of levels) {
      const width = zoomBars(interval, level);
      for (const [place, share] of Object.entries(NEWEST_BAR_SHARES)) {
        const layout = newestBarLayout(interval, level, place, 10000);
        const label = `${id} ${level} ${place}`;
        assert.equal(layout.bars, shownBars(interval, level, place), label);
        assert.equal(layout.bars + layout.rightOffset, width, label);
        // The newest bar's centre, as a share of the plot: within one bar width of its place.
        const centre = (layout.bars - 0.5) / width;
        assert.ok(Math.abs(centre - share) <= 1 / width, `${label}: ${centre}`);
      }
    }
  }
  assert.deepEqual(newestBarLayout(intervalById('1m'), 0, 'middle', 5000), { bars: 150, rightOffset: 150 });
  assert.deepEqual(newestBarLayout(intervalById('1m'), 0, 'two-thirds', 5000), { bars: 200, rightOffset: 100 });
  assert.deepEqual(newestBarLayout(intervalById('1m'), 4, 'middle', 5000), { bars: 15, rightOffset: 15 });
  assert.deepEqual(newestBarLayout(intervalById('1s'), 2, 'two-thirds', 5000), { bars: 160, rightOffset: 80 });
  assert.deepEqual(newestBarLayout(intervalById('1m'), 0, 'right', 5000), { bars: 300, rightOffset: 0 });
});

test('a bad place is the right edge: every bar, no empty space', () => {
  for (const bad of ['centre', undefined, null, 2]) {
    assert.deepEqual(newestBarLayout(intervalById('1m'), 1, bad, 5000), { bars: 180, rightOffset: 0 }, String(bad));
  }
});

// While history loads, or when the exchange had fewer bars, the chart has fewer bars than the place
// wants. The library then stretches them to fill the width, as it does at the right edge: the empty
// space shrinks with them, so the newest bar still sits at its place.
test('fewer bars loaded than wanted: all of them, with the space shrunk in proportion', () => {
  const minute = intervalById('1m');
  assert.deepEqual(newestBarLayout(minute, 0, 'middle', 100), { bars: 100, rightOffset: 100 });
  assert.deepEqual(newestBarLayout(minute, 0, 'two-thirds', 100), { bars: 100, rightOffset: 50 });
  assert.deepEqual(newestBarLayout(minute, 0, 'right', 100), { bars: 100, rightOffset: 0 });
  assert.deepEqual(newestBarLayout(minute, 0, 'middle', 100.7), { bars: 100, rightOffset: 100 });
  for (const loaded of [0, -3, NaN, undefined, null, '120']) {
    assert.deepEqual(newestBarLayout(minute, 0, 'middle', loaded), { bars: 0, rightOffset: 0 }, String(loaded));
  }
  for (const loaded of [2, 7, 33, 149]) {
    const { bars, rightOffset } = newestBarLayout(minute, 0, 'middle', loaded);
    assert.equal(bars, loaded);
    const centre = (bars - 0.5) / (bars + rightOffset);
    assert.ok(Math.abs(centre - 0.5) <= 1 / (bars + rightOffset), `${loaded}: ${centre}`);
  }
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
