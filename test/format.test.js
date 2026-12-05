import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  diffChars,
  formatChange,
  formatClock,
  formatCoinAmount,
  formatPrice,
  formatUsdShort,
  formatUsdWhole,
  formatWhen,
  isNarrowChar,
  statusLabel,
  textWidthEm,
} from '../src/format.js';

const at = (hours, minutes, seconds) => new Date(2026, 9, 13, hours, minutes, seconds).getTime();
const changedIndexes = (cells) => cells.flatMap((cell, index) => (cell.changed ? [index] : []));

test('formatPrice: two decimals and thousands separators at or above $1', () => {
  assert.equal(formatPrice(83589.99), '$83,589.99');
  assert.equal(formatPrice(107.67), '$107.67');
  assert.equal(formatPrice(1), '$1.00');
  assert.equal(formatPrice(1234567.891), '$1,234,567.89');
});

test('formatPrice: four decimals from $0.01 up to $1', () => {
  assert.equal(formatPrice(0.5), '$0.5000');
  assert.equal(formatPrice(0.01), '$0.0100');
  assert.equal(formatPrice(0.123456), '$0.1235');
});

test('formatPrice: eight decimals below $0.01', () => {
  assert.equal(formatPrice(0.00001234), '$0.00001234');
  assert.equal(formatPrice(0.009), '$0.00900000');
});

test('formatPrice: placeholder for anything that is not a positive number', () => {
  for (const bad of [undefined, null, NaN, Infinity, -5, 0, '107.67']) {
    assert.equal(formatPrice(bad), '—');
  }
});

test('formatChange: sign and arrow, with a real minus sign', () => {
  assert.deepEqual(formatChange(100.43, 100), { text: '▲ +0.43%', direction: 'up' });
  assert.deepEqual(formatChange(99.57, 100), { text: '▼ −0.43%', direction: 'down' });
  assert.deepEqual(formatChange(250, 100), { text: '▲ +150.00%', direction: 'up' });
});

test('formatChange: flat has no arrow, including moves that round to zero from either side', () => {
  const flat = { text: '0.00%', direction: 'flat' };
  assert.deepEqual(formatChange(100, 100), flat);
  assert.deepEqual(formatChange(100.004, 100), flat);
  assert.deepEqual(formatChange(99.996, 100), flat);
});

test('formatChange: null when the open is missing, zero or not a number', () => {
  for (const open of [null, undefined, 0, -1, NaN, '100']) {
    assert.equal(formatChange(100, open), null);
  }
  assert.equal(formatChange(NaN, 100), null);
});

test('formatClock: local time as HH:MM:SS with leading zeros', () => {
  assert.equal(formatClock(at(20, 14, 5)), '20:14:05');
  assert.equal(formatClock(at(3, 4, 9)), '03:04:09');
  assert.equal(formatClock(null), '');
  assert.equal(formatClock(NaN), '');
});

test('statusLabel: empty while connecting or live, worded when not', () => {
  assert.equal(statusLabel('connecting', null), '');
  assert.equal(statusLabel('live', at(20, 14, 5)), '');
  assert.equal(statusLabel('reconnecting', null), 'Reconnecting');
  assert.equal(statusLabel('reconnecting', at(20, 14, 5)), 'Reconnecting, last price 20:14:05');
  assert.equal(statusLabel('stopped', at(20, 14, 5)), 'Stopped, last price 20:14:05');
});

test('textWidthEm: digits and $ are wide cells, comma and period are narrow', () => {
  assert.equal(isNarrowChar(','), true);
  assert.equal(isNarrowChar('.'), true);
  assert.equal(isNarrowChar('8'), false);
  assert.equal(textWidthEm('$83,589.99'), 5.88);
  assert.equal(textWidthEm('$107.67'), 4.26);
  assert.equal(textWidthEm('—'), 0.66);
});

test('textWidthEm grows when a price gains a digit', () => {
  assert.ok(textWidthEm('$100,000.00') > textWidthEm('$99,999.99'));
});

test('diffChars: marks only the characters that changed', () => {
  const cells = diffChars('$83,589.99', '$83,590.01');
  assert.equal(cells.map((cell) => cell.char).join(''), '$83,590.01');
  assert.deepEqual(changedIndexes(cells), [5, 6, 8, 9]);
  assert.deepEqual(changedIndexes(diffChars('$107.67', '$107.67')), []);
});

test('diffChars: compares from the right when a price gains or loses a digit', () => {
  // The comma and the period stay in the same cells, so only they are unchanged.
  assert.deepEqual(changedIndexes(diffChars('$9,999.99', '$10,000.00')), [0, 1, 2, 4, 5, 6, 8, 9]);
  assert.deepEqual(changedIndexes(diffChars('$10,000.00', '$9,999.99')), [0, 1, 3, 4, 5, 7, 8]);
});

test('diffChars: nothing is marked when there was no previous price', () => {
  assert.deepEqual(changedIndexes(diffChars(null, '$83,589.99')), []);
});

test('formatUsdShort: K, M and B with at most one decimal and no trailing .0', () => {
  assert.equal(formatUsdShort(1234567), '$1.2M');
  assert.equal(formatUsdShort(250000), '$250K');
  assert.equal(formatUsdShort(1500), '$1.5K');
  assert.equal(formatUsdShort(25000), '$25K');
  assert.equal(formatUsdShort(1000), '$1K');
  assert.equal(formatUsdShort(1000000000), '$1B');
  assert.equal(formatUsdShort(2550000000), '$2.6B');
});

test('formatUsdShort: plain whole dollars under $1,000', () => {
  assert.equal(formatUsdShort(999), '$999');
  assert.equal(formatUsdShort(12.4), '$12');
  assert.equal(formatUsdShort(0), '$0');
});

test('formatUsdShort: a value that rounds up to the next unit takes that unit', () => {
  assert.equal(formatUsdShort(999.6), '$1K');
  assert.equal(formatUsdShort(999960), '$1M');
  assert.equal(formatUsdShort(999990000), '$1B');
});

test('formatUsdShort: placeholder for anything that is not a number of dollars', () => {
  for (const value of [NaN, Infinity, -5, '1000', null, undefined]) {
    assert.equal(formatUsdShort(value), '—', String(value));
  }
});

test('formatUsdWhole: whole dollars with separators, rounded', () => {
  assert.equal(formatUsdWhole(1243512.4), '$1,243,512');
  assert.equal(formatUsdWhole(1243512.5), '$1,243,513');
  assert.equal(formatUsdWhole(99999.99), '$100,000');
  assert.equal(formatUsdWhole(0), '$0');
  for (const bad of [undefined, null, NaN, Infinity, -1, '5']) assert.equal(formatUsdWhole(bad), '—');
});

// The last digit is worth between $1 and $10 at the coin's price: more digits for BTC, fewer for a
// coin priced in dollars, none for one priced in cents.
test("formatCoinAmount: digits by the coin's price, separators, the symbol after it", () => {
  assert.equal(formatCoinAmount(12.74312345, 97412.33, 'BTC'), '12.7431 BTC');
  assert.equal(formatCoinAmount(1.5, 3500, 'ETH'), '1.500 ETH');
  assert.equal(formatCoinAmount(1204.5321, 141.2, 'SOL'), '1,204.53 SOL');
  assert.equal(formatCoinAmount(2500.26, 48.3, 'ZEC'), '2,500.3 ZEC');
  assert.equal(formatCoinAmount(812345.6, 0.31, 'DOGE'), '812,346 DOGE');
  assert.equal(formatCoinAmount(40000000.2, 0.00002, 'SHIB'), '40,000,000 SHIB');
  assert.equal(formatCoinAmount(2, 100000, 'BTC'), '2.0000 BTC');
  assert.equal(formatCoinAmount(3, 10, 'X'), '3 X');
  assert.equal(formatCoinAmount(0.5, 97000), '0.5000'); // no symbol: the number alone
  assert.equal(formatCoinAmount(Number.NaN, 97000, 'BTC'), '—');
  assert.equal(formatCoinAmount(1, 0, 'BTC'), '—');
});

test('formatWhen: the clock with seconds today, the date before it on another day', () => {
  const now = new Date(2026, 11, 5, 9, 30, 0).getTime();
  assert.equal(formatWhen(new Date(2026, 11, 5, 14, 2, 11).getTime(), now), '14:02:11');
  assert.equal(formatWhen(new Date(2026, 11, 5, 0, 0, 1).getTime(), now), '00:00:01');
  assert.equal(formatWhen(new Date(2026, 11, 4, 23, 59, 59).getTime(), now), 'Dec 4, 23:59:59');
  assert.equal(formatWhen(new Date(2025, 0, 2, 8, 5, 3).getTime(), now), 'Jan 2 2025, 08:05:03');
  assert.equal(formatWhen(Number.NaN, now), '');
  assert.equal(formatWhen(now, Number.NaN), '09:30:00'); // no clock to compare: the time alone
});
