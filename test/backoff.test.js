import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BACKOFF_JITTER, BACKOFF_STEPS_MS, backoffDelay } from '../src/backoff.js';

const noJitter = () => 0.5;

test('delays run 1, 2, 4, 8, 15 seconds and stay at 15', () => {
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6, 50].map((attempt) => backoffDelay(attempt, noJitter)),
    [1000, 2000, 4000, 8000, 15000, 15000, 15000, 15000],
  );
});

test('jitter spans plus and minus 20 percent', () => {
  assert.equal(backoffDelay(0, () => 0), 800);
  assert.equal(backoffDelay(4, () => 0), 12000);
  assert.equal(backoffDelay(4, () => 0.999999), 18000);
});

test('every delay from Math.random stays inside the jitter bounds', () => {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const base = BACKOFF_STEPS_MS[Math.min(attempt, BACKOFF_STEPS_MS.length - 1)];
    for (let run = 0; run < 200; run += 1) {
      const delay = backoffDelay(attempt);
      assert.ok(
        delay >= base * (1 - BACKOFF_JITTER) && delay <= base * (1 + BACKOFF_JITTER),
        `${delay} ms is outside the bounds for a ${base} ms step`,
      );
    }
  }
});

test('a nonsense attempt count falls back to the first step', () => {
  for (const bad of [-3, NaN, undefined, null]) {
    assert.equal(backoffDelay(bad, noJitter), 1000);
  }
  assert.equal(backoffDelay(2.7, noJitter), 4000);
});
