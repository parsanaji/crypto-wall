import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADVANCE_EVERY_MS, HISTORY_TIMEOUT_MS, createChartController } from '../src/chart-controller.js';
import { createFakeClock } from './helpers/fakes.js';

const T0 = Date.UTC(2026, 9, 14); // midnight: a bucket boundary for every size
const S0 = T0 / 1000;
const BTC = { id: 'BTC-USD', binance: 'BTCUSDT' };
const LINE_1S = { mode: 'line', interval: '1s', source: 'coinbase' };
const flat = (time, price) => ({ time, open: price, high: price, low: price, close: price });
const trade = (offsetMs, price) => ({ kind: 'trade', id: 'BTC-USD', price, time: T0 + offsetMs });
// Lets resolved or rejected history promises run their handlers.
const settle = () => new Promise((resolve) => setImmediate(resolve));

function fakeView() {
  const calls = [];
  const record =
    (name) =>
    (...args) => {
      calls.push([name, ...args]);
    };
  return {
    calls,
    named: (name) => calls.filter((call) => call[0] === name),
    setMode: record('setMode'),
    setBars: record('setBars'),
    updateLast: record('updateLast'),
    setTrend: record('setTrend'),
    setDim: record('setDim'),
    destroy: record('destroy'),
  };
}

function setup({ coin = BTC, prefs = LINE_1S, withBinance = true, feedState = 'live' } = {}) {
  const clock = createFakeClock();
  const view = fakeView();
  const loads = [];
  const labels = [];
  const binance = [];
  const frames = new Map();
  let nextFrame = 1;
  const controller = createChartController({
    coin,
    prefs,
    view,
    feedState,
    loadHistory: (request) =>
      new Promise((resolve, reject) => {
        loads.push({ ...request, resolve, reject });
      }),
    openBinance: withBinance
      ? (options) => {
          const feed = {
            ...options,
            stopped: false,
            stop() {
              feed.stopped = true;
            },
          };
          binance.push(feed);
          return feed;
        }
      : null,
    onLabel: (label) => labels.push(label),
    requestFrame: (fn) => {
      const id = nextFrame;
      nextFrame += 1;
      frames.set(id, fn);
      return id;
    },
    cancelFrame: (id) => frames.delete(id),
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    now: () => T0 + clock.now(),
    random: () => 0.5, // no jitter: retries come after exactly 1, 2, 4 s
    logger: { info() {} },
  });
  const runFrames = () => {
    const due = [...frames.values()];
    frames.clear();
    for (const fn of due) fn();
  };
  return { controller, clock, view, loads, labels, binance, frames, runFrames, lastLabel: () => labels.at(-1) };
}

// Resolves the first load with `bars` and draws the result.
async function loaded(context, bars) {
  context.loads[0].resolve(bars);
  await settle();
  context.runFrames();
}

test('opening the chart loads history for the saved size and says so', () => {
  const { loads, view, lastLabel } = setup();
  assert.equal(loads.length, 1);
  assert.equal(loads[0].source, 'coinbase');
  assert.equal(loads[0].interval.id, '1s');
  assert.equal(loads[0].coin, BTC);
  assert.deepEqual(view.named('setMode'), [['setMode', 'line']]);
  assert.deepEqual(lastLabel(), { text: 'BTC-USD · Coinbase', note: 'Loading history' });
});

test('history becomes the series and trades that arrived meanwhile fold on top', async () => {
  const { controller, loads, view, runFrames, lastLabel } = setup();
  controller.pushTrade(trade(200, 105)); // arrives while the history loads
  loads[0].resolve([flat(S0 - 2, 100), flat(S0 - 1, 101)]);
  await settle();
  runFrames();
  assert.deepEqual(view.named('setBars').at(-1)[1], [flat(S0 - 2, 100), flat(S0 - 1, 101), flat(S0, 105)]);
  assert.deepEqual(lastLabel(), { text: 'BTC-USD · Coinbase', note: '' });
});

test('many trades in one frame draw once, with only the newest bar', async () => {
  const context = setup();
  await loaded(context, [flat(S0, 100)]);
  const before = context.view.calls.length;
  for (const price of [101, 103, 99, 102]) context.controller.pushTrade(trade(100 + price, price));
  context.runFrames();
  assert.deepEqual(context.view.calls.slice(before), [
    ['updateLast', { time: S0, open: 100, high: 103, low: 99, close: 102 }],
  ]);
});

test('a new bar redraws the whole series', async () => {
  const context = setup();
  await loaded(context, [flat(S0, 100)]);
  context.controller.pushTrade(trade(1500, 104));
  context.runFrames();
  assert.deepEqual(context.view.named('setBars').at(-1)[1], [flat(S0, 100), flat(S0 + 1, 104)]);
});

test('a failed load says so, keeps drawing live bars and retries after 1 s', async () => {
  const { controller, clock, loads, view, runFrames, lastLabel } = setup();
  loads[0].reject(new Error('HTTP 503'));
  await settle();
  assert.deepEqual(lastLabel(), { text: 'BTC-USD · Coinbase', note: 'History unavailable, retrying' });
  controller.pushTrade(trade(100, 100));
  runFrames();
  assert.deepEqual(view.named('setBars').at(-1)[1], [flat(S0, 100)]);
  clock.advance(999);
  assert.equal(loads.length, 1);
  clock.advance(1);
  assert.equal(loads.length, 2);
  assert.equal(lastLabel().note, 'Loading history');
});

test('a load that takes longer than 10 s is aborted and retried', async () => {
  const { clock, loads, lastLabel } = setup();
  assert.equal(HISTORY_TIMEOUT_MS, 10000);
  clock.advance(9999);
  assert.equal(loads[0].signal.aborted, false);
  clock.advance(1);
  assert.equal(loads[0].signal.aborted, true);
  loads[0].reject(loads[0].signal.reason); // what a real fetch does when its signal aborts
  await settle();
  assert.equal(lastLabel().note, 'History unavailable, retrying');
  clock.advance(1000);
  assert.equal(loads.length, 2);
});

test('the chart dims while the feed is down and refills from history when it returns', async () => {
  const context = setup();
  await loaded(context, [flat(S0, 100)]);
  context.controller.setFeedStatus('reconnecting');
  assert.deepEqual(context.view.named('setDim').at(-1), ['setDim', true]);
  assert.equal(context.loads.length, 1);
  context.controller.setFeedStatus('live');
  assert.deepEqual(context.view.named('setDim').at(-1), ['setDim', false]);
  assert.equal(context.loads.length, 2);
  assert.equal(context.loads[1].interval.id, '1s');
});

test('the first connection does not load history twice', () => {
  const { controller, loads } = setup({ feedState: 'connecting' });
  controller.setFeedStatus('live');
  assert.equal(loads.length, 1);
});

test('quiet seconds still add flat bars once a second', async () => {
  const context = setup();
  await loaded(context, [flat(S0, 100)]);
  assert.equal(ADVANCE_EVERY_MS, 1000);
  context.clock.advance(3000);
  context.runFrames();
  assert.deepEqual(context.view.named('setBars').at(-1)[1], [flat(S0, 100), flat(S0 + 1, 100)]);
});

test('flat bars follow exchange time even when the local clock is off', async () => {
  const context = setup();
  await loaded(context, []);
  context.controller.pushTrade(trade(5000, 100)); // the exchange runs 5 s ahead of this clock
  context.clock.advance(3000);
  context.runFrames();
  // Local time is T0 + 3 s, but the exchange is at T0 + 8 s, so second 6 has ended.
  assert.deepEqual(
    context.view.named('setBars').at(-1)[1].map((bar) => bar.time),
    [S0 + 5, S0 + 6],
  );
});

test('changing the size cancels the load in flight and starts a new series', async () => {
  const { controller, loads, view, runFrames } = setup();
  controller.setInterval('1m');
  controller.setInterval('1m'); // the same size again does nothing
  assert.equal(loads[0].signal.aborted, true);
  assert.equal(loads.length, 2);
  assert.equal(loads[1].interval.id, '1m');
  loads[0].resolve([flat(S0 - 1, 1)]); // too late: ignored
  loads[1].resolve([flat(S0 - 60, 50)]);
  await settle();
  runFrames();
  assert.deepEqual(view.named('setBars').at(-1)[1], [flat(S0 - 60, 50)]);
});

test('Line and Candles switch without reloading', async () => {
  const context = setup();
  await loaded(context, [flat(S0, 100)]);
  context.controller.setMode('candles');
  context.runFrames();
  assert.deepEqual(context.view.named('setMode').at(-1), ['setMode', 'candles']);
  assert.deepEqual(context.view.calls.at(-1), ['setBars', [flat(S0, 100)]]);
  assert.equal(context.loads.length, 1);
});

test('the Binance socket is open exactly while Binance is shown', async () => {
  const { controller, loads, binance, view, runFrames, lastLabel } = setup();
  controller.setSource('binance');
  assert.equal(binance.length, 1);
  assert.equal(binance[0].symbol, 'BTCUSDT');
  assert.equal(loads[1].source, 'binance');
  assert.deepEqual(lastLabel(), { text: 'BTCUSDT · Binance', note: 'Loading history' });
  loads[1].resolve([flat(S0, 83700)]);
  await settle();
  controller.pushTrade(trade(300, 1)); // a Coinbase trade: not this chart's source now
  binance[0].onTrade({ kind: 'trade', symbol: 'BTCUSDT', price: 83710, time: T0 + 400 });
  runFrames();
  assert.equal(view.named('setBars').at(-1)[1].at(-1).close, 83710);
  controller.setSource('coinbase');
  assert.equal(binance[0].stopped, true);
  assert.equal(loads[2].source, 'coinbase');
  assert.deepEqual(lastLabel(), { text: 'BTC-USD · Coinbase', note: 'Loading history' });
});

test('a Binance drop dims the chart, says reconnecting, and refills on return', () => {
  const { controller, loads, binance, view, lastLabel } = setup({
    prefs: { mode: 'line', interval: '5m', source: 'binance' },
  });
  assert.equal(binance.length, 1);
  assert.equal(loads[0].source, 'binance');
  binance[0].onStatus('live');
  binance[0].onStatus('reconnecting');
  assert.equal(lastLabel().text, 'BTCUSDT · Binance · reconnecting');
  assert.deepEqual(view.named('setDim').at(-1), ['setDim', true]);
  binance[0].onStatus('live');
  assert.equal(lastLabel().text, 'BTCUSDT · Binance');
  assert.deepEqual(view.named('setDim').at(-1), ['setDim', false]);
  assert.equal(loads.length, 2);
  controller.setFeedStatus('reconnecting'); // a Coinbase drop does not touch a Binance chart
  assert.deepEqual(view.named('setDim').at(-1), ['setDim', false]);
});

test('without a Binance symbol or a Binance opener the chart stays on Coinbase', () => {
  const doge = setup({ coin: { id: 'DOGE-USD' }, prefs: { mode: 'line', interval: '1s', source: 'binance' } });
  assert.equal(doge.loads[0].source, 'coinbase');
  assert.equal(doge.binance.length, 0);
  assert.equal(doge.lastLabel().text, 'DOGE-USD · Coinbase');
  const noOpener = setup({ withBinance: false, prefs: { mode: 'line', interval: '1s', source: 'binance' } });
  assert.equal(noOpener.loads[0].source, 'coinbase');
  noOpener.controller.setSource('binance');
  assert.equal(noOpener.loads.length, 1);
});

test('late trades are dropped and counted', async () => {
  const context = setup();
  await loaded(context, [flat(S0, 100)]);
  context.controller.pushTrade(trade(-5000, 1));
  assert.equal(context.controller.snapshot().lateTrades, 1);
  assert.equal(context.controller.snapshot().last.close, 100);
});

test('the series never holds more than the bars shown plus 200', async () => {
  const context = setup();
  await loaded(
    context,
    Array.from({ length: 1000 }, (_, index) => flat(S0 - 1000 + index, 100)),
  );
  assert.equal(context.controller.snapshot().barCount, 800);
  assert.equal(context.view.named('setBars').at(-1)[1].length, 600);
});

test('destroy stops the socket, the timers, the frame and the load', () => {
  const { controller, clock, loads, binance, view, frames } = setup({
    prefs: { mode: 'line', interval: '1s', source: 'binance' },
  });
  controller.destroy();
  assert.equal(binance[0].stopped, true);
  assert.equal(loads[0].signal.aborted, true);
  assert.equal(clock.pending(), 0);
  assert.equal(frames.size, 0);
  assert.deepEqual(view.calls.at(-1), ['destroy']);
  controller.pushTrade(trade(0, 1));
  controller.setInterval('1m');
  binance[0].onTrade({ kind: 'trade', symbol: 'BTCUSDT', price: 1, time: T0 });
  assert.equal(loads.length, 1);
  assert.equal(frames.size, 0);
});

test('the line color follows the 24h direction, sent once per change', () => {
  const { controller, view } = setup();
  controller.setTrend('up');
  controller.setTrend('up');
  controller.setTrend('down');
  assert.deepEqual(view.named('setTrend'), [
    ['setTrend', 'up'],
    ['setTrend', 'down'],
  ]);
});

test('redraw sends the whole series on the next frame', async () => {
  const context = setup();
  await loaded(context, [flat(S0, 100)]);
  const before = context.view.named('setBars').length;
  context.controller.redraw();
  context.runFrames();
  assert.equal(context.view.named('setBars').length, before + 1);
});

test('snapshot reports what the debug handle shows', () => {
  const { controller } = setup();
  assert.deepEqual(controller.snapshot(), {
    mode: 'line',
    interval: '1s',
    source: 'coinbase',
    label: 'BTC-USD · Coinbase',
    note: 'Loading history',
    loading: true,
    barCount: 0,
    last: null,
    lateTrades: 0,
    binanceOpen: false,
    zoom: 0,
    shown: 600,
  });
});

// Zoom: the newest part of the shown bars, from the bars the series already holds.
const history = (count, intervalSec = 1) =>
  Array.from({ length: count }, (_, index) => flat(S0 - (count - index) * intervalSec, 100 + index));
const lastDrawn = (context) => context.view.named('setBars').at(-1)[1];

test('the chart starts at the saved zoom and draws only the newest bars it covers', async () => {
  const context = setup({ prefs: { ...LINE_1S, zoom: 3 } });
  const bars = history(700);
  await loaded(context, bars);
  assert.equal(lastDrawn(context).length, 120); // 600 × 0.2
  assert.deepEqual(lastDrawn(context), bars.slice(-120));
  assert.equal(context.controller.snapshot().zoom, 3);
  assert.equal(context.controller.snapshot().shown, 120);
});

test('without a saved zoom, or with a bad one, every shown bar is drawn', async () => {
  for (const prefs of [LINE_1S, { ...LINE_1S, zoom: 'in' }, { ...LINE_1S, zoom: 7 }]) {
    const context = setup({ prefs });
    await loaded(context, history(700));
    assert.equal(lastDrawn(context).length, 600);
    assert.equal(context.controller.snapshot().zoom, 0);
  }
});

test('setZoom redraws once with fewer bars and never loads history', async () => {
  const context = setup();
  const bars = history(700);
  await loaded(context, bars);
  const before = context.view.calls.length;
  context.controller.setZoom(4);
  context.runFrames();
  assert.deepEqual(context.view.calls.slice(before), [['setBars', bars.slice(-60)]]);
  assert.equal(context.loads.length, 1);
  // The series keeps every bar it held; only the drawing is cut.
  const { barCount, zoom, shown } = context.controller.snapshot();
  assert.deepEqual({ barCount, zoom, shown }, { barCount: 700, zoom: 4, shown: 60 });
});

test('setZoom to the level already shown, or after destroy, does nothing', async () => {
  const context = setup({ prefs: { ...LINE_1S, zoom: 2 } });
  await loaded(context, history(10));
  const before = context.view.calls.length;
  context.controller.setZoom(2);
  assert.equal(context.frames.size, 0);
  context.runFrames();
  assert.equal(context.view.calls.length, before);
  context.controller.destroy();
  const afterDestroy = context.view.calls.length;
  context.controller.setZoom(4);
  context.runFrames();
  assert.equal(context.frames.size, 0);
  assert.equal(context.view.calls.length, afterDestroy);
  assert.equal(context.loads.length, 1);
});

test('the zoom level stays through a size change and a source change', async () => {
  const context = setup({ prefs: { ...LINE_1S, zoom: 1 } });
  context.controller.setInterval('1m');
  context.loads[1].resolve(history(400, 60));
  await settle();
  context.runFrames();
  assert.equal(lastDrawn(context).length, 180); // 300 × 0.6
  assert.equal(context.controller.snapshot().shown, 180);
  context.controller.setSource('binance');
  context.loads[2].resolve(history(400, 60));
  await settle();
  context.runFrames();
  assert.equal(lastDrawn(context).length, 180);
  assert.equal(context.controller.snapshot().zoom, 1);
});

test('zooming out again draws the older bars the series kept', async () => {
  const context = setup({ prefs: { ...LINE_1S, zoom: 4 } });
  const bars = history(700);
  await loaded(context, bars);
  context.controller.setZoom(0);
  context.runFrames();
  assert.deepEqual(lastDrawn(context), bars.slice(-600));
});

test('live trades still fold when this clock runs ahead of the exchange', async () => {
  const context = setup();
  // This clock is 3 s ahead. History lands first and its catch-up reaches second S0 - 2 while the
  // exchange is still in second S0 - 3, so the first live trade is late.
  await loaded(context, [flat(S0 - 4, 100)]);
  context.clock.advance(500);
  for (const [exchangeMs, price] of [[-2500, 101], [-1500, 102], [-500, 103], [500, 104], [1500, 105]]) {
    context.controller.pushTrade(trade(exchangeMs, price)); // 3 s behind this clock
    context.clock.advance(1000);
  }
  context.runFrames();
  assert.equal(context.controller.snapshot().lateTrades, 1);
  assert.deepEqual(context.view.named('setBars').at(-1)[1], [
    flat(S0 - 4, 100),
    flat(S0 - 3, 100),
    { time: S0 - 2, open: 100, high: 102, low: 100, close: 102 },
    flat(S0 - 1, 103),
    flat(S0, 104),
    flat(S0 + 1, 105),
  ]);
});
