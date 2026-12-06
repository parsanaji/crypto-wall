# Crypto Wall

**Live:** https://crypto-wall.parsanaji9.workers.dev

Live BTC, SOL and ZEC prices (or up to four coins you pick), big enough to read across a room. Made
to be left fullscreen on a monitor. Click a coin to show it alone, with a live line or candlestick
chart.

Prices come from the public Coinbase Exchange WebSocket (no account or API key). Every trade
updates the price, and a heartbeat every second proves the feed is alive. If nothing arrives for
5 seconds the prices dim, a "Reconnecting" line appears, and the page reconnects by itself. While
whale pops are on, the page also listens to the public trade streams of Binance, Bybit, OKX,
Hyperliquid and Kraken (no account or key either), only to spot their big orders.

## Run it locally

1. Double-click `start.command` in Finder. A Terminal window opens and the page opens at
   http://localhost:4173.
2. Press `F` for fullscreen.
3. To stop, close the Terminal window.

On any system (Windows, Linux or a Mac), with Node 22 or newer: run `npm start` (or
`node serve.mjs`) in this folder and open http://localhost:4173. `Ctrl+C` stops it. `serve.mjs` is
a small server on Node's own parts, with nothing to install; `node serve.mjs 8080` serves on another
port.

Opening `index.html` directly does not work: browsers do not load JavaScript modules from `file://`.

## Controls

| Key or action | What it does |
| --- | --- |
| Click a coin, or Tab to it and press Enter or Space | Show only that coin, with its chart. Clicking its name or price again shows all coins. |
| `Esc` | Show all coins; in the compare view, leave it. In fullscreen, the first `Esc` leaves fullscreen. |
| `F`, or the button at the bottom right | Fullscreen on or off |
| `O`, or the button left of it | Options on or off. `Esc` closes them first, and a click outside closes them too (a click on an alert banner only dismisses the banner). |
| `V`, or the third button (two crossing lines, left of the options button) | Compare view on or off: one chart with a line per coin (see Compare view) |
| `M` | High/low marks on the chart on or off |
| `A` | Averages on the chart (EMA 9 and 21) on or off |
| `W` | Whale pops on or off |
| `H` | Holdings on or off (the amounts and the total; see Holdings) |
| `R` | Auto-rotate on or off (see Options) |
| `C` (one coin shown) | Chart: line or candles |
| `1` to `6` (one coin shown) | Chart size: 1s, 1m, 5m, 15m, 1h, 1d |
| `B` (one coin shown) | Chart source: Coinbase USD or Binance USDT |
| `+` / `-`, or the mouse wheel over the chart (one coin shown) | Zoom the chart in or out: fewer, wider bars |
| `0` (one coin shown) | Zoom back out to the whole view |
| Double-click the chart (one coin shown) | Set an alert at that price (see Alerts) |
| The chips above the chart | The same choices with the mouse |
| `2` to `6` (compare view) | Compare size: 1m, 5m, 15m, 1h, 1d |
| `+` / `-`, or the mouse wheel over the chart (compare view) | Zoom the compare chart in or out |
| `0` (compare view) | Zoom the compare chart back out to the whole view |
| Click a coin in the compare legend | Leave the compare view and show that coin alone |

`M`, `A`, `W`, `H` and `R` work with one coin shown, all of them or the compare view, and flip the
same switches as the options panel. `C`, `B` and `1` do nothing in the compare view. While the
options are open and one of their switches, chips or buttons has the keyboard focus, keys go to that
control (Space and Enter press it) and not to the wall; only `Esc` and `O` close the options. The cursor, the
buttons and the chart chips hide after 3 seconds without mouse movement, but not while the options
are open. The solo choice, the chart choice (one for every coin) and the compare view (on or off,
its size and zoom) survive a reload. The page asks the browser to keep the screen awake.

Changes of view are animated where the browser can (View Transitions, in Chrome, Edge and Safari
18): a coin's glass panel grows from its row into the whole screen, its name, price and change
moving with it, while the other rows fade out and its chart fades in; going back, it shrinks into
its row as the others return. Every other change (the compare view on or off, one coin to another)
fades the old screen out and the new one in. The round buttons, the holdings total and any banner
stay where they are throughout. A chart's drawing fades in once its history is there, rather than
popping in. With Reduce Motion set in the system, or in a browser without View Transitions, every
change is instant.

## Reading the screen

- Green dot and a full-brightness price: live.
- Digits tinted green or red for a moment: the price just moved up or down.
- Green or red light behind a coin: its 24-hour change is up or down (grey: flat or not known yet).
- A faint line in the empty space right of each coin's price: its last 24 hours (5-minute closes
  from Coinbase), with a fill under it that fades out downwards. It fades in a little after the 24h
  change (and the lines under it) and fades out before the coin's right edge, in the same color as
  the light. The Trend line option picks another span or turns it off; then a small label in the
  line's space says which (`7D`), and the color is the line's own direction over that span. It is
  hidden while one coin is shown, in the compare view, and where there is no room for it beside the
  price (a narrow coin with the change under the price, a phone held upright, or less than about
  140 pixels to spare, as with one coin on the wall).
- Dimmed price, amber dot, "Reconnecting, last price 20:14:05": no data for 5 seconds. The price
  shown is the last one received, at that time. Retries run after 1, 2, 4, 8, then every 15 seconds.
- A coin's light swells three times and its border lights up green or red for about 2 seconds: it
  just moved 0.5% (or the size chosen in the options) up or down within a minute.
- Under the 24h change, when they are on in the options: `24H $43,900.12 ├──●──┤ $52,100.00`, the
  24-hour low and high with a dot where the price is between them; and `60S Buy 62% ███░░ 38% Sell`,
  the share of the last minute's traded dollars that came from buyers and from sellers.
- `Buy $1.2M · Bybit` in green or `Sell $1.2M · Coinbase` in red by a coin's name for 6 seconds,
  when whale pops are on: someone just bought or sold at least the chosen size of that coin in one
  order, on the exchange named.
- `HOLD 0.5 BTC · $22,131.24` under the 24h change, and a small pill `Holdings $31,204.11 · ▼
  −$4,210.33 today` at the bottom right, left of the buttons (by the live dot with one coin shown): the amounts you
  entered and what they are worth. See Holdings.
- `Coinbase does not list FAKE-USD. Remove it in Options, Coins.` beside a coin's empty price, and
  the same in a short notice at the top: the coin list saved on the page names a coin Coinbase no
  longer has (delisted, or the saved list was edited by hand). The other coins carry on as usual;
  that coin never gets a price or a 24-hour line. If Coinbase lists none of the coins, the feed
  stops and the status line says `Stopped`.

## Reading the chart

- One coin shown: its chart fills the lower part of the screen. `Line` joins each bar's closing
  price; `Candles` show open, high, low and close, green when the price rose and red when it fell.
- Hover the chart to read the price at that moment: on the line, a dot rides the line right under
  the cursor and the price on the right axis rolls with it, between bars too; with candles the
  hovered candle is read. The line (or the candles) after it dims while the grid stays. With the
  cursor still, the dot and the price follow the line as new trades move it. It hides with the cursor.
- The line is green, red or grey with the coin's 24-hour change, like the light behind it.
- Two small grey tags with a price (high/low marks, on by default): the highest and the lowest price
  in view, each pointing at its bar. With candles they mark the highest high and the lowest low;
  with the line, the highest and lowest close. They follow the zoom, and they move when the newest
  bar makes a new high or low. No whale bubble ever covers their price: they show over the bubbles,
  and when a settled bead sits where a tag would go (a sell that swept down to the low, a buy that
  swept up to the high), the tag glides a few pixels further out, past the bead, still pointing at
  its bar; a tag pushed more than 10 px from its point gets a thin line to it.
- An amber and a violet thin line (averages, when on): the exponential moving averages of the
  closes over the last 9 bars (`EMA 9`, amber) and the last 21 bars (`EMA 21`, violet), named by
  the label above the chart. They are worked out from 200 more bars than are shown, so they are
  settled at the left edge too. They are drawn under the price line or the candles and never change
  the chart's price range.
- Green and red glass bubbles (whale pops, when on): one big order on Coinbase, Binance, Bybit
  (spot or perpetuals), OKX (spot or perpetuals), Hyperliquid (perpetuals) or Kraken, on the candle
  of its second and at the price it traded. Exchanges' prices differ by a few dollars to a few tens
  of dollars (a perpetual differs from spot too), so an order from another exchange than the one
  the chart shows is drawn where it falls on this chart: the chart's own price at that moment plus
  the order's own move on its exchange, held inside that candle's low to high, since two markets
  never move by exactly the same amount within a second. Switching the chart between Coinbase and
  Binance moves the bubbles to their place at once. A bubble whose second has no candle yet (the
  chart's exchange has not traded in it) waits until that candle is drawn. Green means the taker
  bought (someone bought at the asking price); red means the taker sold (someone sold at the bid).
  One order that fills at several prices is added up into one pop, which
  grows while its fills arrive. Each is a small glass bead floating over the chart, clear enough in
  the middle to show the line or the candles under it. It is 18 px at the smallest pop size and up
  to 64 px at ten times it, with the amount beside it (`$1.2M`). After 8 seconds the amount fades
  and the bubble shrinks to a small bead, 8 px at the smallest size and up to 14 px at ten times it,
  that stays until its bar leaves the chart. The bead is a glass lens, clear in the middle: it sits
  on the price the order swept to, often the tip of a candle's wick, and the tip shows through it. Two or more pops in the same bar show only the newest
  one's amount; the others are bubbles alone. Pops come from every exchange whatever the chart
  shows. The last 150 pops of each coin are kept while the page is open, so a coin shown alone
  later shows its recent ones.
- Point at a bubble (on it, or within about 14 px of a small one) and it lifts, and a glass card
  beside it says exactly what the order was:

  ```
  Buy  $1,243,512
  Amount       12.7431 BTC
  Avg price    $97,412.33
  Swept        14 fills · $97,400.10 to $97,431.80
  Time         14:02:11
  Market buy on Coinbase
  ```

  The last line names the exchange and the market: `Market sell on Bybit perpetuals`, `Market buy
  on Binance`. The prices on the card are always the order's own, on its own exchange, even where
  the bubble is drawn shifted onto the chart's exchange.

  The amount has more decimals for a coin priced high (BTC) and fewer for one priced in cents. One
  fill reads `Price` and has no `Swept` line; several fills at one price read `3 fills · one price`.
  The time is the order's first fill, in local time, with the date in front when it was not today.
  The card goes right of the bubble, or left of it near the price axis, and moves up or down to stay
  inside the chart. An order still filling updates the card as it grows. The chart's own hover dot
  and price keep working while a bubble is hovered, and a double-click on a bubble sets an alert as
  anywhere else; only when a bubble at the newest bar reaches under the price tag on the axis does
  that tag step aside while the bubble is hovered. Moving off the bubble, leaving the chart or 3
  seconds without mouse movement puts it down again.
- A dashed amber line with a bell tag on the right (`🔔 $56.38 ×`): an alert at that price. When the
  price is above or below what the chart shows, the tag waits at the top or bottom edge with a ▲ or
  ▼ instead. See Alerts.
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
- With Newest candle (in the options) at `Middle` or `⅔`, the newest bar sits in the middle of the
  plot or at two thirds of its width instead of at the right edge, so a candle can be watched as it
  forms. The plot right of it has no bars yet: the price axis, the live price on it and the
  horizontal grid lines stay where they are, and the vertical grid lines and the times on the time
  axis run on through it, with the times its bars will have. So the grid is one even grid across the
  whole plot, at every place of the newest candle: its lines and times slide left with the bars,
  come in at the right edge and go at the left, and none appears or goes in the middle. All the
  times are in the same plain type, so none turns bold or plain as another comes or goes. Candles
  keep the width
  they have at the right edge, so fewer bars show (half, or two thirds) and the readout between the
  zoom chips says that shorter time (`2.5h` instead of `5h` on 1m). The marks, averages, pops, alerts
  and the hover readout follow the bars shown; right of the newest bar the hover readout stays on
  it, and a double-click there still sets an alert at that height.

## Compare view

`V`, or the round button with two crossing lines left of the options button, swaps the coins for one
chart with a line per coin, each in its coin's colour. Two coins whose colours are nearly the same
(BTC's orange and ZEC's yellow) could not be told apart, so the later one gets a colour of its own
here, in the legend too (light grey for ZEC on the default wall); everywhere else it keeps its own.
Every line is the percent change from that coin's first bar in view, on a percent axis with a faint
dashed line at 0%, so coins of any price can be compared: the line that ends highest moved up the
most over the window. Each line's last value is labelled on the right axis.

- Above the chart: `Compare · Coinbase · 5m`, the size chips `1m` to `1d` (keys `2` to `6`) and the
  zoom chips (`-`, the time in view, `+`), which work as on a single coin's chart. There is no 1s
  size here. The bars always come from Coinbase, the same trades as the big prices.
  `Loading history` shows while any coin's past bars load.
- Under it, the legend: `BTC +1.24%  ·  SOL −0.38%  ·  ZEC +4.02%`, each coin's change over the
  window, green up and red down. With the mouse over the chart it shows each coin's change at that
  moment instead, and goes back to the newest when the mouse leaves or the cursor hides. A click on
  a coin in the legend leaves the compare view and shows that coin alone.
- Coins trade at different moments, so their bars do not always line up: each coin is measured
  from its own first bar in the window. A coin that has not traded lately simply ends a little
  earlier.
- `V`, `Esc` or the button leaves it, back to what was shown before (one coin or all of them). The
  choice, the size and the zoom survive a reload.
- The big prices, the tab title, alerts, big-move checks, whale pops and holdings keep running while
  it is on; things drawn on the rows or the single-coin chart wait until it is off. The chart dims
  while the feed is down, like the prices. With one coin on the wall it shows one line.
- The holdings total stays at the bottom right, under the chart. On a short screen (under 500 px)
  it hides while the compare view is on.

## Options

The button with the sliders, left of the fullscreen button (or `O`), opens the options above the
round buttons. Each choice is saved in this browser (`localStorage`), so it survives a reload; another
browser or computer keeps its own. Every option takes effect at once, without a reload.

The options come in five sections: Wall, Chart, Alerts, Coins and Holdings. A click on a section's
title (or Enter or Space on it) folds or unfolds it, so the panel fits a short screen. Wall and Chart
start open, the other three folded; which ones are folded is saved in this browser too.

- Big-move pulse (on by default): when a coin's price is at least the chosen size away from where
  it was within the last minute, its light swells three times in green (up) or red (down) and its
  border lights up, for about 2 seconds. Then that coin stays quiet for a minute, and the next pulse
  needs a new move of the same size from the price that pulsed. Size: `0.25%`, `0.5%` (default) or
  `1%`. With Reduce Motion set in the system, the border lights up without the swelling.
- Sound (off by default): a big move also plays two short soft tones, rising for up and falling
  for down. Browsers allow sound only after a key press or a click on the page, so after a reload
  the wall stays silent until someone presses a key or clicks.
- Day range bar (off by default): under each coin's 24h change, the 24-hour low and high with a dot
  at the current price's place between them. It shows once Coinbase has sent both.
- Buy/sell pressure bar (off by default): under each coin's 24h change, the share of the last 60
  seconds' traded dollars that came from takers buying (green, left) and selling (red, right),
  repainted once a second. With no trade in the last minute the bar is empty and reads `Buy —`.
  On a small or short screen the day range, pressure and holdings lines hide rather than crowd the
  price.
- Trend line: `Off`, `1H`, `4H`, `24H` (default), `7D` or `30D`. The faint line right of each coin's
  price shows that span: 1H and 4H from 1-minute closes, 24H from 5-minute closes, 7D from hourly
  and 30D from daily ones, each one Coinbase request per coin. A change redraws every line at once,
  fading in as its history arrives; `Off` takes the lines away and loads nothing for them.
- Price in the browser tab (on by default): the tab shows the price, the symbol and the 24-hour
  change of the coin shown alone, or of the first coin when all are shown, for example
  `$44,262.47 BTC ▼ 14.73% · Crypto Wall`. The title changes at most once a second. The tab icon
  becomes a green arrow up, a red arrow down, or a grey bar when the change is flat or not known
  yet. Off: the tab says `Crypto Wall` with the page's own icon.
- Auto-rotate coins (off by default, key `R`): every 15, 30 (default), 60 or 120 seconds (`Every`)
  the wall shows the next coin alone, in list order, round and round, starting from all coins with
  the first. Any key, click or turn of the mouse wheel pauses it: the next coin comes no sooner than
  a minute after the last one, then the rhythm goes on. It waits while the compare view is on, the
  options are open or the tab is hidden, and never leaves the compare view by itself. Turning it on
  or off shows a short plain banner at the top for 3 seconds (`Auto-rotate on · every 30 s`). The
  coin it shows is saved like a click, so a reload shows what was on screen.

Chart (the chart shown with one coin):

- Newest candle: `Right` (default), `⅔` or `Middle`: where the newest bar sits across the plot, with
  empty plot after it (see Reading the chart). A change moves it at once, without loading anything.
- High/low marks (on by default, key `M`): a small tag at the highest and the lowest price in
  view, with the price.
- Averages (EMA 9, 21) (off by default, key `A`): the 9-bar and 21-bar exponential moving averages
  of the closes, as a thin amber and a thin violet line, with a legend by the chart label.
- Whale pops (off by default, key `W`): a glass bubble on the chart, and a `Buy` or `Sell` chip by
  the coin's name in the stacked view, whenever one order of at least the smallest pop size trades on
  Coinbase, Binance, Bybit, OKX, Hyperliquid or Kraken. Smallest pop: `$25K`, `$50K`, `$100K`
  (default), `$250K`, `$500K`, `$1M`, `$2.5M` or `$5M`. Coinbase names the order behind each
  fill; the others do not, so there one order is the fills of one market, one side and one
  matching-engine moment (on Hyperliquid, also one buyer or seller), and a dollar of USDT counts as
  a dollar. Their sockets are open only while whale pops are on; a coin an exchange does not list
  is simply left out there, and an exchange that is down reconnects by itself without a word on
  screen. With Sound
  on, a new pop also plays one soft tick, at most one a second. Turning whale pops off forgets the
  pops seen so far. With Reduce Motion set in the system, a pop appears without popping in, becomes
  its small bead without shrinking, and a hovered one brightens without growing while its card
  fades in without rising; a high/low tag stepping past a bead jumps instead of gliding.

Alerts: the Chime switch, the list of alerts and the row to add one; see Alerts below.

Coins: the coins on the wall, in order, and a search to add one; see Add a coin below.

Holdings: the Show holdings switch (on by default, key `H`) and an amount for each coin on the wall;
see Holdings below.

## Alerts

An alert tells you once when a coin's price reaches a level you chose, while this page is open.

- Set one: show one coin and double-click its chart at the height of the price you want (not on
  the axes). Or open the options (`O`), go to Alerts, pick the coin, type the price (`56.38`,
  `$56.38` and `44,262.47` all work) and press `Add` or Enter. The price is rounded to the
  decimals the wall shows ($1 and up: 2, below $1: 4, below $0.01: 8). At most 20 alerts; the
  same coin and price twice is refused, and the panel says why under the add row (a refused
  double-click on the chart says it in a short notice at the top).
- See and remove: the solo chart shows its coin's alerts as dashed amber lines with a tag on the
  right; the tag's `×` removes it. The options' Alerts section lists every coin's alerts, each with
  a remove button. An alert above or below the chart's view stays visible as a tag at the top or
  bottom edge.
- When the price goes from one side of the level to the other, or lands on it, the alert fires: a
  banner at the top of the screen (`SOL crossed $56.38 ▲`, ▼ when it fell; 10 seconds, a click
  takes it away, at most three at once), the coin's light pulses, a three-note chime plays when
  Chime (in the options' Alerts section) is on, as it is by default, and a browser notification
  (`SOL crossed $56.38`, `Now $56.40`) shows when the browser allows them. The page asks for that
  permission when you make an alert, never at page load, and only while you have not answered it
  yet; saying no changes nothing else.
- An alert fires once and is then gone. Every price of every coin is checked, also for coins not
  shown alone. An alert set exactly at the current price waits until the price has moved off the
  level and comes back to it or goes through it, so it never fires the moment it is made.
- Browsers play sound only after a key press or a click on the page: after a reload the chime stays
  silent until someone presses a key or clicks (making an alert counts).
- Alerts are saved in this browser (`localStorage`) and only work while the wall is open in it.
  Another browser or computer keeps its own, and nothing is sent anywhere.

## Add a coin

The wall shows one to four coins. There are two ways to choose them.

On the page, for this browser only: open the options (`O`) and go to Coins. The list shows the coins
on the wall in order, each with a dot in its colour, buttons to move it up or down, and `×` to
remove it (not the last one). To add one, type in `Add a coin` (`ETH`, `eth` or `Ethereum` all
work): the first time, the page loads Coinbase's list of coins traded in US dollars, then shows up
to 8 matches. Click one, or press Enter for the first (the arrow keys move through them). A new
coin gets its brand colour when it is a well-known one, else a colour made from its symbol, and the
page asks Binance whether it trades `SYMBOLUSDT`; if not, the chart's Binance chip is simply off
for that coin. (A coin that trades only now and then on Binance can show `· reconnecting` on its
Binance chart between trades; see Reading the chart.)

Nothing changes until `Apply and reload`, which saves the list in this browser (`localStorage`) and
reloads the page; `Cancel` puts the list back. `Back to BTC, SOL, ZEC` goes back to the default
list (Apply then forgets the saved one). Closing the options keeps what you changed until the page
reloads. Removing a coin also drops its alerts; its holdings amount stays saved, so adding the coin
back brings the amount back.

In `src/config.js`, for every browser: this is the default list.
Add one line; the `id` must be a Coinbase Exchange product id, and `binance` (optional, for example
`binance: 'DOGEUSDT'`) is its Binance USDT pair for the chart's Binance view:

```js
{ id: 'DOGE-USD', symbol: 'DOGE', name: 'Dogecoin', accent: '#C2A633' },
```

A browser that has a list saved on the page keeps it until `Back to BTC, SOL, ZEC` and Apply.

## Holdings

Type how much of each coin you hold, and the wall shows what it is worth.

- Open the options (`O`) and go to Holdings: one field per coin on the wall. `0.5`, `.5` and
  `1,250.75` all work; the value beside the field follows as you type, and the amount is saved
  when you press Enter or leave the field. Blank or `0` removes it. A negative number or a word is
  refused, and the panel says so.
- A coin with an amount shows `HOLD 0.5 BTC · $22,131.24` under its 24h change (after the day
  range and pressure lines when those are on), updated with the big price. Before the first price
  it shows the amount alone.
- The total sits in a small pill at the bottom right, left of the buttons: `Holdings $31,204.11 · ▼ −$4,210.33 today`,
  where today is the change since each coin's price 24 hours ago (the same open as the 24h change).
  With one coin shown it moves to the top right, beside the live dot. It reads `Holdings —` until
  every coin with an amount has a price (a coin Coinbase does not list never gets one: remove it
  in Coins, or clear its amount). On a small or short screen the row's line hides with the
  other stats lines; the pill stays.
- `H`, or Show holdings in the options, hides the lines and the total at once (for when someone
  else can see the screen) and shows them again.
- The amounts stay in this browser (`localStorage`). Nothing is sent anywhere.

## Development

- No build step and no dependencies. Edit a file and reload the page.
- Tests: `npm test` (Node 22 or newer). They use fake sockets and fake time and never touch the network.
- Debug handle in the browser console: `cryptoWall.state`, `cryptoWall.prices`,
  `cryptoWall.socket.close()` to simulate a dropped connection, `cryptoWall.chart` (the solo
  chart: mode, size, source, label, bar count, last bar, late trades, `zoom` (the level, 0 to 4),
  `shown` (the bars drawn at that level) and `newestBar` (its place: `right`, `two-thirds` or
  `middle`); `null` with all coins shown),
  `cryptoWall.binanceSocket` (the chart's Binance socket while it is connecting or open, else
  `null`; `cryptoWall.binanceSocket.close()` simulates a Binance drop), `cryptoWall.rowLines`
  (each trend line's chart state, `{}` while the Trend line is off), `cryptoWall.options` (the current options), and
  `cryptoWall.pulse('BTC-USD', 'up')` (or `'down'`), which runs a big move's pulse, and its sound
  when Sound is on, without waiting for the market. `cryptoWall.whales` lists each coin's whale
  pops, and `cryptoWall.whale('BTC-USD', 500000, 'buy')` (or `'sell'`) sends one trade of that many
  dollars at the coin's current price down the same path as a real one, so a pop shows without
  waiting for a big order. `cryptoWall.whale('BTC-USD', 2500000, 'sell', { fills: 14 })` splits it
  into 14 fills of one order, each 0.001% further down (up for a buy), as a big order sweeps the
  book; `{ taker: 'x' }` makes the fills order `x`'s, so a later call with the same name grows that
  pop. `{ venue: 'bybit', market: 'perp' }` makes it another exchange's order (`binance`, `bybit`,
  `okx`, `hyperliquid`, `kraken`; `spot` or `perp`), at that market's last price. Each pop in
  `cryptoWall.whales` says its `venue` and `market`, and `cryptoWall.whaleSockets` says each
  exchange socket's state, the trades it has seen and the coins it follows. It works only while
  Whale pops is on and for at least the smallest pop size, and returns whether it popped or grew a
  pop. `cryptoWall.alerts` lists the alerts, and
  `cryptoWall.crossAlerts('SOL-USD', 56.4)` runs one tick at that price for that coin down the same
  path as a real one (check, banner, pulse, chime, notification) and returns the alerts it fired.
  Like a real tick it becomes the coin's last price, and a coin's first price fires nothing, so
  wait for the coin's first live price before calling it. `cryptoWall.coins` lists the coins on the
  wall (the list saved on the page, or `src/config.js`'s), `cryptoWall.unlisted` the ones Coinbase
  refused since the page loaded, and `cryptoWall.holdings` gives the saved
  amounts (coins not on the wall included) and the total as the pill shows it (`value`, `change`,
  `percent`, `complete`; `null` without an amount). `cryptoWall.compare` gives the compare view's
  state (`on`, `interval`, `zoom`), its `legend` as last drawn (each coin's `percent` and
  `direction`; empty while it is off) and each compare chart controller's state (`controllers`, one
  per coin). `cryptoWall.rotate` gives auto-rotate's timer (`running`, `nextAt`, `pausedUntil`, in
  milliseconds since 1970), and `cryptoWall.rotateNow()` runs one step at once without waiting out
  the pause (the console's own typing does not count as a key on the page); it returns `false`
  while Auto-rotate is off, with fewer than two coins, or while the compare view, the options or a
  hidden tab hold it.

| File | Job |
| --- | --- |
| `src/config.js` | The default coin list, with each coin's Binance pair |
| `src/coins.js` | The coins on the wall: the saved list, Coinbase's catalog and its search, accents, the Binance pair lookup |
| `src/coins-panel.js` | The options' Coins section: the draft list, the search, Apply and reload |
| `src/format.js` | Price, change, short and exact dollars, coin amounts, clock, date and status text, character cell widths |
| `src/coinbase.js` | The only file that knows Coinbase's formats: socket messages (a refused coin, the replayed last trade), candles, trade pages, products, currencies |
| `src/binance.js` | The only file that knows Binance's formats: trade stream, klines, exchange info |
| `src/backoff.js` | Reconnect delays |
| `src/feed.js` | Connect, subscribe, watchdog, reconnect; carries on without a coin Coinbase does not list |
| `src/binance-feed.js` | The Binance trade socket for the chart's Binance view |
| `src/venues.js` | The only file that knows the whale exchanges' formats (Binance, Bybit, OKX, Hyperliquid, Kraken): addresses, symbols, subscribe messages, trades, which fills are one order, the OKX and Hyperliquid lookups |
| `src/venue-feed.js` | The whale exchanges' trade sockets: connect, subscribe, heartbeat, watchdog, reconnect, the lookups, only while whale pops are on |
| `src/pacing.js` | At most 4 repaints per second, tint flip limit |
| `src/intervals.js` | The chart sizes |
| `src/bars.js` | Folds trades into bars |
| `src/history.js` | Loads a chart's past bars |
| `src/chart-prefs.js` | The saved chart choice |
| `src/zoom.js` | The chart's zoom levels, the newest bar's place (the bars drawn and the empty space after them), the span label and the wheel steps |
| `src/chart-controller.js` | One chart: history, live bars, redraws (the bars the zoom and the newest bar's place show), refill, dimming, the Binance socket |
| `src/chart-view.js` | The only file that uses Lightweight Charts; also draws the marks, averages, pops (with the hover and its card) and alert lines, keeps the empty plot after the newest bar, and runs the grid and the times through it |
| `src/time-grid.js` | The times the grid chart holds beyond the bars, so the grid lines and the time labels cover the whole plot and never pop in or out inside it |
| `src/sparkline.js` | The rows' trend line: each span's bars, the line, the fill under it and its direction |
| `src/row-lines.js` | The trend lines: one per coin for the span that is on, rebuilt when it changes |
| `src/options.js` | The saved options: defaults, allowed values, a store to read, change and watch them |
| `src/options-panel.js` | The options button and panel, built from a list of the controls to show; folding sections, saved in this browser |
| `src/tab.js` | The tab's title text, at most one title change a second, the tab icon's arrow |
| `src/tab-view.js` | Writes the tab title and draws the tab icon; puts the page's own back when off |
| `src/moves.js` | Big moves: each coin's last minute of prices, the cooldown, what a move does |
| `src/sound.js` | The wall's short Web Audio tones, silent until a key or click |
| `src/pressure.js` | Taker buy and sell dollars over the last minute, in one-second sums |
| `src/stats.js` | The stats lines under the 24h change (day range, pressure): their text and when they paint |
| `src/holdings.js` | Holdings: the saved amounts, reading a typed amount, the row's line, the total and its text |
| `src/holdings-panel.js` | The options' Holdings fields |
| `src/marks.js` | The high/low marks: the highest and lowest bar in view, where a price tag goes (clear of settled whale beads) |
| `src/averages.js` | The averages overlay: EMA 9 and 21 of the closes, as the chart's point lists |
| `src/whales.js` | Whale pops: adds up each order's fills and facts on any exchange, keeps each coin's pops, each market's last price, a pop's size, bar and drawn price on either chart source, one amount per bar, the hovered bubble, the card's place and text, the row's chip |
| `src/alerts.js` | The saved alerts, the check that fires them, the price field's reading, where a chart tag goes |
| `src/alerts-panel.js` | The options' Alerts list and add row |
| `src/banner.js` | The alert banners at the top: at most three, 10 seconds each, a click to dismiss (the options stay open); plain notices for 3 seconds |
| `src/compare.js` | The compare view's numbers: sizes, the saved state, the window, each coin's percent line, the line colours, the legend, percent text |
| `src/compare-view.js` | The compare chart: a line per coin, the zero line, the legend under the pointer, one renderer per coin's controller |
| `src/rotate.js` | Auto-rotate: the next coin, the timer, the pause after a key or click |
| `src/notify.js` | Browser notifications for fired alerts: when to ask, when to show |
| `src/view.js` | The wall: the coin rows, the solo chart area, the compare area (chips, legend), the status line, pulses, stats lines, whale chips, the holdings pill |
| `src/keys.js` | Which action a key press asks for, from the press and the page's state (panel, compare, solo, chart) |
| `src/transitions.js` | Which animation a change of view gets (a morph of one coin, or a fade), and marking the page while it runs |
| `src/main.js` | Wiring, performing the keys' actions, fullscreen, wake lock, idle cursor |
| `serve.mjs` | The local server for `npm start`, on any system: this folder on localhost:4173, never cached |
| `vendor/lightweight-charts/` | TradingView Lightweight Charts 5.2.1 (Apache-2.0), unmodified |

## Known limits

- The big price comes only from Coinbase. Binance's main API is blocked from US networks; the
  chart's Binance view uses its market-data domains (`data-stream.binance.vision`,
  `data-api.binance.vision`), which are not, and never feeds the big price. Kraken's public feed is
  too slow. Whale pops leave out Binance's futures: their stream (`fstream.binance.com`) opens from
  US networks but sends nothing. Coins Coinbase does not list need a second feed module with the same shape as `feed.js`.
- The double-click launcher, `start.command`, is for macOS only. On any other system run `npm start`
  in this folder (see Run it).
