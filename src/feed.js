// Connection lifecycle for the price feed: connect, subscribe, watchdog, reconnect.
// Knows nothing about the DOM. The WebSocket constructor, timers and randomness are injected so
// tests drive it with a fake socket and fake time.
import { backoffDelay } from './backoff.js';
import { COINBASE_URL, parseMessage, subscribeMessage } from './coinbase.js';

export const STALE_AFTER_MS = 5000;

// States passed to onStatus: 'connecting' (first attempt, nothing received yet), 'live',
// 'reconnecting' (silent for 5 s, or the socket closed) and 'stopped' (after stop()).
export function createFeed({
  ids,
  onTick,
  onTrade = () => {},
  onStatus,
  url = COINBASE_URL,
  WebSocketImpl = globalThis.WebSocket,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  random = Math.random,
  logger = console,
}) {
  const wanted = new Set(ids);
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
      fail(`no message for ${STALE_AFTER_MS} ms`);
    }, STALE_AFTER_MS);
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
    if (state !== 'reconnecting') logger.info(`[crypto-wall] feed reconnecting: ${reason}`);
    setState('reconnecting');
    if (retryTimer !== null) return;
    const delay = backoffDelay(attempt, random);
    attempt += 1;
    retryTimer = setTimer(() => {
      retryTimer = null;
      connect();
    }, delay);
  }

  function handleMessage(raw) {
    const message = parseMessage(raw);
    if (message !== null && message.kind === 'error') {
      logger.error(`[crypto-wall] feed error: ${message.message}`);
      fail('the feed sent an error');
      return;
    }
    // Anything else proves the connection is alive, including messages this page does not use.
    // The watchdog is re-armed before the consumer runs, so a consumer bug cannot fake a stale feed.
    armWatchdog();
    attempt = 0;
    setState('live');
    if (message !== null && message.kind === 'tick' && wanted.has(message.id)) onTick(message);
    if (message !== null && message.kind === 'trade' && wanted.has(message.id)) onTrade(message);
  }

  function connect() {
    armWatchdog(); // also covers a connection attempt that never opens
    let next;
    try {
      next = new WebSocketImpl(url);
    } catch (error) {
      logger.error('[crypto-wall] could not open the feed socket:', error);
      fail('the socket could not be created');
      return;
    }
    socket = next;
    next.onopen = () => {
      if (socket === next) next.send(subscribeMessage(ids));
    };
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
    // Skips the wait when a retry is pending. Does nothing while connected or mid-connect.
    retryNow() {
      if (!running || retryTimer === null) return;
      clearTimer(retryTimer);
      retryTimer = null;
      connect();
    },
  };
}
