const exchangeSelect = document.querySelector("#exchange");
const marketSelect = document.querySelector("#market");
const symbolSelect = document.querySelector("#symbol");
const symbolSearch = document.querySelector("#symbolSearch");
const intervalSelect = document.querySelector("#interval");
const canvas = document.querySelector("#chart");
const notice = document.querySelector("#notice");
let symbols = [];
let requestId = 0;
let tradeSide = "BUY";
let activeAnalysis = null;
let currentPlan = null;
const JOURNAL_KEY = "multiExchangeTradeJournal";
const PAPER_KEY = "multiExchangePaperAccount";
const FEE_RATE = 0.001;
let journalStorageError = "";
let autopilotTimer = null;
let autopilotBusy = false;
let autopilotActive = false;
let paperAccount = null;

const strategyNames = {
  ema: "EMA Trend",
  rsi: "RSI Reversal",
  breakout: "Range Breakout",
};

const fallbacks = {
  binance: ["BTCUSDT", "ETHUSDT", "BNBUSDT", "SOLUSDT", "XRPUSDT"],
  bybit: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT"],
  kraken: ["XBTUSD", "ETHUSD", "SOLUSD", "XRPUSD"],
  okx: ["BTC-USDT", "ETH-USDT", "SOL-USDT", "XRP-USDT"],
  coinbase: ["BTC-USD", "ETH-USD", "SOL-USD", "XRP-USD"],
};

const endpoints = {
  binance: "https://api.binance.com",
  binanceFutures: "https://fapi.binance.com",
  bybit: "https://api.bybit.com",
  kraken: "https://api.kraken.com",
  okx: "https://www.okx.com",
  coinbase: "https://api.exchange.coinbase.com",
};

function setStatus(text, state = "live") {
  document.querySelector("#connectionText").textContent = text;
  document.querySelector("#connectionDot").style.background =
    state === "live" ? "var(--green)" : state === "error" ? "var(--red)" : "var(--yellow)";
}

async function getJson(url) {
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function queryUrl(base, path, params = {}) {
  const query = new URLSearchParams(params);
  return `${base}${path}?${query}`;
}

function currentExchange() { return exchangeSelect.value; }
function currentMarket() { return marketSelect.value; }
function syncLeverageInput() {
  const spot = currentMarket() === "spot";
  const leverageInput = document.querySelector("#leverage");
  if (spot) leverageInput.value = "1";
  leverageInput.disabled = spot;
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

async function fetchSymbols() {
  const exchange = currentExchange();
  const market = currentMarket();
  try {
    let result;
    if (exchange === "binance") {
      const base = market === "futures" ? endpoints.binanceFutures : endpoints.binance;
      const path = market === "futures" ? "/fapi/v1/exchangeInfo" : "/api/v3/exchangeInfo";
      const data = await getJson(base + path);
      result = data.symbols.filter(item => item.status === "TRADING").map(item => item.symbol);
    } else if (exchange === "bybit") {
      const data = await getJson(queryUrl(endpoints.bybit, "/v5/market/instruments-info", {
        category: market === "futures" ? "linear" : "spot", limit: "1000",
      }));
      if (data.retCode !== 0) throw new Error(data.retMsg);
      result = data.result.list.map(item => item.symbol);
    } else if (exchange === "kraken") {
      const data = await getJson(endpoints.kraken + "/0/public/AssetPairs");
      if (data.error?.length) throw new Error(data.error.join(", "));
      result = Object.values(data.result).filter(item => item.status === "online")
        .map(item => item.altname).filter(Boolean);
    } else if (exchange === "okx") {
      const data = await getJson(queryUrl(endpoints.okx, "/api/v5/public/instruments", {
        instType: market === "futures" ? "SWAP" : "SPOT",
      }));
      if (data.code !== "0") throw new Error(data.msg);
      result = data.data.map(item => item.instId);
    } else {
      const data = await getJson(endpoints.coinbase + "/products");
      result = data.filter(item => item.status === "online" && ["USD", "USDT"].includes(item.quote_currency))
        .map(item => item.id);
    }
    symbols = [...new Set(result)].sort();
  } catch (error) {
    symbols = fallbacks[exchange];
    setStatus("API недоступен — демо-данные", "demo");
    notice.classList.add("error");
    notice.textContent = `Не удалось получить список инструментов ${exchange}: ${error.message}. Для анализа будет использован демо-режим.`;
  }
  renderSymbols();
}

function renderSymbols() {
  const query = symbolSearch.value.trim().toUpperCase();
  const preferred = fallbacks[currentExchange()];
  let list = symbols.filter(symbol => !query || symbol.includes(query));
  if (!query) {
    const first = preferred.filter(symbol => list.includes(symbol));
    list = [...first, ...list.filter(symbol => !first.includes(symbol))];
  }
  list = list.slice(0, 80);
  symbolSelect.innerHTML = list.map(symbol => `<option value="${escapeHtml(symbol)}">${escapeHtml(symbol)}</option>`).join("");
  if (list.length) symbolSelect.value = list[0];
}

function intervalFor(exchange, interval) {
  const maps = {
    bybit: { "15m": "15", "1h": "60", "4h": "240", "1d": "D" },
    okx: { "15m": "15m", "1h": "1H", "4h": "4H", "1d": "1D" },
    coinbase: { "15m": "900", "1h": "3600", "4h": "21600", "1d": "86400" },
    kraken: { "15m": "15", "1h": "60", "4h": "240", "1d": "1440" },
  };
  return maps[exchange]?.[interval] || interval;
}

async function fetchCandles(symbol) {
  const exchange = currentExchange();
  const market = currentMarket();
  const interval = intervalSelect.value;
  if (exchange === "binance") {
    const base = market === "futures" ? endpoints.binanceFutures : endpoints.binance;
    const path = market === "futures" ? "/fapi/v1/klines" : "/api/v3/klines";
    const rows = await getJson(queryUrl(base, path, { symbol, interval, limit: "200" }));
    return rows.map(row => [Number(row[0]), ...row.slice(1, 6).map(Number)]);
  }
  if (exchange === "bybit") {
    const data = await getJson(queryUrl(endpoints.bybit, "/v5/market/kline", {
      category: market === "futures" ? "linear" : "spot", symbol,
      interval: intervalFor(exchange, interval), limit: "200",
    }));
    if (data.retCode !== 0) throw new Error(data.retMsg);
    return data.result.list.reverse().map(row => [Number(row[0]), ...row.slice(1, 6).map(Number)]);
  }
  if (exchange === "kraken") {
    const data = await getJson(queryUrl(endpoints.kraken, "/0/public/OHLC", {
      pair: symbol, interval: intervalFor(exchange, interval),
    }));
    if (data.error?.length) throw new Error(data.error.join(", "));
    const rows = Object.values(data.result).find(Array.isArray) || [];
    return rows.slice(-200).map(row => [Number(row[0]) * 1000, Number(row[1]), Number(row[2]), Number(row[3]), Number(row[4]), Number(row[6])]);
  }
  if (exchange === "okx") {
    const instrument = market === "futures" && !symbol.endsWith("-SWAP") ? `${symbol}-SWAP` : symbol;
    const data = await getJson(queryUrl(endpoints.okx, "/api/v5/market/candles", {
      instId: instrument, bar: intervalFor(exchange, interval), limit: "200",
    }));
    if (data.code !== "0") throw new Error(data.msg);
    return data.data.reverse().map(row => [Number(row[0]), ...row.slice(1, 6).map(Number)]);
  }
  const granularity = intervalFor(exchange, interval);
  const url = `${endpoints.coinbase}/products/${encodeURIComponent(symbol)}/candles?granularity=${granularity}`;
  const rows = await getJson(url);
  return rows.slice(-200).reverse().map(row => [Number(row[0]) * 1000, Number(row[3]), Number(row[2]), Number(row[1]), Number(row[4]), Number(row[5])]);
}

function ema(values, period) {
  const alpha = 2 / (period + 1);
  return values.reduce((result, value, index) => {
    result.push(index === 0 ? value : alpha * value + (1 - alpha) * result[index - 1]);
    return result;
  }, []);
}

function analyze(candles) {
  if (candles.length < 2) throw new Error("Биржа вернула недостаточно свечей");
  const close = candles.map(candle => candle[4]);
  const fast = ema(close, 12);
  const slow = ema(close, 26);
  const macd = fast.map((value, i) => value - slow[i]);
  const signalLine = ema(macd, 9);
  const ema20 = ema(close, 20);
  const ema50 = ema(close, 50);
  let gain = 0;
  let loss = 0;
  const period = 14;
  for (let i = 1; i <= Math.min(period, close.length - 1); i++) {
    const change = close[i] - close[i - 1];
    gain += Math.max(change, 0);
    loss += Math.max(-change, 0);
  }
  const used = Math.min(period, close.length - 1);
  gain /= used;
  loss /= used;
  for (let i = used + 1; i < close.length; i++) {
    const change = close[i] - close[i - 1];
    gain = (gain * (period - 1) + Math.max(change, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-change, 0)) / period;
  }
  const rsi = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  let atr = candles[0][2] - candles[0][3];
  for (let i = 1; i < candles.length; i++) {
    const [,, high, low] = candles[i];
    const previousClose = candles[i - 1][4];
    const tr = Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose));
    atr = i < period ? (atr * i + tr) / (i + 1) : (atr * (period - 1) + tr) / period;
  }
  let score = (close.at(-1) > ema20.at(-1) ? 2 : -2)
    + (ema20.at(-1) > ema50.at(-1) ? 1 : -1)
    + (rsi > 55 ? 1 : rsi < 45 ? -1 : 0)
    + (macd.at(-1) > signalLine.at(-1) ? 1 : -1);
  const side = score >= 1 ? "BUY" : score <= -1 ? "SELL" : "WAIT";
  const strength = Math.abs(score) >= 3 ? "Сильный" : "Слабый";
  return {
    price: close.at(-1), rsi, ema20: ema20.at(-1), ema50: ema50.at(-1),
    macd: macd.at(-1), atr, score, side,
    label: side === "WAIT" ? "Нейтрально" : `${strength} ${side === "BUY" ? "buy" : "sell"}`,
    stop: side === "BUY" ? close.at(-1) - 1.5 * atr : side === "SELL" ? close.at(-1) + 1.5 * atr : close.at(-1),
    target: side === "BUY" ? close.at(-1) + 2.5 * atr : side === "SELL" ? close.at(-1) - 2.5 * atr : close.at(-1),
  };
}

function readJournal() {
  try {
    const stored = JSON.parse(localStorage.getItem(JOURNAL_KEY) || "[]");
    return Array.isArray(stored) ? stored : [];
  } catch (error) {
    journalStorageError = error.message;
    return [];
  }
}

function saveJournal(trades) {
  try {
    localStorage.setItem(JOURNAL_KEY, JSON.stringify(trades));
    journalStorageError = "";
    return true;
  } catch (error) {
    journalStorageError = error.message;
    document.querySelector("#journalStatus").textContent = `Не удалось сохранить журнал: ${error.message}`;
    return false;
  }
}

function calcPlan() {
  const capital = Number(document.querySelector("#capital").value);
  const riskPercent = Number(document.querySelector("#riskPercent").value);
  const leverage = Number(document.querySelector("#leverage").value);
  const entry = Number(document.querySelector("#entryPrice").value);
  const stop = Number(document.querySelector("#stopPrice").value);
  const warning = document.querySelector("#calcWarning");
  const clearResults = () => ["riskAmount", "positionSize", "positionValue", "marginRequired", "tp1", "tp2", "tp3"].forEach(id => {
    document.querySelector(`#${id}`).textContent = "—";
  });
  if (!document.querySelector("#entryPrice").value || !document.querySelector("#stopPrice").value) {
    warning.hidden = true;
    currentPlan = null;
    clearResults();
    return;
  }
  const values = [capital, riskPercent, leverage, entry, stop];
  if (values.some(value => !Number.isFinite(value) || value <= 0) || riskPercent < 0.1 || riskPercent > 10 || leverage > 125) {
    warning.hidden = false;
    warning.textContent = "Введите положительные значения. Риск: 0.1–10%, плечо: до 125×.";
    currentPlan = null;
    clearResults();
    return;
  }
  const distance = Math.abs(entry - stop);
  if (distance <= 0 || (tradeSide === "BUY" ? stop >= entry : stop <= entry)) {
    warning.hidden = false;
    warning.textContent = tradeSide === "BUY"
      ? "Для LONG стоп должен быть ниже цены входа."
      : "Для SHORT стоп должен быть выше цены входа.";
    currentPlan = null;
    clearResults();
    return;
  }
  warning.hidden = true;
  const riskAmount = capital * riskPercent / 100;
  const riskSizedQuantity = riskAmount / distance;
  const maxQuantity = capital * leverage / entry;
  const quantity = Math.min(riskSizedQuantity, maxQuantity);
  const notional = quantity * entry;
  const margin = notional / leverage;
  const actualRisk = quantity * distance;
  const targets = [1, 2, 3].map(rMultiple => entry + (tradeSide === "BUY" ? 1 : -1) * distance * rMultiple);
  currentPlan = {
    exchange: currentExchange(), market: currentMarket(), symbol: symbolSelect.value || "—",
    side: tradeSide, capital, riskPercent, leverage, entry, stop, riskAmount: actualRisk,
    quantity, notional, margin, targets,
  };
  document.querySelector("#riskAmount").textContent = `${formatPrice(actualRisk)} USDT`;
  document.querySelector("#positionSize").textContent = `${formatPrice(quantity)} ${currentPlan.symbol}`;
  document.querySelector("#positionValue").textContent = `${formatPrice(notional)} USDT`;
  document.querySelector("#marginRequired").textContent = `${formatPrice(margin)} USDT`;
  targets.forEach((target, index) => {
    document.querySelector(`#tp${index + 1}`).textContent = formatPrice(target);
  });
  const capped = riskSizedQuantity > maxQuantity;
  warning.hidden = !capped;
  if (capped) warning.textContent = `Размер ограничен доступной маржой при плече ${leverage}×; фактический риск ниже заданного.`;
}

function renderJournal() {
  const rows = document.querySelector("#journalRows");
  const trades = readJournal();
  document.querySelector("#journalStatus").textContent = journalStorageError
    ? `Ошибка доступа к локальному журналу: ${journalStorageError}`
    : `${trades.length} записей · сохранено только в этом браузере`;
  if (!trades.length) {
    rows.innerHTML = '<tr><td colspan="8" class="muted">Сделок пока нет</td></tr>';
    return;
  }
  rows.innerHTML = trades.map(trade => {
    const date = new Date(trade.createdAt).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" });
    const targets = trade.targets.map((target, index) =>
      `<div class="${trade.hits[index] ? "hit" : ""}">TP${index + 1}: ${escapeHtml(formatPrice(target))} ${trade.hits[index] ? "✓" : ""}</div>`
    ).join("");
    const buttons = trade.targets.map((_, index) =>
      `<button type="button" data-trade-id="${escapeHtml(trade.id)}" data-tp-index="${index}" aria-pressed="${trade.hits[index]}" title="${trade.hitAt?.[index] ? `Отмечен ${new Date(trade.hitAt[index]).toLocaleString("ru-RU")}` : ""}">${trade.hits[index] ? `TP${index + 1} достигнут` : `Отметить TP${index + 1}`}</button>`
    ).join("");
    const source = trade.source === "autopilot"
      ? `<span class="strategy-tag">${escapeHtml(strategyNames[trade.strategy] || trade.strategy)}</span><br>${trade.state === "closed" ? "Закрыта демо" : "Открыта демо"}`
      : "Ручной план";
    const result = trade.state === "closed"
      ? `${escapeHtml(formatPrice(trade.exitPrice))}<br><span class="${trade.resultPnl >= 0 ? "positive" : "negative"}">${escapeHtml(formatPrice(trade.resultPnl))} USDT</span>`
      : trade.state === "open" ? "Виртуально открыта" : "Ожидает исполнения";
    return `<tr>
      <td>${escapeHtml(date)}<br>${escapeHtml(trade.exchange)} · ${escapeHtml(trade.symbol)} · ${escapeHtml(trade.market)}</td>
      <td>${source}</td>
      <td class="${trade.side === "BUY" ? "positive" : "negative"}">${trade.side === "BUY" ? "LONG" : "SHORT"} · ${escapeHtml(trade.leverage)}×</td>
      <td>${escapeHtml(formatPrice(trade.entry))}<br>SL ${escapeHtml(formatPrice(trade.stop))}</td>
      <td>${targets}</td>
      <td>${escapeHtml(formatPrice(trade.quantity))}<br>Риск ${escapeHtml(formatPrice(trade.riskAmount))} USDT</td>
      <td>${buttons}</td>
      <td>${result}</td>
      <td><button type="button" data-delete-trade="${escapeHtml(trade.id)}">Удалить</button></td>
    </tr>`;
  }).join("");
}

function addPlanToJournal() {
  if (!currentPlan) {
    document.querySelector("#calcWarning").hidden = false;
    document.querySelector("#calcWarning").textContent = "Сначала укажите корректные параметры сделки.";
    return;
  }
  const trade = {
    ...currentPlan,
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    createdAt: new Date().toISOString(),
    hits: [false, false, false],
  };
  const journal = readJournal();
  journal.unshift(trade);
  if (!saveJournal(journal)) return;
  renderJournal();
}

function scanError(error) {
  document.querySelector("#scannerStatus").textContent = `Сканирование не удалось: ${error.message}`;
}

async function fetchMarketTickers() {
  const exchange = currentExchange();
  const market = currentMarket();
  if (exchange === "binance") {
    const base = market === "futures" ? endpoints.binanceFutures : endpoints.binance;
    const path = market === "futures" ? "/fapi/v1/ticker/24hr" : "/api/v3/ticker/24hr";
    return (await getJson(base + path)).filter(item => item.symbol.endsWith("USDT"))
      .map(item => ({ symbol: item.symbol, price: Number(item.lastPrice), change: Number(item.priceChangePercent), volume: Number(item.quoteVolume) }));
  }
  if (exchange === "bybit") {
    const data = await getJson(queryUrl(endpoints.bybit, "/v5/market/tickers", {
      category: market === "futures" ? "linear" : "spot",
    }));
    if (data.retCode !== 0) throw new Error(data.retMsg);
    return data.result.list.filter(item => item.symbol.endsWith("USDT"))
      .map(item => ({ symbol: item.symbol, price: Number(item.lastPrice), change: Number(item.price24hPcnt) * 100, volume: Number(item.turnover24h) }));
  }
  if (exchange === "okx") {
    const data = await getJson(queryUrl(endpoints.okx, "/api/v5/market/tickers", {
      instType: market === "futures" ? "SWAP" : "SPOT",
    }));
    if (data.code !== "0") throw new Error(data.msg);
    return data.data.filter(item => item.instId.endsWith("USDT") || item.instId.endsWith("USDT-SWAP"))
      .map(item => {
        const price = Number(item.last);
        const open = Number(item.open24h);
        return { symbol: item.instId, price, change: open ? (price / open - 1) * 100 : 0, volume: Number(item.volCcy24h) * price };
      });
  }
  if (exchange === "kraken") {
    const [pairs, tickers] = await Promise.all([
      getJson(endpoints.kraken + "/0/public/AssetPairs"),
      getJson(endpoints.kraken + "/0/public/Ticker"),
    ]);
    if (pairs.error?.length || tickers.error?.length) throw new Error("Kraken returned an API error");
    const pairNames = new Map(Object.entries(pairs.result).map(([key, item]) => [key, item.altname]));
    return Object.entries(tickers.result).map(([key, item]) => {
      const price = Number(item.c[0]);
      const open = Number(item.o);
      return { symbol: pairNames.get(key) || key, price, change: open ? (price / open - 1) * 100 : 0, volume: Number(item.v[1]) * price };
    }).filter(item => item.symbol.endsWith("USD") || item.symbol.endsWith("USDT"));
  }
  const products = await getJson(endpoints.coinbase + "/products");
  const productIds = products.filter(item => item.status === "online" && ["USD", "USDT"].includes(item.quote_currency))
    .map(item => item.id);
  const preferred = fallbacks.coinbase.filter(symbol => productIds.includes(symbol));
  const selected = [...preferred, ...productIds.filter(symbol => !preferred.includes(symbol))].slice(0, 20);
  const output = [];
  for (let i = 0; i < selected.length; i += 5) {
    const batch = selected.slice(i, i + 5);
    const results = await Promise.all(batch.map(async symbol => {
      const encoded = encodeURIComponent(symbol);
      const [ticker, stats] = await Promise.all([
        getJson(`${endpoints.coinbase}/products/${encoded}/ticker`),
        getJson(`${endpoints.coinbase}/products/${encoded}/stats`),
      ]);
      const price = Number(ticker.price);
      const open = Number(stats.open);
      return { symbol, price, change: open ? (price / open - 1) * 100 : 0, volume: Number(stats.volume) * price };
    }));
    output.push(...results);
  }
  return output;
}

async function scanMarket() {
  const button = document.querySelector("#scanButton");
  const status = document.querySelector("#scannerStatus");
  const rows = document.querySelector("#scannerRows");
  button.disabled = true;
  status.textContent = "Загружаю 24-часовые объёмы и движения рынка…";
  try {
    const minVolume = Math.max(0, Number(document.querySelector("#minVolume").value) || 0);
    const minMove = Math.max(0, Number(document.querySelector("#minMove").value) || 0);
    const tickers = await fetchMarketTickers();
    const candidates = tickers.filter(item =>
      Number.isFinite(item.price) && Number.isFinite(item.volume)
      && item.volume >= minVolume && Math.abs(item.change) >= minMove
    ).sort((a, b) => b.volume - a.volume).slice(0, 12);
    if (!candidates.length) {
      rows.innerHTML = '<tr><td colspan="5" class="muted">Под заданные фильтры монет не найдено</td></tr>';
      status.textContent = `Проверено ${tickers.length} инструментов; измените фильтры или выберите другую биржу.`;
      return;
    }
    status.textContent = `Проверяю технические сетапы для ${candidates.length} самых ликвидных пар…`;
    const scored = [];
    for (let i = 0; i < candidates.length; i += 4) {
      const batch = candidates.slice(i, i + 4);
      const results = await Promise.all(batch.map(async item => {
        try {
          const candles = await fetchCandles(item.symbol);
          return { ...item, setup: analyze(candles) };
        } catch {
          return { ...item, setup: null };
        }
      }));
      scored.push(...results);
    }
    rows.innerHTML = scored.map(item => {
      const side = item.setup?.side === "BUY"
        ? `LONG сетап · ${item.setup.score}`
        : item.setup?.side === "SELL" ? `SHORT сетап · ${item.setup.score}` : "Нет подтверждения";
      const sideClass = side.startsWith("LONG") ? "setup-long" : side.startsWith("SHORT") ? "setup-short" : "setup-neutral";
      return `<tr>
        <td><button type="button" class="pair-button" data-scan-symbol="${escapeHtml(item.symbol)}">${escapeHtml(item.symbol)}</button></td>
        <td>${escapeHtml(formatPrice(item.price))}</td>
        <td class="${item.change >= 0 ? "positive" : "negative"}">${item.change >= 0 ? "+" : ""}${item.change.toFixed(2)}%</td>
        <td>${escapeHtml(formatPrice(item.volume))}</td>
        <td class="${sideClass}">${side}</td>
      </tr>`;
    }).join("");
    status.textContent = `Проверено ${tickers.length} пар; показаны ${scored.length} наиболее ликвидных по обороту с тех.оценкой на интервале ${intervalSelect.value}. Это кандидаты, не гарантированные точки входа.`;
  } catch (error) {
    scanError(error);
    rows.innerHTML = `<tr><td colspan="5" class="muted">${escapeHtml(error.message)}</td></tr>`;
  } finally {
    button.disabled = false;
  }
}

function formatPrice(value) {
  return Number(value).toLocaleString("ru-RU", { maximumFractionDigits: 8 });
}

function rsiSeries(values, period = 14) {
  const result = Array(values.length).fill(50);
  if (values.length <= period) return result;
  let averageGain = 0;
  let averageLoss = 0;
  for (let i = 1; i <= period; i++) {
    const change = values[i] - values[i - 1];
    averageGain += Math.max(change, 0);
    averageLoss += Math.max(-change, 0);
  }
  averageGain /= period;
  averageLoss /= period;
  result[period] = averageLoss === 0 ? 100 : 100 - 100 / (1 + averageGain / averageLoss);
  for (let i = period + 1; i < values.length; i++) {
    const change = values[i] - values[i - 1];
    averageGain = (averageGain * (period - 1) + Math.max(change, 0)) / period;
    averageLoss = (averageLoss * (period - 1) + Math.max(-change, 0)) / period;
    result[i] = averageLoss === 0 ? 100 : 100 - 100 / (1 + averageGain / averageLoss);
  }
  return result;
}

function atrAt(candles, index, period = 14) {
  if (index < 1) return candles[0][2] - candles[0][3];
  let value = candles[0][2] - candles[0][3];
  for (let i = 1; i <= index; i++) {
    const candle = candles[i];
    const previousClose = candles[i - 1][4];
    const range = Math.max(candle[2] - candle[3], Math.abs(candle[2] - previousClose), Math.abs(candle[3] - previousClose));
    value = i < period ? (value * (i - 1) + range) / i : (value * (period - 1) + range) / period;
  }
  return value;
}

function strategySignal(strategy, candles, index = candles.length - 2) {
  if (index < 25 || !candles[index - 1]) return "WAIT";
  const closes = candles.slice(0, index + 1).map(candle => candle[4]);
  if (strategy === "ema") {
    const fast = ema(closes, 9);
    const slow = ema(closes, 21);
    if (fast[index - 1] <= slow[index - 1] && fast[index] > slow[index]) return "BUY";
    if (fast[index - 1] >= slow[index - 1] && fast[index] < slow[index]) return "SELL";
    return "WAIT";
  }
  if (strategy === "rsi") {
    const rsi = rsiSeries(closes);
    if (rsi[index - 1] <= 30 && rsi[index] > 30) return "BUY";
    if (rsi[index - 1] >= 70 && rsi[index] < 70) return "SELL";
    return "WAIT";
  }
  if (strategy === "breakout") {
    const first = Math.max(0, index - 20);
    const range = candles.slice(first, index);
    const previousRange = candles.slice(Math.max(0, index - 21), index - 1);
    const high = Math.max(...range.map(candle => candle[2]));
    const low = Math.min(...range.map(candle => candle[3]));
    const previousHigh = Math.max(...previousRange.map(candle => candle[2]));
    const previousLow = Math.min(...previousRange.map(candle => candle[3]));
    if (candles[index][4] > high && candles[index - 1][4] <= previousHigh) return "BUY";
    if (candles[index][4] < low && candles[index - 1][4] >= previousLow) return "SELL";
  }
  return "WAIT";
}

function backtestStrategy(strategy, candles) {
  if (candles.length < 60) throw new Error("Для бэктеста нужно минимум 60 свечей");
  let balance = 10000;
  let peak = balance;
  let maxDrawdown = 0;
  let position = null;
  const closed = [];
  const closePosition = (exitPrice, reason) => {
    const direction = position.side === "BUY" ? 1 : -1;
    const gross = (exitPrice - position.entry) * direction * position.quantity;
    const fee = (position.entry + exitPrice) * position.quantity * FEE_RATE;
    const pnl = gross - fee;
    balance += pnl;
    closed.push({ pnl, reason });
    peak = Math.max(peak, balance);
    maxDrawdown = Math.max(maxDrawdown, (peak - balance) / peak);
    position = null;
  };
  for (let i = 50; i < candles.length; i++) {
    const candle = candles[i];
    if (position) {
      const stopped = position.side === "BUY" ? candle[3] <= position.stop : candle[2] >= position.stop;
      const targeted = position.side === "BUY" ? candle[2] >= position.target : candle[3] <= position.target;
      if (stopped) closePosition(position.stop, "SL");
      else if (targeted) closePosition(position.target, "TP");
      else {
        const signal = strategySignal(strategy, candles, i - 1);
        if ((position.side === "BUY" && signal === "SELL") || (position.side === "SELL" && signal === "BUY")) {
          closePosition(candle[1], "reversal");
        }
      }
    }
    if (!position) {
      const side = strategySignal(strategy, candles, i - 1);
      if (side === "WAIT") continue;
      const entry = candle[1];
      const distance = Math.max(atrAt(candles, i - 1) * 1.5, entry * 0.0001);
      const riskBudget = balance * 0.01;
      const quantity = Math.min(riskBudget / distance, balance / entry);
      if (!Number.isFinite(quantity) || quantity <= 0) continue;
      position = {
        side,
        entry,
        quantity,
        stop: entry + (side === "BUY" ? -distance : distance),
        target: entry + (side === "BUY" ? 2 * distance : -2 * distance),
      };
    }
  }
  if (position) closePosition(candles.at(-1)[4], "end");
  const wins = closed.filter(trade => trade.pnl > 0).length;
  return {
    trades: closed.length,
    returnPercent: (balance / 10000 - 1) * 100,
    winRate: closed.length ? wins / closed.length * 100 : 0,
    maxDrawdown: maxDrawdown * 100,
  };
}

function renderBacktest(reports) {
  const count = reports.reduce((sum, item) => sum + item.result.trades, 0);
  const average = key => reports.reduce((sum, item) => sum + item.result[key], 0) / reports.length;
  document.querySelector("#btTrades").textContent = String(count);
  document.querySelector("#btReturn").textContent = `${average("returnPercent").toFixed(2)}% в среднем`;
  document.querySelector("#btWinRate").textContent = `${average("winRate").toFixed(1)}% в среднем`;
  document.querySelector("#btDrawdown").textContent = `${Math.max(...reports.map(item => item.result.maxDrawdown)).toFixed(2)}% худшая`;
  document.querySelector("#strategyBreakdown").innerHTML = reports.map(({ strategy, result }) =>
    `<div class="strategy-result"><strong>${strategyNames[strategy]}</strong><span>${result.trades} сделок · ${result.returnPercent >= 0 ? "+" : ""}${result.returnPercent.toFixed(2)}% · win ${result.winRate.toFixed(1)}% · DD ${result.maxDrawdown.toFixed(2)}%</span></div>`
  ).join("");
}

async function runBacktests() {
  const button = document.querySelector("#backtestButton");
  button.disabled = true;
  document.querySelector("#backtestStatus").textContent = "Загружаю свечи выбранной пары…";
  try {
    const candles = await fetchCandles(symbolSelect.value);
    const reports = Object.keys(strategyNames).map(strategy => ({
      strategy,
      result: backtestStrategy(strategy, candles),
    }));
    renderBacktest(reports);
    document.querySelector("#backtestStatus").textContent =
      `Проверено ${candles.length} свечей ${currentExchange()} ${symbolSelect.value} · ${intervalSelect.value}. Комиссия ${FEE_RATE * 100}% на каждую сторону; одна позиция одновременно.`;
  } catch (error) {
    document.querySelector("#backtestStatus").textContent = `Бэктест не выполнен: ${error.message}`;
  } finally {
    button.disabled = false;
  }
}

function readPaperAccount() {
  try {
    const account = JSON.parse(localStorage.getItem(PAPER_KEY) || "null");
    if (account && Number.isFinite(account.balance) && Number.isFinite(account.startingBalance)) return account;
  } catch (error) {
    document.querySelector("#autopilotStatus").textContent = `Не удалось загрузить демо-счёт: ${error.message}`;
  }
  return null;
}

function savePaperAccount() {
  try {
    localStorage.setItem(PAPER_KEY, JSON.stringify(paperAccount));
    return true;
  } catch (error) {
    document.querySelector("#autopilotStatus").textContent = `Не удалось сохранить демо-счёт: ${error.message}`;
    return false;
  }
}

function paperTrades() {
  return readJournal().filter(trade => trade.source === "autopilot");
}

function updatePaperSummary() {
  const trades = paperTrades();
  const closed = trades.filter(trade => trade.state === "closed");
  const account = paperAccount || readPaperAccount();
  const pnl = (account?.balance ?? 10000) - (account?.startingBalance ?? 10000);
  document.querySelector("#paperBalance").textContent = `${formatPrice(account?.balance ?? 10000)} USDT`;
  document.querySelector("#paperTrades").textContent = String(closed.length);
  document.querySelector("#paperPnl").textContent = `${pnl >= 0 ? "+" : ""}${formatPrice(pnl)} USDT`;
  const open = trades.find(trade => trade.state === "open");
  document.querySelector("#paperPosition").textContent = open
    ? `${open.side === "BUY" ? "LONG" : "SHORT"} ${open.symbol}`
    : "Нет";
}

function setAutopilotStatus(text, running = autopilotActive) {
  const status = document.querySelector("#autopilotStatus");
  status.textContent = text;
  status.classList.toggle("running", running);
  document.querySelector("#startAutopilot").disabled = running;
  document.querySelector("#stopAutopilot").disabled = !running;
}

function closePaperTrade(trade, exitPrice, reason) {
  const direction = trade.side === "BUY" ? 1 : -1;
  const gross = (exitPrice - trade.entry) * direction * trade.quantity;
  const fee = (trade.entry + exitPrice) * trade.quantity * FEE_RATE;
  trade.resultPnl = gross - fee;
  trade.exitPrice = exitPrice;
  trade.exitReason = reason;
  trade.closedAt = new Date().toISOString();
  trade.state = "closed";
  paperAccount.balance += trade.resultPnl;
  paperAccount.openTradeId = null;
}

async function processAutopilotCandle() {
  if (autopilotBusy || !autopilotActive) return;
  autopilotBusy = true;
  try {
    const symbol = symbolSelect.value;
    if (!symbol) throw new Error("Выберите инструмент");
    const context = `${currentExchange()}:${currentMarket()}:${symbol}:${intervalSelect.value}`;
    if (context !== paperAccount.context) {
      autopilotActive = false;
      if (autopilotTimer) window.clearInterval(autopilotTimer);
      autopilotTimer = null;
      setAutopilotStatus("Автопилот остановлен: биржа, пара или интервал изменились.", false);
      return;
    }
    const candles = await fetchCandles(symbol);
    const closedCandles = candles.slice(0, -1);
    if (closedCandles.length < 60) throw new Error("Недостаточно закрытых свечей");
    const candle = closedCandles.at(-1);
    if (paperAccount.lastCandle === candle[0]) return;
    const journal = readJournal();
    let openTrade = journal.find(trade => trade.id === paperAccount.openTradeId && trade.state === "open");
    const strategy = paperAccount.strategy;
    const entrySignal = strategySignal(strategy, closedCandles, closedCandles.length - 1);
    const managementSignal = openTrade
      ? strategySignal(openTrade.strategy, closedCandles, closedCandles.length - 1)
      : entrySignal;
    if (openTrade) {
      const stopped = openTrade.side === "BUY" ? candle[3] <= openTrade.stop : candle[2] >= openTrade.stop;
      if (stopped) {
        closePaperTrade(openTrade, openTrade.stop, "SL");
      } else {
        openTrade.targets.forEach((target, index) => {
          const reached = openTrade.side === "BUY" ? candle[2] >= target : candle[3] <= target;
          if (reached) {
            openTrade.hits[index] = true;
            openTrade.hitAt[index] ||= new Date(candle[0]).toISOString();
          }
        });
        if (openTrade.hits[2]) closePaperTrade(openTrade, openTrade.targets[2], "TP3");
        else if ((openTrade.side === "BUY" && managementSignal === "SELL") || (openTrade.side === "SELL" && managementSignal === "BUY")) {
          closePaperTrade(openTrade, candle[4], "разворот сигнала");
        }
      }
    }
    if (!paperAccount.openTradeId && entrySignal !== "WAIT") {
      const entry = candle[4];
      const stopDistance = Math.max(atrAt(closedCandles, closedCandles.length - 1) * 1.5, entry * 0.0001);
      const desiredRisk = paperAccount.balance * paperAccount.riskPercent / 100;
      const leverage = currentMarket() === "futures" ? Number(document.querySelector("#leverage").value) || 1 : 1;
      const quantity = Math.min(desiredRisk / stopDistance, paperAccount.balance * leverage / entry);
      const direction = entrySignal === "BUY" ? 1 : -1;
      const trade = {
        id: `paper-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        createdAt: new Date(candle[0]).toISOString(),
        exchange: currentExchange(), market: currentMarket(), symbol, side: entrySignal,
        strategy, source: "autopilot", state: "open", entry,
        stop: entry - direction * stopDistance,
        targets: [1, 2, 3].map(r => entry + direction * stopDistance * r),
        quantity, riskAmount: quantity * stopDistance, leverage,
        hits: [false, false, false], hitAt: {},
      };
      journal.unshift(trade);
      paperAccount.openTradeId = trade.id;
    }
    paperAccount.lastCandle = candle[0];
    if (!saveJournal(journal) || !savePaperAccount()) throw new Error(journalStorageError || "Не удалось сохранить состояние симуляции");
    renderJournal();
    updatePaperSummary();
    setAutopilotStatus(`${strategyNames[strategy]} · обработана закрытая свеча ${new Date(candle[0]).toLocaleString("ru-RU")}`);
  } catch (error) {
    autopilotActive = false;
    if (autopilotTimer) window.clearInterval(autopilotTimer);
    autopilotTimer = null;
    setAutopilotStatus(`Автопилот остановлен: ${error.message}`, false);
  } finally {
    autopilotBusy = false;
  }
}

async function startAutopilot() {
  const startingBalance = Number(document.querySelector("#paperCapital").value);
  const riskPercent = Number(document.querySelector("#paperRisk").value);
  if (!Number.isFinite(startingBalance) || startingBalance <= 0 || !Number.isFinite(riskPercent) || riskPercent < 0.1 || riskPercent > 10) {
    setAutopilotStatus("Проверьте демо-баланс и риск (0.1–10%).", false);
    return;
  }
  const oldAccount = readPaperAccount();
  const context = `${currentExchange()}:${currentMarket()}:${symbolSelect.value}:${intervalSelect.value}`;
  paperAccount = oldAccount || {
    balance: startingBalance,
    startingBalance,
    riskPercent,
    strategy: document.querySelector("#autopilotStrategy").value,
    openTradeId: null,
    lastCandle: null,
    context,
  };
  const existingOpenTrade = paperTrades().find(trade => trade.id === paperAccount.openTradeId && trade.state === "open");
  if (paperAccount.openTradeId && !existingOpenTrade) paperAccount.openTradeId = null;
  if (existingOpenTrade && paperAccount.context !== context) {
    setAutopilotStatus(`Сначала выберите открытую демо-позицию: ${existingOpenTrade.exchange} · ${existingOpenTrade.symbol} · ${existingOpenTrade.market}.`, false);
    return;
  }
  if (paperAccount.context !== context) {
    paperAccount.context = context;
    paperAccount.lastCandle = null;
  }
  paperAccount.riskPercent = riskPercent;
  paperAccount.strategy = document.querySelector("#autopilotStrategy").value;
  if (!oldAccount) paperAccount.balance = startingBalance;
  if (!savePaperAccount()) return;
  autopilotActive = true;
  setAutopilotStatus(`Подключаю ${currentExchange()} · ${symbolSelect.value}…`);
  try {
    const candles = await fetchCandles(symbolSelect.value);
    const closedCandles = candles.slice(0, -1);
    if (closedCandles.length < 60) throw new Error("Недостаточно закрытых свечей");
    if (!paperAccount.lastCandle && !paperAccount.openTradeId) {
      paperAccount.lastCandle = closedCandles.at(-1)[0];
      savePaperAccount();
    } else {
      await processAutopilotCandle();
    }
  } catch (error) {
    autopilotActive = false;
    setAutopilotStatus(`Не удалось запустить: ${error.message}`, false);
    return;
  }
  if (!autopilotActive) return;
  setAutopilotStatus(`Запущен · ${strategyNames[paperAccount.strategy]} · ${symbolSelect.value} · ждёт следующую закрытую свечу`);
  autopilotTimer = window.setInterval(processAutopilotCandle, 20000);
  updatePaperSummary();
}

function stopAutopilot() {
  autopilotActive = false;
  if (autopilotTimer) window.clearInterval(autopilotTimer);
  autopilotTimer = null;
  setAutopilotStatus("Остановлен. Виртуальная позиция, если есть, остаётся в журнале.", false);
}

function resetPaperAccount() {
  if (autopilotActive) {
    setAutopilotStatus("Сначала остановите автопилот.", true);
    return;
  }
  if (paperTrades().some(trade => trade.state === "open")) {
    setAutopilotStatus("Нельзя сбросить счёт с открытой демо-позицией. Возобновите симуляцию и дождитесь её закрытия.", false);
    return;
  }
  if (!window.confirm("Создать новый виртуальный счёт? История сделок останется в журнале.")) return;
  try {
    localStorage.removeItem(PAPER_KEY);
    paperAccount = null;
    updatePaperSummary();
    setAutopilotStatus("Счёт сброшен. Новый демо-баланс задайте перед запуском.", false);
  } catch (error) {
    setAutopilotStatus(`Не удалось сбросить счёт: ${error.message}`, false);
  }
}

function stopAutopilotForContextChange() {
  if (autopilotActive) stopAutopilot();
}

function setActiveTab(panelId) {
  document.querySelectorAll(".tab").forEach(button => {
    button.classList.toggle("active", button.dataset.tab === panelId);
  });
  document.querySelectorAll(".view-panel").forEach(panel => {
    panel.classList.toggle("active", panel.id === panelId);
  });
  if (panelId === "journalPanel") renderJournal();
  if (panelId === "autopilotPanel") updatePaperSummary();
}

function drawChart(candles) {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const width = rect.width;
  const height = rect.height;
  ctx.clearRect(0, 0, width, height);
  const data = candles.slice(-100);
  const padding = { left: 8, right: 76, top: 14, bottom: 20 };
  const min = Math.min(...data.map(row => row[3]));
  const max = Math.max(...data.map(row => row[2]));
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const y = value => padding.top + (max - value) * plotHeight / (max - min || 1);
  ctx.font = "11px system-ui";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 5; i++) {
    const yy = padding.top + i * plotHeight / 5;
    ctx.strokeStyle = "#26303f";
    ctx.beginPath();
    ctx.moveTo(padding.left, yy);
    ctx.lineTo(width - padding.right, yy);
    ctx.stroke();
    ctx.fillStyle = "#8d99a8";
    const price = max - i * (max - min) / 5;
    ctx.fillText(formatPrice(price), width - padding.right + 7, yy + 4);
  }
  const step = plotWidth / data.length;
  data.forEach((row, i) => {
    const x = padding.left + i * step + step / 2;
    const up = row[4] >= row[1];
    ctx.strokeStyle = up ? "#00c087" : "#ef6a73";
    ctx.fillStyle = ctx.strokeStyle;
    ctx.beginPath();
    ctx.moveTo(x, y(row[2]));
    ctx.lineTo(x, y(row[3]));
    ctx.stroke();
    const top = y(Math.max(row[1], row[4]));
    const bottom = y(Math.min(row[1], row[4]));
    ctx.fillRect(x - Math.max(1, step * 0.32), top, Math.max(2, step * 0.64), Math.max(1, bottom - top));
  });
}

function showAnalysis(symbol, candles, data) {
  window.lastCandles = candles;
  activeAnalysis = { symbol, candles, data };
  const last = candles.at(-1)[4];
  const start = candles[Math.max(0, candles.length - 25)][4];
  const percent = start ? (last - start) / start * 100 : 0;
  document.querySelector("#symbolTitle").textContent = symbol;
  document.querySelector("#price").textContent = formatPrice(data.price);
  const change = document.querySelector("#change");
  change.textContent = `${percent >= 0 ? "+" : ""}${percent.toFixed(2)}%`;
  change.className = `change ${percent >= 0 ? "positive" : "negative"}`;
  const signal = document.querySelector("#signal");
  signal.textContent = data.label;
  signal.className = `signal ${data.side === "BUY" ? "buy" : data.side === "SELL" ? "sell" : "neutral"}`;
  document.querySelector("#signalScore").textContent = `Score: ${data.score}`;
  document.querySelector("#rsi").textContent = data.rsi.toFixed(2);
  document.querySelector("#emas").textContent = `${formatPrice(data.ema20)} / ${formatPrice(data.ema50)}`;
  document.querySelector("#trend").textContent = `${formatPrice(data.atr)} / ${formatPrice(data.macd)}`;
  document.querySelector("#levels").textContent = `${formatPrice(data.stop)} / ${formatPrice(data.target)}`;
  const zone = Math.max(data.atr * 0.15, data.price * 0.0001);
  document.querySelector("#longSetup").textContent =
    `${formatPrice(data.ema20 - zone)} – ${formatPrice(data.ema20 + zone)} · SL ориентир ${formatPrice(data.ema20 - zone - data.atr * 1.5)}`;
  document.querySelector("#shortSetup").textContent =
    `${formatPrice(data.ema20 - zone)} – ${formatPrice(data.ema20 + zone)} · SL ориентир ${formatPrice(data.ema20 + zone + data.atr * 1.5)}`;
  document.querySelector("#entryPrice").value = data.ema20;
  document.querySelector("#stopPrice").value = tradeSide === "BUY"
    ? data.ema20 - data.atr * 1.5
    : data.ema20 + data.atr * 1.5;
  calcPlan();
  drawChart(candles);
}

async function refresh() {
  const id = ++requestId;
  const symbol = symbolSelect.value;
  if (!symbol) return;
  const exchange = currentExchange();
  const exchangeName = exchangeSelect.options[exchangeSelect.selectedIndex].text;
  const button = document.querySelector("#refresh");
  button.disabled = true;
  setStatus(`Загрузка ${exchangeName}...`, "demo");
  notice.classList.remove("error");
  notice.textContent = "Данные загружаются напрямую из публичных API выбранной биржи. Торговые ордера не отправляются.";
  try {
    const candles = await fetchCandles(symbol);
    if (id !== requestId) return;
    const data = analyze(candles);
    showAnalysis(symbol, candles, data);
    setStatus(`${exchangeName} · данные в реальном времени`, "live");
  } catch (error) {
    if (id !== requestId) return;
    notice.classList.add("error");
    notice.textContent = `Не удалось загрузить данные ${exchangeName}: ${error.message}. Проверьте соединение или выберите другую биржу.`;
    setStatus("Нет данных", "error");
  } finally {
    if (id === requestId) button.disabled = false;
  }
}

exchangeSelect.addEventListener("change", async () => {
  stopAutopilotForContextChange();
  const noFutures = ["kraken", "coinbase"].includes(currentExchange());
  const futuresOption = marketSelect.querySelector('option[value="futures"]');
  futuresOption.disabled = noFutures;
  if (noFutures) marketSelect.value = "spot";
  syncLeverageInput();
  await fetchSymbols();
  refresh();
});
marketSelect.addEventListener("change", async () => {
  stopAutopilotForContextChange();
  syncLeverageInput();
  await fetchSymbols();
  refresh();
});
symbolSearch.addEventListener("input", renderSymbols);
symbolSelect.addEventListener("change", () => {
  stopAutopilotForContextChange();
  refresh();
});
intervalSelect.addEventListener("change", () => {
  stopAutopilotForContextChange();
  refresh();
});
document.querySelector("#refresh").addEventListener("click", refresh);
document.querySelectorAll(".tab").forEach(button => {
  button.addEventListener("click", () => setActiveTab(button.dataset.tab));
});
document.querySelectorAll(".direction").forEach(button => {
  button.addEventListener("click", () => {
    tradeSide = button.dataset.side;
    document.querySelectorAll(".direction").forEach(item => item.classList.toggle("active", item === button));
    if (activeAnalysis) {
      const { data } = activeAnalysis;
      document.querySelector("#entryPrice").value = data.ema20;
      document.querySelector("#stopPrice").value = tradeSide === "BUY"
        ? data.ema20 - data.atr * 1.5
        : data.ema20 + data.atr * 1.5;
    }
    calcPlan();
  });
});
["capital", "riskPercent", "leverage", "entryPrice", "stopPrice"].forEach(id => {
  document.querySelector(`#${id}`).addEventListener("input", calcPlan);
});
document.querySelector("#addTrade").addEventListener("click", addPlanToJournal);
document.querySelector("#scanButton").addEventListener("click", scanMarket);
document.querySelector("#backtestButton").addEventListener("click", runBacktests);
document.querySelector("#startAutopilot").addEventListener("click", startAutopilot);
document.querySelector("#stopAutopilot").addEventListener("click", stopAutopilot);
document.querySelector("#resetPaper").addEventListener("click", resetPaperAccount);
document.querySelector("#scannerRows").addEventListener("click", event => {
  const button = event.target.closest("[data-scan-symbol]");
  if (!button) return;
  stopAutopilotForContextChange();
  const symbol = button.dataset.scanSymbol;
  if (!symbols.includes(symbol)) symbols.unshift(symbol);
  symbolSearch.value = symbol;
  renderSymbols();
  symbolSelect.value = symbol;
  refresh();
});
document.querySelector("#clearJournal").addEventListener("click", () => {
  const trades = readJournal();
  if (trades.length && window.confirm("Удалить планы и завершённые записи? Открытые демо-сделки останутся в журнале.")) {
    const activeTrades = trades.filter(trade => trade.source === "autopilot" && trade.state === "open");
    if (!saveJournal(activeTrades)) return;
    renderJournal();
  }
});
document.querySelector("#journalRows").addEventListener("click", event => {
  const hitButton = event.target.closest("[data-tp-index]");
  const deleteButton = event.target.closest("[data-delete-trade]");
  const trades = readJournal();
  if (hitButton) {
    const trade = trades.find(item => item.id === hitButton.dataset.tradeId);
    if (!trade) return;
    const index = Number(hitButton.dataset.tpIndex);
    trade.hits[index] = !trade.hits[index];
    trade.hitAt = trade.hitAt || {};
    if (trade.hits[index]) trade.hitAt[index] = new Date().toISOString();
    else delete trade.hitAt[index];
    if (!saveJournal(trades)) return;
    renderJournal();
  } else if (deleteButton) {
    const selected = trades.find(item => item.id === deleteButton.dataset.deleteTrade);
    if (selected?.source === "autopilot" && selected.state === "open") {
      document.querySelector("#journalStatus").textContent = "Нельзя удалить открытую демо-сделку. Сначала остановите и дождитесь её закрытия по правилам стратегии.";
      return;
    }
    if (!saveJournal(trades.filter(item => item.id !== deleteButton.dataset.deleteTrade))) return;
    renderJournal();
  }
});
renderJournal();
updatePaperSummary();
syncLeverageInput();
calcPlan();
window.addEventListener("resize", () => drawChart(window.lastCandles || []));

fetchSymbols().then(refresh);
