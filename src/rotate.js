// Auto-rotate (feature pack 11, option `rotate`, off by default): every `rotateSeconds` the wall
// shows the next coin alone, in list order, round and round. Any key, click or wheel pauses it: the
// next step comes no sooner than PAUSE_MS after the newest one, then the normal rhythm resumes. A
// step that may not run now (canRun false: the compare view, the open options panel, a hidden tab)
// is skipped without losing the rhythm; the rotator never leaves the compare view by itself. Pure
// timing, no DOM: main.js injects the options, the coin on screen, what showing a coin means, and
// the clock and timers.

export const PAUSE_MS = 60000;

// The id after `current` in `ids`, wrapping; the first id from all coins shown (null) or an unknown
// id; null when there are fewer than two coins, since there is nothing to rotate to.
export function nextCoin(ids, current) {
  if (!Array.isArray(ids) || ids.length < 2) return null;
  const at = ids.indexOf(current);
  return at === -1 ? ids[0] : ids[(at + 1) % ids.length];
}

export function createRotator({
  ids,
  options,
  current,
  show,
  canRun = () => true,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
}) {
  const list = Array.isArray(ids) ? [...ids] : [];
  let timer = null; // one timer at most
  let nextAt = null;
  let pausedUntil = null;

  const periodMs = () => options().rotateSeconds * 1000;
  const canRotate = () => list.length >= 2 && options().rotate === true;

  function clear() {
    if (timer !== null) clearTimer(timer);
    timer = null;
    nextAt = null;
  }

  function scheduleAt(at) {
    if (timer !== null) clearTimer(timer);
    nextAt = at;
    timer = setTimer(() => {
      timer = null;
      step({ force: false });
    }, Math.max(0, at - now()));
  }

  // The next step one period after the planned one, so skips and late timers keep the rhythm; from
  // now when the plan is already past (a timer that fired late in a hidden tab).
  function scheduleNext(planned) {
    const at = planned + periodMs();
    scheduleAt(at > now() ? at : now() + periodMs());
  }

  // One step. `force` (cryptoWall.rotateNow) ignores the pause only. Returns whether it showed a coin.
  function step({ force }) {
    const planned = nextAt ?? now();
    if (!canRotate()) {
      clear();
      return false;
    }
    if (!force && pausedUntil !== null && now() < pausedUntil) {
      scheduleAt(pausedUntil);
      return false;
    }
    if (!canRun()) {
      scheduleNext(planned);
      return false;
    }
    if (force) {
      scheduleAt(now() + periodMs());
    } else {
      // A step after a pause starts the rhythm again from here.
      scheduleNext(pausedUntil !== null && pausedUntil > planned ? now() : planned);
    }
    show(nextCoin(list, current()));
    return true;
  }

  function start() {
    clear();
    if (canRotate()) scheduleAt(now() + periodMs());
  }

  return {
    start,

    stop: clear,

    // A real key, click or wheel (never the rotation's own switch).
    activity() {
      pausedUntil = now() + PAUSE_MS;
    },

    // The options store's change. Turning it on (or a new rotateSeconds while on) starts the wait
    // afresh, and the press that did it does not count as a pause; off stops it.
    optionsChanged(next, key) {
      if (key !== 'rotate' && key !== 'rotateSeconds') return;
      if (key === 'rotateSeconds' && next.rotate !== true) return;
      pausedUntil = null;
      start();
    },

    // One step at once, down the timer's path but ignoring the pause; false when it showed nothing.
    stepNow: () => step({ force: true }),

    snapshot() {
      return {
        running: timer !== null,
        nextAt,
        pausedUntil: pausedUntil !== null && pausedUntil > now() ? pausedUntil : null,
      };
    },
  };
}
