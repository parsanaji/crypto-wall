// Wiring: connects the feed to the view through the repaint gates and to the solo chart, and owns
// solo-mode persistence, the saved chart choice, the options store and panel, the price in the
// browser tab, the rows' trend lines (rebuilt when their window changes), the big-move pulse and
// its sound, the stats column's feeds, the chart's overlays (high/low marks, averages, whale
// pops, with the big exchanges' trade sockets open while whale pops are on) and its newest bar's
// place, the alerts (check, banner, chime, notification), the coin list
// picked on the page (read once at start; a change saves and reloads) and what a coin Coinbase does
// not list shows, the holdings (each row's line and the total), the compare view (one chart
// controller per coin drawing into one compare chart) and its saved state, auto-rotate and its
// notice, performing the keys' actions (keys.js decides them) and the debug handle.
import { addRefusalText, alertBannerText, createAlerts } from './alerts.js';
import { createAlertsSection } from './alerts-panel.js';
import { createBanners } from './banner.js';
import { createBinanceFeed } from './binance-feed.js';
import { createChartController } from './chart-controller.js';
import { readPrefs, writePrefs } from './chart-prefs.js';
import { createChartView } from './chart-view.js';
import { clearCoins, findBinancePair, loadCatalog, loadCoins, saveCoins } from './coins.js';
import { createCoinsSection } from './coins-panel.js';
import { COMPARE_INTERVALS, readCompare, writeCompare } from './compare.js';
import { createCompareView } from './compare-view.js';
import { COINS as DEFAULT_COINS } from './config.js';
import { createFeed } from './feed.js';
import { formatChange, formatPrice, formatUsdShort } from './format.js';
import { loadHistory } from './history.js';
import { createHoldings, createHoldingsPainter, holdingsTotal } from './holdings.js';
import { createHoldingsSection } from './holdings-panel.js';
import { keyAction } from './keys.js';
import { createBigMoves } from './moves.js';
import { createNotifier } from './notify.js';
import { createOptionsPanel, isTypingTarget } from './options-panel.js';
import { createOptionsStore } from './options.js';
import { createRepaintGate, createTintLimiter } from './pacing.js';
import { createPressure } from './pressure.js';
import { createRotator } from './rotate.js';
import { createRowLines } from './row-lines.js';
import { createSound } from './sound.js';
import { createSparklineView, trendWindow } from './sparkline.js';
import { createStatsPainter } from './stats.js';
import { createTabView } from './tab-view.js';
import { createView } from './view.js';
import { createWhaleVenues } from './venue-feed.js';
import { createWhalePops, popDrawPrice } from './whales.js';
import { createTransitions } from './transitions.js';
import { stepZoom } from './zoom.js';

const SOLO_KEY = 'crypto-wall.solo';

// Even reading window.localStorage can throw. chart-prefs.js treats null as "nothing saved".
function openStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const storage = openStorage();

// The coins on the wall (feature pack 14): the list picked in the options' Coins section and saved
// in this browser, else config.js's. Read once: feed, rows and row lines are built from it at
// start, so a change saves and reloads the page. A broken saved list means the default, never an
// empty wall; loadCoins never throws, and the catch is only the last guard of the big price.
const COINS = (() => {
  try {
    return loadCoins(storage);
  } catch (error) {
    console.error('[crypto-wall] the saved coin list could not be read:', error);
    return DEFAULT_COINS.map((coin) => ({ ...coin }));
  }
})();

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

// A saved solo coin that is no longer on the wall means all coins.
let solo = readSolo();
let feedState = 'connecting';
let lastPriceAt = null; // wall-clock time of the last trade price received
let socket = null; // the newest feed socket, for the manual disconnect check
const prices = {}; // id -> the price on screen. One number per coin, never a history.
const trends = {}; // id -> the 24h direction the glow shows: 'up', 'down' or 'flat'
const changes = {}; // id -> the 24h change on screen (formatChange's answer), for the tab title
const opens = {}; // id -> the 24h open of the price on screen, for the holdings total's day change
const unlisted = new Set(); // ids of coins Coinbase refused this page load (feed.js onRejected)
let chartPrefs = readPrefs(storage); // one saved chart choice for every coin
const optionsStore = createOptionsStore({ storage }); // the options panel's choices, saved alike
let chart = null; // { coin, controller, view } while a coin is solo
// The compare view's saved state ({ on, interval, zoom }), and while it is on, its chart and one
// controller per coin: { view, controllers: Map(id -> controller), notes: Map(id -> note) }.
let compare = readCompare(storage);
let compareRun = null;
let compareLegendList = []; // the legend as last drawn, for cryptoWall.compare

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
  onCompareControl: (kind, value) => changeCompare(kind, value),
  onCompareSelect: (id) => selectFromCompare(id),
});

// Chart history over the real network and clock.
function loadChartHistory(request) {
  return loadHistory({ ...request, fetchImpl: (url, init) => fetch(url, init), now: () => Date.now() });
}

const canUseBinance = (coin) => typeof coin.binance === 'string';

function renderChartControls() {
  if (chart === null) return;
  const { mode, interval, source, zoom, newestBar } = chart.controller.snapshot();
  view.renderChartControls({ mode, interval, source, zoom, newestBar, binanceEnabled: canUseBinance(chart.coin) });
}

// The solo coin's chart: made when a coin goes solo, destroyed when it leaves solo (which also
// closes its Binance socket). At most one chart exists.
function showChart(id) {
  const coin = COINS.find((entry) => entry.id === id) ?? null;
  if (chart !== null && chart.coin === coin) return;
  if (chart !== null) chart.controller.destroy();
  chart = null;
  if (coin === null) return;
  // A missing or broken chart library costs the chart, never the big price. A double-click in the
  // plot asks for an alert on this coin; a tag's × removes one, and when the last tag goes from the
  // keyboard its focus goes to the chart's chips.
  let chartView;
  try {
    chartView = createChartView(view.chartBox(), {
      onAlertRequest: (price) => addAlertFromChart(coin.id, price),
      onAlertRemove: (id) => guardAlerts(() => alerts.remove(id)),
      onAlertFocusGone: () => view.focusChartControls(),
      symbol: coin.symbol,
    });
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
    newestBar: currentOptions.newestBar,
    onLabel: (label) => view.renderChartLabel(label),
  });
  chart = { coin, controller, view: chartView };
  controller.setTrend(trends[coin.id] ?? 'flat');
  showOverlays();
  renderChartControls();
}

// The solo chart's overlays as the options say: the high/low marks, the coin's whale pops and its
// alerts go to the view, the averages to the controller, which computes them. Each can fail only
// itself.
function showOverlays() {
  if (chart === null) return;
  const { coin, controller, view: chartView } = chart;
  guardMarks(() => chartView.setHighLow(currentOptions.highLow));
  guardAverages(() => controller.setAverages(currentOptions.averages));
  showChartPops();
  guardAlerts(() => chartView.setAlerts(alerts.forCoin(coin.id)));
}

// The solo coin's whale pops on its chart, each with the price it is drawn at on the chart's
// source now (whales.js popDrawPrice: an order from another exchange is shifted by the gap between
// the markets); the card still says its own prices. Again whenever the pops or the source change.
function showChartPops() {
  if (chart === null) return;
  guardWhales(() => {
    const { source } = chart.controller.snapshot();
    const list = whales.pops(chart.coin.id).map((pop) => ({ ...pop, drawPrice: popDrawPrice(pop, source) }));
    chart.view.setPops(list, currentOptions.whaleMinUsd);
  });
}

// A big order sweeping the book reports every one of its fills (hundreds, on a perpetual), so the
// chart gets its pops at most once a frame. A frame does not run in a hidden tab; the next one after
// it shows again draws them.
let chartPopsFrame = null;
function showChartPopsSoon() {
  if (chartPopsFrame !== null) return;
  chartPopsFrame = requestAnimationFrame(() => {
    chartPopsFrame = null;
    showChartPops();
  });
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
  else if (kind === 'source') {
    chart.controller.setSource(value);
    showChartPops(); // the bubbles go to their place on the new source at once
  } else return;
  chartPrefs = { ...chartPrefs, [kind]: value };
  writePrefs(storage, chartPrefs);
  renderChartControls();
}

function showSolo(id) {
  view.setSolo(id);
  showChart(id);
}

// The price in the browser tab (option tabPrice): the solo coin, else the first coin in the list.
// A failure here costs only the tab, never the big price, and is logged once.
const tab = createTabView({
  doc: document,
  now: () => Date.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (id) => clearTimeout(id),
});
let tabFailed = false;

function renderTab({ now = false } = {}) {
  if (!optionsStore.get().tabPrice) return;
  const coin = COINS.find((entry) => entry.id === solo) ?? COINS[0];
  try {
    const quote = { symbol: coin.symbol, priceText: formatPrice(prices[coin.id]), change: changes[coin.id] ?? null };
    tab.show(quote, { now });
  } catch (error) {
    if (!tabFailed) console.error('[crypto-wall] the tab price failed:', error);
    tabFailed = true;
  }
}

// The switch takes effect at once: on shows the price now, off puts back the page name and icon.
optionsStore.subscribe((options, key) => {
  if (key !== 'tabPrice') return;
  if (options.tabPrice) renderTab({ now: true });
  else tab.clear();
});

// The options as they are now, read on every tick and trade without copying the store each time.
let currentOptions = optionsStore.get();
optionsStore.subscribe((options) => {
  currentOptions = options;
});

// Runs one feature's wiring call; a failure is logged once and costs only that feature, never the
// big price (as renderTab does for the tab).
function guard(name) {
  let failed = false;
  return (fn) => {
    try {
      fn();
    } catch (error) {
      if (!failed) console.error(`[crypto-wall] ${name} failed:`, error);
      failed = true;
    }
  };
}

// The big-move pulse (option bigMove, size bigMovePercent) and its sound (option sound). Every tick
// of every coin is checked, painted or not, on this computer's clock; moves.js decides, the view
// pulses the row and sound.js plays 'up' or 'down'.
const sound = createSound();
const bigMoves = createBigMoves({
  ids: COINS.map((coin) => coin.id),
  options: () => currentOptions,
  pulse: (id, direction) => view.pulse(id, direction),
  play: (name) => sound.play(name),
});
const guardMoves = guard('the big-move pulse');

// Browsers allow audio only from a key or pointer press. While sound is on, every press unlocks it
// (the first makes the audio context, a later one resumes it if the browser suspended it), and so
// does the press that turns the switch on. The alerts' chime (option alertSound) unlocks it the
// same way while at least one alert exists, and so do the press that makes an alert and the one
// that turns the chime on (see the alerts below). With sound off and no alerts, no audio context is
// ever made.
function unlockSound() {
  if (currentOptions.sound) guardMoves(() => sound.unlock());
  else if (currentOptions.alertSound && alerts.list().length > 0) guardAlerts(() => sound.unlock());
}
document.addEventListener('pointerdown', unlockSound, { capture: true });
document.addEventListener('keydown', unlockSound, { capture: true });

// The stats column: the day range (option dayRange) from each painted tick's 24h low and high, and
// the buy/sell pressure (option pressure) from every Coinbase trade. The pressure sums run while
// the option is off too (60 small buckets a coin), so the bar is right the moment it is switched
// on; stats.js paints it once a second, and only while it is on.
const pressures = new Map(COINS.map((coin) => [coin.id, createPressure()]));
const stats = createStatsPainter({
  ids: COINS.map((coin) => coin.id),
  options: () => currentOptions,
  render: (id, key, line) => view.renderStat(id, key, line),
  readPressure: (id, now) => pressures.get(id).read(now),
});
const guardStats = guard('the stats column');

optionsStore.subscribe((options, key) => {
  guardMoves(() => bigMoves.optionsChanged(options, key));
  if (key === 'sound' && options.sound) guardMoves(() => sound.unlock());
  guardStats(() => stats.optionsChanged(options, key));
});

// Holdings (feature pack 17): the amounts typed in the options' Holdings section, saved in this
// browser. A row with an amount shows its line in the stats column (after the day range and the
// pressure, whether or not those are on), repainted with the painted price, so at the big price's
// pace; the total sits in a glass pill (view.js). holdingsShown (key H) hides all of it at once,
// for when someone else can see the screen. holdings.js decides what each says; a failure costs
// only the holdings.
const guardHoldings = guard('holdings');
const holdings = createHoldings({ storage });
const holdingsPainter = createHoldingsPainter({
  coins: COINS,
  holdings,
  shown: () => currentOptions.holdingsShown,
  priceOf: (id) => prices[id],
  openOf: (id) => opens[id],
  renderLine: (id, line) => view.renderStat(id, 'holdings', line),
  renderTotal: (text) => view.renderHoldingsTotal(text),
});
holdings.subscribe(() => guardHoldings(() => holdingsPainter.paintAll()));
optionsStore.subscribe((options, key) => {
  if (key === 'holdingsShown') guardHoldings(() => holdingsPainter.paintAll());
});
guardHoldings(() => holdingsPainter.paintAll());

// The chart's overlays (Chart section of the options). The high/low marks (option highLow) and the
// averages (option averages, EMA 9 and 21, with their legend by the chart label) are drawn on the
// solo chart only. Whale pops (option whalePops, size whaleMinUsd) come from every Coinbase trade of
// every coin and, while they are on (and only then), from the public trade streams of Binance,
// Bybit, OKX, Hyperliquid and Kraken for every coin on the wall (venue-feed.js; a coin an exchange
// does not list is left out there quietly, and one exchange down costs only itself): whales.js adds
// up each order's fills, a pop shows as a chip on its row and, for the solo coin, as a circle on the
// chart at its moment's candle, and ticks when sound is on. The coin list only changes by a reload,
// so the streams follow it from the start.
const guardMarks = guard('the high/low marks');
const guardAverages = guard('the averages');
const guardWhales = guard('whale pops');
const whales = createWhalePops({
  options: () => currentOptions,
  show: (pop) => {
    view.renderWhale(pop.coin, pop);
    if (chart === null || chart.coin.id !== pop.coin) return;
    showChartPopsSoon();
  },
  play: (name) => sound.play(name),
});
// The sockets are made and the lookups fetched on the first start; the network fetch is the real one
// (networkFetch below, read only when a lookup runs).
const whaleVenues = createWhaleVenues({
  coins: COINS,
  fetchImpl: (url, init) => networkFetch(url, init),
  onTrade: (trade) => guardWhales(() => whales.push(trade)),
});

function followWhaleVenues(on) {
  guardWhales(() => (on ? whaleVenues.start() : whaleVenues.stop()));
}
guardAverages(() => view.renderAveragesLegend(currentOptions.averages));

// The newest bar's place on the solo chart (option newestBar, Chart section): the controller draws
// fewer bars and leaves the rest of the zoom level's width empty after the newest one, at once and
// with the bars it holds; the zoom readout then says the time those bars cover.
const guardNewestBar = guard('the newest candle option');
optionsStore.subscribe((options, key) => {
  if (key !== 'newestBar' || chart === null) return;
  guardNewestBar(() => chart.controller.setNewestBar(options.newestBar));
  renderChartControls();
});

optionsStore.subscribe((options, key) => {
  if (key === 'highLow' && chart !== null) guardMarks(() => chart.view.setHighLow(options.highLow));
  if (key === 'averages') {
    guardAverages(() => view.renderAveragesLegend(options.averages));
    if (chart !== null) guardAverages(() => chart.controller.setAverages(options.averages));
  }
  if (key === 'whalePops' || key === 'whaleMinUsd') {
    guardWhales(() => whales.optionsChanged(options, key));
    if (key === 'whalePops') followWhaleVenues(options.whalePops);
    if (!options.whalePops) for (const coin of COINS) guardWhales(() => view.renderWhale(coin.id, null));
    showChartPops();
  }
});

// Alerts (feature pack 16). alerts.js keeps the saved list and fires an alert once when its coin's
// price crosses or lands on its level; every tick of every coin is checked, solo or not. A fired
// alert shows a banner at the top (banner.js), pulses its row, chimes when alertSound is on, and
// makes a browser notification when the visitor allowed them (notify.js, which asks once, when an
// alert is made, never at page load). The solo chart draws its coin's alerts and asks for one on a
// double-click; the panel's Alerts section lists and adds them. Both follow the store, so a fired or
// removed alert leaves them at once. Each part can fail only itself, never the big price.
const guardAlerts = guard('alerts');
const guardBanner = guard('the alert banner');
const guardNotify = guard('alert notifications');
const alerts = createAlerts({ storage, coins: COINS.map((coin) => coin.id) });
const notifier = createNotifier();
let banners = null;
guardBanner(() => {
  banners = createBanners({ doc: document });
});

const symbolOf = (id) => COINS.find((coin) => coin.id === id)?.symbol ?? id;

function fireAlerts(fired) {
  for (const alert of fired) {
    const symbol = symbolOf(alert.coin);
    guardBanner(() => banners.show({ text: alertBannerText(symbol, alert), direction: alert.direction }));
    guardAlerts(() => view.pulse(alert.coin, alert.direction));
    guardNotify(() => notifier.notify(symbol, alert));
  }
  // One chime for one tick, however many levels it went through.
  if (fired.length > 0 && currentOptions.alertSound) guardAlerts(() => sound.play('chime'));
}

// Every tick of every coin, and cryptoWall.crossAlerts. Returns the alerts the price fired.
function checkAlerts(id, price) {
  let fired = [];
  guardAlerts(() => {
    fired = alerts.check(id, price);
  });
  fireAlerts(fired);
  return fired;
}

// A double-click on the chart or the panel's Add: the press that makes an alert also unlocks the
// chime and asks once for notifications, since both need a press. Returns the alert or null.
function addAlert(coin, price) {
  let added = null;
  guardAlerts(() => {
    added = alerts.add(coin, price);
  });
  if (added === null) return null;
  if (currentOptions.alertSound) guardAlerts(() => sound.unlock());
  guardNotify(() => notifier.askOnce());
  return added;
}

// A double-click on the chart: the alert, or a short notice saying why not, in the words the panel's
// add row uses (alerts.js addRefusalText): 20 alerts already, or one at that price.
function addAlertFromChart(coin, price) {
  if (addAlert(coin, price) !== null) return;
  let text = '';
  guardAlerts(() => {
    text = addRefusalText(alerts, coin, price);
  });
  if (text !== '') guardBanner(() => banners?.show({ text, direction: 'none' }));
}

alerts.subscribe((list) => {
  if (chart === null) return;
  const coin = chart.coin.id;
  guardAlerts(() => chart.view.setAlerts(list.filter((alert) => alert.coin === coin)));
});

optionsStore.subscribe((options, key) => {
  if (key === 'alertSound' && options.alertSound && alerts.list().length > 0) guardAlerts(() => sound.unlock());
});

// M, A, W, H and R flip an option through the store, like the panel's switches, so the two never
// disagree.
function toggleOption(key) {
  optionsStore.set(key, !optionsStore.get()[key]);
}

// Solo and compare changes run as View Transitions where the API exists and motion is welcome
// (transitions.js: a morph of the one coin to or from the stacked wall, a fade for the rest);
// otherwise they switch instantly. The media query is read on every change, so a settings change
// applies without a reload. Each caller notes what was shown before it changes the state.
const transitions = createTransitions({
  doc: document,
  matchMedia: (query) => window.matchMedia(query),
  root: document.documentElement,
});
const shownState = () => ({ solo, compare: compare.on });

function setSolo(id) {
  const before = shownState();
  solo = id;
  writeSolo(id);
  renderTab({ now: true }); // a coin chosen by hand shows in the tab at once
  transitions.run(before, shownState(), () => showSolo(id));
}

// The compare view (feature pack 15): V or the round button left of the gear swaps the rows for one
// chart with a line per coin, as percent change over the window. One chart controller per coin
// (always Coinbase, lines, the compare size and zoom) draws into it through compare-view.js; they
// are made when compare turns on and destroyed when it turns off, and get the feed's trades, its
// status and the visibility redraw like the row lines. While it is on the solo chart is destroyed
// (no solo history, no Binance socket); the saved solo coin stays as it is, so leaving goes back to
// what was there before. The state survives a reload. A failure costs only the compare view.
const guardCompare = guard('the compare view');
const compareButton = document.getElementById('compare');

// The controllers' notes, worst first: a failed history over a loading one.
function compareNote(notes) {
  const shown = notes === undefined ? [] : [...notes.values()].filter((note) => note !== '');
  return shown.find((note) => note !== 'Loading history') ?? shown[0] ?? '';
}

function renderCompareChrome() {
  guardCompare(() => {
    view.renderCompareControls({ interval: compare.interval, zoom: compare.zoom });
    view.renderCompareLabel({ text: `Compare · Coinbase · ${compare.interval}`, note: compareNote(compareRun?.notes) });
  });
}

function startCompare() {
  if (compareRun !== null) return;
  let compareView;
  try {
    compareView = createCompareView(view.compareBox(), {
      coins: COINS,
      interval: compare.interval,
      zoom: compare.zoom,
      onLegend: (list) => {
        compareLegendList = list;
        guardCompare(() => view.renderCompareLegend(list));
      },
    });
  } catch (error) {
    console.error('[crypto-wall] the compare chart could not start:', error);
    return;
  }
  const run = { view: compareView, controllers: new Map(), notes: new Map() };
  compareRun = run;
  const prefs = { mode: 'line', interval: compare.interval, source: 'coinbase', zoom: compare.zoom };
  // A coin Coinbase does not list gets no controller: it has no history to load. Its legend entry
  // reads — like any coin without bars.
  for (const coin of COINS) {
    if (unlisted.has(coin.id)) continue;
    guardCompare(() => {
      const controller = createChartController({
        coin,
        prefs,
        view: compareView.rendererFor(coin.id),
        loadHistory: loadChartHistory,
        feedState,
        onLabel: ({ note }) => {
          run.notes.set(coin.id, note);
          if (compareRun === run) renderCompareChrome();
        },
      });
      run.controllers.set(coin.id, controller);
    });
  }
}

function stopCompare() {
  if (compareRun === null) return;
  const run = compareRun;
  compareRun = null;
  for (const controller of run.controllers.values()) guardCompare(() => controller.destroy());
  guardCompare(() => run.view.destroy());
  compareLegendList = [];
}

// Puts the screen in step with compare.on: the compare chart, or the rows as they were (solo or not).
function showCompareState() {
  if (compare.on) {
    showChart(null);
    view.setCompare(true);
    startCompare();
  } else {
    stopCompare();
    view.setCompare(false);
    showSolo(solo);
  }
  renderCompareChrome();
  compareButton?.setAttribute('aria-pressed', String(compare.on));
}

function setCompare(on) {
  if (on === compare.on) return;
  const before = shownState();
  compare = { ...compare, on };
  writeCompare(storage, compare);
  transitions.run(before, shownState(), showCompareState);
}

// A click on a legend entry: leave compare and show that coin alone, saved like a click on its row.
function selectFromCompare(id) {
  if (!compare.on || !COINS.some((coin) => coin.id === id)) return;
  const before = shownState();
  solo = id;
  writeSolo(id);
  compare = { ...compare, on: false };
  writeCompare(storage, compare);
  renderTab({ now: true });
  transitions.run(before, shownState(), showCompareState);
}

// A compare chip, key or wheel step: a size ('interval', 1m to 1d) or a zoom step ('in', 'out',
// 'reset'). The chart and every controller follow, and the choice is saved.
function changeCompare(kind, value) {
  if (!compare.on) return;
  const controllers = compareRun === null ? [] : [...compareRun.controllers.values()];
  if (kind === 'interval') {
    if (value === compare.interval || !COMPARE_INTERVALS.some((interval) => interval.id === value)) return;
    compare = { ...compare, interval: value };
    if (compareRun !== null) guardCompare(() => compareRun.view.setInterval(value));
    for (const controller of controllers) guardCompare(() => controller.setInterval(value));
  } else if (kind === 'zoom') {
    const next = value === 'reset' ? 0 : stepZoom(compare.zoom, value);
    if (next === compare.zoom) return;
    compare = { ...compare, zoom: next };
    if (compareRun !== null) guardCompare(() => compareRun.view.setZoom(next));
    for (const controller of controllers) guardCompare(() => controller.setZoom(next));
  } else {
    return;
  }
  writeCompare(storage, compare);
  renderCompareChrome();
}

// A mouse click (detail > 0) drops the button's focus, as the fullscreen button does.
compareButton?.addEventListener('click', (event) => {
  setCompare(!compare.on);
  if (event.detail > 0) compareButton.blur();
});

// Auto-rotate (feature pack 11, option rotate, off by default): every rotateSeconds the next coin
// alone, in list order, saved like a click so a reload shows what was on screen. Only real keys,
// clicks and wheel turns pause it (rotate.js); its own switch dispatches no event. It skips its step
// while compare is on, the options are open or the tab is hidden, and never leaves compare itself.
// Turning it on or off, by R or the panel, shows a short neutral notice, since nothing visible
// happens for up to two minutes.
const guardRotate = guard('auto-rotate');
const rotator = createRotator({
  ids: COINS.map((coin) => coin.id),
  options: () => currentOptions,
  current: () => solo,
  show: (id) => setSolo(id),
  canRun: () => !compare.on && !optionsOpen() && document.visibilityState === 'visible',
});
for (const type of ['keydown', 'pointerdown', 'wheel']) {
  document.addEventListener(type, () => guardRotate(() => rotator.activity()), { capture: true, passive: true });
}
optionsStore.subscribe((options, key) => {
  guardRotate(() => rotator.optionsChanged(options, key));
  if (key !== 'rotate' && !(key === 'rotateSeconds' && options.rotate)) return;
  const text = options.rotate ? `Auto-rotate on · every ${options.rotateSeconds} s` : 'Auto-rotate off';
  guardBanner(() => banners?.show({ text, direction: 'none' }));
});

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
        changes[coin.id] = change;
        opens[coin.id] = tick.open24h;
        renderTab();
        guardStats(() => stats.quote(coin.id, { price: tick.price, low: tick.low24h, high: tick.high24h }));
        guardHoldings(() => holdingsPainter.paint(coin.id));
      },
    });
    return [coin.id, gate];
  }),
);

// The trend line on each stacked row (option trendLine, Wall section): for the window that is on, a
// second chart controller per coin (Coinbase closes of the window's size, sparkline.js's table)
// drawing through a sparkline renderer. History, folding, refill and the cap work as in the chart.
// A change of window rebuilds every line at once (row-lines.js); off makes none and loads nothing.
// A failure here costs only the line, never the big price or the feed.
const guardRowLines = guard('the trend line');
const rowLines = createRowLines({
  coins: COINS,
  feedState,
  makeLine: ({ coin, window, feedState: state }) =>
    createChartController({
      coin,
      prefs: { mode: 'line', interval: window.interval, source: 'coinbase' },
      view: createSparklineView({ slots: window.bars, onDraw: (shape) => view.renderRowLine(coin.id, shape) }),
      loadHistory: loadChartHistory,
      feedState: state,
    }),
});

function showTrendLine(id) {
  guardRowLines(() => view.setRowLineWindow(id));
  guardRowLines(() => rowLines.setWindow(id));
}

showTrendLine(currentOptions.trendLine);
optionsStore.subscribe((options, key) => {
  if (key === 'trendLine') showTrendLine(options.trendLine);
});

const feed = createFeed({
  ids: COINS.map((coin) => coin.id),
  WebSocketImpl: TrackedWebSocket,
  onTick(tick) {
    lastPriceAt = Date.now();
    gates.get(tick.id).push(tick);
    guardMoves(() => bigMoves.push(tick.id, tick.price, lastPriceAt));
    checkAlerts(tick.id, tick.price);
  },
  // Every Coinbase trade goes at once to its row line and, for the solo coin, to the chart. They
  // pace their own drawing. Its taker side and dollars go to the coin's pressure sums (a trade
  // without a size or a side is skipped there), timed on this computer's clock like the reading,
  // and to the whale pops, which ignore it while they are off. The trade Coinbase replays on every
  // connect (`replay`, its last trade before the subscribe) was counted already, or is too old to
  // count as now: the charts fold it, the pressure sums and the whale pops (whales.js) skip it.
  onTrade(trade) {
    guardRowLines(() => rowLines.pushTrade(trade));
    if (chart !== null && trade.id === chart.coin.id) chart.controller.pushTrade(trade);
    const compareLine = compareRun?.controllers.get(trade.id);
    if (compareLine !== undefined) guardCompare(() => compareLine.pushTrade(trade));
    if (trade.size !== null && trade.side !== null && trade.replay !== true) {
      guardStats(() => pressures.get(trade.id)?.add(trade.side, trade.price * trade.size, Date.now()));
    }
    guardWhales(() => whales.push(trade));
  },
  onStatus(state) {
    feedState = state;
    view.renderStatus(state, lastPriceAt);
    guardRowLines(() => rowLines.setFeedStatus(state));
    if (chart !== null) chart.controller.setFeedStatus(state);
    for (const controller of compareRun?.controllers.values() ?? []) guardCompare(() => controller.setFeedStatus(state));
  },
  onRejected: (id) => markUnlisted(id),
});

// A coin Coinbase does not list (a saved coin list can outlive a coin on Coinbase, or be edited by
// hand). feed.js carries on with the other coins and reports it once; here its row says so beside
// its empty price, one notice says so (naming every such coin so far), and its row line and compare
// line are destroyed, since Coinbase has no history for it and they would retry forever. Its holding
// has no price, so the holdings total reads `Holdings —` until it is removed. A solo chart of it
// keeps its "History unavailable, retrying" label; auto-rotate still shows it in turn. If Coinbase
// lists none of the coins the feed stops, and the status line says Stopped.
const guardUnlisted = guard('the unlisted coin notice');

function markUnlisted(id) {
  if (unlisted.has(id)) return;
  unlisted.add(id);
  guardUnlisted(() => view.renderUnlisted(id));
  guardUnlisted(() => rowLines.drop(id));
  const compareLine = compareRun?.controllers.get(id);
  if (compareLine !== undefined) {
    compareRun.controllers.delete(id);
    compareRun.notes.delete(id);
    guardCompare(() => compareLine.destroy());
    renderCompareChrome();
  }
  const names = [...unlisted].join(', ');
  const text = `Coinbase does not list ${names}. Remove ${unlisted.size === 1 ? 'it' : 'them'} in Options, Coins.`;
  guardBanner(() => banners?.show({ text, direction: 'none' }));
}

// Coming back online, or back to the tab, retries at once instead of waiting out the backoff.
// Frames do not run in a hidden tab, so the chart and the row lines also get one full redraw.
window.addEventListener('online', () => feed.retryNow());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  feed.retryNow();
  guardRowLines(() => rowLines.redraw());
  if (chart !== null) chart.controller.redraw();
  for (const controller of compareRun?.controllers.values() ?? []) guardCompare(() => controller.redraw());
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

// The real network, for the Coins section's catalog and Binance pair lookups.
const networkFetch = (url, init) => fetch(url, init);

// The trend line's chips: Off 1H 4H 24H 7D 30D.
const trendLineChip = (value) => trendWindow(value)?.label ?? 'Off';
// The newest candle's chips: Right ⅔ Middle.
const NEWEST_BAR_CHIPS = Object.freeze({ right: 'Right', 'two-thirds': '⅔', middle: 'Middle' });
const newestBarChip = (value) => NEWEST_BAR_CHIPS[value] ?? value;

// The options panel: the gear left of the fullscreen button, or O. Only controls for features that
// exist are listed; each feature adds its own line here. A panel that cannot start costs only
// itself. While it is open the page does not go idle (wake() below). The Coins section edits a
// draft of the coin list and, on Apply, saves it (or clears it, for config.js's list) and reloads.
// Wall and Chart start open, the other sections folded (the visitor's own choice is saved). A press
// on an alert banner dismisses the banner and leaves the panel open.
const OPTION_SECTIONS = [
  {
    title: 'Wall',
    items: [
      { kind: 'switch', key: 'bigMove', label: 'Big-move pulse' },
      { kind: 'choice', key: 'bigMovePercent', label: 'Size', format: (value) => `${value}%`, enabledBy: 'bigMove' },
      { kind: 'switch', key: 'sound', label: 'Sound' },
      { kind: 'switch', key: 'dayRange', label: 'Day range bar' },
      { kind: 'switch', key: 'pressure', label: 'Buy/sell pressure bar' },
      { kind: 'choice', key: 'trendLine', label: 'Trend line', format: trendLineChip },
      { kind: 'switch', key: 'tabPrice', label: 'Price in the browser tab' },
      { kind: 'switch', key: 'rotate', label: 'Auto-rotate coins' },
      { kind: 'choice', key: 'rotateSeconds', label: 'Every', format: (value) => `${value}s`, enabledBy: 'rotate' },
    ],
  },
  {
    title: 'Chart',
    items: [
      { kind: 'choice', key: 'newestBar', label: 'Newest candle', format: newestBarChip },
      { kind: 'switch', key: 'highLow', label: 'High/low marks' },
      { kind: 'switch', key: 'averages', label: 'Averages (EMA 9, 21)' },
      { kind: 'switch', key: 'whalePops', label: 'Whale pops' },
      { kind: 'choice', key: 'whaleMinUsd', label: 'Smallest pop', format: formatUsdShort, enabledBy: 'whalePops' },
    ],
  },
  {
    title: 'Alerts',
    folded: true,
    items: [
      { kind: 'switch', key: 'alertSound', label: 'Chime' },
      {
        kind: 'custom',
        render: createAlertsSection({
          coins: COINS,
          alerts,
          add: addAlert,
          soloCoin: () => solo,
          priceOf: (id) => prices[id],
        }),
      },
    ],
  },
  {
    title: 'Coins',
    folded: true,
    items: [
      {
        kind: 'custom',
        render: createCoinsSection({
          running: COINS,
          defaults: DEFAULT_COINS,
          loadCatalog: () => loadCatalog({ fetchImpl: networkFetch }),
          findPair: (symbol) => findBinancePair({ symbol, fetchImpl: networkFetch }),
          save: (list) => saveCoins(storage, list),
          clear: () => clearCoins(storage),
          reload: () => window.location.reload(),
        }),
      },
    ],
  },
  {
    title: 'Holdings',
    folded: true,
    items: [
      { kind: 'switch', key: 'holdingsShown', label: 'Show holdings' },
      { kind: 'custom', render: createHoldingsSection({ coins: COINS, holdings, priceOf: (id) => prices[id] }) },
    ],
  },
];
let optionsPanel = null;
try {
  optionsPanel = createOptionsPanel({
    doc: document,
    store: optionsStore,
    sections: OPTION_SECTIONS,
    storage,
    keepOpen: (target) => banners?.contains(target) === true,
    before: fullscreenButton,
    onOpenChange: () => wake(),
  });
} catch (error) {
  console.error('[crypto-wall] the options panel could not start:', error);
}
const optionsOpen = () => optionsPanel !== null && optionsPanel.isOpen();

// Keys. keys.js decides which one action a press asks for (the panel first, then compare, Esc,
// the option letters, the compare or chart keys); this only reads the press's facts and the page's
// state, and performs the action. While the panel is open, a key pressed on one of its controls
// stays with that control (Space and Enter press it), so only Esc and O act there.
function chartKeyState() {
  if (chart === null) return null;
  const { mode, source } = chart.controller.snapshot();
  return { mode, source };
}

function performKey(action) {
  switch (action.type) {
    case 'panel':
      if (action.do === 'close') optionsPanel?.close();
      else optionsPanel?.toggle({ byKeyboard: true });
      break;
    case 'compare':
      setCompare(action.on);
      break;
    case 'solo':
      setSolo(action.id);
      break;
    case 'fullscreen':
      toggleFullscreen();
      break;
    case 'option':
      toggleOption(action.key);
      break;
    case 'compareChart':
      changeCompare(action.kind, action.value);
      break;
    case 'chart':
      changeChart(action.kind, action.value);
      break;
    default:
      break;
  }
}

document.addEventListener('keydown', (event) => {
  const press = {
    key: event.key,
    repeat: event.repeat,
    metaKey: event.metaKey,
    ctrlKey: event.ctrlKey,
    altKey: event.altKey,
    typing: isTypingTarget(event.target),
    // A control inside the panel, not the panel's own box: the panel takes focus itself when the
    // mouse opens it, and the wall's keys must keep working then.
    inside:
      optionsPanel !== null && event.target !== optionsPanel.panel && optionsPanel.panel.contains(event.target),
  };
  const action = keyAction(press, { panelOpen: optionsOpen(), compareOn: compare.on, solo, chart: chartKeyState() });
  if (action !== null) performKey(action);
});

// Idle cursor: hide the cursor and the buttons after 3 s without real pointer movement. Never while
// the options panel is open; closing it wakes the page, so the 3 s start again from there.
const IDLE_MS = 3000;
let idleTimer = null;
let lastPointer = null;

function wake() {
  document.body.classList.remove('is-idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (optionsOpen()) return;
    document.body.classList.add('is-idle');
    // A cursor left resting on the compare chart must not hold its legend on an old time.
    if (compareRun !== null) guardCompare(() => compareRun.view.endHover());
  }, IDLE_MS);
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
// unless a Binance socket is connecting or open), cryptoWall.rowLines for the trend lines ({} while off),
// cryptoWall.options for the current options, cryptoWall.pulse(id, 'up' | 'down') to run a big
// move's pulse (and its sound, when on) without waiting for the market, cryptoWall.whales for each
// coin's whale pops (each with its venue and market), cryptoWall.whale(id, usd, 'buy' | 'sell',
// { fills, taker, venue, market }) to make one, cryptoWall.whaleSockets for each exchange socket's
// { state, trades, streams },
// cryptoWall.alerts for
// the alerts, and cryptoWall.crossAlerts(id, price) to run a tick of that price for that coin through
// the alerts (check, banner, pulse, chime, notification) without waiting for the market,
// cryptoWall.coins for the coins on the wall, cryptoWall.unlisted for the ones Coinbase refused this
// page load, cryptoWall.holdings for the amounts and the total,
// cryptoWall.compare for the compare view ({ on, interval, zoom, legend, controllers }), and
// cryptoWall.rotate for auto-rotate's timer ({ running, nextAt, pausedUntil }), with
// cryptoWall.rotateNow() to run one step at once.
let debugTakers = 0; // names the debug handle's multi-fill orders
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
    return rowLines.snapshot();
  },
  get options() {
    return optionsStore.get();
  },
  // The same path as a detected move. Returns false for an unknown coin or direction.
  pulse(id, direction) {
    let ran = false;
    guardMoves(() => {
      ran = bigMoves.fire(id, direction);
    });
    return ran;
  },
  get whales() {
    return whales.logs();
  },
  get whaleSockets() {
    return whaleVenues.snapshot();
  },
  // An order of `usd` dollars at this moment, down the same path as real trades: one trade, or
  // `fills` trades of one taker, each a step of 0.001% further (up for a buy, down for a sell), the
  // way a big order sweeps the book. On Coinbase by default; `venue` ('binance', 'bybit', 'okx',
  // 'hyperliquid', 'kraken') and `market` ('spot' or 'perp') make it another exchange's, at that
  // market's last price (the coin's price on screen until one is known). A `taker` name makes the
  // trades that taker's, so a later call with the same name grows the same order. Returns whether it
  // popped or grew a pop: false while whale pops are off, before the coin's first price, for a bad
  // coin, amount, side, exchange or fill count, or under the smallest pop size.
  whale(id, usd, side, { fills = 1, taker = null, venue = 'coinbase', market = 'spot' } = {}) {
    let popped = false;
    guardWhales(() => {
      const price = whales.lastPrice(id, venue, market) ?? prices[id];
      if (!currentOptions.whalePops || !COINS.some((coin) => coin.id === id)) return;
      if (!(price > 0) || !(usd > 0) || (side !== 'buy' && side !== 'sell')) return;
      if (!Number.isInteger(fills) || fills < 1 || fills > 100) return;
      debugTakers += 1;
      const name = typeof taker === 'string' && taker !== '' ? `debug-${taker}` : fills > 1 ? `debug-${debugTakers}` : null;
      const step = side === 'buy' ? 0.00001 : -0.00001;
      const time = Date.now();
      for (let fill = 0; fill < fills; fill += 1) {
        const at = price * (1 + step * fill);
        const trade = { kind: 'trade', id, venue, market, price: at, time, size: usd / fills / at, side, taker: name };
        popped = whales.push(trade) !== null || popped;
      }
    });
    return popped;
  },
  get alerts() {
    return alerts.list();
  },
  // The same path as a tick at `price` for the coin `id`, and like a tick it becomes the coin's last
  // price for the next check. Returns the alerts it fired ([] for a bad coin or price).
  crossAlerts(id, price) {
    return checkAlerts(id, price);
  },
  get coins() {
    return COINS.map((coin) => ({ ...coin }));
  },
  get unlisted() {
    return [...unlisted];
  },
  // The saved amounts (coins not on the wall included) and the total over the wall's coins: null
  // without an amount, else { value, change, percent, complete } as the pill shows it.
  get holdings() {
    const amounts = holdings.get();
    return { amounts, total: holdingsTotal({ coins: COINS.map((coin) => coin.id), amounts, prices, opens }) };
  },
  // The saved state, the legend as last drawn ([] while off) and each compare controller's state.
  get compare() {
    const controllers = compareRun === null ? [] : [...compareRun.controllers];
    return {
      ...compare,
      legend: compareLegendList.map((entry) => ({ ...entry })),
      controllers: Object.fromEntries(controllers.map(([id, controller]) => [id, controller.snapshot()])),
    };
  },
  get rotate() {
    return rotator.snapshot();
  },
  // One auto-rotate step now, down the timer's path but without waiting out the pause after a key
  // or click (the console's own keys do not count). Returns whether it showed a coin: false while
  // the option is off, with fewer than two coins, or while compare, the options or a hidden tab
  // hold it.
  rotateNow() {
    let ran = false;
    guardRotate(() => {
      ran = rotator.stepNow();
    });
    return ran;
  },
};

// The feed starts first, so nothing the chart or the stats column do at startup can hold up the
// big price.
feed.start();
followWhaleVenues(currentOptions.whalePops);
if (compare.on) showCompareState();
else showSolo(solo);
guardStats(() => stats.start());
guardRotate(() => rotator.start());
