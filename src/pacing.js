// Decides when a coin may repaint and whether the tick tint may change direction.
// Holds no DOM. The clock and timers are injected so tests run on fake time.

export const REPAINT_INTERVAL_MS = 250; // at most 4 repaints per second per coin
export const TINT_FLIP_MS = 500; // the tint changes direction at most twice per second

// The first value after a quiet spell paints immediately. Values that arrive inside the
// following interval are held, and the newest of them paints when the interval ends.
export function createRepaintGate({
  paint,
  intervalMs = REPAINT_INTERVAL_MS,
  now = () => performance.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
}) {
  let lastPaintAt = -Infinity;
  let held = null; // { value } while a value waits for the interval to end
  let timer = null;

  function paintNow(value) {
    if (timer !== null) clearTimer(timer);
    timer = null;
    held = null;
    lastPaintAt = now();
    paint(value);
  }

  return {
    push(value) {
      // Clamped so a clock that steps backwards cannot hold a price longer than one interval.
      const wait = Math.min(lastPaintAt + intervalMs - now(), intervalMs);
      if (wait <= 0) {
        paintNow(value);
        return;
      }
      held = { value };
      if (timer === null) {
        timer = setTimer(() => {
          timer = null;
          if (held !== null) paintNow(held.value);
        }, wait);
      }
    },
    cancel() {
      if (timer !== null) clearTimer(timer);
      timer = null;
      held = null;
    },
  };
}

// Answers, for a move from one displayed price to the next, which tint to show: 'up', 'down',
// or null when the tint must stay as it is (no move, or a flip that would come too soon).
export function createTintLimiter({ minFlipMs = TINT_FLIP_MS, now = () => performance.now() } = {}) {
  let direction = null;
  let lastFlipAt = -Infinity;

  return {
    next(previousPrice, price) {
      if (!Number.isFinite(previousPrice) || !Number.isFinite(price) || price === previousPrice) return null;
      const wanted = price > previousPrice ? 'up' : 'down';
      if (wanted !== direction) {
        const time = now();
        const sinceFlip = time - lastFlipAt;
        // A negative gap means the clock stepped backwards; do not let that block the tint.
        if (sinceFlip >= 0 && sinceFlip < minFlipMs) return null;
        lastFlipAt = time;
        direction = wanted;
      }
      return wanted;
    },
  };
}
