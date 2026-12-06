// The wall's DOM (all of the page's, apart from chart-view.js inside the chart box, options-panel.js's
// gear and panel, and tab-view.js's tab title and icon): builds one panel per coin and the solo
// chart area, and repaints prices, the status line, solo mode, the chart's chips, label and
// averages legend, each row's trend line, its big-move pulse, its whale chip and its stats column, and
// the holdings total (a glass pill at the bottom right, or by the solo coin's live dot), the note on
// the row of a coin Coinbase does not list, and the compare view's area (its label, size and zoom
// chips, legend and the box compare-view.js draws in), which takes the rows' place while compare is
// on. The wheel over either chart box becomes zoom
// steps. Formatting and timing decisions live in format.js and pacing.js, zoom decisions in zoom.js,
// what a stats line says in stats.js, the compare numbers in compare.js.
import { COMPARE_INTERVALS, compareColors, formatPercent } from './compare.js';
import {
  NARROW_CELL_EM,
  PLACEHOLDER,
  WIDE_CELL_EM,
  diffChars,
  isNarrowChar,
  statusLabel,
  textWidthEm,
} from './format.js';
import { INTERVALS, intervalById } from './intervals.js';
import { SPARKLINE_BOX, trendWindow } from './sparkline.js';
import { nextStatKey } from './stats.js';
import { popChip } from './whales.js';
import { ZOOM_LEVELS, createWheelStepper, zoomSpanLabel } from './zoom.js';

// Color in over 100 ms plus the 600 ms hold. The 400 ms fade back is the CSS transition.
const TINT_HOLD_MS = 700;
// A big-move pulse: three swells of the glow and a lit border (styles.css --dur-pulse).
const PULSE_MS = 2400;
// A whale pop's chip by the coin's name stays this long; a newer pop starts it again.
const WHALE_CHIP_MS = 6000;
// Room for a five-figure price before any price arrives, so the first paint does not resize.
const MIN_PRICE_EM = textWidthEm('$00,000.00');
const SVG_NS = 'http://www.w3.org/2000/svg';
// The trend line's window until main.js says which (option trendLine; its default).
const DEFAULT_LINE_WINDOW = '24h';

// The solo chart's chips: Line | Candles · 1s … 1d · Coinbase USD | Binance USDT (charts spec 5).
const CHIP_GROUPS = [
  {
    kind: 'mode',
    label: 'Chart type',
    chips: [
      { value: 'line', text: 'Line', title: 'Line or candles (C)' },
      { value: 'candles', text: 'Candles', title: 'Line or candles (C)' },
    ],
  },
  {
    kind: 'interval',
    label: 'Candle size',
    chips: INTERVALS.map(({ id, key }) => ({ value: id, text: id, title: `${id} (${key})` })),
  },
  {
    kind: 'source',
    label: 'Data source',
    chips: [
      { value: 'coinbase', text: 'Coinbase USD', title: 'Coinbase or Binance (B)' },
      { value: 'binance', text: 'Binance USDT', title: 'Coinbase or Binance (B)' },
    ],
  },
];

// The compare view's size chips: 1m … 1d, with the same keys as the solo chart's.
const COMPARE_CHIPS = COMPARE_INTERVALS.map(({ id, key }) => ({ value: id, text: id, title: `${id} (${key})` }));

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// SVG elements take their class as an attribute (their className is not a string).
function svgElement(tag, className) {
  const node = document.createElementNS(SVG_NS, tag);
  node.setAttribute('class', className);
  return node;
}

function buildEntry(coin, onSelect) {
  const row = element('div', 'row');
  row.dataset.id = coin.id;
  row.dataset.stale = '';
  row.style.setProperty('--accent', coin.accent);
  // The head line's length in characters, so styles.css can keep the solo holdings pill clear of
  // the coin's name without measuring fonts.
  row.style.setProperty('--head-ch', String(coin.symbol.length + coin.name.length));

  const glow = element('div', 'glow');
  glow.setAttribute('aria-hidden', 'true');

  const panel = element('button', 'panel');
  panel.type = 'button';
  panel.setAttribute('aria-pressed', 'false');
  // A mouse click (detail > 0) focuses the panel; drop that focus, or a later Esc or F draws a ring
  // that stays for days. Keyboard activation (detail 0) keeps focus and its ring.
  panel.addEventListener('click', (event) => {
    onSelect(coin.id);
    if (event.detail > 0) panel.blur();
  });

  const dot = element('span', 'dot');
  dot.setAttribute('aria-hidden', 'true');
  // The whale chip (Buy $1.2M · Bybit) sits right of the name in a slot of no width, so showing it never
  // moves the name or the live dot. Hidden from screen readers: the panel is a button, and its name
  // must stay the coin's.
  const whaleSlot = element('span', 'whale-slot');
  whaleSlot.setAttribute('aria-hidden', 'true');
  const whaleChip = element('span', 'whale-chip');
  whaleSlot.append(whaleChip);
  // The symbol and the name in one tight box, so the solo morph (styles.css) can move and scale them
  // as one piece.
  const title = element('span', 'title');
  title.append(element('span', 'symbol', coin.symbol), element('span', 'name', coin.name));
  const head = element('span', 'head');
  head.append(title, whaleSlot, dot);

  // Screen readers get the whole price from one hidden span; the per-character cells are hidden.
  const spoken = element('span', 'sr-only', 'No price yet');
  const chars = element('span', 'chars');
  chars.setAttribute('aria-hidden', 'true');
  const price = element('span', 'price');
  price.append(spoken, chars);

  const changeValue = element('span', 'change-value');
  const change = element('span', 'change');
  change.hidden = true;
  change.append(changeValue, element('span', 'change-label', '24h'));

  // The stats column under the change: one line per stat that is on (renderStat). Hidden, and so
  // out of the layout, while it has no line.
  const stats = element('span', 'stats');
  stats.hidden = true;
  const side = element('span', 'quote-side');
  side.append(change, stats);

  // The trend line: the room right of the side column, so it never runs under the price, the change
  // or a stats line (styles.css hides it where that room is too small). A line, the fill under it
  // (the row's own gradient, fading towards the bottom) and, off the 24H window, a small label.
  const line = element('span', 'row-line');
  line.setAttribute('aria-hidden', 'true');
  line.dataset.window = DEFAULT_LINE_WINDOW;
  const lineChart = svgElement('svg', 'row-line-chart');
  lineChart.setAttribute('viewBox', `0 0 ${SPARKLINE_BOX.width} ${SPARKLINE_BOX.height}`);
  lineChart.setAttribute('preserveAspectRatio', 'none');
  const fade = svgElement('linearGradient', 'row-line-fade');
  // The gradient's id must be the page's only one: the coin's id, in letters, digits and dashes.
  fade.id = `row-line-fade-${coin.id.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  for (const [attribute, value] of [['x1', '0'], ['y1', '0'], ['x2', '0'], ['y2', '1']]) fade.setAttribute(attribute, value);
  fade.append(svgElement('stop', 'row-line-stop-top'), svgElement('stop', 'row-line-stop-bottom'));
  fade.children[0].setAttribute('offset', '0');
  fade.children[1].setAttribute('offset', '1');
  const defs = svgElement('defs', 'row-line-defs');
  defs.append(fade);
  const lineArea = svgElement('path', 'row-line-area');
  lineArea.setAttribute('fill', `url(#${fade.id})`);
  const linePath = svgElement('path', 'row-line-path');
  lineChart.append(defs, lineArea, linePath);
  const lineLabel = element('span', 'row-line-label');
  lineLabel.hidden = true;
  line.append(lineChart, lineLabel);

  const quote = element('span', 'quote');
  quote.append(price, side, line);
  const body = element('span', 'panel-body');
  body.append(head, quote);
  panel.append(body);
  row.append(glow, panel);

  return {
    row,
    panel,
    price,
    spoken,
    chars,
    change,
    changeValue,
    line,
    lineArea,
    linePath,
    side,
    lineLabel,
    stats,
    statLines: new Map(), // key -> the line's elements, in STAT_ORDER on screen
    text: null,
    hasPrice: false,
    tintTimer: null,
    pulseTimer: null,
    whaleChip,
    whaleKey: null, // the pop the chip shows, while it shows
    whaleTimer: null,
  };
}

// One stats line: label, start text, track (a dot or a split, drawn in CSS from --at) and end text.
// Every part is always there; data-track says which track shows, 'none' for a text-only line.
function buildStatLine(key) {
  const node = element('span', 'stat');
  node.dataset.stat = key;
  const track = element('span', 'stat-track');
  track.setAttribute('aria-hidden', 'true');
  track.append(element('span', 'stat-mark'));
  const parts = {
    label: element('span', 'stat-label'),
    start: element('span', 'stat-start'),
    end: element('span', 'stat-end'),
  };
  node.append(parts.label, parts.start, track, parts.end);
  return { node, track, ...parts };
}


// Text is written only when it changed: the pressure line repaints every second.
function setText(node, text) {
  const value = typeof text === 'string' ? text : '';
  if (node.textContent !== value) node.textContent = value;
}

// A chart chip. As with the panels: a mouse click drops focus, keyboard activation keeps it.
function chipButton(text, title, onPress) {
  const button = element('button', 'chip', text);
  button.type = 'button';
  button.title = title;
  button.addEventListener('click', (event) => {
    onPress();
    if (event.detail > 0) button.blur();
  });
  return button;
}

function chipGroup(label) {
  const groupNode = element('div', 'chip-group');
  groupNode.setAttribute('role', 'group');
  groupNode.setAttribute('aria-label', label);
  return groupNode;
}

// The zoom group: − | the span shown (press it for the whole view) | +. Plain buttons, not
// toggles, so no aria-pressed; renderChartControls writes the span and disables the ends.
function buildZoomGroup(onChartControl) {
  const out = chipButton('−', 'Zoom out (-)', () => onChartControl('zoom', 'out'));
  out.setAttribute('aria-label', 'Zoom out');
  const readout = chipButton('', 'Whole view (0)', () => onChartControl('zoom', 'reset'));
  readout.classList.add('chip-zoom-span');
  const zoomIn = chipButton('+', 'Zoom in (+)', () => onChartControl('zoom', 'in'));
  zoomIn.setAttribute('aria-label', 'Zoom in');
  const groupNode = chipGroup('Zoom');
  groupNode.append(out, readout, zoomIn);
  return { groupNode, out, readout, zoomIn };
}

// The zoom readout and the ends of a zoom group: the readout shows the time the shown bars cover,
// so it follows the size as well as the level, and on the solo chart the newest bar's place (fewer
// bars when it sits left of the right edge). The compare chart keeps its newest bar at the edge.
function paintZoom({ out, readout, zoomIn }, interval, zoom, newestBar = 'right') {
  const size = intervalById(interval);
  const span = size === null ? '' : zoomSpanLabel(size, zoom, newestBar);
  readout.textContent = span;
  readout.setAttribute(
    'aria-label',
    zoom === 0 ? `Showing the whole view, the last ${span}` : `Showing the last ${span}. Show the whole view`,
  );
  out.disabled = zoom === 0;
  readout.disabled = zoom === 0;
  zoomIn.disabled = zoom === ZOOM_LEVELS.length - 1;
}

// The wheel over a chart box zooms its chart. Not passive, so the page never scrolls instead; the
// stepper turns a trackpad's stream of small deltas into one step per swipe-length, not one per event.
function zoomOnWheel(box, onControl) {
  const wheel = createWheelStepper();
  box.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      const step = wheel.push(event.deltaY, event.deltaMode);
      if (step !== null) onControl('zoom', step);
    },
    { passive: false },
  );
}

// The one solo chart area: a header line (label on the left, chips on the right) and the box that
// chart-view.js draws in. It is a sibling of the panel button, so a click on it never toggles solo.
function buildChartArea(onChartControl) {
  const area = element('div', 'chart');
  area.hidden = true;

  const labelText = element('span', 'chart-label-text');
  const note = element('span', 'chart-note');
  // The averages' legend, shown while they are on: each name in its line's colour.
  const legend = element('span', 'chart-legend');
  legend.hidden = true;
  legend.append(element('span', 'chart-legend-fast', 'EMA 9'), element('span', 'chart-legend-slow', 'EMA 21'));
  const label = element('p', 'chart-label');
  label.append(labelText, note, legend);

  const chips = new Map(); // `${kind}:${value}` -> button
  const chipRow = element('div', 'chart-chips');
  for (const group of CHIP_GROUPS) {
    const groupNode = chipGroup(group.label);
    for (const chip of group.chips) {
      const button = chipButton(chip.text, chip.title, () => onChartControl(group.kind, chip.value));
      button.dataset.kind = group.kind;
      button.dataset.value = chip.value;
      button.setAttribute('aria-pressed', 'false');
      chips.set(`${group.kind}:${chip.value}`, button);
      groupNode.append(button);
    }
    chipRow.append(groupNode);
  }
  const zoom = buildZoomGroup(onChartControl);
  chipRow.append(zoom.groupNode);

  const bar = element('div', 'chart-bar');
  bar.append(label, chipRow);
  const box = element('div', 'chart-box');
  zoomOnWheel(box, onChartControl);
  area.append(bar, box);
  return { area, labelText, note, legend, chips, zoom, box };
}

// The compare view's area, the wall's only item while compare is on: the header line as on the solo
// chart (label and note on the left; the size chips and the zoom group on the right), the legend
// line (`BTC +1.24%  ·  SOL −0.38%`, each entry a button that shows that coin alone), and the box
// compare-view.js draws in.
function buildCompareArea(coins, onCompareControl, onCompareSelect, onFocusHandover) {
  const area = element('section', 'compare');
  area.hidden = true;
  area.setAttribute('aria-label', 'Compare coins');

  const labelText = element('span', 'chart-label-text');
  const note = element('span', 'chart-note');
  const label = element('p', 'chart-label');
  label.append(labelText, note);

  const chips = new Map(); // size id -> button
  const sizes = chipGroup('Size');
  for (const chip of COMPARE_CHIPS) {
    const button = chipButton(chip.text, chip.title, () => onCompareControl('interval', chip.value));
    button.dataset.kind = 'interval';
    button.dataset.value = chip.value;
    button.setAttribute('aria-pressed', 'false');
    chips.set(chip.value, button);
    sizes.append(button);
  }
  const zoom = buildZoomGroup(onCompareControl);
  const chipRow = element('div', 'chart-chips');
  chipRow.append(sizes, zoom.groupNode);
  const bar = element('div', 'chart-bar');
  bar.append(label, chipRow);

  const legend = element('p', 'compare-legend');
  const entries = new Map(); // coin id -> { button, percent }
  // Each symbol in its line's colour (compare.js; compare-view.js draws the lines with the same).
  const colors = compareColors(coins);
  coins.forEach((coin, index) => {
    if (index > 0) {
      const separator = element('span', 'compare-sep', '·');
      separator.setAttribute('aria-hidden', 'true');
      legend.append(separator);
    }
    const percent = element('span', 'compare-percent', formatPercent(null));
    percent.dataset.direction = 'flat';
    const button = element('button', 'compare-entry');
    button.type = 'button';
    button.title = `Show ${coin.symbol} alone`;
    // A mouse click drops the button's focus, as the chips do. A keyboard press whose button has
    // focus leaves the compare view, which hides the button: onFocusHandover(id) asks for the focus
    // to go to that coin's row once it shows.
    button.addEventListener('click', (event) => {
      if (event.detail > 0) button.blur();
      else if (document.activeElement === button) onFocusHandover(coin.id);
      onCompareSelect(coin.id);
    });
    button.style.setProperty('--accent', colors.get(coin.id) ?? coin.accent);
    button.append(element('span', 'compare-symbol', coin.symbol), percent);
    entries.set(coin.id, { button, percent });
    legend.append(button);
  });

  const box = element('div', 'chart-box compare-box');
  zoomOnWheel(box, onCompareControl);
  area.append(bar, legend, box);
  return { area, labelText, note, chips, zoom, legend, entries, box };
}

export function createView({
  wall,
  status,
  coins,
  onSelect,
  onChartControl = () => {},
  onCompareControl = () => {},
  onCompareSelect = () => {},
}) {
  const entries = new Map();
  const chart = buildChartArea(onChartControl);
  // The coin whose row takes the focus when it next shows alone (a legend entry pressed from the
  // keyboard), or null.
  let focusHandover = null;
  const compare = buildCompareArea(coins, onCompareControl, onCompareSelect, (id) => {
    focusHandover = id;
  });
  let soloId = null;
  let compareOn = false;
  // The holdings total: with all coins shown it sits by itself at the bottom right of the screen,
  // left of the round buttons (in the DOM right after the status line); in solo mode it moves into
  // the solo row, beside the live dot, since the chart owns the bottom there. Information, not a control: it
  // never hides with the idle cursor and takes no pointer events (styles.css).
  const holdingsTotal = element('p', 'holdings-total');
  holdingsTotal.hidden = true;
  status.after(holdingsTotal);
  let state = 'connecting';
  let priceEm = MIN_PRICE_EM;

  // How many rows the wall has (fixed until the coin list changes, which reloads the page): a wall
  // of one row sizes its stats lines as solo mode does (styles.css).
  wall.dataset.rows = String(coins.length);
  wall.style.setProperty('--cell-wide', String(WIDE_CELL_EM));
  wall.style.setProperty('--cell-narrow', String(NARROW_CELL_EM));
  wall.style.setProperty('--price-em', String(priceEm));

  function paintChars(entry, text) {
    const cells = diffChars(entry.hasPrice ? entry.text : null, text).map(({ char, changed }) => {
      const cell = element('span', 'char', char);
      if (isNarrowChar(char)) cell.classList.add('is-narrow');
      if (changed) cell.classList.add('is-changed');
      return cell;
    });
    entry.chars.replaceChildren(...cells);
    entry.text = text;
  }

  // Every row shares one font size, sized for the widest price on the wall.
  function syncPriceWidth() {
    let widest = MIN_PRICE_EM;
    for (const entry of entries.values()) {
      if (entry.hasPrice) widest = Math.max(widest, textWidthEm(entry.text));
    }
    if (widest === priceEm) return;
    priceEm = widest;
    wall.style.setProperty('--price-em', String(widest));
  }

  function applyTint(entry, tint) {
    clearTimeout(entry.tintTimer);
    entry.price.dataset.tint = tint;
    entry.tintTimer = setTimeout(() => {
      delete entry.price.dataset.tint;
      entry.tintTimer = null;
    }, TINT_HOLD_MS);
  }

  for (const coin of coins) {
    const entry = buildEntry(coin, onSelect);
    paintChars(entry, PLACEHOLDER);
    entries.set(coin.id, entry);
  }
  wall.replaceChildren(...[...entries.values()].map((entry) => entry.row), compare.area);

  return {
    // priceText comes from formatPrice, change from formatChange (null hides it).
    renderPrice(id, { priceText, change, tint }) {
      const entry = entries.get(id);
      if (entry === undefined) return;
      entry.price.classList.toggle('is-first', !entry.hasPrice);
      paintChars(entry, priceText);
      entry.hasPrice = true;
      entry.spoken.textContent = priceText;
      syncPriceWidth();

      entry.change.hidden = change === null;
      // The row's glow follows the same 24h direction as the change text, so they never disagree.
      if (change === null) {
        delete entry.row.dataset.trend;
      } else {
        entry.change.dataset.direction = change.direction;
        entry.changeValue.textContent = change.text;
        entry.row.dataset.trend = change.direction;
      }
      if (tint !== null) applyTint(entry, tint);
      // Only a price painted while the feed is live counts as fresh.
      if (state === 'live') delete entry.row.dataset.stale;
    },

    renderStatus(nextState, lastPriceAt) {
      state = nextState;
      wall.dataset.state = nextState;
      status.textContent = statusLabel(nextState, lastPriceAt);
      // Prices stay dim after a reconnect until each coin's next price arrives.
      if (nextState !== 'live') {
        for (const entry of entries.values()) entry.row.dataset.stale = '';
      }
    },

    // The coin to show alone, or null for all coins. The chart area moves into the solo row; in
    // stacked mode it stays hidden (and empty: main.js destroys the chart) where it last was.
    setSolo(id) {
      const solo = entries.has(id) ? id : null;
      soloId = solo;
      if (solo === null) delete wall.dataset.solo;
      else wall.dataset.solo = solo;
      for (const [entryId, entry] of entries) {
        entry.row.hidden = solo !== null && entryId !== solo;
        entry.panel.setAttribute('aria-pressed', String(entryId === solo));
      }
      if (solo !== null) entries.get(solo).row.append(chart.area);
      // While compare is on the rows are hidden, so the total stays at the bottom right.
      if (solo !== null && !compareOn) entries.get(solo).row.append(holdingsTotal);
      else status.after(holdingsTotal);
      chart.area.hidden = solo === null;
      // The legend entry pressed from the keyboard is hidden now: its coin's row takes the focus.
      if (!compareOn && focusHandover !== null) {
        if (focusHandover === solo) entries.get(solo).panel.focus({ preventScroll: true });
        focusHandover = null;
      }
    },

    // The compare view on or off. On: data-view="compare" on the wall, so styles.css hides the rows,
    // and the compare area shows in their place; the holdings total sits at the bottom right (the
    // rows, the solo one too, are hidden). Off: the rows come back as they were, solo or not.
    setCompare(on) {
      compareOn = Boolean(on);
      if (compareOn) wall.dataset.view = 'compare';
      else delete wall.dataset.view;
      compare.area.hidden = !compareOn;
      if (!compareOn && soloId !== null) entries.get(soloId).row.append(holdingsTotal);
      else status.after(holdingsTotal);
    },

    // The element compare-view.js draws in.
    compareBox() {
      return compare.box;
    },

    // The pressed size chip and the zoom group, as on the solo chart.
    renderCompareControls({ interval, zoom = 0 }) {
      for (const [value, button] of compare.chips) button.setAttribute('aria-pressed', String(value === interval));
      paintZoom(compare.zoom, interval, zoom);
    },

    // `Compare · Coinbase · 5m` plus a note: '', 'Loading history' or 'History unavailable, retrying'.
    renderCompareLabel({ text, note }) {
      setText(compare.labelText, text);
      setText(compare.note, note);
    },

    // The legend (compare.js compareLegend): each coin's change over the window, or at the hovered
    // time, coloured up or down by styles.css from data-direction.
    renderCompareLegend(list) {
      for (const entry of Array.isArray(list) ? list : []) {
        const shown = compare.entries.get(entry.id);
        if (shown === undefined) continue;
        setText(shown.percent, formatPercent(entry.percent));
        shown.percent.dataset.direction = entry.direction;
      }
    },

    // The holdings total's text (holdings.js totalText), or null to hide it.
    renderHoldingsTotal(text) {
      holdingsTotal.hidden = typeof text !== 'string';
      setText(holdingsTotal, text);
    },

    // The element chart-view.js draws in.
    chartBox() {
      return chart.box;
    },

    // Focuses the solo chart's first chip (Line): where the focus goes when the alert tag that held
    // it is removed and no other tag is left (chart-view.js).
    focusChartControls() {
      chart.chips.values().next().value?.focus({ preventScroll: true });
    },

    // A coin Coinbase does not list (feed.js onRejected): one dim line beside its empty price, in the
    // side column where the 24h change would be, saying so and where to remove it. Made only when
    // needed, so the rows of a normal wall are unchanged.
    renderUnlisted(id) {
      const entry = entries.get(id);
      if (entry === undefined || entry.row.dataset.unlisted !== undefined) return;
      entry.row.dataset.unlisted = '';
      const note = element('span', 'row-note', `Coinbase does not list ${id}. Remove it in Options, Coins.`);
      entry.side.insertBefore(note, entry.stats);
    },

    // Which chips are pressed. The Binance chip is disabled for a coin without a Binance pair. The
    // zoom readout shows the time the shown bars cover, so it follows the size as well as the level
    // and the newest bar's place (option newestBar; the right edge when not given).
    renderChartControls({ mode, interval, source, binanceEnabled, zoom = 0, newestBar = 'right' }) {
      const current = { mode, interval, source };
      for (const button of chart.chips.values()) {
        button.setAttribute('aria-pressed', String(current[button.dataset.kind] === button.dataset.value));
      }
      chart.chips.get('source:binance').disabled = !binanceEnabled;
      paintZoom(chart.zoom, interval, zoom, newestBar);
    },

    // `BTC-USD · Coinbase` plus a note: '', 'Loading history' or 'History unavailable, retrying'.
    renderChartLabel({ text, note }) {
      chart.labelText.textContent = text;
      chart.note.textContent = note;
    },

    // The averages' legend by the chart label, while the averages are on.
    renderAveragesLegend(on) {
      chart.legend.hidden = !on;
    },

    // A row's trend line: a shape from sparkline.js ({ line, area, direction }); an empty line draws
    // nothing. The first path after nothing sets data-drawn, which styles.css fades in; later paths
    // only redraw. The direction is the window's own (styles.css uses it off the 24H window).
    renderRowLine(id, { line, area, direction }) {
      const entry = entries.get(id);
      if (entry === undefined) return;
      entry.line.dataset.direction = direction;
      if (line === '') {
        entry.linePath.removeAttribute('d');
        entry.lineArea.removeAttribute('d');
        delete entry.line.dataset.drawn;
        return;
      }
      entry.linePath.setAttribute('d', line);
      entry.lineArea.setAttribute('d', area);
      entry.line.dataset.drawn = '';
    },

    // The trend line's window (option trendLine) on every row: 'off' (or unknown) hides the lines;
    // at 24H the change's own label says the window, any other gets its label (7D) in the line's box.
    setRowLineWindow(id) {
      const window = trendWindow(id);
      for (const entry of entries.values()) {
        entry.line.hidden = window === null;
        if (window === null) continue;
        entry.line.dataset.window = window.id;
        entry.lineLabel.textContent = window.label;
        entry.lineLabel.hidden = window.id === DEFAULT_LINE_WINDOW;
      }
    },

    // A big move: data-pulse="up" or "down" on the row for 2.4 s, which styles.css turns into three
    // swells of the glow and a lit border. A new pulse while one runs starts it again from the top.
    pulse(id, direction) {
      const entry = entries.get(id);
      if (entry === undefined || (direction !== 'up' && direction !== 'down')) return;
      clearTimeout(entry.pulseTimer);
      if (entry.row.dataset.pulse !== undefined) {
        delete entry.row.dataset.pulse;
        void entry.row.offsetWidth; // one style pass without the attribute, so the animation restarts
      }
      entry.row.dataset.pulse = direction;
      entry.pulseTimer = setTimeout(() => {
        delete entry.row.dataset.pulse;
        entry.pulseTimer = null;
      }, PULSE_MS);
    },

    // A whale pop (whales.js) on its coin's row: `Buy $1.2M · Bybit` in green or `Sell $1.2M ·
    // Coinbase` in red by the name (whales.js popChip), for 6 s. A new pop (fresh) replaces the chip and starts the 6 s again; a later fill of
    // the pop shown only changes the amount; one of a pop no longer shown is ignored. null hides it.
    renderWhale(id, pop) {
      const entry = entries.get(id);
      if (entry === undefined) return;
      const chip = entry.whaleChip;
      if (pop === null || pop === undefined) {
        clearTimeout(entry.whaleTimer);
        entry.whaleTimer = null;
        entry.whaleKey = null;
        chip.classList.remove('is-shown');
        return;
      }
      if (!pop.fresh && pop.key !== entry.whaleKey) return;
      const side = pop.side === 'sell' ? 'sell' : 'buy';
      chip.dataset.side = side;
      chip.textContent = popChip(pop);
      if (!pop.fresh) return;
      entry.whaleKey = pop.key;
      clearTimeout(entry.whaleTimer);
      chip.classList.add('is-shown');
      entry.whaleTimer = setTimeout(() => {
        chip.classList.remove('is-shown');
        entry.whaleKey = null;
        entry.whaleTimer = null;
      }, WHALE_CHIP_MS);
    },

    // One line of a row's stats column, by key (stats.js gives the line and STAT_ORDER the place).
    // null takes the line away; the column hides when its last line goes. Lines are made once and
    // updated in place.
    renderStat(id, key, line) {
      const entry = entries.get(id);
      if (entry === undefined) return;
      let built = entry.statLines.get(key);
      if (line === null || line === undefined) {
        if (built === undefined) return;
        built.node.remove();
        entry.statLines.delete(key);
        entry.stats.hidden = entry.statLines.size === 0;
        return;
      }
      if (built === undefined) {
        built = buildStatLine(key);
        const next = nextStatKey(entry.statLines.keys(), key);
        entry.stats.insertBefore(built.node, next === null ? null : entry.statLines.get(next).node);
        entry.statLines.set(key, built);
      }
      setText(built.label, line.label);
      setText(built.start, line.start);
      setText(built.end, line.end);
      const track = line.track ?? null;
      built.node.dataset.track = track === null ? 'none' : track.kind;
      const at = track !== null && Number.isFinite(track.at) ? String(Math.min(1, Math.max(0, track.at))) : null;
      if (at === null) built.track.style.removeProperty('--at');
      else built.track.style.setProperty('--at', at);
      built.track.classList.toggle('is-empty', at === null);
      entry.stats.hidden = false;
    },
  };
}
