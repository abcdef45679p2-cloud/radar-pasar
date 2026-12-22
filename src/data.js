// Sumber data: Binance (crypto, tanpa key) dengan cadangan OKX, Twelve Data (forex & komoditas),
// OKX (data futures: funding, open interest, rasio long/short).
const BINANCE = 'https://data-api.binance.vision/api/v3/klines';
const OKX = 'https://www.okx.com';
const TD = 'https://api.twelvedata.com';

export const MARKETS = {
  crypto: { label: 'Crypto', symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'SUIUSDT', 'TONUSDT', 'PEPEUSDT', 'LTCUSDT', 'DOTUSDT', 'NEARUSDT', 'ARBUSDT'] },
  forex: { label: 'Forex', symbols: ['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CHF', 'USD/CAD', 'NZD/USD', 'GBP/JPY', 'EUR/JPY'] },
  komoditas: { label: 'Komoditas', symbols: ['XAU/USD', 'XAG/USD', 'WTI/USD', 'XBR/USD', 'XPT/USD'] },
};

export const TIMEFRAMES = [
  { key: '1m', label: '1m', binance: '1m', okx: '1m', td: '1min', ms: 6e4 },
  { key: '5m', label: '5m', binance: '5m', okx: '5m', td: '5min', ms: 3e5 },
  { key: '15m', label: '15m', binance: '15m', okx: '15m', td: '15min', ms: 9e5 },
  { key: '1h', label: '1H', binance: '1h', okx: '1H', td: '1h', ms: 36e5 },
  { key: '4h', label: '4H', binance: '4h', okx: '4H', td: '4h', ms: 144e5 },
  { key: '1d', label: '1D', binance: '1d', okx: '1D', td: '1day', ms: 864e5 },
];
export const tfOf = (k) => TIMEFRAMES.find((t) => t.key === k) || TIMEFRAMES.find((t) => t.key === '1h');

async function getJson(url) {
  const r = await fetch(url);
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error((j && (j.msg || j.message)) || `HTTP ${r.status}`);
  return j;
}

const okxInst = (sym) => sym.replace(/USDT$/, '') + '-USDT';
export const baseOf = (sym) => sym.replace(/USDT$/, '');

async function cryptoCandles(sym, tf, limit) {
  try {
    let j = [], end = '';
    while (j.length < limit) {
      const n = Math.min(1000, limit - j.length);
      const part = await getJson(`${BINANCE}?symbol=${sym}&interval=${tf.binance}&limit=${n}${end ? `&endTime=${end}` : ''}`);
      if (!Array.isArray(part) || !part.length) break;
      j = part.concat(j); end = part[0][0] - 1;
      if (part.length < n) break;
    }
    if (!j.length) throw new Error('data kosong');
    return j.map((k) => ({ time: Math.floor(k[0] / 1000), open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }));
  } catch (e) {
    // cadangan: OKX (maks 300 candle per permintaan, sisanya dari history)
    let out = [], after = '';
    while (out.length < limit) {
      const path = out.length ? 'history-candles' : 'candles';
      const j = await getJson(`${OKX}/api/v5/market/${path}?instId=${okxInst(sym)}&bar=${tf.okx}&limit=${out.length ? 100 : 300}${after ? `&after=${after}` : ''}`);
      if (!j.data || !j.data.length) break;
      out = out.concat(j.data);
      after = j.data[j.data.length - 1][0];
    }
    if (!out.length) throw e;
    return out.reverse().map((k) => ({ time: Math.floor(+k[0] / 1000), open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }));
  }
}

async function tdCandles(sym, tf, limit, key) {
  const j = await getJson(`${TD}/time_series?symbol=${encodeURIComponent(sym)}&interval=${tf.td}&outputsize=${Math.min(limit, 5000)}&timezone=UTC&apikey=${encodeURIComponent(key || 'demo')}`);
  if (j.status === 'error' || !j.values) throw new Error(j.message || 'Twelve Data menolak permintaan. Cek API key di Pengaturan.');
  return j.values.reverse().map((v) => ({
    time: Math.floor(Date.parse(v.datetime.length > 10 ? v.datetime.replace(' ', 'T') + 'Z' : v.datetime + 'T00:00:00Z') / 1000),
    open: +v.open, high: +v.high, low: +v.low, close: +v.close, volume: v.volume ? +v.volume : 0,
  }));
}

export async function fetchCandles(market, sym, tfKey, limit = 1000, tdKey = '') {
  const tf = tfOf(tfKey);
  const c = market === 'crypto' ? await cryptoCandles(sym, tf, limit) : await tdCandles(sym, tf, limit, tdKey);
  // buang duplikat waktu & urutkan
  const seen = new Set();
  return c.filter((x) => (seen.has(x.time) ? false : seen.add(x.time))).sort((a, b) => a.time - b.time);
}

// Data futures OKX (perpetual USDT)
export async function fetchFutures(sym) {
  const base = baseOf(sym), inst = `${base}-USDT-SWAP`;
  const safe = (p) => p.catch(() => null);
  const [fr, oi, oiHist, ls] = await Promise.all([
    safe(getJson(`${OKX}/api/v5/public/funding-rate?instId=${inst}`)),
    safe(getJson(`${OKX}/api/v5/public/open-interest?instType=SWAP&instId=${inst}`)),
    safe(getJson(`${OKX}/api/v5/rubik/stat/contracts/open-interest-volume?ccy=${base}&period=1H`)),
    safe(getJson(`${OKX}/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy=${base}&period=1H`)),
  ]);
  const out = { ok: false };
  if (fr && fr.data && fr.data[0]) { out.funding = +fr.data[0].fundingRate * 100; out.nextFunding = +fr.data[0].nextFundingTime || +fr.data[0].fundingTime; out.ok = true; }
  if (oi && oi.data && oi.data[0]) { out.oiUsd = +oi.data[0].oiUsd || null; out.ok = true; }
  if (oiHist && oiHist.data && oiHist.data.length > 24) {
    const d = oiHist.data; // terbaru di depan
    out.oiNow = +d[0][1]; out.oi24 = +d[24][1];
    out.oiChange = out.oi24 ? ((out.oiNow - out.oi24) / out.oi24) * 100 : null;
    out.oiSeries = d.slice(0, 72).reverse().map((x) => ({ time: Math.floor(+x[0] / 1000), value: +x[1] }));
  }
  if (ls && ls.data && ls.data[0]) { out.lsRatio = +ls.data[0][1]; out.ok = true; }
  return out;
}

// Gemini: analisa AI
export async function askGemini(key, model, prompt) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0.4 } }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || `HTTP ${r.status}`);
  const parts = j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts;
  return parts ? parts.map((p) => p.text || '').join('') : '(AI tidak memberi jawaban)';
}
