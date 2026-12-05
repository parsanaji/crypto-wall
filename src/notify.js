// Browser notifications for fired alerts (feature pack 16). The decisions are pure and tested:
// whether to ask for permission (only where the API exists, while the visitor has not decided, and
// once per page) and whether to show one (only with permission granted). createNotifier is the
// thin wiring around the injected Notification API. Permission is asked when an alert is made,
// never at page load (main.js calls askOnce from the press that made the alert). No API, a
// refusal or a throw all mean no notification and nothing else changes: nothing here throws.
import { alertTitle } from './alerts.js';
import { formatPrice } from './format.js';

export const NOTIFY_ICON = 'icons/icon-192.png';

export function shouldAskPermission({ available, permission, asked }) {
  return available === true && permission === 'default' && asked !== true;
}

export function shouldNotify({ available, permission }) {
  return available === true && permission === 'granted';
}

// Title `SOL crossed $56.38`, body `Now $56.40`; the alert's id as the tag, so a notification for
// the same alert replaces the last instead of stacking.
export function notificationFor(symbol, fired) {
  return {
    title: alertTitle(symbol, fired),
    options: { body: `Now ${formatPrice(fired.at)}`, icon: NOTIFY_ICON, tag: fired.id },
  };
}

export function createNotifier({ NotificationImpl = globalThis.Notification, logger = console } = {}) {
  const available = typeof NotificationImpl === 'function';
  let asked = false;

  // Some browsers throw on merely reading the permission (a sandboxed frame, an old engine).
  function permission() {
    try {
      return available ? NotificationImpl.permission : null;
    } catch {
      return null;
    }
  }

  return {
    // Asks for permission if it should. Returns whether it asked.
    askOnce() {
      if (!shouldAskPermission({ available, permission: permission(), asked })) return false;
      asked = true;
      try {
        // Older Safari answers through a callback and returns nothing; the rest return a promise.
        Promise.resolve(NotificationImpl.requestPermission()).catch(() => {});
      } catch (error) {
        logger.info?.(`[crypto-wall] notifications are unavailable: ${error?.message ?? error}`);
      }
      return true;
    },
    // Shows the notification for a fired alert. Returns whether one was made.
    notify(symbol, fired) {
      if (!shouldNotify({ available, permission: permission() })) return false;
      try {
        const { title, options } = notificationFor(symbol, fired);
        new NotificationImpl(title, options);
        return true;
      } catch {
        // Android Chrome refuses the constructor (it wants a service worker): no notification.
        return false;
      }
    },
  };
}
