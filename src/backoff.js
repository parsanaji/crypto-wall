// Reconnect delay schedule: 1, 2, 4, 8, then 15 seconds, repeating at 15, each with ±20% jitter.

export const BACKOFF_STEPS_MS = [1000, 2000, 4000, 8000, 15000];
export const BACKOFF_JITTER = 0.2;

// `attempt` counts failed connections in a row, starting at 0. `random` returns a number in [0, 1).
export function backoffDelay(attempt, random = Math.random) {
  const step = Number.isFinite(attempt) ? Math.max(0, Math.floor(attempt)) : 0;
  const base = BACKOFF_STEPS_MS[Math.min(step, BACKOFF_STEPS_MS.length - 1)];
  const jitter = (random() * 2 - 1) * BACKOFF_JITTER;
  return Math.round(base * (1 + jitter));
}
