// One chart. It owns the shown series: loads history, folds live trades, redraws at most once per
// animation frame (only the newest bars its zoom level covers), refills after a reconnect, dims
// while its source is down, keeps the Binance socket open only while Binance is shown, and computes
// the averages overlay when it is on, and tells a renderer that asks (setLoading) while history
// loads. A renderer that can leave empty plot after the newest bar (setRightOffset, the solo chart)
// gets the newest bar at the place newestBar asks for: fewer bars, and the space after them asked
// for before each full redraw (zoom.js newestBarLayout). No DOM and no network of its own: the
// renderer, the history loader, the Binance opener, frames, timers and the clock are injected.
import { averageLines, newestAverages } from './averages.js';
import { backoffDelay } from './backoff.js';
import { createSeries } from './bars.js';
import { INTERVALS, intervalById } from './intervals.js';
import { newestBarLayout, normalizeNewestBar, normalizeZoom, shownBars } from './zoom.js';

export const HISTORY_TIMEOUT_MS = 10000;
export const ADVANCE_EVERY_MS = 1000;
export const EXTRA_BARS = 200; // each series keeps this many bars beyond those shown
export const BUFFER_LIMIT = 5000; // live trades held while a history request runs

const NOTES = { none: '', loading: 'Loading history', failed: 'History unavailable, retrying' };
const isDown = (state) => state === 'reconnecting' || state === 'stopped';

export function createChartController({
  coin,
  prefs,
  view,
  loadHistory,
  openBinance = null,
  feedState = 'live',
  newestBar: wantedNewestBar = 'right',
  onLabel = () => {},
  requestFrame = (fn) => requestAnimationFrame(fn),
  cancelFrame = (id) => cancelAnimationFrame(id),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  now = () => Date.now(),
  random = Math.random,
  logger = console,
}) {
  const canUseBinance = typeof coin.binance === 'string' && openBinance !== null;
  const pickSource = (wanted) => (wanted === 'binance' && canUseBinance ? 'binance' : 'coinbase');

  let mode = prefs.mode;
  let interval = intervalById(prefs.interval) ?? INTERVALS[0];
  let source = pickSource(prefs.source);
  // The row lines pass prefs with no zoom: that is level 0, every shown bar.
  let zoom = normalizeZoom(prefs.zoom);
  let coinbaseState = feedState;
  let binance = null; // { feed } while the Binance socket is open; its identity screens late events
  let binanceState = null;
  let series = null;
  let buffer = null; // live trades since the history request started; null when none is in flight
  let request = null; // { abort, timer } for the history request in flight
  let retryTimer = null;
  let attempt = 0; // failed history requests in a row
  let note = 'none';
  let frame = null;
  let needsFull = false;
  let needsLast = false;
  let advanceTimer = null;
  let offset = 0; // exchange time minus local time, from the newest usable trade (late ones too)
  let lateTrades = 0;
  let trend = null;
  let destroyed = false;
  // The averages overlay is optional in a renderer: the row lines' sparkline view has no such calls,
  // and the controller then never turns it on.
  const canDrawAverages = typeof view.setAverageLines === 'function' && typeof view.updateAverageLines === 'function';
  // A renderer may want to know while history loads (the solo and compare charts hold a half-drawn
  // chart back until it is there, then fade it in); the row lines' sparkline view does not ask.
  const tellsLoading = typeof view.setLoading === 'function';
  // Only a renderer that can leave space after the newest bar places it anywhere but the right
  // edge; the row lines' and the compare chart's renderers cannot, and draw exactly as before.
  const placesNewest = typeof view.setRightOffset === 'function';
  const pickNewestBar = (wanted) => (placesNewest ? normalizeNewestBar(wanted) : 'right');
  let newestBar = pickNewestBar(wantedNewestBar);
  let averages = false;
  let averagesBefore = null; // the averages at the bar before the newest, for the cheap update

  function label() {
    if (source === 'coinbase') return `${coin.id} · Coinbase`;
    return `${coin.binance} · Binance${isDown(binanceState) ? ' · reconnecting' : ''}`;
  }

  function publishLabel() {
    onLabel({ text: label(), note: NOTES[note] });
  }

  function setNote(next) {
    if (note === next) return;
    note = next;
    if (tellsLoading) view.setLoading(note === 'loading');
    publishLabel();
  }

  function syncDim() {
    view.setDim(isDown(source === 'coinbase' ? coinbaseState : binanceState));
  }

  // Over every bar the series holds, so the extra bars warm the averages up; drawn for the bars in
  // view only. Always after the bars they belong to.
  function drawAverages(bars) {
    const { fast, slow, before } = averageLines(bars, shownBars(interval, zoom, newestBar));
    averagesBefore = before;
    view.setAverageLines({ fast, slow });
  }

  function draw() {
    frame = null;
    if (needsFull) {
      // Zoom (and a newest bar left of the right edge) draws only the newest part; the series still
      // holds every shown bar and more. The space after the newest bar goes first, so the renderer
      // fits the new bars to it at once.
      const bars = series.bars();
      const layout = newestBarLayout(interval, zoom, newestBar, bars.length);
      if (placesNewest) view.setRightOffset(layout.rightOffset);
      view.setBars(layout.bars === 0 ? [] : bars.slice(-layout.bars));
      if (averages) drawAverages(bars);
    } else if (needsLast) {
      const last = series.last();
      if (last !== null) view.updateLast(last);
      if (last !== null && averages) {
        const newest = newestAverages(averagesBefore, last);
        if (newest === null) drawAverages(series.bars());
        else view.updateAverageLines(newest);
      }
    }
    needsFull = false;
    needsLast = false;
  }

  function schedule() {
    if (frame === null && !destroyed) frame = requestFrame(draw);
  }

  function redrawAll() {
    needsFull = true;
    schedule();
  }

  function fold(trade) {
    if (buffer !== null) {
      buffer.push(trade);
      if (buffer.length > BUFFER_LIMIT) buffer.shift();
    }
    const result = series.fold(trade);
    if (result === 'late') lateTrades += 1;
    if (result !== 'ignored') offset = trade.time - now();
    if (result === 'added') redrawAll();
    if (result === 'updated') {
      needsLast = true;
      schedule();
    }
  }

  function stopRequest() {
    if (request === null) return;
    clearTimer(request.timer);
    request.abort.abort(new Error('history request replaced'));
    request = null;
  }

  // Ends the request in flight and hands back the trades that arrived while it ran.
  function finishRequest() {
    clearTimer(request.timer);
    request = null;
    const replay = buffer;
    buffer = null;
    return replay;
  }

  function historyLoaded(bars) {
    const replay = finishRequest();
    attempt = 0;
    series.replaceWith(bars);
    // A buffered trade the history already counted only repeats a high, low or close: harmless.
    for (const trade of replay) series.fold(trade);
    series.advanceTo(now() + offset);
    setNote('none');
    redrawAll();
  }

  function historyFailed(error) {
    finishRequest();
    logger.info(`[crypto-wall] chart history failed: ${error instanceof Error ? error.message : String(error)}`);
    setNote('failed');
    const delay = backoffDelay(attempt, random);
    attempt += 1;
    retryTimer = setTimer(() => {
      retryTimer = null;
      requestHistory();
    }, delay);
  }

  function requestHistory() {
    stopRequest();
    if (retryTimer !== null) clearTimer(retryTimer);
    retryTimer = null;
    const abort = new AbortController();
    const current = {
      abort,
      timer: setTimer(
        () => abort.abort(new Error(`history timed out after ${HISTORY_TIMEOUT_MS} ms`)),
        HISTORY_TIMEOUT_MS,
      ),
    };
    request = current;
    buffer = [];
    setNote('loading');
    let pending;
    try {
      pending = Promise.resolve(loadHistory({ source, coin, interval, signal: abort.signal }));
    } catch (error) {
      pending = Promise.reject(error);
    }
    // A request that was replaced or cancelled meanwhile is no longer `request`: its answer is dropped.
    pending.then(
      (bars) => {
        if (request === current) historyLoaded(bars);
      },
      (error) => {
        if (request === current) historyFailed(error);
      },
    );
  }

  function startSeries() {
    series = createSeries({ intervalSec: interval.seconds, cap: interval.shown + EXTRA_BARS });
    attempt = 0;
    redrawAll();
    requestHistory();
  }

  function scheduleAdvance() {
    advanceTimer = setTimer(() => {
      if (series.advanceTo(now() + offset) > 0) redrawAll();
      scheduleAdvance();
    }, ADVANCE_EVERY_MS);
  }

  function binanceStatus(state) {
    const wasDown = isDown(binanceState);
    binanceState = state;
    publishLabel();
    syncDim();
    if (wasDown && state === 'live') requestHistory();
  }

  function openBinanceFeed() {
    const handle = { feed: null };
    binance = handle;
    binanceState = 'connecting';
    handle.feed = openBinance({
      symbol: coin.binance,
      onTrade: (trade) => {
        if (binance === handle) fold(trade);
      },
      onStatus: (state) => {
        if (binance === handle) binanceStatus(state);
      },
    });
  }

  function closeBinanceFeed() {
    if (binance === null) return;
    const handle = binance;
    binance = null;
    binanceState = null;
    handle.feed?.stop();
  }

  view.setMode(mode);
  if (source === 'binance') openBinanceFeed();
  publishLabel();
  syncDim();
  startSeries();
  scheduleAdvance();

  return {
    // A Coinbase trade for this coin. Ignored while the chart shows Binance.
    pushTrade(trade) {
      if (!destroyed && source === 'coinbase') fold(trade);
    },

    // The Coinbase feed's state. Back to live after a drop: refill the gap from history.
    setFeedStatus(state) {
      const wasDown = isDown(coinbaseState);
      coinbaseState = state;
      if (destroyed || source !== 'coinbase') return;
      syncDim();
      if (wasDown && state === 'live') requestHistory();
    },

    setMode(next) {
      if (destroyed || next === mode) return;
      mode = next;
      view.setMode(mode);
      redrawAll();
    },

    setInterval(id) {
      const next = intervalById(id);
      if (destroyed || next === null || next === interval) return;
      interval = next;
      startSeries();
    },

    setSource(wanted) {
      const next = pickSource(wanted);
      if (destroyed || next === source) return;
      source = next;
      if (source === 'binance') openBinanceFeed();
      else closeBinanceFeed();
      publishLabel();
      syncDim();
      startSeries();
    },

    // A zoom level from zoom.js. It only redraws: the series already holds the bars to show.
    setZoom(level) {
      const next = normalizeZoom(level);
      if (destroyed || next === zoom) return;
      zoom = next;
      redrawAll();
    },

    // Where the newest bar sits: 'right', 'two-thirds' or 'middle' (zoom.js; a bad value is the
    // right edge). It only redraws, with the bars the series already holds. A renderer that cannot
    // leave space keeps the right edge.
    setNewestBar(value) {
      const next = pickNewestBar(value);
      if (destroyed || next === newestBar) return;
      newestBar = next;
      redrawAll();
    },

    // The averages overlay (EMA 9 and 21) on or off. On: drawn with the next full redraw. Off: taken
    // away at once. A renderer without the averages calls keeps it off.
    setAverages(on) {
      const next = Boolean(on) && canDrawAverages;
      if (destroyed || next === averages) return;
      averages = next;
      if (averages) {
        redrawAll();
        return;
      }
      averagesBefore = null;
      view.setAverageLines(null);
    },

    setTrend(direction) {
      if (destroyed || direction === trend) return;
      trend = direction;
      view.setTrend(direction);
    },

    // One full redraw on the next frame, e.g. when the tab becomes visible again.
    redraw() {
      if (!destroyed) redrawAll();
    },

    snapshot() {
      return {
        mode,
        interval: interval.id,
        source,
        label: label(),
        note: NOTES[note],
        loading: request !== null,
        barCount: series.size(),
        last: series.last(),
        lateTrades,
        binanceOpen: binance !== null,
        zoom,
        shown: shownBars(interval, zoom, newestBar),
        newestBar,
      };
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopRequest();
      buffer = null;
      if (retryTimer !== null) clearTimer(retryTimer);
      if (advanceTimer !== null) clearTimer(advanceTimer);
      if (frame !== null) cancelFrame(frame);
      retryTimer = null;
      advanceTimer = null;
      frame = null;
      closeBinanceFeed();
      view.destroy();
    },
  };
}
