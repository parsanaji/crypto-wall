// Wiring: connects the feed to the view through the repaint gates and to the solo chart, and owns
// solo-mode persistence, the saved chart choice, keys and the debug handle.
import { createBinanceFeed } from './binance-feed.js';
import { createChartController } from './chart-controller.js';
import { readPrefs, writePrefs } from './chart-prefs.js';
import { createChartView } from './chart-view.js';
import { COINS } from './config.js';
import { createFeed } from './feed.js';
import { formatChange, formatPrice } from './format.js';
import { loadHistory } from './history.js';
import { intervalByKey } from './intervals.js';
import { createRepaintGate, createTintLimiter } from './pacing.js';
import { createSparklineView } from './sparkline.js';
import { createView } from './view.js';
import { stepZoom } from './zoom.js';

const SOLO_KEY = 'crypto-wall.solo';

// localStorage can throw (blocked storage, some private windows). Solo mode still works without it.
function readSolo() {
  try {
    const stored = localStorage.getItem(SOLO_KEY);
    return COINS.some((coin) => coin.id === stored) ? stored : null;
  } catch {
    return null;
  }
}

function writeSolo(id) {
  try {
    if (id === null) localStorage.removeItem(SOLO_KEY);
    else localStorage.setItem(SOLO_KEY, id);
  } catch {
    // The choice is not remembered across reloads, which is all that is lost.
  }
}

// Even reading window.localStorage can throw. chart-prefs.js treats null as "nothing saved".
function openStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

let solo = readSolo();
let feedState = 'connecting';
let lastPriceAt = null; // wall-clock time of the last trade price received
let socket = null; // the newest feed socket, for the manual disconnect check
const prices = {}; // id -> the price on screen. One number per coin, never a history.
const trends = {}; // id -> the 24h direction the glow shows: 'up', 'down' or 'flat'
const storage = openStorage();
let chartPrefs = readPrefs(storage); // one saved chart choice for every coin
let chart = null; // { coin, controller } while a coin is solo

let binanceSocket = null; // the newest Binance socket, for cryptoWall.binanceSocket

// The real WebSocket, remembered so `cryptoWall.socket.close()` can simulate a dropped connection.
class TrackedWebSocket extends WebSocket {
  constructor(url) {
    super(url);
    socket = this;
  }
}

// The real WebSocket for Binance trades, remembered like the Coinbase one.
class TrackedBinanceSocket extends WebSocket {
  constructor(url) {
    super(url);
    binanceSocket = this;
  }
}

// Opens the Binance trade stream while the solo chart shows Binance. The chart controller stops it
// when the chart leaves Binance, the coin or solo mode. The big price never depends on it.
function openBinance({ symbol, onTrade, onStatus }) {
  const binanceFeed = createBinanceFeed({ symbol, onTrade, onStatus, WebSocketImpl: TrackedBinanceSocket });
  binanceFeed.start();
  return binanceFeed;
}

const view = createView({
  wall: document.getElementById('wall'),
  status: document.getElementById('status'),
  coins: COINS,
  onSelect: (id) => setSolo(solo === id ? null : id),
  onChartControl: (kind, value) => changeChart(kind, value),
});

// Chart history over the real network and clock.
function loadChartHistory(request) {
  return loadHistory({ ...request, fetchImpl: (url, init) => fetch(url, init), now: () => Date.now() });
}

const canUseBinance = (coin) => typeof coin.binance === 'string';

function renderChartControls() {
  if (chart === null) return;
  const { mode, interval, source, zoom } = chart.controller.snapshot();
  view.renderChartControls({ mode, interval, source, zoom, binanceEnabled: canUseBinance(chart.coin) });
}

// The solo coin's chart: made when a coin goes solo, destroyed when it leaves solo (which also
// closes its Binance socket). At most one chart exists.
function showChart(id) {
  const coin = COINS.find((entry) => entry.id === id) ?? null;
  if (chart !== null && chart.coin === coin) return;
  if (chart !== null) chart.controller.destroy();
  chart = null;
  if (coin === null) return;
  // A missing or broken chart library costs the chart, never the big price.
  let chartView;
  try {
    chartView = createChartView(view.chartBox());
  } catch (error) {
    console.error('[crypto-wall] the chart could not start:', error);
    return;
  }
  const controller = createChartController({
    coin,
    prefs: chartPrefs,
    view: chartView,
    loadHistory: loadChartHistory,
    openBinance,
    feedState,
    onLabel: (label) => view.renderChartLabel(label),
  });
  chart = { coin, controller };
  controller.setTrend(trends[coin.id] ?? 'flat');
  renderChartControls();
}

// A zoom chip, key or wheel step: 'in', 'out' or 'reset'. The saved choice holds the level, and a
// step past either end changes and saves nothing.
function changeZoom(value) {
  const current = chart.controller.snapshot().zoom;
  const next = value === 'reset' ? 0 : stepZoom(current, value);
  if (next === current) return;
  chart.controller.setZoom(next);
  chartPrefs = { ...chartPrefs, zoom: next };
  writePrefs(storage, chartPrefs);
  renderChartControls();
}

// A chip click or a chart key: change the chart, save the choice for every coin, repaint the chips.
function changeChart(kind, value) {
  if (chart === null) return;
  if (kind === 'zoom') {
    changeZoom(value);
    return;
  }
  if (kind === 'source' && value === 'binance' && !canUseBinance(chart.coin)) return;
  if (kind === 'mode') chart.controller.setMode(value);
  else if (kind === 'interval') chart.controller.setInterval(value);
  else if (kind === 'source') chart.controller.setSource(value);
  else return;
  chartPrefs = { ...chartPrefs, [kind]: value };
  writePrefs(storage, chartPrefs);
  renderChartControls();
}

function showSolo(id) {
  view.setSolo(id);
  showChart(id);
}

function setSolo(id) {
  solo = id;
  writeSolo(id);
  // Morph with the View Transitions API where it exists and motion is welcome; otherwise switch
  // instantly. Read the media query on every call so a settings change applies without a reload.
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (typeof document.startViewTransition !== 'function' || reduceMotion) {
    showSolo(id);
    return;
  }
  document.startViewTransition(() => showSolo(id));
}

const gates = new Map(
  COINS.map((coin) => {
    const tintLimiter = createTintLimiter();
    const gate = createRepaintGate({
      paint(tick) {
        const previous = prices[coin.id];
        prices[coin.id] = tick.price;
        const change = formatChange(tick.price, tick.open24h);
        view.renderPrice(coin.id, {
          priceText: formatPrice(tick.price),
          change,
          tint: previous === undefined ? null : tintLimiter.next(previous, tick.price),
        });
        // The chart line takes the same 24h direction as the glow and the change text.
        trends[coin.id] = change === null ? 'flat' : change.direction;
        if (chart !== null && chart.coin.id === coin.id) chart.controller.setTrend(trends[coin.id]);
      },
    });
    return [coin.id, gate];
  }),
);

// The faint 24h line on each stacked row: a second chart controller per coin (5m Coinbase closes)
// drawing through a sparkline renderer. History, folding, refill and the cap work as in the chart.
const ROW_LINE_PREFS = Object.freeze({ mode: 'line', interval: '5m', source: 'coinbase' });
const rowLines = new Map(
  COINS.map((coin) => [
    coin.id,
    createChartController({
      coin,
      prefs: ROW_LINE_PREFS,
      view: createSparklineView({ onPath: (d) => view.renderRowLine(coin.id, d) }),
      loadHistory: loadChartHistory,
      feedState,
    }),
  ]),
);

const feed = createFeed({
  ids: COINS.map((coin) => coin.id),
  WebSocketImpl: TrackedWebSocket,
  onTick(tick) {
    lastPriceAt = Date.now();
    gates.get(tick.id).push(tick);
  },
  // Every Coinbase trade goes at once to its row line and, for the solo coin, to the chart. They
  // pace their own drawing.
  onTrade(trade) {
    rowLines.get(trade.id)?.pushTrade(trade);
    if (chart !== null && trade.id === chart.coin.id) chart.controller.pushTrade(trade);
  },
  onStatus(state) {
    feedState = state;
    view.renderStatus(state, lastPriceAt);
    for (const rowLine of rowLines.values()) rowLine.setFeedStatus(state);
    if (chart !== null) chart.controller.setFeedStatus(state);
  },
});

// Coming back online, or back to the tab, retries at once instead of waiting out the backoff.
// Frames do not run in a hidden tab, so the chart and the row lines also get one full redraw.
window.addEventListener('online', () => feed.retryNow());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  feed.retryNow();
  for (const rowLine of rowLines.values()) rowLine.redraw();
  if (chart !== null) chart.controller.redraw();
});

// Fullscreen: the F key or the button. The browser refuses without a user gesture; say so once.
const fullscreenButton = document.getElementById('fullscreen');

function toggleFullscreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen();
    return;
  }
  document.documentElement.requestFullscreen().catch((error) => {
    console.info(`[crypto-wall] fullscreen was refused: ${error.message}`);
  });
}

// A mouse click (detail > 0) focuses the button; drop that focus, or a later F leaves it showing
// while idle. Keyboard activation (detail 0) keeps focus and its ring.
fullscreenButton.addEventListener('click', (event) => {
  toggleFullscreen();
  if (event.detail > 0) fullscreenButton.blur();
});
document.addEventListener('fullscreenchange', () => {
  fullscreenButton.setAttribute('aria-pressed', String(document.fullscreenElement !== null));
});

// Keys. Chart keys work only while a coin is solo: C line or candles, 1–6 the size, B the source,
// + and - zoom (= and _ too, so Shift does not matter), 0 the whole view.
document.addEventListener('keydown', (event) => {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === 'Escape' && solo !== null) setSolo(null);
  if (event.key === 'f' || event.key === 'F') toggleFullscreen();
  if (chart === null) return;
  const shown = chart.controller.snapshot();
  if (event.key === 'c' || event.key === 'C') changeChart('mode', shown.mode === 'line' ? 'candles' : 'line');
  if (event.key === 'b' || event.key === 'B') {
    changeChart('source', shown.source === 'coinbase' ? 'binance' : 'coinbase');
  }
  const interval = intervalByKey(event.key);
  if (interval !== null) changeChart('interval', interval.id);
  if (event.key === '+' || event.key === '=') changeChart('zoom', 'in');
  if (event.key === '-' || event.key === '_') changeChart('zoom', 'out');
  if (event.key === '0') changeChart('zoom', 'reset');
});

// Idle cursor: hide the cursor and the button after 3 s without real pointer movement.
const IDLE_MS = 3000;
let idleTimer = null;
let lastPointer = null;

function wake() {
  document.body.classList.remove('is-idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => document.body.classList.add('is-idle'), IDLE_MS);
}

document.addEventListener('pointermove', (event) => {
  // Chrome can re-send a move when the page changes under a still cursor; only real moves count.
  const position = `${event.screenX},${event.screenY}`;
  if (position === lastPointer) return;
  lastPointer = position;
  wake();
});
document.addEventListener('pointerdown', wake);
document.addEventListener('keydown', wake);
wake();

// Screen wake lock keeps the monitor on. Released by the browser when the tab is hidden, so it is
// requested again when the tab becomes visible. A refusal is logged once and the page carries on.
let wakeLockNoted = false;

async function requestWakeLock() {
  if (document.visibilityState !== 'visible') return;
  try {
    if (!('wakeLock' in navigator)) throw new Error('this browser has no Screen Wake Lock API');
    await navigator.wakeLock.request('screen');
  } catch (error) {
    if (!wakeLockNoted) console.info(`[crypto-wall] screen wake lock unavailable: ${error.message}`);
    wakeLockNoted = true;
  }
}

document.addEventListener('visibilitychange', requestWakeLock);
requestWakeLock();

// Debug handle: cryptoWall.state, cryptoWall.prices, cryptoWall.socket.close() to simulate a drop,
// cryptoWall.chart for the solo chart (null in stacked mode), cryptoWall.binanceSocket (null
// unless a Binance socket is connecting or open), cryptoWall.rowLines for the 24h row lines.
window.cryptoWall = {
  feed,
  prices,
  get state() {
    return feedState;
  },
  get solo() {
    return solo;
  },
  get socket() {
    return socket;
  },
  get lastPriceAt() {
    return lastPriceAt;
  },
  get chart() {
    return chart === null ? null : chart.controller.snapshot();
  },
  get binanceSocket() {
    return binanceSocket !== null && binanceSocket.readyState <= WebSocket.OPEN ? binanceSocket : null;
  },
  get rowLines() {
    return Object.fromEntries([...rowLines].map(([id, rowLine]) => [id, rowLine.snapshot()]));
  },
};

// The feed starts first, so nothing the chart does at startup can hold up the big price.
feed.start();
showSolo(solo);
