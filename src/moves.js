// Big moves. createMoveDetector is the check for one coin: the prices of the last 60 s, and whether
// the newest price is at least the chosen percent away from the oldest one still in that window.
// createBigMoves keeps one detector per coin and decides what a move does (the row's pulse, the
// sound) under the options. Pure: no DOM, no clock; the caller passes each price with its time.
//
// After a report it stays quiet for 60 s, and the window starts again from the price that fired,
// so one long climb is reported once per new full step, not on every tick after the cooldown.
//
// A price a little older than the newest one seen is ignored. One more than CLOCK_STEP_MS older
// means this computer's clock was set back (a time sync after sleep): the coin starts over from
// that price, as pacing.js does with a clock that steps backwards, rather than waiting minutes for
// the clock to catch up with a pulse that cannot fire meanwhile.

export const MOVE_WINDOW_MS = 60000;
export const MOVE_COOLDOWN_MS = 60000;
// At most one kept sample per 250 ms, so a busy market cannot grow the window past a few hundred.
export const MOVE_SAMPLE_MS = 250;
export const CLOCK_STEP_MS = 5000;

const DEFAULT_PERCENT = 0.5;
// Float arithmetic makes an exact 0.5% read as 0.49999…; a hair of slack keeps "at least" honest.
const EPSILON = 1e-9;

const isPrice = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0;
const isTime = (value) => typeof value === 'number' && Number.isFinite(value);

export function createMoveDetector({
  percent = DEFAULT_PERCENT,
  windowMs = MOVE_WINDOW_MS,
  cooldownMs = MOVE_COOLDOWN_MS,
  sampleMs = MOVE_SAMPLE_MS,
} = {}) {
  let threshold = isPrice(percent) ? percent : DEFAULT_PERCENT;
  let samples = []; // { price, time }, oldest first, at least sampleMs apart
  let newest = -Infinity; // the newest time seen, kept or not
  let quietUntil = -Infinity;

  function forgetBefore(time) {
    const cutoff = time - windowMs;
    let drop = 0;
    while (drop < samples.length && samples[drop].time < cutoff) drop += 1;
    if (drop > 0) samples = samples.slice(drop);
  }

  function keep(price, time) {
    const last = samples[samples.length - 1];
    if (last === undefined || time - last.time >= sampleMs) samples.push({ price, time });
  }

  function reset() {
    samples = [];
    newest = -Infinity;
    quietUntil = -Infinity;
  }

  return {
    // Returns null, or { direction: 'up' | 'down', percent } when this price is a big move.
    push(price, time) {
      if (!isPrice(price) || !isTime(time)) return null;
      if (time < newest - CLOCK_STEP_MS) reset(); // the clock was set back
      if (time < newest) return null;
      newest = time;
      forgetBefore(time);
      const oldest = samples[0];
      if (oldest !== undefined && time >= quietUntil) {
        const moved = (Math.abs(price - oldest.price) / oldest.price) * 100;
        if (moved >= threshold - EPSILON) {
          quietUntil = time + cooldownMs;
          samples = [{ price, time }];
          return { direction: price > oldest.price ? 'up' : 'down', percent: moved };
        }
      }
      keep(price, time);
      return null;
    },
    // The option changes live. A value that is not a positive number keeps the last good one.
    setPercent(value) {
      if (isPrice(value)) threshold = value;
    },
    // Forgets the window and the cooldown (the option was turned off).
    reset,
    size: () => samples.length,
  };
}

const DIRECTIONS = new Set(['up', 'down']);

// The wall's big moves: one detector per coin, fed every tick, following the options live. A move
// pulses its row and, with `sound` on, plays its direction. With `bigMove` off nothing is detected,
// and turning it off forgets every window, so switching it back on starts clean. options() returns
// the current options; pulse(id, direction) and play(name) do the showing. A pulse or a sound that
// throws is logged once and costs only itself.
export function createBigMoves({ ids, options, pulse, play, logger = console }) {
  const detectors = new Map(ids.map((id) => [id, createMoveDetector({ percent: options().bigMovePercent })]));
  let failed = false;

  function guarded(fn) {
    try {
      fn();
    } catch (error) {
      if (!failed) logger.error('[crypto-wall] the big-move pulse failed:', error);
      failed = true;
    }
  }

  // The same path for a detected move and for cryptoWall.pulse(). Returns whether it ran.
  function fire(id, direction) {
    if (!detectors.has(id) || !DIRECTIONS.has(direction)) return false;
    guarded(() => pulse(id, direction));
    if (options().sound) guarded(() => play(direction));
    return true;
  }

  return {
    push(id, price, time) {
      const detector = detectors.get(id);
      if (detector === undefined || !options().bigMove) return;
      const move = detector.push(price, time);
      if (move !== null) fire(id, move.direction);
    },
    fire,
    // Call from the options store's subscribe.
    optionsChanged(next, key) {
      if (key === 'bigMovePercent') for (const detector of detectors.values()) detector.setPercent(next.bigMovePercent);
      if (key === 'bigMove' && !next.bigMove) for (const detector of detectors.values()) detector.reset();
    },
  };
}
