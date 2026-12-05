# Crypto Wall

**Live:** https://crypto-wall.parsanaji9.workers.dev

Live BTC, SOL and ZEC prices, big enough to read across a room. Made to be left fullscreen on a monitor.
Click a coin to show it alone, with a live line or candlestick chart.

Prices come from the public Coinbase Exchange WebSocket (no account or API key). Every trade
updates the price, and a heartbeat every second proves the feed is alive. If nothing arrives for
5 seconds the prices dim, a "Reconnecting" line appears, and the page reconnects by itself.

## Run it locally

1. Double-click `start.command` in Finder. A Terminal window opens and the page opens at
   http://localhost:4173.
2. Press `F` for fullscreen.
3. To stop, close the Terminal window.

Opening `index.html` directly does not work: browsers do not load JavaScript modules from `file://`.

## Controls

| Key or action | What it does |
| --- | --- |
| Click a coin, or Tab to it and press Enter or Space | Show only that coin, with its chart. Clicking its name or price again shows all coins. |
| `Esc` | Show all coins. In fullscreen, the first `Esc` leaves fullscreen. |
| `F`, or the button at the bottom right | Fullscreen on or off |
| `C` (one coin shown) | Chart: line or candles |
| `1` to `6` (one coin shown) | Chart size: 1s, 1m, 5m, 15m, 1h, 1d |
| `B` (one coin shown) | Chart source: Coinbase USD or Binance USDT |
| `+` / `-`, or the mouse wheel over the chart (one coin shown) | Zoom the chart in or out: fewer, wider bars |
| `0` (one coin shown) | Zoom back out to the whole view |
| The chips above the chart | The same choices with the mouse |

The cursor, the button and the chart chips hide after 3 seconds without mouse movement. The solo
choice and the chart choice (one for every coin) survive a reload. The page asks the browser to keep
the screen awake.

## Reading the screen

- Green dot and a full-brightness price: live.
- Digits tinted green or red for a moment: the price just moved up or down.
- Green or red light behind a coin: its 24-hour change is up or down (grey: flat or not known yet).
- A faint line along the bottom of each coin: its last 24 hours (5-minute closes from Coinbase), in
  the same color as the light. It is hidden while one coin is shown.
- Dimmed price, amber dot, "Reconnecting, last price 20:14:05": no data for 5 seconds. The price
  shown is the last one received, at that time. Retries run after 1, 2, 4, 8, then every 15 seconds.

## Reading the chart

- One coin shown: its chart fills the lower part of the screen. `Line` joins each bar's closing
  price; `Candles` show open, high, low and close, green when the price rose and red when it fell.
- Hover the chart to read the price at that moment: a dot marks the bar, the line (or the
  candles) after it dims while the grid stays, and the price shows on the right axis. It hides with the cursor.
- The line is green, red or grey with the coin's 24-hour change, like the light behind it.
- The label above the chart names the data. `BTC-USD · Coinbase` is the same trade feed as the big
  price, so the chart's last value is the big price.
- `B` or the `Binance USDT` chip switches the chart to Binance's trades (`BTCUSDT · Binance`).
  Binance prices are in USDT, a dollar stablecoin that usually trades a little above the dollar
  (about 0.1% on 2026-10-14), so that chart's last value is not the big price, which always comes
  from Coinbase. While Binance's socket is down the label ends in `· reconnecting` and the chart
  dims; it reconnects by itself. The page sees no Binance heartbeat, so 5 s without a trade counts
  as a drop: give a coin a `binance` pair only if it trades every few seconds.
- `Loading history` shows while the past bars load. `History unavailable, retrying` means they could
  not be loaded: live bars keep drawing, and it retries after 1, 2, 4, 8, then every 15 seconds.
- When the feed drops, the chart dims with the price. Once the feed is back, the missed stretch is
  loaded again from history.
- 1s shows the last 10 minutes; the other sizes show the last 300 bars. Zoom shows only the newest
  100%, 60%, 40%, 20% and 10% of the bars, so candles get wider and a move stands taller: on 1m
  that is 5h, then 3h, 2h, 1h and 30m. The readout between the zoom chips shows the time in view;
  pressing it goes back to the whole view. The saved chart choice includes the zoom. Clock times on
  the axis are local; dates mark UTC days, when the exchanges' daily candles start.

## Add a coin

Add one line to `src/config.js`. The `id` must be a Coinbase Exchange product id; `binance`
(optional, for example `binance: 'DOGEUSDT'`) is its Binance USDT pair for the chart's Binance view:

```js
{ id: 'DOGE-USD', symbol: 'DOGE', name: 'Dogecoin', accent: '#C2A633' },
```

The layout is designed for up to four coins.

## Development

- No build step and no dependencies. Edit a file and reload the page.
- Tests: `npm test` (Node 22 or newer). They use fake sockets and fake time and never touch the network.
- Debug handle in the browser console: `cryptoWall.state`, `cryptoWall.prices`,
  `cryptoWall.socket.close()` to simulate a dropped connection, `cryptoWall.chart` (the solo
  chart: mode, size, source, label, bar count, last bar, late trades, `zoom` (the level, 0 to 4)
  and `shown` (the bars drawn at that level); `null` with all coins shown),
  `cryptoWall.binanceSocket` (the chart's Binance socket while it is connecting or open, else
  `null`; `cryptoWall.binanceSocket.close()` simulates a Binance drop), and `cryptoWall.rowLines`
  (each row line's chart state).

| File | Job |
| --- | --- |
| `src/config.js` | The coin list, with each coin's Binance pair |
| `src/format.js` | Price, change and status text, character cell widths |
| `src/coinbase.js` | The only file that knows Coinbase's formats: socket messages, candles, trade pages |
| `src/binance.js` | The only file that knows Binance's formats: trade stream, klines |
| `src/backoff.js` | Reconnect delays |
| `src/feed.js` | Connect, subscribe, watchdog, reconnect |
| `src/binance-feed.js` | The Binance trade socket for the chart's Binance view |
| `src/pacing.js` | At most 4 repaints per second, tint flip limit |
| `src/intervals.js` | The chart sizes |
| `src/bars.js` | Folds trades into bars |
| `src/history.js` | Loads a chart's past bars |
| `src/chart-prefs.js` | The saved chart choice |
| `src/zoom.js` | The chart's zoom levels and the wheel steps |
| `src/chart-controller.js` | One chart: history, live bars, redraws, refill, dimming, the Binance socket |
| `src/chart-view.js` | The only file that uses Lightweight Charts |
| `src/sparkline.js` | The rows' 24-hour line |
| `src/view.js` | The only other file that touches the page |
| `src/main.js` | Wiring, keys, fullscreen, wake lock, idle cursor |
| `vendor/lightweight-charts/` | TradingView Lightweight Charts 5.2.1 (Apache-2.0), unmodified |

## Known limits

- The big price comes only from Coinbase. Binance's main API is blocked from US networks; the
  chart's Binance view uses its market-data domains (`data-stream.binance.vision`,
  `data-api.binance.vision`), which are not, and never feeds the big price. Kraken's public feed is
  too slow. Coins Coinbase does not list need a second feed module with the same shape as `feed.js`.
- Only a macOS launcher exists. On Windows, run `python -m http.server 4173 --bind 127.0.0.1` in
  this folder and open http://localhost:4173.
