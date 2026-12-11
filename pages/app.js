const exchangeSelect = document.querySelector("#exchange");
const marketSelect = document.querySelector("#market");
const symbolSelect = document.querySelector("#symbol");
const symbolSearch = document.querySelector("#symbolSearch");
const intervalSelect = document.querySelector("#interval");
const canvas = document.querySelector("#chart");
const notice = document.querySelector("#notice");
let symbols = [];
let requestId = 0;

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
  symbolSelect.innerHTML = list.map(symbol => `<option value="${symbol}">${symbol}</option>`).join("");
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

function formatPrice(value) {
  return Number(value).toLocaleString("ru-RU", { maximumFractionDigits: 8 });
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
  const noFutures = ["kraken", "coinbase"].includes(currentExchange());
  const futuresOption = marketSelect.querySelector('option[value="futures"]');
  futuresOption.disabled = noFutures;
  if (noFutures) marketSelect.value = "spot";
  await fetchSymbols();
  refresh();
});
marketSelect.addEventListener("change", async () => {
  await fetchSymbols();
  refresh();
});
symbolSearch.addEventListener("input", renderSymbols);
symbolSelect.addEventListener("change", refresh);
intervalSelect.addEventListener("change", refresh);
document.querySelector("#refresh").addEventListener("click", refresh);
window.addEventListener("resize", () => drawChart(window.lastCandles || []));

fetchSymbols().then(refresh);
