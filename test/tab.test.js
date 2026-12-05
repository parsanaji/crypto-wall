import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatChange } from '../src/format.js';
import { TAB_ICON_COLORS, TAB_TITLE, createTitleGate, tabIcon, tabIconShape, tabTitle } from '../src/tab.js';
import { createFakeClock } from './helpers/fakes.js';

test('the title is the price, the symbol, the change without its sign, and the page name', () => {
  assert.equal(TAB_TITLE, 'Crypto Wall');
  const down = formatChange(44262.47, 51908.83);
  assert.equal(tabTitle({ symbol: 'BTC', priceText: '$44,262.47', change: down }), '$44,262.47 BTC ▼ 14.73% · Crypto Wall');
  const up = formatChange(110, 100);
  assert.equal(tabTitle({ symbol: 'SOL', priceText: '$110.00', change: up }), '$110.00 SOL ▲ 10.00% · Crypto Wall');
});

test('a flat change reads 0.00% with no arrow, and an unknown change is left out', () => {
  const flat = formatChange(100, 100);
  assert.equal(tabTitle({ symbol: 'ZEC', priceText: '$100.00', change: flat }), '$100.00 ZEC 0.00% · Crypto Wall');
  assert.equal(tabTitle({ symbol: 'ZEC', priceText: '$100.00', change: null }), '$100.00 ZEC · Crypto Wall');
  assert.equal(tabTitle({ symbol: 'ZEC', priceText: '$100.00' }), '$100.00 ZEC · Crypto Wall');
});

test('with no price yet the title is just the page name', () => {
  for (const priceText of ['—', '', null, undefined]) {
    assert.equal(tabTitle({ symbol: 'BTC', priceText, change: null }), 'Crypto Wall', String(priceText));
  }
  assert.equal(tabTitle({}), 'Crypto Wall');
  assert.equal(tabTitle(null), 'Crypto Wall');
});

test('the icon follows the 24h direction: up, down, or flat when flat or unknown', () => {
  assert.equal(tabIcon(formatChange(110, 100)), 'up');
  assert.equal(tabIcon(formatChange(90, 100)), 'down');
  assert.equal(tabIcon(formatChange(100, 100)), 'flat');
  assert.equal(tabIcon(null), 'flat');
  assert.equal(tabIcon(undefined), 'flat');
  assert.equal(tabIcon({ direction: 'sideways' }), 'flat');
});

test('each icon has the wall colors and a closed shape inside the 64 px square', () => {
  assert.deepEqual(TAB_ICON_COLORS, { up: '#34D399', down: '#F87171', flat: '#8E949E' });
  for (const direction of ['up', 'down', 'flat']) {
    const shape = tabIconShape(direction);
    assert.equal(shape.color, TAB_ICON_COLORS[direction]);
    assert.ok(shape.points.length >= 4, direction);
    for (const [x, y] of shape.points) assert.ok(x >= 0 && x <= 64 && y >= 0 && y <= 64, `${direction} ${x},${y}`);
  }
  // The up arrow points to the top, the down arrow to the bottom.
  const top = (points) => Math.min(...points.map(([, y]) => y));
  const bottom = (points) => Math.max(...points.map(([, y]) => y));
  const up = tabIconShape('up').points;
  const down = tabIconShape('down').points;
  assert.equal(up.find(([, y]) => y === top(up))[0], 32);
  assert.equal(down.find(([, y]) => y === bottom(down))[0], 32);
  assert.deepEqual(tabIconShape('anything'), tabIconShape('flat'));
});

function gate() {
  const clock = createFakeClock();
  const written = [];
  const titles = createTitleGate({
    write: (text) => written.push(text),
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  return { clock, written, titles };
}

test('the first title is written at once, the same text is not written again', () => {
  const { written, titles } = gate();
  titles.push('a');
  titles.push('a');
  assert.deepEqual(written, ['a']);
});

test('at most one title change a second; the newest text wins and is written when the second is up', () => {
  const { clock, written, titles } = gate();
  titles.push('a');
  clock.advance(200);
  titles.push('b');
  clock.advance(300);
  titles.push('c');
  assert.deepEqual(written, ['a']);
  clock.advance(499);
  assert.deepEqual(written, ['a']);
  clock.advance(1);
  assert.deepEqual(written, ['a', 'c']);
  assert.equal(clock.pending(), 0);
});

test('a title a second after the last one is written at once', () => {
  const { clock, written, titles } = gate();
  titles.push('a');
  clock.advance(1000);
  titles.push('b');
  assert.deepEqual(written, ['a', 'b']);
  assert.equal(clock.pending(), 0);
});

test('a waiting title that turns back into the one shown writes nothing', () => {
  const { clock, written, titles } = gate();
  titles.push('a');
  titles.push('b');
  titles.push('a');
  clock.advance(1000);
  assert.deepEqual(written, ['a']);
});

test('push with now writes at once and drops the waiting text', () => {
  const { clock, written, titles } = gate();
  titles.push('a');
  titles.push('b');
  titles.push('c', { now: true });
  assert.deepEqual(written, ['a', 'c']);
  assert.equal(clock.pending(), 0);
  // The next ordinary change waits a second from that write.
  titles.push('d');
  clock.advance(999);
  assert.deepEqual(written, ['a', 'c']);
  clock.advance(1);
  assert.deepEqual(written, ['a', 'c', 'd']);
});

test('cancel drops the waiting text and forgets the shown one, so the next push writes at once', () => {
  const { clock, written, titles } = gate();
  titles.push('a');
  titles.push('b');
  titles.cancel();
  clock.advance(5000);
  assert.deepEqual(written, ['a']);
  assert.equal(clock.pending(), 0);
  titles.push('a');
  assert.deepEqual(written, ['a', 'a']);
});

test('a writer that throws does not break the gate', () => {
  const clock = createFakeClock();
  let calls = 0;
  const titles = createTitleGate({
    write: () => {
      calls += 1;
      throw new Error('no document');
    },
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    logger: { error() {} },
  });
  titles.push('a');
  titles.push('b');
  clock.advance(1000);
  assert.equal(calls, 2);
});
