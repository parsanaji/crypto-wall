import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOTIFY_ICON, createNotifier, notificationFor, shouldAskPermission, shouldNotify } from '../src/notify.js';

const FIRED = { id: 'a1', coin: 'SOL-USD', price: 56.38, direction: 'up', at: 56.4 };

test('permission is asked only where the API exists, the visitor has not decided, and not asked yet', () => {
  assert.equal(shouldAskPermission({ available: true, permission: 'default', asked: false }), true);
  assert.equal(shouldAskPermission({ available: true, permission: 'default', asked: true }), false);
  assert.equal(shouldAskPermission({ available: true, permission: 'granted', asked: false }), false);
  assert.equal(shouldAskPermission({ available: true, permission: 'denied', asked: false }), false);
  assert.equal(shouldAskPermission({ available: false, permission: 'default', asked: false }), false);
  assert.equal(shouldAskPermission({ available: true, permission: undefined, asked: false }), false);
});

test('a notification is shown only with the API and permission granted', () => {
  assert.equal(shouldNotify({ available: true, permission: 'granted' }), true);
  for (const permission of ['default', 'denied', null, undefined]) {
    assert.equal(shouldNotify({ available: true, permission }), false, String(permission));
  }
  assert.equal(shouldNotify({ available: false, permission: 'granted' }), false);
});

test('the notification says the level crossed, the price now, with the app icon, tagged by the alert', () => {
  assert.equal(NOTIFY_ICON, 'icons/icon-192.png');
  assert.deepEqual(notificationFor('SOL', FIRED), {
    title: 'SOL crossed $56.38',
    options: { body: 'Now $56.40', icon: 'icons/icon-192.png', tag: 'a1' },
  });
});

// A stand-in for the browser's Notification: records what it was asked.
function fakeNotification(permission, { requestThrows = false, constructThrows = false, answer = 'granted' } = {}) {
  const made = [];
  let requests = 0;
  class FakeNotification {
    static permission = permission;

    static requestPermission() {
      requests += 1;
      if (requestThrows) throw new Error('refused to ask');
      FakeNotification.permission = answer;
      return Promise.resolve(answer);
    }

    constructor(title, options) {
      if (constructThrows) throw new TypeError('Illegal constructor');
      made.push({ title, options });
    }
  }
  return { FakeNotification, made, requests: () => requests };
}

test('askOnce asks the first time only, and only while undecided', async () => {
  const { FakeNotification, requests } = fakeNotification('default');
  const notifier = createNotifier({ NotificationImpl: FakeNotification });
  assert.equal(notifier.askOnce(), true);
  assert.equal(notifier.askOnce(), false);
  await Promise.resolve();
  assert.equal(requests(), 1);
  const granted = fakeNotification('granted');
  assert.equal(createNotifier({ NotificationImpl: granted.FakeNotification }).askOnce(), false);
  assert.equal(granted.requests(), 0);
});

test('a refusal, a throw or a rejected promise while asking changes nothing else', async () => {
  const throwing = fakeNotification('default', { requestThrows: true });
  assert.doesNotThrow(() => createNotifier({ NotificationImpl: throwing.FakeNotification }).askOnce());
  class Rejecting {
    static permission = 'default';
    static requestPermission = () => Promise.reject(new Error('dismissed'));
  }
  assert.doesNotThrow(() => createNotifier({ NotificationImpl: Rejecting }).askOnce());
  await new Promise((resolve) => setImmediate(resolve)); // an unhandled rejection would fail the run
});

test('notify shows one notification when granted, and nothing otherwise', () => {
  const granted = fakeNotification('granted');
  assert.equal(createNotifier({ NotificationImpl: granted.FakeNotification }).notify('SOL', FIRED), true);
  assert.deepEqual(granted.made, [notificationFor('SOL', FIRED)]);
  for (const permission of ['default', 'denied']) {
    const other = fakeNotification(permission);
    assert.equal(createNotifier({ NotificationImpl: other.FakeNotification }).notify('SOL', FIRED), false);
    assert.equal(other.made.length, 0);
  }
});

test('no Notification API, or one that throws, means no notification and no error', () => {
  for (const NotificationImpl of [undefined, null, {}]) {
    const notifier = createNotifier({ NotificationImpl });
    assert.equal(notifier.askOnce(), false);
    assert.equal(notifier.notify('SOL', FIRED), false);
  }
  const broken = fakeNotification('granted', { constructThrows: true });
  assert.equal(createNotifier({ NotificationImpl: broken.FakeNotification }).notify('SOL', FIRED), false);
  // Reading the permission itself throws.
  function Hostile() {}
  Object.defineProperty(Hostile, 'permission', {
    get() {
      throw new Error('no');
    },
  });
  assert.equal(createNotifier({ NotificationImpl: Hostile }).askOnce(), false);
  assert.equal(createNotifier({ NotificationImpl: Hostile }).notify('SOL', FIRED), false);
});
