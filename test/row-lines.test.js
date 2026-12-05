import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRowLines } from '../src/row-lines.js';
import { TREND_WINDOWS } from '../src/sparkline.js';

const COINS = [
  { id: 'BTC-USD', symbol: 'BTC' },
  { id: 'SOL-USD', symbol: 'SOL' },
];

// A fake chart controller per call to makeLine, recording what reaches it.
function setup({ feedState = 'connecting' } = {}) {
  const made = [];
  const rowLines = createRowLines({
    coins: COINS,
    feedState,
    makeLine({ coin, window, feedState: state }) {
      const line = { coin, window, feedState: state, trades: [], states: [], redraws: 0, destroyed: false };
      made.push(line);
      return {
        pushTrade: (trade) => line.trades.push(trade),
        setFeedStatus: (next) => line.states.push(next),
        redraw: () => {
          line.redraws += 1;
        },
        snapshot: () => ({ interval: window.interval, trades: line.trades.length }),
        destroy: () => {
          line.destroyed = true;
        },
      };
    },
  });
  const live = () => made.filter((line) => !line.destroyed);
  return { rowLines, made, live };
}

const trade = (id, price) => ({ kind: 'trade', id, price, time: 1, size: 1, side: 'buy' });

test('nothing is made before a window is set', () => {
  const { rowLines, made } = setup();
  assert.equal(made.length, 0);
  assert.equal(rowLines.window(), 'off');
  assert.deepEqual(rowLines.snapshot(), {});
  rowLines.pushTrade(trade('BTC-USD', 1)); // no line, no error
  rowLines.redraw();
});

test('a window makes one line per coin, with that window and the feed state', () => {
  const { rowLines, made } = setup({ feedState: 'live' });
  assert.equal(rowLines.setWindow('24h'), true);
  assert.equal(rowLines.window(), '24h');
  assert.deepEqual(
    made.map((line) => [line.coin.id, line.window, line.feedState]),
    [
      ['BTC-USD', TREND_WINDOWS['24h'], 'live'],
      ['SOL-USD', TREND_WINDOWS['24h'], 'live'],
    ],
  );
  assert.deepEqual(rowLines.snapshot(), {
    'BTC-USD': { interval: '5m', trades: 0 },
    'SOL-USD': { interval: '5m', trades: 0 },
  });
});

test('trades, feed states and redraws reach each coin’s line', () => {
  const { rowLines, made } = setup();
  rowLines.setWindow('24h');
  rowLines.pushTrade(trade('SOL-USD', 2));
  rowLines.pushTrade(trade('ETH-USD', 3)); // not on the wall: dropped
  rowLines.setFeedStatus('live');
  rowLines.redraw();
  assert.deepEqual(made[0].trades, []);
  assert.deepEqual(made[1].trades, [trade('SOL-USD', 2)]);
  assert.deepEqual(made.map((line) => line.states), [['live'], ['live']]);
  assert.deepEqual(made.map((line) => line.redraws), [1, 1]);
});

test('a new window destroys the old lines first, then makes new ones that get everything after', () => {
  const { rowLines, made, live } = setup();
  rowLines.setWindow('24h');
  rowLines.setFeedStatus('live');
  assert.equal(rowLines.setWindow('7d'), true);
  assert.equal(made.length, 4);
  assert.deepEqual(made.slice(0, 2).map((line) => line.destroyed), [true, true]);
  // The new lines start from the feed state as it is now.
  assert.deepEqual(live().map((line) => [line.window.id, line.feedState]), [['7d', 'live'], ['7d', 'live']]);
  rowLines.pushTrade(trade('BTC-USD', 4));
  rowLines.setFeedStatus('reconnecting');
  rowLines.redraw();
  assert.deepEqual(made[0].trades, []); // the old line hears nothing more
  assert.deepEqual(made[2].trades, [trade('BTC-USD', 4)]);
  assert.deepEqual(made[0].states, ['live']);
  assert.deepEqual(made[2].states, ['reconnecting']);
  assert.deepEqual(made.map((line) => line.redraws), [0, 0, 1, 1]);
  assert.equal(rowLines.snapshot()['BTC-USD'].interval, '1h');
});

test('the same window again changes nothing', () => {
  const { rowLines, made } = setup();
  rowLines.setWindow('4h');
  assert.equal(rowLines.setWindow('4h'), false);
  assert.equal(made.length, 2);
});

test('off, or a window that does not exist, takes every line away and makes none', () => {
  for (const id of ['off', '2h', null]) {
    const { rowLines, made, live } = setup();
    rowLines.setWindow('1h');
    assert.equal(rowLines.setWindow(id), true, String(id));
    assert.equal(rowLines.window(), 'off');
    assert.equal(made.length, 2);
    assert.deepEqual(live(), []);
    assert.deepEqual(rowLines.snapshot(), {});
    assert.equal(rowLines.setWindow('off'), false);
    rowLines.setWindow('30d');
    assert.deepEqual(live().map((line) => line.window.bars), [30, 30]);
  }
});

test('a line that cannot be made leaves the ones made before it to the next change', () => {
  let calls = 0;
  const destroyed = [];
  const rowLines = createRowLines({
    coins: COINS,
    makeLine({ coin }) {
      calls += 1;
      if (calls === 2) throw new Error('no chart');
      return { pushTrade() {}, setFeedStatus() {}, redraw() {}, snapshot: () => ({}), destroy: () => destroyed.push(coin.id) };
    },
  });
  assert.throws(() => rowLines.setWindow('24h'), /no chart/);
  assert.deepEqual(Object.keys(rowLines.snapshot()), ['BTC-USD']);
  rowLines.setWindow('off');
  assert.deepEqual(destroyed, ['BTC-USD']);
});

test('a dropped coin loses its line and gets none in a later window', () => {
  const { rowLines, made, live } = setup();
  rowLines.setWindow('24h');
  rowLines.drop('SOL-USD');
  assert.deepEqual(live().map((line) => line.coin.id), ['BTC-USD']);
  assert.deepEqual(Object.keys(rowLines.snapshot()), ['BTC-USD']);
  rowLines.pushTrade(trade('SOL-USD', 5));
  assert.equal(made.find((line) => line.coin.id === 'SOL-USD').trades.length, 0);

  rowLines.setWindow('7d');
  assert.deepEqual(live().map((line) => line.coin.id), ['BTC-USD']);
  rowLines.drop('SOL-USD'); // again, with no line: nothing to do
  assert.deepEqual(Object.keys(rowLines.snapshot()), ['BTC-USD']);
});

test('a coin dropped before any window never gets a line', () => {
  const { rowLines, made } = setup();
  rowLines.drop('BTC-USD');
  rowLines.setWindow('1h');
  assert.deepEqual(made.map((line) => line.coin.id), ['SOL-USD']);
});
