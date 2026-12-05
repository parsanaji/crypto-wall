// The trend line's set of lines (option trendLine): one line per coin for the window that is on, each
// a chart controller drawing through a sparkline renderer, all rebuilt at once when the window
// changes. It routes each Coinbase trade to its coin's line and the feed state and the visibility
// redraw to all of them, and keeps the newest feed state so a line made later starts from it. A coin
// that is dropped (one the exchange does not list) loses its line and gets none again. No DOM
// and no network: makeLine({ coin, window, feedState }) is injected (main.js makes the controller).
import { trendWindow } from './sparkline.js';

export function createRowLines({ coins, makeLine, feedState = 'connecting' }) {
  let state = feedState;
  let windowId = 'off';
  let lines = new Map(); // coin id -> its line, for the window that is on
  const dropped = new Set(); // coin ids that get no line any more

  return {
    // The window by id ('1h' … '30d'); 'off' or an unknown id means no line. The old lines are
    // destroyed (their renderers clear the rows) before the new ones are made. Returns whether it
    // changed anything. A line that cannot be made throws; the ones made before it stay until the
    // next change, which destroys them.
    setWindow(id) {
      const window = trendWindow(id);
      const next = window === null ? 'off' : window.id;
      if (next === windowId) return false;
      const old = lines;
      lines = new Map();
      windowId = next;
      for (const line of old.values()) line.destroy();
      if (window === null) return true;
      for (const coin of coins) {
        if (!dropped.has(coin.id)) lines.set(coin.id, makeLine({ coin, window, feedState: state }));
      }
      return true;
    },

    // A coin that must have no line from now on, in this window or a later one: its line, if it has
    // one, is destroyed.
    drop(id) {
      dropped.add(id);
      const line = lines.get(id);
      lines.delete(id);
      if (line !== undefined) line.destroy();
    },

    window() {
      return windowId;
    },

    pushTrade(trade) {
      lines.get(trade.id)?.pushTrade(trade);
    },

    setFeedStatus(next) {
      state = next;
      for (const line of lines.values()) line.setFeedStatus(next);
    },

    redraw() {
      for (const line of lines.values()) line.redraw();
    },

    // Each coin's line as its controller reports it ({} while off).
    snapshot() {
      return Object.fromEntries([...lines].map(([id, line]) => [id, line.snapshot()]));
    },
  };
}
