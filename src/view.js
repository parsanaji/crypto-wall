// The only file that touches the DOM, apart from chart-view.js inside the chart box: builds one
// panel per coin and the solo chart area, and repaints prices, the status line, solo mode, the
// chart's chips and label, and each row's 24h line. Formatting and timing decisions live in
// format.js and pacing.js.
import {
  NARROW_CELL_EM,
  PLACEHOLDER,
  WIDE_CELL_EM,
  diffChars,
  isNarrowChar,
  statusLabel,
  textWidthEm,
} from './format.js';
import { INTERVALS } from './intervals.js';
import { SPARKLINE_BOX } from './sparkline.js';

// Color in over 100 ms plus the 600 ms hold. The 400 ms fade back is the CSS transition.
const TINT_HOLD_MS = 700;
// Room for a five-figure price before any price arrives, so the first paint does not resize.
const MIN_PRICE_EM = textWidthEm('$00,000.00');
const SVG_NS = 'http://www.w3.org/2000/svg';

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

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function buildEntry(coin, onSelect) {
  const row = element('div', 'row');
  row.dataset.id = coin.id;
  row.dataset.stale = '';
  row.style.setProperty('--accent', coin.accent);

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
  const head = element('span', 'head');
  head.append(element('span', 'symbol', coin.symbol), element('span', 'name', coin.name), dot);

  // Screen readers get the whole price from one hidden span; the per-character cells are hidden.
  const spoken = element('span', 'sr-only', 'No price yet');
  const chars = element('span', 'chars');
  chars.setAttribute('aria-hidden', 'true');
  const price = element('span', 'price');
  price.append(spoken, chars);

  // Names for the solo-mode morph (View Transitions). Browsers without the API ignore them.
  const slug = coin.id.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  panel.style.setProperty('view-transition-name', `panel-${slug}`);
  panel.style.setProperty('view-transition-class', 'panel');
  price.style.setProperty('view-transition-name', `price-${slug}`);

  const changeValue = element('span', 'change-value');
  const change = element('span', 'change');
  change.hidden = true;
  change.append(changeValue, element('span', 'change-label', '24h'));

  const quote = element('span', 'quote');
  quote.append(price, change);
  const body = element('span', 'panel-body');
  body.append(head, quote);
  // The faint 24h line: an SVG in the bottom quarter of the panel, before (so behind) the text.
  const line = document.createElementNS(SVG_NS, 'svg');
  line.setAttribute('class', 'row-line');
  line.setAttribute('viewBox', `0 0 ${SPARKLINE_BOX.width} ${SPARKLINE_BOX.height}`);
  line.setAttribute('preserveAspectRatio', 'none');
  line.setAttribute('aria-hidden', 'true');
  const linePath = document.createElementNS(SVG_NS, 'path');
  line.append(linePath);
  panel.append(line, body);
  row.append(glow, panel);

  return {
    row,
    panel,
    price,
    spoken,
    chars,
    change,
    changeValue,
    linePath,
    text: null,
    hasPrice: false,
    tintTimer: null,
  };
}

// The one solo chart area: a header line (label on the left, chips on the right) and the box that
// chart-view.js draws in. It is a sibling of the panel button, so a click on it never toggles solo.
function buildChartArea(onChartControl) {
  const area = element('div', 'chart');
  area.hidden = true;

  const labelText = element('span', 'chart-label-text');
  const note = element('span', 'chart-note');
  const label = element('p', 'chart-label');
  label.append(labelText, note);

  const chips = new Map(); // `${kind}:${value}` -> button
  const chipRow = element('div', 'chart-chips');
  for (const group of CHIP_GROUPS) {
    const groupNode = element('div', 'chip-group');
    groupNode.setAttribute('role', 'group');
    groupNode.setAttribute('aria-label', group.label);
    for (const chip of group.chips) {
      const button = element('button', 'chip', chip.text);
      button.type = 'button';
      button.title = chip.title;
      button.dataset.kind = group.kind;
      button.dataset.value = chip.value;
      button.setAttribute('aria-pressed', 'false');
      // As with the panels: a mouse click drops focus, keyboard activation keeps it.
      button.addEventListener('click', (event) => {
        onChartControl(group.kind, chip.value);
        if (event.detail > 0) button.blur();
      });
      chips.set(`${group.kind}:${chip.value}`, button);
      groupNode.append(button);
    }
    chipRow.append(groupNode);
  }

  const bar = element('div', 'chart-bar');
  bar.append(label, chipRow);
  const box = element('div', 'chart-box');
  area.append(bar, box);
  return { area, labelText, note, chips, box };
}

export function createView({ wall, status, coins, onSelect, onChartControl = () => {} }) {
  const entries = new Map();
  const chart = buildChartArea(onChartControl);
  let state = 'connecting';
  let priceEm = MIN_PRICE_EM;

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
  wall.replaceChildren(...[...entries.values()].map((entry) => entry.row));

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
      if (solo === null) delete wall.dataset.solo;
      else wall.dataset.solo = solo;
      for (const [entryId, entry] of entries) {
        entry.row.hidden = solo !== null && entryId !== solo;
        entry.panel.setAttribute('aria-pressed', String(entryId === solo));
      }
      if (solo !== null) entries.get(solo).row.append(chart.area);
      chart.area.hidden = solo === null;
    },

    // The element chart-view.js draws in.
    chartBox() {
      return chart.box;
    },

    // Which chips are pressed. The Binance chip is disabled for a coin without a Binance pair.
    renderChartControls({ mode, interval, source, binanceEnabled }) {
      const current = { mode, interval, source };
      for (const button of chart.chips.values()) {
        button.setAttribute('aria-pressed', String(current[button.dataset.kind] === button.dataset.value));
      }
      chart.chips.get('source:binance').disabled = !binanceEnabled;
    },

    // `BTC-USD · Coinbase` plus a note: '', 'Loading history' or 'History unavailable, retrying'.
    renderChartLabel({ text, note }) {
      chart.labelText.textContent = text;
      chart.note.textContent = note;
    },

    // A row's 24h line: an SVG path from sparkline.js; '' draws nothing.
    renderRowLine(id, d) {
      const entry = entries.get(id);
      if (entry === undefined) return;
      if (d === '') entry.linePath.removeAttribute('d');
      else entry.linePath.setAttribute('d', d);
    },
  };
}
