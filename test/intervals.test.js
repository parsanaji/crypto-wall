import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INTERVALS, intervalById, intervalByKey } from '../src/intervals.js';

test('six sizes in key order, matching the spec table', () => {
  assert.deepEqual(
    INTERVALS.map(({ id, key, seconds, shown, coinbaseGranularity, binance }) => [
      id,
      key,
      seconds,
      shown,
      coinbaseGranularity,
      binance,
    ]),
    [
      ['1s', '1', 1, 600, null, '1s'],
      ['1m', '2', 60, 300, 60, '1m'],
      ['5m', '3', 300, 300, 300, '5m'],
      ['15m', '4', 900, 300, 900, '15m'],
      ['1h', '5', 3600, 300, 3600, '1h'],
      ['1d', '6', 86400, 300, 86400, '1d'],
    ],
  );
});

test('lookup by id and by key', () => {
  assert.equal(intervalById('15m').seconds, 900);
  assert.equal(intervalByKey('6').id, '1d');
  for (const bad of ['2m', '', undefined, null, 1]) assert.equal(intervalById(bad), null);
  for (const bad of ['0', '7', 'c', undefined]) assert.equal(intervalByKey(bad), null);
});

test('the table cannot be changed by accident', () => {
  assert.ok(Object.isFrozen(INTERVALS));
  assert.ok(INTERVALS.every((interval) => Object.isFrozen(interval)));
});
