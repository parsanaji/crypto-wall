// The Binance trade socket behind the solo chart's Binance view: connect, watchdog, reconnect, stop.
// The same lifecycle as feed.js (which stays Coinbase-only); binance.js knows the message format.
// Knows nothing about the DOM. The WebSocket constructor, timers and randomness are injected so
// tests drive it with a fake socket and fake time.
import { backoffDelay } from './backoff.js';
import { parseStreamMessage, streamUrl } from './binance.js';

export const BINANCE_STALE_AFTER_MS = 5000;

// States passed to onStatus: 'connecting' (first attempt, nothing received yet), 'live',
// 'reconnecting' (silent for 5 s, or the socket closed) and 'stopped' (after stop()).
export function createBinanceFeed({
  symbol,
  onTrade,
  onStatus,
  WebSocketImpl = globalThis.WebSocket,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  random = Math.random,
  logger = console,
}) {
  let running = false;
  let state = null;
  let socket = null;
  let attempt = 0; // failed connections in a row
  let watchdog = null;
  let retryTimer = null;

  function setState(next) {
    if (state === next) return;
    state = next;
    onStatus(next);
  }

  function disarmWatchdog() {
    if (watchdog !== null) clearTimer(watchdog);
    watchdog = null;
  }

  function armWatchdog() {
    disarmWatchdog();
    watchdog = setTimer(() => {
      watchdog = null;
      fail(`no message for ${BINANCE_STALE_AFTER_MS} ms`);
    }, BINANCE_STALE_AFTER_MS);
  }

  function dropSocket() {
    if (socket === null) return;
    const old = socket;
    socket = null;
    old.onopen = null;
    old.onmessage = null;
    old.onclose = null;
    old.onerror = null;
    try {
      old.close();
    } catch {
      // Closing a socket that never opened can throw. It is gone either way.
    }
  }

  function fail(reason) {
    dropSocket();
    disarmWatchdog();
    if (state !== 'reconnecting') logger.info(`[crypto-wall] Binance ${symbol} reconnecting: ${reason}`);
    setState('reconnecting');
    if (retryTimer !== null) return;
    const delay = backoffDelay(attempt, random);
    attempt += 1;
    retryTimer = setTimer(() => {
      retryTimer = null;
      connect();
    }, delay);
  }

  // Every message proves the connection is alive; trades for this symbol go to the chart.
  function handleMessage(raw) {
    armWatchdog();
    attempt = 0;
    setState('live');
    const message = parseStreamMessage(raw);
    if (message !== null && message.symbol === symbol) onTrade(message);
  }

  function connect() {
    armWatchdog(); // also covers a connection attempt that never opens
    let next;
    try {
      next = new WebSocketImpl(streamUrl(symbol));
    } catch (error) {
      logger.error('[crypto-wall] could not open the Binance socket:', error);
      fail('the socket could not be created');
      return;
    }
    socket = next;
    next.onmessage = (event) => {
      if (socket === next) handleMessage(event.data);
    };
    // A failing socket fires error and then close, so close is the one place that reconnects.
    next.onclose = () => {
      if (socket === next) fail('the socket closed');
    };
  }

  return {
    start() {
      if (running) return;
      running = true;
      attempt = 0;
      setState('connecting');
      connect();
    },
    stop() {
      if (!running) return;
      running = false;
      disarmWatchdog();
      if (retryTimer !== null) clearTimer(retryTimer);
      retryTimer = null;
      dropSocket();
      setState('stopped');
    },
  };
}
