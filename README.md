# Multi-Exchange Trading Terminal

Static GitHub Pages dashboard for viewing public market data from Binance, Bybit,
Kraken, OKX, and Coinbase. Includes candlestick charts, EMA 20/50, RSI, MACD,
ATR-based reference levels, and educational buy/sell/wait signals.

The Pages build is in `pages/` and is deployed by GitHub Actions on pushes to
`main`. No API keys are required: the browser reads public market-data endpoints.
This project does not submit orders. Indicators are informational, not financial
advice.
