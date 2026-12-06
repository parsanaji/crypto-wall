import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareColors } from '../src/compare.js';
import { fakeDoc, find, findAll } from './helpers/fake-dom.js';

// view.js builds with the page's document; here that is the shared fake one. Each test file runs in
// its own process, so setting it here touches no other test.
const doc = fakeDoc();
globalThis.document = doc;
const { createView } = await import('../src/view.js');

const COINS = [
  { id: 'BTC-USD', symbol: 'BTC', name: 'Bitcoin', accent: '#F7931A' },
  { id: 'SOL-USD', symbol: 'SOL', name: 'Solana', accent: '#9945FF' },
  { id: 'ZEC-USD', symbol: 'ZEC', name: 'Zcash', accent: '#F4B728' },
];

function setup() {
  const body = doc.createElement('body');
  const wall = doc.createElement('main');
  const status = doc.createElement('p');
  body.append(wall, status);
  const calls = { select: [], chart: [], compare: [], compareSelect: [] };
  const view = createView({
    wall,
    status,
    coins: COINS,
    onSelect: (id) => calls.select.push(id),
    onChartControl: (kind, value) => calls.chart.push([kind, value]),
    onCompareControl: (kind, value) => calls.compare.push([kind, value]),
    onCompareSelect: (id) => calls.compareSelect.push(id),
  });
  const area = find(wall, 'compare');
  const rows = () => wall.children.filter((child) => child.className === 'row');
  const total = () => find(body, 'holdings-total');
  return { body, wall, status, view, calls, area, rows, total };
}

const pressed = (button) => button.getAttribute('aria-pressed');

test('the compare area is built once, after the rows, hidden until compare is on', () => {
  const { wall, area, view, rows } = setup();
  assert.equal(rows().length, 3);
  assert.equal(wall.children.at(-1), area);
  assert.equal(area.hidden, true);
  assert.equal(area.getAttribute('aria-label'), 'Compare coins');
  assert.equal(view.compareBox(), find(area, 'compare-box'));
  assert.ok(view.compareBox().classList.contains('chart-box'));
  assert.equal(wall.dataset.view, undefined);
});

test('setCompare swaps the rows for the compare area, and back', () => {
  const { wall, area, view } = setup();
  view.setCompare(true);
  assert.equal(wall.dataset.view, 'compare');
  assert.equal(area.hidden, false);
  view.setCompare(false);
  assert.equal(wall.dataset.view, undefined);
  assert.equal(area.hidden, true);
});

test('the holdings total sits at the bottom left in compare, and goes back to the solo row after', () => {
  const { view, status, total, rows } = setup();
  view.setSolo('SOL-USD');
  assert.equal(total().parent, rows()[1]);
  view.setCompare(true);
  assert.equal(total().parent, status.parent);
  assert.equal(status.parent.children[status.parent.children.indexOf(status) + 1], total());
  // A solo coin set while compare is on keeps the total at the bottom left.
  view.setSolo('BTC-USD');
  assert.equal(total().parent, status.parent);
  view.setCompare(false);
  assert.equal(total().parent, rows()[0]);
  view.setSolo(null);
  view.setCompare(true);
  view.setCompare(false);
  assert.equal(total().parent, status.parent);
});

test('the size chips are 1m to 1d with their keys, and report through onCompareControl', () => {
  const { area, calls } = setup();
  const chips = findAll(area, 'chip').filter((chip) => chip.dataset.kind === 'interval');
  assert.deepEqual(
    chips.map((chip) => [chip.textContent, chip.title]),
    [
      ['1m', '1m (2)'],
      ['5m', '5m (3)'],
      ['15m', '15m (4)'],
      ['1h', '1h (5)'],
      ['1d', '1d (6)'],
    ],
  );
  chips[2].fire('click', { detail: 1 });
  assert.deepEqual(calls.compare, [['interval', '15m']]);
});

test('the zoom group reports in, out and reset', () => {
  const { area, calls } = setup();
  const group = findAll(area, 'chip-group').find((node) => node.getAttribute('aria-label') === 'Zoom');
  const [out, readout, zoomIn] = group.children;
  zoomIn.fire('click', { detail: 0 });
  out.fire('click', { detail: 0 });
  readout.fire('click', { detail: 0 });
  assert.deepEqual(calls.compare, [
    ['zoom', 'in'],
    ['zoom', 'out'],
    ['zoom', 'reset'],
  ]);
});

test('renderCompareControls presses the size and writes the zoom readout', () => {
  const { area, view } = setup();
  view.renderCompareControls({ interval: '15m', zoom: 0 });
  const chips = findAll(area, 'chip').filter((chip) => chip.dataset.kind === 'interval');
  assert.deepEqual(chips.map(pressed), ['false', 'false', 'true', 'false', 'false']);
  const group = findAll(area, 'chip-group').find((node) => node.getAttribute('aria-label') === 'Zoom');
  const [out, readout, zoomIn] = group.children;
  assert.equal(readout.textContent, '3.1d'); // 300 bars of 15m
  assert.equal(out.disabled, true);
  assert.equal(zoomIn.disabled, false);
  view.renderCompareControls({ interval: '5m', zoom: 4 });
  assert.equal(readout.textContent, '2.5h');
  assert.equal(out.disabled, false);
  assert.equal(zoomIn.disabled, true);
});

test('the wheel over the compare box zooms', () => {
  const { view, calls } = setup();
  const prevented = view.compareBox().fire('wheel', { deltaY: -120, deltaMode: 0 });
  assert.equal(prevented, true);
  assert.deepEqual(calls.compare, [['zoom', 'in']]);
});

test('the legend: one entry per coin in its accent, the percent and its direction', () => {
  const { area, view } = setup();
  const legend = find(area, 'compare-legend');
  const entries = findAll(legend, 'compare-entry');
  assert.equal(entries.length, 3);
  assert.equal(findAll(legend, 'compare-sep').length, 2);
  assert.equal(entries[0].style.getPropertyValue('--accent'), '#F7931A');
  // The legend names each line in its line's colour: ZEC's accent is nearly BTC's, so both use
  // compare.js's fallback for it.
  assert.equal(entries[1].style.getPropertyValue('--accent'), '#9945FF');
  assert.equal(entries[2].style.getPropertyValue('--accent'), compareColors(COINS).get('ZEC-USD'));
  assert.equal(entries[2].style.getPropertyValue('--accent'), '#E8EAED');
  assert.equal(find(entries[0], 'compare-symbol').textContent, 'BTC');
  assert.equal(find(entries[0], 'compare-percent').textContent, '—');
  view.renderCompareLegend([
    { id: 'BTC-USD', symbol: 'BTC', accent: '#F7931A', percent: 1.244, direction: 'up' },
    { id: 'SOL-USD', symbol: 'SOL', accent: '#9945FF', percent: -0.38, direction: 'down' },
    { id: 'ZEC-USD', symbol: 'ZEC', accent: '#F4B728', percent: null, direction: 'flat' },
    { id: 'DOGE-USD', symbol: 'DOGE', accent: '#000', percent: 1, direction: 'up' },
  ]);
  const percents = entries.map((entry) => find(entry, 'compare-percent'));
  assert.deepEqual(
    percents.map((node) => [node.textContent, node.dataset.direction]),
    [
      ['+1.24%', 'up'],
      ['−0.38%', 'down'],
      ['—', 'flat'],
    ],
  );
});

test('a click on a legend entry asks to show that coin alone', () => {
  const { area, calls } = setup();
  const entries = findAll(area, 'compare-entry');
  assert.equal(entries[1].tag, 'button');
  assert.equal(entries[1].title, 'Show SOL alone');
  entries[1].fire('click', { detail: 1 });
  assert.deepEqual(calls.compareSelect, ['SOL-USD']);
  assert.deepEqual(calls.select, []);
});

// The compare area hides when the press leaves compare, which would drop a keyboard user's focus on
// <body>: it goes to the coin's row button instead (the panel the solo view shows).
test('a legend entry pressed from the keyboard hands its focus to the coin\'s row once it shows', () => {
  const { area, view, rows, calls } = setup();
  view.setCompare(true);
  const entry = findAll(area, 'compare-entry')[1];
  entry.focus();
  entry.fire('click', { detail: 0 });
  assert.deepEqual(calls.compareSelect, ['SOL-USD']);
  assert.equal(doc.activeElement, entry); // main.js leaves compare later (a view transition)
  view.setCompare(false);
  view.setSolo('SOL-USD');
  assert.equal(doc.activeElement, find(rows()[1], 'panel'));
  // Once only: a later solo change moves nothing.
  doc.activeElement = null;
  view.setSolo(null);
  view.setSolo('SOL-USD');
  assert.equal(doc.activeElement, null);
});

test('the same when leaving compare happens at once, inside the press', () => {
  const wall = doc.createElement('main');
  const status = doc.createElement('p');
  doc.createElement('body').append(wall, status);
  let view = null;
  view = createView({
    wall,
    status,
    coins: COINS,
    onSelect: () => {},
    onCompareSelect: (id) => {
      view.setCompare(false);
      view.setSolo(id);
    },
  });
  view.setCompare(true);
  const entry = findAll(wall, 'compare-entry')[2];
  entry.focus();
  entry.fire('click', { detail: 0 });
  assert.equal(doc.activeElement, find(wall.children[2], 'panel'));
});

test('a legend entry pressed with the mouse moves no focus', () => {
  const { area, view } = setup();
  view.setCompare(true);
  const entry = findAll(area, 'compare-entry')[0];
  entry.focus(); // the browser focuses a clicked button
  entry.fire('click', { detail: 1 });
  view.setCompare(false);
  view.setSolo('BTC-USD');
  assert.equal(doc.activeElement, null); // dropped, as every mouse-pressed button here does
});

test('a keyboard press whose coin is not the one shown alone moves no focus', () => {
  const { area, view } = setup();
  view.setCompare(true);
  const entry = findAll(area, 'compare-entry')[0];
  entry.focus();
  entry.fire('click', { detail: 0 });
  view.setCompare(false);
  view.setSolo('ZEC-USD');
  assert.equal(doc.activeElement, entry);
});

test('focusChartControls focuses the solo chart\'s first chip', () => {
  const { wall, view } = setup();
  view.setSolo('BTC-USD');
  doc.activeElement = null;
  view.focusChartControls();
  const first = findAll(find(wall, 'chart'), 'chip')[0];
  assert.equal(first.dataset.value, 'line');
  assert.equal(doc.activeElement, first);
});

test('a coin Coinbase does not list says so on its row, beside the empty price', () => {
  const { view, rows } = setup();
  assert.equal(find(rows()[1], 'row-note'), null); // nothing is added until it is needed
  view.renderUnlisted('SOL-USD');
  const row = rows()[1];
  const note = find(row, 'row-note');
  assert.equal(note.textContent, 'Coinbase does not list SOL-USD. Remove it in Options, Coins.');
  assert.equal(note.parent, find(row, 'quote-side'));
  assert.equal(note.parent.children.indexOf(note), note.parent.children.indexOf(find(row, 'stats')) - 1);
  assert.equal(row.dataset.unlisted, '');
  assert.equal(find(rows()[0], 'row-note'), null);
  view.renderUnlisted('SOL-USD'); // once is enough
  assert.equal(findAll(row, 'row-note').length, 1);
  assert.doesNotThrow(() => view.renderUnlisted('DOGE-USD'));
});

test('the compare label and its note', () => {
  const { area, view } = setup();
  view.renderCompareLabel({ text: 'Compare · Coinbase · 5m', note: 'Loading history' });
  assert.equal(find(area, 'chart-label-text').textContent, 'Compare · Coinbase · 5m');
  assert.equal(find(area, 'chart-note').textContent, 'Loading history');
});

test('the solo chart chips still work as before', () => {
  const { wall, view, calls } = setup();
  view.setSolo('BTC-USD'); // the chart area moves into the solo row
  const soloArea = find(wall, 'chart');
  assert.equal(soloArea.hidden, false);
  view.renderChartControls({ mode: 'candles', interval: '1m', source: 'coinbase', binanceEnabled: false, zoom: 1 });
  const chips = findAll(soloArea, 'chip');
  const byValue = (value) => chips.find((chip) => chip.dataset.value === value);
  assert.equal(pressed(byValue('candles')), 'true');
  assert.equal(pressed(byValue('1m')), 'true');
  assert.equal(byValue('binance').disabled, true);
  const readout = find(soloArea, 'chip-zoom-span');
  assert.equal(readout.textContent, '3h');
  byValue('5m').fire('click', { detail: 1 });
  assert.deepEqual(calls.chart, [['interval', '5m']]);
});

test('the solo zoom readout says the time the drawn bars cover, with the newest bar at its place', () => {
  const { wall, view } = setup();
  view.setSolo('BTC-USD');
  const readout = find(find(wall, 'chart'), 'chip-zoom-span');
  const controls = { mode: 'line', interval: '1m', source: 'coinbase', binanceEnabled: true, zoom: 1 };
  view.renderChartControls({ ...controls, newestBar: 'middle' });
  assert.equal(readout.textContent, '1.5h'); // 90 of the level's 180 bars
  assert.equal(readout.getAttribute('aria-label'), 'Showing the last 1.5h. Show the whole view');
  view.renderChartControls({ ...controls, newestBar: 'two-thirds' });
  assert.equal(readout.textContent, '2h');
  view.renderChartControls(controls); // no place given: the right edge
  assert.equal(readout.textContent, '3h');
});

// styles.css sizes a wall with exactly one row (not solo) by this: its stats lines take the solo
// proportions next to the bigger price.
test('the wall says how many rows it has', () => {
  const { wall } = setup();
  assert.equal(wall.dataset.rows, '3');
  const single = doc.createElement('main');
  const status = doc.createElement('p');
  doc.createElement('body').append(single, status);
  createView({ wall: single, status, coins: [COINS[0]], onSelect: () => {} });
  assert.equal(single.dataset.rows, '1');
});

// ---- The trend line (slice 8b). Its SVG parts carry their class as an attribute, as SVG does.
const classOf = (node) => node.getAttribute('class') ?? node.className;
function part(root, name) {
  if (classOf(root).split(' ').includes(name)) return root;
  for (const child of root.children) {
    const found = part(child, name);
    if (found !== null) return found;
  }
  return null;
}
const SHAPE = { line: 'M0 95L1000 5', area: 'M0 95L1000 5L1000 100L0 100Z', direction: 'up' };
const EMPTY = { line: '', area: '', direction: 'flat' };

test('the trend line sits in the price row, after the side column, with its fill under the line', () => {
  const { rows } = setup();
  for (const row of rows()) {
    const quote = find(row, 'quote');
    const line = find(row, 'row-line');
    // After the price and the side column, so it takes only the room right of them.
    assert.deepEqual(quote.children.map((child) => child.className), ['price', 'quote-side', 'row-line']);
    assert.equal(line.getAttribute('aria-hidden'), 'true');
    const svg = part(line, 'row-line-chart');
    assert.equal(svg.tag, 'svg');
    assert.equal(svg.getAttribute('viewBox'), '0 0 1000 100');
    assert.equal(svg.getAttribute('preserveAspectRatio'), 'none');
    const area = part(svg, 'row-line-area');
    const path = part(svg, 'row-line-path');
    // The fill is drawn first, so the line lies on top of it; it uses the row's own gradient.
    assert.ok(svg.children.indexOf(area) < svg.children.indexOf(path));
    const gradient = part(svg, 'row-line-fade');
    assert.equal(gradient.tag, 'linearGradient');
    assert.match(gradient.id, /^row-line-fade-[a-z0-9-]+$/);
    assert.equal(area.getAttribute('fill'), `url(#${gradient.id})`);
    assert.equal(path.getAttribute('d'), null);
    // Nothing drawn yet: no data-drawn, so the first path fades in.
    assert.equal(line.dataset.drawn, undefined);
  }
  const ids = rows().map((row) => part(row, 'row-line-fade').id);
  assert.equal(new Set(ids).size, ids.length); // one gradient per row
});

test('renderRowLine sets the line, the fill and the window’s direction; an empty shape clears them', () => {
  const { view, rows } = setup();
  const line = find(rows()[1], 'row-line');
  view.renderRowLine('SOL-USD', SHAPE);
  assert.equal(part(line, 'row-line-path').getAttribute('d'), SHAPE.line);
  assert.equal(part(line, 'row-line-area').getAttribute('d'), SHAPE.area);
  assert.equal(line.dataset.direction, 'up');
  assert.equal(line.dataset.drawn, '');
  view.renderRowLine('SOL-USD', { ...SHAPE, direction: 'down' });
  assert.equal(line.dataset.direction, 'down');
  view.renderRowLine('SOL-USD', EMPTY);
  assert.equal(part(line, 'row-line-path').getAttribute('d'), null);
  assert.equal(part(line, 'row-line-area').getAttribute('d'), null);
  assert.equal(line.dataset.direction, 'flat');
  // Cleared, so the next path fades in again.
  assert.equal(line.dataset.drawn, undefined);
  view.renderRowLine('ETH-USD', SHAPE); // not on the wall: nothing happens
  assert.equal(find(rows()[0], 'row-line').dataset.drawn, undefined);
});

test('the window: 24h shows no label and colours by the row, any other shows its label, off hides the line', () => {
  const { view, rows } = setup();
  const lines = () => rows().map((row) => find(row, 'row-line'));
  const labels = () => lines().map((line) => find(line, 'row-line-label'));
  // Before main.js says anything, the line is as at 24h.
  for (const line of lines()) assert.equal(line.dataset.window, '24h');
  view.setRowLineWindow('24h');
  for (const line of lines()) {
    assert.equal(line.hidden, false);
    assert.equal(line.dataset.window, '24h');
  }
  for (const label of labels()) assert.equal(label.hidden, true);
  view.setRowLineWindow('7d');
  for (const line of lines()) assert.equal(line.dataset.window, '7d');
  for (const label of labels()) {
    assert.equal(label.hidden, false);
    assert.equal(label.textContent, '7D');
  }
  view.setRowLineWindow('1h');
  assert.deepEqual(labels().map((label) => label.textContent), ['1H', '1H', '1H']);
  view.setRowLineWindow('off');
  for (const line of lines()) assert.equal(line.hidden, true);
  view.setRowLineWindow('bogus'); // unknown: as off
  for (const line of lines()) assert.equal(line.hidden, true);
  view.setRowLineWindow('30d');
  for (const line of lines()) assert.equal(line.hidden, false);
  assert.deepEqual(labels().map((label) => [label.hidden, label.textContent]), [
    [false, '30D'],
    [false, '30D'],
    [false, '30D'],
  ]);
});

// The solo morph and the compare fade get their view-transition names from styles.css, only while a
// transition runs (transitions.js marks the page). Inline names on every coin made every panel a
// transition group of its own, so none may be set here.
test('no view-transition names are set inline', () => {
  const { wall, area, rows } = setup();
  const named = (node) =>
    node.style.getPropertyValue('view-transition-name') !== '' || node.style.getPropertyValue('view-transition-class') !== '';
  const walk = (node) => [node, ...node.children.flatMap(walk)];
  assert.deepEqual(walk(wall).filter(named), []);
  assert.equal(area.style.getPropertyValue('view-transition-name'), '');
  assert.equal(rows().length, 3);
});

// The morph moves and scales the symbol and the name as one piece, so they share one tight box,
// first on the head line, before the whale slot and the live dot.
test('the head line holds the title box (symbol and name), the whale slot and the dot', () => {
  const { rows } = setup();
  const head = find(rows()[1], 'head');
  assert.deepEqual(
    head.children.map((child) => child.className),
    ['title', 'whale-slot', 'dot'],
  );
  const title = head.children[0];
  assert.deepEqual(
    title.children.map((child) => [child.className, child.textContent]),
    [
      ['symbol', 'SOL'],
      ['name', 'Solana'],
    ],
  );
});

test("a whale pop's chip says the side, the dollars and the exchange", () => {
  const { wall, view } = setup();
  const chip = findAll(wall, 'whale-chip')[0];
  view.renderWhale('BTC-USD', { key: 'a', side: 'buy', usd: 1200000, venue: 'bybit', market: 'perp', fresh: true });
  assert.equal(chip.textContent, 'Buy $1.2M · Bybit');
  assert.equal(chip.dataset.side, 'buy');
  view.renderWhale('BTC-USD', { key: 'b', side: 'sell', usd: 250000, fresh: true }); // no venue: Coinbase
  assert.equal(chip.textContent, 'Sell $250K · Coinbase');
  view.renderWhale('BTC-USD', null);
});
