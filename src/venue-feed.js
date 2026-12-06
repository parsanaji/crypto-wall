// The big exchanges' trade sockets behind the whale pops (slice 10c): one socket per exchange
// market (venues.js knows each one's address, symbols, messages and heartbeat), with the lifecycle
// feed.js and binance-feed.js use: connect, subscribe each coin once open, a heartbeat ping, a
// watchdog on silence, reconnect with backoff, stop. createVenueSocket is one socket;
// createWhaleVenues is the set of them for the wall's coins, plus the two lookups some streams
// need first (OKX's perpetual contract sizes, the coins Hyperliquid lists; Hyperliquid closes the
// whole socket on a coin it does not list), fetched once a session and tried again with backoff.
// A coin an exchange refuses is dropped quietly (one info line per socket); one exchange down never
// touches the others and shows nothing to the viewer. Knows nothing about the DOM; the WebSocket,
// fetch, timers and randomness are injected so tests drive it with fakes.
import { backoffDelay } from './backoff.js';
import {
  HYPERLIQUID_INFO_URL,
  VENUE_SOCKETS,
  okxSwapUrl,
  parseHyperliquidCoins,
  parseOkxContract,
  parseVenueMessage,
  subscribeMessages,
  venueName,
  venueStreams,
} from './venues.js';

// States: 'idle' (nothing to subscribe yet), 'connecting', 'live', 'reconnecting', 'stopped'.
// onTrade gets each trade the socket reads (a replayed one never); snapshot() says the state, the
// trades seen and the streams subscribed.
export function createVenueSocket({
  spec,
  streams = [],
  onTrade,
  onStatus = () => {},
  WebSocketImpl = globalThis.WebSocket,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  random = Math.random,
  logger = console,
}) {
  const known = new Map(); // name -> stream, what is (to be) subscribed
  for (const stream of Array.isArray(streams) ? streams : []) known.set(stream.name, stream);
  let running = false;
  let state = null;
  let socket = null;
  let open = false;
  let attempt = 0;
  let watchdog = null;
  let pinger = null;
  let retryTimer = null;
  let primed = new Set(); // streams whose replayed first message has passed, this connection
  let seen = 0;
  let refusedOnce = false;
  const label = `${venueName(spec.venue)} (${spec.id})`;

  function setState(next) {
    if (state === next) return;
    state = next;
    onStatus(next);
  }

  function clearTimers() {
    if (watchdog !== null) clearTimer(watchdog);
    if (pinger !== null) clearTimer(pinger);
    watchdog = null;
    pinger = null;
  }

  function armWatchdog() {
    if (watchdog !== null) clearTimer(watchdog);
    watchdog = setTimer(() => {
      watchdog = null;
      fail(`no message for ${spec.staleAfterMs} ms`);
    }, spec.staleAfterMs);
  }

  function ping() {
    pinger = setTimer(() => {
      pinger = null;
      send(spec.ping);
      ping();
    }, spec.pingEveryMs);
  }

  function send(text) {
    if (socket === null || !open) return;
    try {
      socket.send(text);
    } catch {
      // A socket closing under us: its close event reconnects.
    }
  }

  function dropSocket() {
    if (socket === null) return;
    const old = socket;
    socket = null;
    open = false;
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
    clearTimers();
    if (state !== 'reconnecting') logger.info(`[crypto-wall] whale trades from ${label} reconnecting: ${reason}`);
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
    armWatchdog();
    attempt = 0;
    setState('live');
    const result = parseVenueMessage(spec.id, raw, known);
    if (result === null) return;
    if (result.refused !== null && known.has(result.refused)) {
      known.delete(result.refused);
      if (!refusedOnce) logger.info(`[crypto-wall] ${label} does not list ${result.refused}; whale pops go on without it there.`);
      refusedOnce = true;
    }
    if (result.trades.length === 0) return;
    if (spec.replaysFirst && result.stream !== null && !primed.has(result.stream)) {
      primed.add(result.stream);
      return;
    }
    seen += result.trades.length;
    for (const trade of result.trades) onTrade(trade);
  }

  function connect() {
    if (known.size === 0) {
      setState('idle');
      return;
    }
    if (state !== 'reconnecting') setState('connecting');
    armWatchdog(); // also covers an attempt that never opens
    primed = new Set();
    let next;
    try {
      next = new WebSocketImpl(spec.url);
    } catch (error) {
      logger.error(`[crypto-wall] could not open the ${label} socket:`, error);
      fail('the socket could not be created');
      return;
    }
    socket = next;
    next.onopen = () => {
      if (socket !== next) return;
      open = true;
      for (const text of subscribeMessages(spec.id, [...known.values()])) send(text);
      ping();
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
      state = null;
      connect();
    },
    stop() {
      if (!running) return;
      running = false;
      clearTimers();
      if (retryTimer !== null) clearTimer(retryTimer);
      retryTimer = null;
      dropSocket();
      setState('stopped');
    },
    // More streams (a lookup came back): subscribed at once on an open socket, by the next connect
    // otherwise; an idle socket connects now. Streams already known are left alone.
    add(more) {
      const fresh = (Array.isArray(more) ? more : []).filter((stream) => !known.has(stream.name));
      if (fresh.length === 0) return;
      for (const stream of fresh) known.set(stream.name, stream);
      if (!running) return;
      if (state === 'idle') connect();
      else for (const text of subscribeMessages(spec.id, fresh)) send(text);
    },
    snapshot: () => ({ state: state ?? 'stopped', trades: seen, streams: known.size }),
  };
}

// The set for the wall's coins: nothing is made or fetched until start(), stop() closes every
// socket and drops pending lookup retries (lookups already answered are kept for the next start).
export function createWhaleVenues({
  coins,
  fetchImpl,
  onTrade,
  WebSocketImpl = globalThis.WebSocket,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  random = Math.random,
  logger = console,
  specs = VENUE_SOCKETS,
}) {
  const lookups = { okxSwaps: null, hyperliquid: null };
  const sockets = new Map(); // spec id -> socket
  let running = false;
  const lookupState = new Map(); // name -> { busy, attempt, timer }

  function make() {
    for (const spec of specs) {
      sockets.set(
        spec.id,
        createVenueSocket({ spec, streams: venueStreams(spec.id, coins, lookups), onTrade, WebSocketImpl, setTimer, clearTimer, random, logger }),
      );
    }
  }

  async function readJson(url, init) {
    const response = await fetchImpl(url, init);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  const LOOKUPS = {
    // Each coin's perpetual; an unknown one is simply not there (null), a network failure retries.
    async okxSwaps() {
      const symbols = (Array.isArray(coins) ? coins : []).map((coin) => coin.symbol).filter((symbol) => typeof symbol === 'string');
      const sizes = await Promise.all(symbols.map(async (symbol) => [symbol, parseOkxContract(await readJson(okxSwapUrl(symbol)), symbol)]));
      return new Map(sizes.filter(([, size]) => size !== null));
    },
    async hyperliquid() {
      const body = JSON.stringify({ type: 'meta' });
      const found = parseHyperliquidCoins(await readJson(HYPERLIQUID_INFO_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body }));
      if (found === null) throw new Error('not its meta');
      return found;
    },
  };
  const LOOKUP_SOCKET = { okxSwaps: 'okx', hyperliquid: 'hyperliquid' };

  function lookUp(name) {
    const entry = lookupState.get(name) ?? { busy: false, attempt: 0, timer: null };
    lookupState.set(name, entry);
    if (lookups[name] !== null || entry.busy || entry.timer !== null || !running) return;
    entry.busy = true;
    // An async function: whatever goes wrong in it comes back as a rejection, never a throw here.
    LOOKUPS[name]()
      .then(
        (value) => {
          entry.busy = false;
          lookups[name] = value;
          const id = LOOKUP_SOCKET[name];
          sockets.get(id)?.add(venueStreams(id, coins, lookups));
        },
        (error) => {
          entry.busy = false;
          if (entry.attempt === 0) logger.info(`[crypto-wall] the ${name} lookup for whale pops failed, trying again: ${error?.message ?? error}`);
          if (!running) return;
          const delay = backoffDelay(entry.attempt, random);
          entry.attempt += 1;
          entry.timer = setTimer(() => {
            entry.timer = null;
            lookUp(name);
          }, delay);
        },
      );
  }

  return {
    start() {
      if (running) return;
      running = true;
      if (sockets.size === 0) make();
      for (const venue of sockets.values()) venue.start();
      for (const name of Object.keys(LOOKUPS)) lookUp(name);
    },
    stop() {
      if (!running) return;
      running = false;
      for (const venue of sockets.values()) venue.stop();
      for (const entry of lookupState.values()) {
        if (entry.timer !== null) clearTimer(entry.timer);
        entry.timer = null;
      }
    },
    // { [socket id]: { state, trades, streams } }, {} before the first start.
    snapshot: () => Object.fromEntries([...sockets].map(([id, venue]) => [id, venue.snapshot()])),
  };
}
