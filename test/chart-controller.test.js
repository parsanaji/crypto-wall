import { test } from 'node:test';
import assert from 'node:assert/strict';
import { averageLines, newestAverages } from '../src/averages.js';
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

function fakeView({ averages = false, loading = false, rightOffset = false } = {}) {
  const calls = [];
  const record =
    (name) =>
    (...args) => {
      calls.push([name, ...args]);
    };
  const view = {
    calls,
    named: (name) => calls.filter((call) => call[0] === name),
    setMode: record('setMode'),
    setBars: record('setBars'),
    updateLast: record('updateLast'),
    setTrend: record('setTrend'),
    setDim: record('setDim'),
    destroy: record('destroy'),
  };
  // The solo chart's view also draws the averages; the row lines' sparkline view does not.
  if (averages) {
    view.setAverageLines = record('setAverageLines');
    view.updateAverageLines = record('updateAverageLines');
  }
  // The solo and compare charts hear when history is loading, to keep a half-drawn chart hidden.
  if (loading) view.setLoading = record('setLoading');
  // The solo chart can leave empty plot after the newest bar (option newestBar).
  if (rightOffset) view.setRightOffset = record('setRightOffset');
  return view;
}

function setup({
  coin = BTC,
  prefs = LINE_1S,
  withBinance = true,
  feedState = 'live',
  withAverages = false,
  withLoading = false,
  withRightOffset = false,
  newestBar,
} = {}) {
  const clock = createFakeClock();
  const view = fakeView({ averages: withAverages, loading: withLoading, rightOffset: withRightOffset });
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
    newestBar,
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
    newestBar: 'right',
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

// Averages: computed over every bar the series holds, drawn for the bars in view.
const lines = (bars, shown) => {
  const { fast, slow } = averageLines(bars, shown);
  return { fast, slow };
};
const rising = (count) => Array.from({ length: count }, (_, index) => flat(S0 - count + 1 + index, 100 + index));

test('averages stay off until asked for', async () => {
  const context = setup({ withAverages: true });
  await loaded(context, history(50));
  context.controller.pushTrade(trade(200, 500));
  context.runFrames();
  assert.deepEqual(context.view.named('setAverageLines'), []);
  assert.deepEqual(context.view.named('updateAverageLines'), []);
});

test('a view that cannot draw averages is never asked to', async () => {
  const context = setup(); // like the row lines' sparkline view
  context.controller.setAverages(true);
  await loaded(context, history(50));
  context.controller.pushTrade(trade(200, 500));
  assert.doesNotThrow(() => context.runFrames());
  context.controller.setAverages(false);
  assert.equal(context.view.calls.some(([name]) => name.includes('Average')), false);
});

test('turned on, each full redraw sends both averages for the drawn bars, warmed up on every bar held', async () => {
  const context = setup({ withAverages: true, prefs: { ...LINE_1S, zoom: 3 } });
  const bars = history(700);
  await loaded(context, bars);
  const before = context.view.calls.length;
  context.controller.setAverages(true);
  context.runFrames();
  // The bars first, then the averages for exactly those bars.
  assert.deepEqual(context.view.calls.slice(before), [
    ['setBars', bars.slice(-120)],
    ['setAverageLines', lines(bars, 120)],
  ]);
  const sent = context.view.named('setAverageLines').at(-1)[1];
  assert.equal(sent.fast.length, 120);
  assert.deepEqual(sent.fast.map((point) => point.time), bars.slice(-120).map((bar) => bar.time));
  // Warmed up: not the same as averages started at the first bar drawn.
  assert.notDeepEqual(sent.slow, lines(bars.slice(-120)).slow);
});

test('when only the newest bar changed, only the newest points are sent', async () => {
  const context = setup({ withAverages: true });
  const bars = rising(30);
  await loaded(context, bars);
  context.controller.setAverages(true);
  context.runFrames();
  const before = context.view.calls.length;
  context.controller.pushTrade(trade(200, 150)); // the bar at S0 closes at 150 now
  context.runFrames();
  const changed = { ...bars.at(-1), high: 150, close: 150 };
  const full = averageLines([...bars.slice(0, -1), changed]);
  assert.deepEqual(context.view.calls.slice(before), [
    ['updateLast', changed],
    ['updateAverageLines', { fast: full.fast.at(-1), slow: full.slow.at(-1) }],
  ]);
  assert.deepEqual(context.view.named('updateAverageLines').at(-1)[1], newestAverages(averageLines(bars).before, changed));
});

test('a new bar redraws the averages in full', async () => {
  const context = setup({ withAverages: true });
  const bars = rising(30);
  await loaded(context, bars);
  context.controller.setAverages(true);
  context.runFrames();
  context.controller.pushTrade(trade(1200, 140));
  context.runFrames();
  const drawn = context.view.named('setBars').at(-1)[1];
  assert.equal(drawn.length, 31);
  assert.deepEqual(context.view.named('setAverageLines').at(-1)[1], lines(drawn));
});

test('turning averages off takes them away at once, and later redraws send none', async () => {
  const context = setup({ withAverages: true });
  await loaded(context, rising(30));
  context.controller.setAverages(true);
  context.runFrames();
  context.controller.setAverages(false);
  assert.deepEqual(context.view.calls.at(-1), ['setAverageLines', null]);
  const count = context.view.calls.length;
  context.controller.pushTrade(trade(200, 150));
  context.controller.pushTrade(trade(1200, 150));
  context.runFrames();
  assert.equal(context.view.calls.slice(count).some(([name]) => name.includes('Average')), false);
  context.controller.setAverages(false); // already off: nothing
  assert.equal(context.view.named('setAverageLines').length, 2);
});

test('the averages stay on through a mode swap, a size change and a zoom', async () => {
  const context = setup({ withAverages: true });
  const bars = history(700);
  await loaded(context, bars);
  context.controller.setAverages(true);
  context.controller.setAverages(true); // already on: one redraw
  context.runFrames();
  assert.equal(context.view.named('setAverageLines').length, 1);
  context.controller.setMode('candles');
  context.runFrames();
  assert.deepEqual(context.view.calls.slice(-2).map(([name]) => name), ['setBars', 'setAverageLines']);
  context.controller.setZoom(4);
  context.runFrames();
  assert.deepEqual(context.view.named('setAverageLines').at(-1)[1], lines(bars, 60));
  context.controller.setInterval('1m');
  context.runFrames();
  assert.deepEqual(context.view.named('setAverageLines').at(-1)[1], { fast: [], slow: [] }); // the new series is empty so far
});

test('after destroy, setAverages does nothing', () => {
  const context = setup({ withAverages: true });
  context.controller.destroy();
  context.controller.setAverages(true);
  context.runFrames();
  assert.deepEqual(context.view.named('setAverageLines'), []);
});

// The renderer's optional setLoading: true while history for the shown series is loading, so the
// chart can hold its drawing back until the history is there (chart-view.js fades it in then).
test('a renderer that asks hears when history loads, arrives or fails', async () => {
  const context = setup({ withLoading: true });
  const { controller, loads, view } = context;
  assert.deepEqual(view.named('setLoading'), [['setLoading', true]]);
  await loaded(context, [flat(S0, 100)]);
  assert.deepEqual(view.named('setLoading'), [
    ['setLoading', true],
    ['setLoading', false],
  ]);
  controller.setInterval('1m');
  assert.deepEqual(view.named('setLoading').at(-1), ['setLoading', true]);
  loads[1].reject(new Error('HTTP 503'));
  await settle();
  assert.deepEqual(view.named('setLoading').at(-1), ['setLoading', false]);
});

test('a renderer without setLoading is never asked', async () => {
  const context = setup();
  await loaded(context, [flat(S0, 100)]);
  assert.equal(context.view.calls.some((call) => call[0] === 'setLoading'), false);
});

// The newest bar's place (option newestBar): a renderer with setRightOffset leaves empty plot after
// the newest bar, and the controller draws that many fewer bars, so the bar spacing stays the zoom
// level's. Renderers without it (the row lines, the compare chart) always draw to the right edge.
test('at the middle, half the zoom level\'s bars are drawn, and the space after them is asked for first', async () => {
  const context = setup({ withRightOffset: true, newestBar: 'middle', prefs: { ...LINE_1S, zoom: 3 } });
  const bars = history(700);
  await loaded(context, bars);
  assert.deepEqual(context.view.calls.slice(-2), [
    ['setRightOffset', 60],
    ['setBars', bars.slice(-60)],
  ]);
  const { shown, newestBar, zoom } = context.controller.snapshot();
  assert.deepEqual({ shown, newestBar, zoom }, { shown: 60, newestBar: 'middle', zoom: 3 });
});

test('at the right edge the space asked for is none, and every bar of the zoom level is drawn', async () => {
  const context = setup({ withRightOffset: true });
  const bars = history(700);
  await loaded(context, bars);
  assert.deepEqual(context.view.calls.slice(-2), [
    ['setRightOffset', 0],
    ['setBars', bars.slice(-600)],
  ]);
  assert.equal(context.controller.snapshot().newestBar, 'right');
});

test('setNewestBar redraws once with the new count and never loads history', async () => {
  const context = setup({ withRightOffset: true, prefs: { ...LINE_1S, zoom: 3 } });
  const bars = history(700);
  await loaded(context, bars);
  const before = context.view.calls.length;
  context.controller.setNewestBar('two-thirds');
  context.runFrames();
  assert.deepEqual(context.view.calls.slice(before), [
    ['setRightOffset', 40],
    ['setBars', bars.slice(-80)],
  ]);
  assert.equal(context.loads.length, 1);
  assert.equal(context.controller.snapshot().shown, 80);
  // The same place again asks for nothing; a bad one is the right edge.
  context.controller.setNewestBar('two-thirds');
  assert.equal(context.frames.size, 0);
  context.controller.setNewestBar('sideways');
  context.runFrames();
  assert.deepEqual(context.view.calls.slice(-2), [
    ['setRightOffset', 0],
    ['setBars', bars.slice(-120)],
  ]);
});

test('fewer bars than the place wants: all of them, with the space shrunk in proportion', async () => {
  const context = setup({ withRightOffset: true, newestBar: 'middle' });
  const bars = history(100);
  await loaded(context, bars);
  assert.deepEqual(context.view.calls.slice(-2), [
    ['setRightOffset', 100],
    ['setBars', bars],
  ]);
});

test('the place holds through a mode swap, a zoom step, a size change and a refill', async () => {
  const context = setup({ withRightOffset: true, newestBar: 'middle' });
  await loaded(context, history(700));
  context.controller.setMode('candles');
  context.runFrames();
  assert.deepEqual(context.view.named('setRightOffset').at(-1), ['setRightOffset', 300]);
  assert.equal(lastDrawn(context).length, 300);
  context.controller.setZoom(4);
  context.runFrames();
  assert.deepEqual(context.view.named('setRightOffset').at(-1), ['setRightOffset', 30]);
  assert.equal(lastDrawn(context).length, 30);
  context.controller.setInterval('1m');
  context.loads[1].resolve(history(400, 60));
  await settle();
  context.runFrames();
  assert.deepEqual(context.view.named('setRightOffset').at(-1), ['setRightOffset', 15]);
  assert.equal(lastDrawn(context).length, 15);
  context.controller.setFeedStatus('reconnecting');
  context.controller.setFeedStatus('live');
  context.loads[2].resolve(history(400, 60));
  await settle();
  context.runFrames();
  assert.deepEqual(context.view.calls.slice(-2).map(([name]) => name), ['setRightOffset', 'setBars']);
  assert.equal(lastDrawn(context).length, 15);
});

test('the averages follow the bars drawn at the middle', async () => {
  const context = setup({ withRightOffset: true, withAverages: true, newestBar: 'middle', prefs: { ...LINE_1S, zoom: 3 } });
  const bars = history(700);
  context.controller.setAverages(true);
  await loaded(context, bars);
  assert.deepEqual(context.view.named('setAverageLines').at(-1), ['setAverageLines', lines(bars, 60)]);
  assert.equal(context.view.named('setAverageLines').at(-1)[1].fast.length, 60);
});

test('a renderer that cannot leave space always draws to the right edge', async () => {
  const context = setup({ newestBar: 'middle' }); // like the row lines' and the compare chart's
  const bars = history(700);
  await loaded(context, bars);
  assert.deepEqual(lastDrawn(context), bars.slice(-600));
  const { shown, newestBar } = context.controller.snapshot();
  assert.deepEqual({ shown, newestBar }, { shown: 600, newestBar: 'right' });
  context.controller.setNewestBar('middle');
  assert.equal(context.frames.size, 0);
  assert.equal(context.view.calls.some(([name]) => name === 'setRightOffset'), false);
});

test('after destroy, setNewestBar does nothing', () => {
  const context = setup({ withRightOffset: true });
  context.controller.destroy();
  const count = context.view.calls.length;
  context.controller.setNewestBar('middle');
  context.runFrames();
  assert.equal(context.frames.size, 0);
  assert.equal(context.view.calls.length, count);
});
