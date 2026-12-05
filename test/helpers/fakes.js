// Test doubles: a clock whose timers fire only when the test advances time, and a WebSocket
// whose events the test triggers by hand.

export function createFakeClock() {
  let time = 0;
  let nextId = 1;
  const timers = new Map();

  return {
    now: () => time,
    setTimer(fn, ms) {
      const id = nextId;
      nextId += 1;
      timers.set(id, { at: time + Math.max(0, ms), fn });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    // Moves time forward, firing due timers in order. A timer set by a firing timer also fires
    // if it falls inside the window.
    advance(ms) {
      const target = time + ms;
      for (;;) {
        let dueId = null;
        let due = null;
        for (const [id, timer] of timers) {
          if (timer.at <= target && (due === null || timer.at < due.at)) {
            dueId = id;
            due = timer;
          }
        }
        if (due === null) break;
        timers.delete(dueId);
        time = due.at;
        due.fn();
      }
      time = target;
    },
    // Steps the clock without firing timers, to imitate a clock correction.
    jump(ms) {
      time += ms;
    },
    pending: () => timers.size,
  };
}

export function createFakeSockets() {
  const sockets = [];

  class FakeWebSocket {
    constructor(url) {
      this.url = url;
      this.sent = [];
      this.closed = false;
      this.onopen = null;
      this.onmessage = null;
      this.onclose = null;
      this.onerror = null;
      sockets.push(this);
    }

    send(data) {
      this.sent.push(data);
    }

    close() {
      this.closed = true;
    }

    // The three methods below are what a test calls to play the server's part.
    open() {
      this.onopen?.({});
    }

    message(payload) {
      this.onmessage?.({ data: typeof payload === 'string' ? payload : JSON.stringify(payload) });
    }

    serverClose() {
      this.onclose?.({ code: 1006 });
    }
  }

  return { FakeWebSocket, sockets };
}
