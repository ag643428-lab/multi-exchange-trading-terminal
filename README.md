# Multi-Exchange Trading Terminal

Static GitHub Pages dashboard for viewing public market data from Binance, Bybit,
Kraken, OKX, and Coinbase. Includes candlestick charts, EMA 20/50, RSI, MACD,
ATR-based reference levels, and educational buy/sell/wait signals.

The trade planner suggests long pullback and short retest zones around EMA20,
calculates position size from capital, stop distance, risk percentage (1% by
default), and editable futures leverage (spot is fixed at 1x), and shows TP
levels at 1R/2R/3R. A liquidity
scanner ranks markets by 24-hour quote turnover and evaluates technical setups
for the most liquid pairs. The browser-local journal records plans and manual
take-profit marks.

The Pages build is in `pages/` and is deployed by GitHub Actions on pushes to
`main`. No API keys are required: the browser reads public market-data endpoints.
The app does not submit orders; journal entries and TP marks are stored only in
the current browser. Entry zones and indicators are estimates, not guaranteed
setups or financial advice. Short positions require margin or futures products.
