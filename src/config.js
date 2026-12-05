// The coin list. Adding a coin is one line. `id` must be a Coinbase Exchange product id; `binance`
// (optional) is the Binance USDT pair for the chart's Binance toggle.
export const COINS = [
  { id: 'BTC-USD', symbol: 'BTC', name: 'Bitcoin', accent: '#F7931A', binance: 'BTCUSDT' },
  { id: 'SOL-USD', symbol: 'SOL', name: 'Solana', accent: '#14F195', binance: 'SOLUSDT' },
];

// The v1 layout is designed for at most this many rows on screen.
export const MAX_COINS = 4;
