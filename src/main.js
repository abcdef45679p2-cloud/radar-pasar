import { createChart, CandlestickSeries, LineSeries, HistogramSeries, createSeriesMarkers } from 'lightweight-charts';
import { MARKETS, TIMEFRAMES, tfOf, fetchCandles, fetchFutures, askGemini, baseOf } from './data.js';
import { analyze, futuresCalc, trendOf, METHODS, FAR_RRS } from './engine.js';

const $ = (id) => document.getElementById(id);
const LS = 'radarPasar.v1';
const S = Object.assign(
  { market: 'crypto', symbol: 'BTCUSDT', tf: '1h', td: '', gem: '', model: 'gemini-flash-latest', bal: 1000, risk: 1, lev: 20, fee: 0.05, minWin: 50, minN: 8, mode: 'win', alerts: [], custom: {} },
  JSON.parse(localStorage.getItem(LS) || '{}'),
);
const save = () => localStorage.setItem(LS, JSON.stringify(S));

let candles = [], R = null, fut = null, sel = null, selBuf = null;
let seen = new Set(), firstLoad = true, pollTimer = null, loadId = 0;

// ---------- util ----------
const dec = (p) => { const a = Math.abs(p); return a >= 1000 ? 2 : a >= 10 ? 3 : a >= 1 ? 4 : a >= 0.01 ? 5 : 8; };
const fmt = (p) => (p == null || !isFinite(p) ? '-' : p.toLocaleString('en-US', { minimumFractionDigits: dec(p), maximumFractionDigits: dec(p) }));
const usd = (x) => (x == null || !isFinite(x) ? '-' : '$' + x.toLocaleString('en-US', { maximumFractionDigits: x >= 100 ? 0 : 2 }));
const big = (x) => (x >= 1e9 ? (x / 1e9).toFixed(2) + ' M' : x >= 1e6 ? (x / 1e6).toFixed(1) + ' jt' : x.toFixed(0));
const pct = (x, d = 0) => (x * 100).toFixed(d) + '%';
const winCls = (w) => (w >= 0.65 ? 'g' : w >= 0.5 ? 'y' : 'r');
const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const symbolsOf = (m) => [...MARKETS[m].symbols, ...(S.custom[m] || [])];
const status = (t) => ($('status').textContent = t);

// ---------- chart ----------
const chart = createChart($('chart'), {
  autoSize: true,
  layout: { background: { color: '#070a12' }, textColor: '#7c87a6', panes: { separatorColor: '#1a2238', enableResize: true } },
  grid: { vertLines: { color: '#0e1424' }, horzLines: { color: '#0e1424' } },
  crosshair: { mode: 0 },
  rightPriceScale: { borderColor: '#1a2238' },
  timeScale: { borderColor: '#1a2238', timeVisible: true, rightOffset: 10 },
});
const cs = chart.addSeries(CandlestickSeries, { upColor: '#00e5a0', downColor: '#ff3d71', borderVisible: false, wickUpColor: '#00e5a0', wickDownColor: '#ff3d71' });
const volS = chart.addSeries(HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
const line = (color, w = 1, style = 0, pane = 0) => chart.addSeries(LineSeries, { color, lineWidth: w, lineStyle: style, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }, pane);
const e20 = line('#ffc542'), e50 = line('#00d1ff'), e200 = line('#9d6bff', 2), bbU = line('#ffffff30', 1, 2), bbL = line('#ffffff30', 1, 2);
const rsiS = chart.addSeries(LineSeries, { color: '#c2a6ff', lineWidth: 1, priceLineVisible: false }, 1);
rsiS.createPriceLine({ price: 70, color: '#ff3d7166', lineStyle: 2, axisLabelVisible: false });
rsiS.createPriceLine({ price: 30, color: '#00e5a066', lineStyle: 2, axisLabelVisible: false });
const mH = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, 2);
const mL = line('#00d1ff', 1, 0, 2), mSg = line('#ffc542', 1, 0, 2);
try { const p = chart.panes(); p[1].setHeight(80); p[2].setHeight(80); } catch (e) { /* versi lama */ }
const markers = createSeriesMarkers(cs, []);
let priceLines = [];
window.addEventListener('error', (e) => status('Error: ' + (e.message || e.error)));
window.addEventListener('unhandledrejection', (e) => status('Error: ' + ((e.reason && e.reason.message) || e.reason)));

let resetView = false;
const allSeries = () => [cs, volS, e20, e50, e200, bbU, bbL, rsiS, mH, mL, mSg];
function drawChart() {
  try { drawChartInner(); } catch (e) { console.error(e); status('Chart error: ' + e.message); }
}
function drawChartInner() {
  const c = candles, I = R.ind, d = dec(c[c.length - 1].close);
  if (resetView) {
    // ganti timeframe/simbol: kosongkan semua dulu, skala harga kembali otomatis
    priceLines.forEach((l) => { try { cs.removePriceLine(l); } catch (e) { /* */ } }); priceLines = [];
    markers.setMarkers([]);
    allSeries().forEach((x) => x.setData([]));
    chart.priceScale('right').applyOptions({ autoScale: true });
    cs.priceScale().applyOptions({ autoScale: true });
  }
  cs.applyOptions({ priceFormat: { type: 'price', precision: d, minMove: Math.pow(10, -d) } });
  cs.setData(c);
  volS.setData(c.map((x) => ({ time: x.time, value: x.volume, color: x.close >= x.open ? '#00e5a02a' : '#ff3d712a' })));
  const ser = (arr) => c.map((x, i) => (arr[i] == null ? { time: x.time } : { time: x.time, value: arr[i] }));
  const showInd = $('tgInd').checked;
  e20.setData(showInd ? ser(I.e20) : []); e50.setData(showInd ? ser(I.e50) : []); e200.setData(showInd ? ser(I.e200) : []);
  bbU.setData(showInd ? ser(I.bb.up) : []); bbL.setData(showInd ? ser(I.bb.lo) : []);
  rsiS.setData(ser(I.rsi));
  mH.setData(c.map((x, i) => (I.macd.hist[i] == null ? { time: x.time } : { time: x.time, value: I.macd.hist[i], color: I.macd.hist[i] >= 0 ? '#00e5a088' : '#ff3d7188' })));
  mL.setData(ser(I.macd.line)); mSg.setData(ser(I.macd.signal));
  // penanda: sinyal historis yang menang/kalah tidak ditampilkan; hanya sinyal 100 candle terakhir dari metode yang terbukti
  const mk = [];
  for (const s of R.all) {
    if (s.i < R.last - 100 || s.zone) continue;
    const M = R.methods[s.m]; if (!M.best) continue;
    mk.push({ time: c[s.i].time, position: s.dir === 1 ? 'belowBar' : 'aboveBar', color: s.dir === 1 ? '#00e5a0' : '#ff3d71', shape: s.dir === 1 ? 'arrowUp' : 'arrowDown', text: METHODS[s.m].short });
  }
  mk.sort((a, b) => a.time - b.time);
  markers.setMarkers(mk);
  if (resetView) { chart.timeScale().fitContent(); chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, c.length - 160), to: c.length + 10 }); resetView = false; }
  drawSelectedLines();
}

function levelsOf(s) {
  const buf = selBuf != null && s === sel ? selBuf : s.buf;
  const a = R.ind.atr[s.i] || R.atr;
  const sl = s.dir === 1 ? s.lo - buf * a : s.hi + buf * a;
  const risk = (s.entry - sl) * s.dir;
  return { buf, sl, risk, tp1: s.entry + s.dir * risk, tp: s.entry + s.dir * s.rr * risk, far: FAR_RRS.map((k) => ({ rr: k, price: s.entry + s.dir * k * risk })) };
}

function drawSelectedLines() {
  priceLines.forEach((l) => cs.removePriceLine(l)); priceLines = [];
  if (!sel) return;
  const L = levelsOf(sel);
  const add = (price, color, title, style = 0) => { if (price == null || !isFinite(price) || price <= 0) return; try { priceLines.push(cs.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title })); } catch (e) { /* lewati garis yang tidak valid */ } };
  add(sel.entry, '#00d1ff', 'ENTRY');
  add(L.sl, '#ff3d71', 'SL');
  add(L.tp1, '#00e5a0', 'TP1 1R', 2);
  add(L.tp, '#00e5a0', `TP2 ${sel.rr}R`);
  L.far.forEach((f, k) => add(f.price, '#7dffcf', `TP${k + 1} RR 1:${f.rr}`, 1));
  if (S.market === 'crypto') {
    const f = futuresCalc({ entry: sel.entry, sl: L.sl, dir: sel.dir, balance: S.bal, riskPct: S.risk, lev: S.lev });
    add(f.liq, '#ffc542', `LIKUIDASI ${S.lev}x`, 1);
  }
}

// ---------- overlay zona ----------
const cv = $('overlay'), ctx = cv.getContext('2d');
function drawOverlay() {
  requestAnimationFrame(drawOverlay);
  if (!R || !candles.length) return;
  let h; try { h = chart.panes()[0].getHeight(); } catch (e) { h = $('chart').clientHeight * 0.6; }
  const w = chart.timeScale().width(), dpr = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.width = w + 'px'; cv.style.height = h + 'px'; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const ts = chart.timeScale();
  const list = $('tgAll').checked ? R.setups : R.setups.filter((s) => s.qualified);
  ctx.font = '600 11px Inter, system-ui, sans-serif';
  for (const s of list) {
    const isSel = s === sel;
    const start = s.kind === 'zona' ? s.born : Math.max(0, s.i - 3);
    let x1 = ts.logicalToCoordinate(start); if (x1 == null || x1 < 0) x1 = 0; if (x1 > w) continue;
    const y1 = cs.priceToCoordinate(s.hi), y2 = cs.priceToCoordinate(s.lo);
    if (y1 == null || y2 == null) continue;
    const top = Math.min(y1, y2), hh = Math.max(2, Math.abs(y2 - y1));
    const col = s.dir === 1 ? '0,229,160' : '255,61,113';
    const strength = s.stats ? s.stats.win : 0;
    ctx.fillStyle = `rgba(${col},${isSel ? 0.28 : 0.08 + strength * 0.14})`;
    ctx.fillRect(x1, top, w - x1, hh);
    ctx.strokeStyle = `rgba(${col},${isSel ? 0.95 : 0.45})`;
    ctx.lineWidth = isSel ? 1.5 : 1;
    ctx.strokeRect(x1 + 0.5, top + 0.5, w - x1 - 1, hh - 1);
    const label = `${s.method.short} ${s.dir === 1 ? '▲' : '▼'} ${s.stats ? pct(s.stats.win) + ' · ' + s.rr + 'R' : 'belum terbukti'}${s.conf > 1 ? ' · ×' + s.conf : ''}`;
    const tw = ctx.measureText(label).width + 8, ly = s.dir === 1 ? top + hh + 13 : top - 4;
    ctx.fillStyle = 'rgba(7,10,18,.8)'; ctx.fillRect(x1 + 2, ly - 11, tw, 14);
    ctx.fillStyle = `rgb(${col})`; ctx.fillText(label, x1 + 6, ly);
  }
  // kotak risk/reward untuk setup terpilih
  if (sel) {
    const L = levelsOf(sel);
    let x = ts.logicalToCoordinate(R.last); if (x == null) x = w - 80;
    const ye = cs.priceToCoordinate(sel.entry), ys = cs.priceToCoordinate(L.sl), yt = cs.priceToCoordinate(L.tp);
    if (ye != null && ys != null && yt != null) {
      ctx.fillStyle = 'rgba(0,229,160,.18)'; ctx.fillRect(x, Math.min(ye, yt), w - x, Math.abs(yt - ye));
      ctx.fillStyle = 'rgba(255,61,113,.22)'; ctx.fillRect(x, Math.min(ye, ys), w - x, Math.abs(ys - ye));
    }
  }
}
requestAnimationFrame(drawOverlay);

chart.subscribeCrosshairMove((p) => {
  if (!candles.length) return;
  const d = p && p.seriesData && p.seriesData.get(cs);
  const x = d || candles[candles.length - 1];
  const i = candles.findIndex((k) => k.time === x.time);
  const r = R && i >= 0 ? R.ind.rsi[i] : null, a = R && i >= 0 ? R.ind.atr[i] : null;
  $('legend').innerHTML = `<b>${esc(S.symbol)}</b> · ${tfOf(S.tf).label} &nbsp; O <b>${fmt(x.open)}</b> H <b>${fmt(x.high)}</b> L <b>${fmt(x.low)}</b> C <b>${fmt(x.close)}</b> &nbsp; RSI <b>${r != null ? r.toFixed(1) : '-'}</b> ATR <b>${a != null ? fmt(a) : '-'}</b>
  <br><span style="color:#ffc542">EMA20</span> <span style="color:#00d1ff">EMA50</span> <span style="color:#9d6bff">EMA200</span> · zona hijau = long, merah = short, makin terang = win rate makin tinggi`;
});

// ---------- header ----------
function renderHeader() {
  $('markets').innerHTML = Object.entries(MARKETS).map(([k, m]) => `<button data-m="${k}" class="${k === S.market ? 'on' : ''}">${m.label}</button>`).join('');
  $('symbol').innerHTML = symbolsOf(S.market).map((s) => `<option ${s === S.symbol ? 'selected' : ''}>${esc(s)}</option>`).join('') + '<option value="__add">+ Tambah simbol…</option>';
  $('tfs').innerHTML = TIMEFRAMES.map((t) => `<button data-tf="${t.key}" class="${t.key === S.tf ? 'on' : ''}">${t.label}</button>`).join('');
}
$('markets').onclick = (e) => {
  const m = e.target.dataset.m; if (!m || m === S.market) return;
  S.market = m; S.symbol = symbolsOf(m)[0]; save(); renderHeader(); load(true);
};
$('symbol').onchange = (e) => {
  if (e.target.value === '__add') {
    const ex = S.market === 'crypto' ? 'mis. WIFUSDT' : 'mis. EUR/GBP atau XAU/USD';
    const v = (prompt(`Simbol baru (${ex})`) || '').trim().toUpperCase();
    if (v) { (S.custom[S.market] = S.custom[S.market] || []).push(v); S.symbol = v; save(); }
    renderHeader(); if (v) load(true); return;
  }
  S.symbol = e.target.value; save(); load(true);
};
$('tfs').onclick = (e) => { const t = e.target.dataset.tf; if (!t) return; S.tf = t; save(); renderHeader(); load(true); };

// ---------- load & analisa ----------
async function load(reset = false) {
  const id = ++loadId;
  status('Memuat data…');
  try {
    const c = await fetchCandles(S.market, S.symbol, S.tf, 1000, S.td);
    if (id !== loadId) return;
    if (c.length < 260) throw new Error(`Data terlalu sedikit (${c.length} candle) untuk diuji.`);
    candles = c;
    if (reset) resetView = true;
    runAnalysis(reset);
    status(`Live · diperbarui ${new Date().toLocaleTimeString('id-ID')}`);
    if (S.market === 'crypto') fetchFutures(S.symbol).then((f) => { if (id === loadId) { fut = f; renderFutures(); renderSetups(); } });
    else { fut = null; renderFutures(); }
  } catch (e) {
    if (id !== loadId) return;
    status('Gagal: ' + e.message);
    $('setups').innerHTML = `<div class="warn">Data gagal dimuat: ${esc(e.message)}${S.market !== 'crypto' ? '<br>Forex & komoditas butuh Twelve Data API key gratis (⚙️ Pengaturan). Key "demo" hanya bisa EUR/USD.' : ''}</div>`;
  }
  schedulePoll();
}

function runAnalysis(reset) {
  const prevSel = sel && { m: sel.m, dir: sel.dir, entry: sel.entry };
  R = analyze(candles, { minWin: S.minWin, minSample: S.minN, fee: S.fee, mode: S.mode });
  sel = null;
  if (prevSel && !reset) sel = R.setups.find((s) => s.m === prevSel.m && s.dir === prevSel.dir && Math.abs(s.entry - prevSel.entry) < R.atr * 0.3) || null;
  if (!sel) { sel = R.qualified[0] || null; selBuf = null; }
  drawChart(); renderPrice(); renderBias(); renderSetups(); renderCalc(); renderMethods();
  notifyNewSetups(reset);
}

function renderPrice() {
  const last = candles[candles.length - 1];
  $('price').textContent = fmt(last.close);
  const t24 = last.time - 86400;
  const ref = candles.find((k) => k.time >= t24) || candles[0];
  const ch = ((last.close - ref.close) / ref.close) * 100;
  $('chg').textContent = (ch >= 0 ? '+' : '') + ch.toFixed(2) + '% 24j';
  $('chg').className = ch >= 0 ? 'up' : 'down';
  document.title = `${fmt(last.close)} ${S.symbol} · Radar Pasar`;
}

function renderBias() {
  const b = R.bias;
  $('biasFill').style.left = `calc(${(b + 100) / 2}% - 2px)`;
  const t = b >= 40 ? 'BULLISH' : b >= 15 ? 'Agak bullish' : b <= -40 ? 'BEARISH' : b <= -15 ? 'Agak bearish' : 'Netral';
  $('biasTxt').innerHTML = `<span class="${b > 0 ? 'up' : b < 0 ? 'down' : ''}">${t} ${b > 0 ? '+' : ''}${b}</span>`;
}

function crowdTags(s) {
  if (!fut || !fut.ok) return '';
  const t = [];
  if (fut.lsRatio) {
    if (s.dir === -1 && fut.lsRatio > 1.8) t.push('<span class="badge g">Kerumunan long → bahan bakar short</span>');
    if (s.dir === 1 && fut.lsRatio < 0.8) t.push('<span class="badge g">Kerumunan short → bahan bakar squeeze</span>');
    if (s.dir === 1 && fut.lsRatio > 2.5) t.push('<span class="badge r">Long terlalu ramai</span>');
    if (s.dir === -1 && fut.lsRatio < 0.6) t.push('<span class="badge r">Short terlalu ramai</span>');
  }
  if (fut.funding != null) {
    if (s.dir === 1 && fut.funding > 0.03) t.push('<span class="badge y">Funding tinggi, long bayar</span>');
    if (s.dir === -1 && fut.funding < -0.03) t.push('<span class="badge y">Funding negatif, short bayar</span>');
  }
  return t.join('');
}

function renderSetups() {
  if (!R) return;
  const showAll = $('tgAll').checked;
  const list = (showAll ? R.setups : R.qualified).slice(0, 14);
  $('setupCount').textContent = `${R.qualified.length} lolos · ${R.setups.length} terdeteksi`;
  if (!list.length) {
    $('setups').innerHTML = `<p class="muted">Belum ada setup yang lolos filter di ${tfOf(S.tf).label} (win rate ≥ ${S.minWin}%, min ${S.minN} trade di histori, profit rata-rata positif setelah fee). Coba timeframe lain, buka ⚡ Scanner, atau centang "Tampilkan semua zona".</p>`;
    return;
  }
  $('setups').innerHTML = list.map((s, k) => {
    const st = s.stats, L = levelsOf(s);
    const winTxt = st ? `<span class="win ${winCls(st.win)}">${pct(st.win)}</span>` : '<span class="muted">belum terbukti</span>';
    return `<div class="setup ${s.dir === 1 ? 'long' : 'short'} ${s === sel ? 'sel' : ''}" data-k="${R.setups.indexOf(s)}">
      <div class="row"><span><span class="dir">${s.dir === 1 ? 'LONG' : 'SHORT'}</span> · ${esc(s.method.name)}</span>${winTxt}</div>
      <div class="muted">${s.kind === 'zona' ? 'Pasang limit di zona' : 'Sinyal baru terbentuk'} · Entry <b>${fmt(s.entry)}</b> · SL ${fmt(L.sl)} · TP ${fmt(L.tp)}</div>
      <div class="muted">${farTxt(s, L)}</div>
      <div>${st ? `<span class="badge">${st.wins}/${st.n} kena TP</span><span class="badge v">RR 1:${s.rr}</span><span class="badge ${st.exp >= 0.3 ? 'g' : 'y'}">+${st.exp.toFixed(2)}R/trade</span>` : ''}
      ${s.conf > 1 ? `<span class="badge g">Konfluensi ×${s.conf}: ${s.confMethods.map((m) => METHODS[m].short).join(' + ')}</span>` : ''}
      <span class="badge ${s.pdGood ? 'g' : 'y'}">${s.pd}</span>${crowdTags(s)}</div>
    </div>`;
  }).join('');
}
$('setups').onclick = (e) => {
  const el = e.target.closest('.setup'); if (!el) return;
  sel = R.setups[+el.dataset.k]; selBuf = null;
  renderSetups(); renderCalc(); drawSelectedLines();
};

function farStats(s, buf) {
  const g = (s.method && s.method.farGrid) || [];
  return FAR_RRS.map((rr) => g.find((x) => x.rr === rr && x.buf === buf) || { rr, n: 0, win: 0, wins: 0, exp: 0 });
}
const farTxt = (s, L) => farStats(s, L.buf).map((f, k) => `RR 1:${f.rr} ${fmt(L.far[k].price)} <b class="${winCls(f.win)}">${f.n ? pct(f.win) : '-'}</b>`).join(' · ');

function renderCalc() {
  if (!sel) { $('calc').innerHTML = '<p class="muted">Pilih setup di atas.</p>'; return; }
  const s = sel, L = levelsOf(s), M = s.method;
  const isCrypto = S.market === 'crypto';
  const f = futuresCalc({ entry: s.entry, sl: L.sl, dir: s.dir, balance: S.bal, riskPct: S.risk, lev: S.lev });
  const row = M.grid.filter((g) => g.rr === s.rr);
  const st = row.find((g) => g.buf === L.buf);
  const tightest = s.tightStats;
  const unit = isCrypto ? baseOf(S.symbol) : 'unit';
  $('calc').innerHTML = `
    <div class="inputs">
      <label class="muted">Saldo<input id="cBal" type="number" step="any" value="${S.bal}"></label>
      <label class="muted">Risiko %<input id="cRisk" type="number" step="any" value="${S.risk}"></label>
      <label class="muted">Leverage<input id="cLev" type="number" min="1" max="125" value="${S.lev}"></label>
    </div>
    <table>
      <tr><td>Arah</td><td class="r ${s.dir === 1 ? 'up' : 'down'}"><b>${s.dir === 1 ? 'LONG' : 'SHORT'}</b> · ${esc(M.name)}</td></tr>
      <tr><td>Entry ${s.kind === 'zona' ? '(limit)' : '(market)'}</td><td class="r"><b>${fmt(s.entry)}</b></td></tr>
      <tr><td>Stop-loss</td><td class="r down">${fmt(L.sl)} <small>(${f.slPct.toFixed(2)}% · buffer ${L.buf} ATR)</small></td></tr>
      <tr><td>TP1 (1R, geser SL ke entry)</td><td class="r up">${fmt(L.tp1)}</td></tr>
      <tr><td>TP2 (${s.rr}R)</td><td class="r up">${fmt(L.tp)}</td></tr>
      ${farStats(s, L.buf).map((f, k) => `<tr><td>TP${k + 1} RR 1:${f.rr} <small>(SL = 1/4 dari ${k + 1})</small></td><td class="r up">${fmt(L.far[k].price)} <small>${f.n ? `${pct(f.win)} · ${f.wins}/${f.n} · ${f.exp >= 0 ? '+' : ''}${f.exp.toFixed(2)}R` : 'belum ada data'}</small></td></tr>`).join('')}
      <tr><td>Win rate histori</td><td class="r">${st && st.n ? `<b class="${winCls(st.win)}">${pct(st.win)}</b> dari ${st.n} trade` : '-'}</td></tr>
      <tr><td>Profit rata-rata</td><td class="r">${st && st.n ? (st.exp >= 0 ? '+' : '') + st.exp.toFixed(2) + 'R / trade' : '-'}</td></tr>
      <tr><td>Ukuran posisi</td><td class="r">${f.qty.toPrecision(4)} ${esc(unit)} · ${usd(f.notional)}</td></tr>
      ${isCrypto ? `<tr><td>Margin (${S.lev}x)</td><td class="r">${usd(f.margin)}</td></tr>
      <tr><td>Harga likuidasi</td><td class="r gold">${fmt(f.liq)}</td></tr>
      <tr><td>Leverage maks aman</td><td class="r">${f.maxLev}x</td></tr>` : ''}
      <tr><td>Rugi jika SL</td><td class="r down">-${usd(f.riskAmt)}</td></tr>
      <tr><td>Untung jika TP2</td><td class="r up">+${usd(f.riskAmt * s.rr)}</td></tr>
    </table>
    ${isCrypto && f.liqFirst ? `<div class="warn">Di ${S.lev}x kamu terlikuidasi sebelum SL tersentuh. Turunkan ke ${f.maxLev}x atau kurang.</div>` : ''}
    ${isCrypto && !f.liqFirst && S.lev > f.maxLev ? `<div class="warn">Likuidasi terlalu dekat dengan SL. Leverage aman maks ${f.maxLev}x.</div>` : ''}
    ${f.marginTooBig ? '<div class="warn">Margin lebih besar dari saldo. Naikkan leverage atau kecilkan risiko.</div>' : ''}
    ${tightest && tightest.buf < L.buf ? `<div class="ok">SL tertipis yang masih profit: buffer ${tightest.buf} ATR (${pct(tightest.win)} win, +${tightest.exp.toFixed(2)}R). Klik barisnya di bawah.</div>` : ''}
    <div class="muted" style="margin-top:8px">Tebal SL vs hasil (RR 1:${s.rr}, histori ${esc(S.symbol)} ${tfOf(S.tf).label}, sudah potong fee):</div>
    <table class="sltable">
      <tr><th>Buffer</th><th class="r">SL rata²</th><th class="r">Win</th><th class="r">Trade</th><th class="r">R/trade</th></tr>
      ${row.map((g) => `<tr class="${g.buf === L.buf ? 'pick' : ''}" data-buf="${g.buf}" style="cursor:pointer"><td>${g.buf} ATR</td><td class="r">${g.slPct.toFixed(2)}%</td><td class="r ${winCls(g.win)}">${g.n ? pct(g.win) : '-'}</td><td class="r">${g.n}</td><td class="r ${g.exp > 0 ? 'up' : 'down'}">${g.n ? g.exp.toFixed(2) : '-'}</td></tr>`).join('')}
    </table>`;
  const bind = (id, key) => { $(id).onchange = (e) => { S[key] = Math.max(+e.target.value || 0, key === 'lev' ? 1 : 0); if (key === 'lev') S.lev = Math.min(125, S.lev); save(); renderCalc(); drawSelectedLines(); }; };
  bind('cBal', 'bal'); bind('cRisk', 'risk'); bind('cLev', 'lev');
  $('calc').querySelectorAll('tr[data-buf]').forEach((tr) => (tr.onclick = () => { selBuf = +tr.dataset.buf; renderCalc(); renderSetups(); drawSelectedLines(); }));
}

function renderMethods() {
  const arr = Object.values(R.methods).sort((a, b) => (b.best ? b.best.exp : -9) - (a.best ? a.best.exp : -9));
  $('methods').innerHTML = `<table><tr><th>Metode</th><th class="r">Sinyal</th><th class="r">Win</th><th class="r">RR</th><th class="r">SL</th><th class="r">R/trade</th></tr>
  ${arr.map((m) => m.best
    ? `<tr><td>${esc(m.name)}<br><small>${m.group}</small></td><td class="r">${m.best.n}</td><td class="r ${winCls(m.best.win)}"><b>${pct(m.best.win)}</b></td><td class="r">1:${m.best.rr}</td><td class="r">${m.best.buf}</td><td class="r up">+${m.best.exp.toFixed(2)}</td></tr>`
    : `<tr class="muted"><td>${esc(m.name)}<br><small>${m.group}</small></td><td class="r">${m.count}</td><td class="r" colspan="4">tidak profit / sampel kurang</td></tr>`).join('')}
  </table><p class="muted">Diuji di ${candles.length} candle terakhir. Win = kena TP sebelum SL, maks ${60} candle. Fee ${S.fee}% per sisi sudah dipotong.</p>`;
}

function renderFutures() {
  if (S.market !== 'crypto') { $('futures').innerHTML = '<p class="muted">Funding, open interest & rasio long/short hanya ada untuk crypto perpetual.</p>'; return; }
  if (!fut) { $('futures').innerHTML = '<p class="muted">Memuat…</p>'; return; }
  if (!fut.ok) { $('futures').innerHTML = '<p class="muted">Pasangan ini tidak ada di OKX perpetual.</p>'; return; }
  const notes = [];
  if (fut.funding != null) notes.push(fut.funding > 0.03 ? 'Funding tinggi: long membayar mahal, rawan long squeeze.' : fut.funding < -0.01 ? 'Funding negatif: short membayar, rawan short squeeze.' : 'Funding normal.');
  if (fut.lsRatio) notes.push(fut.lsRatio > 2 ? 'Mayoritas akun posisi long: kerumunan sering salah di ekstrem.' : fut.lsRatio < 0.7 ? 'Mayoritas akun short: bahan bakar untuk squeeze naik.' : 'Posisi long/short cukup seimbang.');
  if (fut.oiChange != null) notes.push(fut.oiChange > 5 ? 'Open interest naik: uang baru masuk mengikuti gerakan.' : fut.oiChange < -5 ? 'Open interest turun: posisi ditutup, gerakan melemah.' : 'Open interest stabil.');
  const next = fut.nextFunding ? Math.max(0, fut.nextFunding - Date.now()) : null;
  $('futures').innerHTML = `<table>
    <tr><td>Funding rate</td><td class="r ${fut.funding > 0 ? 'up' : 'down'}">${fut.funding != null ? fut.funding.toFixed(4) + '%' : '-'} ${next != null ? `<small>· ${Math.floor(next / 36e5)}j ${Math.floor((next % 36e5) / 6e4)}m lagi</small>` : ''}</td></tr>
    <tr><td>Open interest</td><td class="r">${fut.oiUsd ? '$' + big(fut.oiUsd) : '-'}</td></tr>
    <tr><td>Perubahan OI 24j</td><td class="r ${fut.oiChange > 0 ? 'up' : 'down'}">${fut.oiChange != null ? (fut.oiChange > 0 ? '+' : '') + fut.oiChange.toFixed(2) + '%' : '-'}</td></tr>
    <tr><td>Rasio akun long/short</td><td class="r">${fut.lsRatio ? fut.lsRatio.toFixed(2) : '-'}</td></tr>
  </table><p class="muted">${notes.join(' ')}</p>`;
}

// ---------- live ----------
function schedulePoll() {
  clearInterval(pollTimer);
  if (!$('tgLive').checked) return;
  const ms = S.market === 'crypto' ? 5000 : 120000;
  pollTimer = setInterval(poll, ms);
}
async function poll() {
  if (!candles.length || document.hidden) return;
  try {
    if (S.market !== 'crypto') return load(false);
    const id = loadId;
    const c = await fetchCandles('crypto', S.symbol, S.tf, 3);
    if (id !== loadId || !c.length) return;
    const lastT = candles[candles.length - 1].time;
    if (c[c.length - 1].time > lastT) return load(false); // candle baru: analisa ulang penuh
    const x = c[c.length - 1];
    candles[candles.length - 1] = x;
    cs.update(x);
    volS.update({ time: x.time, value: x.volume, color: x.close >= x.open ? '#00e5a02a' : '#ff3d712a' });
    renderPrice(); checkAlerts(x.close);
    status(`Live · ${new Date().toLocaleTimeString('id-ID')}`);
  } catch (e) { status('Koneksi terputus, mencoba lagi…'); }
}
$('tgLive').onchange = schedulePoll;
$('tgAll').onchange = () => { renderSetups(); };
$('tgInd').onchange = () => R && drawChart();

// ---------- alert ----------
let audio;
function beep() {
  try {
    audio = audio || new AudioContext();
    const o = audio.createOscillator(), g = audio.createGain();
    o.connect(g); g.connect(audio.destination); o.frequency.value = 880; g.gain.value = 0.08;
    o.start(); o.stop(audio.currentTime + 0.25);
  } catch (e) { /* tanpa suara */ }
}
function notify(title, body) {
  beep();
  if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body });
  status(`🔔 ${title}: ${body}`);
}
function askPermission() { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); }
function renderAlerts() {
  const mine = S.alerts.filter((a) => a.sym === S.symbol);
  $('alerts').innerHTML = mine.length ? mine.map((a) => `<span class="badge ${a.above ? 'g' : 'r'}" data-id="${a.id}" title="Klik untuk hapus">${a.above ? '≥' : '≤'} ${fmt(a.price)} ✕</span>`).join('') : '<span class="muted">Belum ada alert harga.</span>';
}
$('btnAlert').onclick = () => {
  const p = +$('alertPrice').value; if (!p || !candles.length) return;
  askPermission();
  S.alerts.push({ id: Date.now(), sym: S.symbol, price: p, above: p > candles[candles.length - 1].close });
  save(); $('alertPrice').value = ''; renderAlerts();
};
$('alerts').onclick = (e) => { const id = +e.target.dataset.id; if (!id) return; S.alerts = S.alerts.filter((a) => a.id !== id); save(); renderAlerts(); };
function checkAlerts(price) {
  const hit = S.alerts.filter((a) => a.sym === S.symbol && (a.above ? price >= a.price : price <= a.price));
  if (!hit.length) return;
  hit.forEach((a) => notify(`${S.symbol} ${a.above ? 'naik ke' : 'turun ke'} ${fmt(a.price)}`, `Harga sekarang ${fmt(price)}`));
  S.alerts = S.alerts.filter((a) => !hit.includes(a)); save(); renderAlerts();
}
function notifyNewSetups(reset) {
  const keys = R.qualified.map((s) => `${S.symbol}|${S.tf}|${s.m}|${s.dir}|${Math.round(s.entry / (R.atr * 0.5))}`);
  if (!reset && !firstLoad && $('autoAlert').checked) {
    R.qualified.forEach((s, k) => {
      if (!seen.has(keys[k])) notify(`Setup baru ${S.symbol} ${tfOf(S.tf).label}`, `${s.dir === 1 ? 'LONG' : 'SHORT'} ${s.method.name} · win ${pct(s.stats.win)} · entry ${fmt(s.entry)}`);
    });
  }
  keys.forEach((k) => seen.add(k));
  firstLoad = false;
}
$('autoAlert').onchange = () => $('autoAlert').checked && askPermission();

// ---------- AI ----------
$('aiModel').textContent = S.model;
function aiPrompt() {
  const I = R.ind, i = R.last;
  const top = R.setups.slice(0, 8).map((s) => {
    const L = levelsOf(s);
    return `- ${s.dir === 1 ? 'LONG' : 'SHORT'} ${s.method.name} (${s.kind}) entry ${fmt(s.entry)}, SL ${fmt(L.sl)}, TP1 ${fmt(L.tp1)}, TP2 ${fmt(L.tp)} (RR 1:${s.rr})` +
      (s.stats ? `, histori: ${s.stats.wins}/${s.stats.n} kena TP (${pct(s.stats.win)}), rata-rata ${s.stats.exp.toFixed(2)}R` : ', belum terbukti di histori') +
      `, konfluensi ${s.conf} metode, ${s.pd}, ${s.qualified ? 'LOLOS filter' : 'tidak lolos filter'}`;
  }).join('\n');
  const meth = Object.values(R.methods).filter((m) => m.best).sort((a, b) => b.best.exp - a.best.exp).slice(0, 6).map((m) => `${m.name}: win ${pct(m.best.win)}, RR 1:${m.best.rr}, ${m.best.exp.toFixed(2)}R/trade, n=${m.best.n}`).join('; ');
  const f = fut && fut.ok ? `Funding ${fut.funding?.toFixed(4)}%, OI 24j ${fut.oiChange?.toFixed(2)}%, rasio akun long/short ${fut.lsRatio}` : 'tidak ada';
  const recent = candles.slice(-30).map((k) => `${fmt(k.open)}/${fmt(k.high)}/${fmt(k.low)}/${fmt(k.close)}`).join(' ');
  return `Kamu analis trading futures profesional. Jawab dalam Bahasa Indonesia, ringkas dan tegas, pakai judul pendek.
Pasar: ${S.symbol} (${MARKETS[S.market].label}), timeframe ${tfOf(S.tf).label}. Harga ${fmt(R.price)}.
EMA20 ${fmt(I.e20[i])}, EMA50 ${fmt(I.e50[i])}, EMA200 ${fmt(I.e200[i])}, RSI ${I.rsi[i]?.toFixed(1)}, ATR ${fmt(I.atr[i])}, MACD hist ${I.macd.hist[i]?.toFixed(6)}, BB ${fmt(I.bb.lo[i])}-${fmt(I.bb.up[i])}.
Bias gabungan aplikasi: ${R.bias} (-100..100).
Data futures: ${f}.
Metode yang terbukti di histori koin ini: ${meth || 'belum ada'}.
Setup yang terdeteksi sekarang:
${top || '- tidak ada'}
30 candle terakhir (O/H/L/C): ${recent}

Tugas:
1. Kondisi pasar & struktur (tren, level kunci).
2. Pilih SATU setup terbaik dari daftar (utamakan yang lolos filter, win rate & R/trade tertinggi, konfluensi). Tulis arah, entry, SL (setipis mungkin tapi masuk akal), TP1, TP2, dan leverage yang cocok agar likuidasi jauh di luar SL.
3. Skenario alternatif jika setup gagal (level invalidasi).
4. Hal yang perlu ditunggu sebelum entry (konfirmasi).
Pakai angka win rate dari histori di atas apa adanya, jangan mengarang persentase.`;
}
$('btnAi').onclick = async () => {
  if (!R) return;
  if (!S.gem) { $('ai').innerHTML = '<div class="warn">Isi Gemini API key di ⚙️ Pengaturan dulu.</div>'; return; }
  $('ai').innerHTML = '<p class="muted">AI sedang membaca chart…</p>';
  $('btnAi').disabled = true;
  try {
    const t = await askGemini(S.gem, S.model, aiPrompt());
    $('ai').innerHTML = esc(t).replace(/^#{1,4}\s*(.+)$/gm, '<h4>$1</h4>').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  } catch (e) {
    $('ai').innerHTML = `<div class="warn">AI gagal: ${esc(e.message)}</div>`;
  }
  $('btnAi').disabled = false;
};

// ---------- scanner ----------
async function runScan() {
  const syms = symbolsOf(S.market), tf = S.tf;
  const rows = [];
  const out = $('scanOut');
  const paint = () => {
    rows.sort((a, b) => (b.best ? b.best.score : -99) - (a.best ? a.best.score : -99));
    out.innerHTML = `<table><tr><th>Simbol</th><th class="r">Harga</th><th class="r">Bias</th><th>Setup terbaik</th><th class="r">Win</th><th class="r">RR</th><th class="r">R/trade</th><th class="r">Lolos</th></tr>
    ${rows.map((r) => r.err ? `<tr><td>${esc(r.sym)}</td><td colspan="7" class="muted">${esc(r.err)}</td></tr>` : `<tr class="click" data-s="${esc(r.sym)}"><td><b>${esc(r.sym)}</b></td><td class="r">${fmt(r.price)}</td><td class="r ${r.bias > 0 ? 'up' : r.bias < 0 ? 'down' : ''}">${r.bias}</td>
      <td>${r.best ? `<span class="${r.best.dir === 1 ? 'up' : 'down'}">${r.best.dir === 1 ? 'LONG' : 'SHORT'}</span> ${esc(r.best.method.name)}${r.best.conf > 1 ? ' ×' + r.best.conf : ''}` : '<span class="muted">-</span>'}</td>
      <td class="r ${r.best ? winCls(r.best.stats.win) : ''}">${r.best ? pct(r.best.stats.win) : '-'}</td><td class="r">${r.best ? '1:' + r.best.rr : '-'}</td><td class="r">${r.best ? r.best.stats.exp.toFixed(2) : '-'}</td><td class="r">${r.q}</td></tr>`).join('')}</table>`;
  };
  $('scanInfo').textContent = `${MARKETS[S.market].label} · ${tfOf(tf).label}`;
  out.innerHTML = '<p class="muted">Memindai…</p>';
  for (let k = 0; k < syms.length; k++) {
    const sym = syms[k];
    $('scanInfo').textContent = `${MARKETS[S.market].label} · ${tfOf(tf).label} · ${k + 1}/${syms.length}`;
    try {
      const c = await fetchCandles(S.market, sym, tf, S.market === 'crypto' ? 1000 : 800, S.td);
      const r = analyze(c, { minWin: S.minWin, minSample: S.minN, fee: S.fee, mode: S.mode });
      rows.push({ sym, price: r.price, bias: r.bias, best: r.qualified[0] || null, q: r.qualified.length });
    } catch (e) { rows.push({ sym, err: e.message }); }
    paint();
    if (S.market !== 'crypto' && k < syms.length - 1) await new Promise((res) => setTimeout(res, 8000)); // batas gratis Twelve Data: 8 permintaan/menit
  }
  $('scanInfo').textContent = `${MARKETS[S.market].label} · ${tfOf(tf).label} · selesai ${new Date().toLocaleTimeString('id-ID')}`;
}
$('btnScan').onclick = () => { $('dlgScan').showModal(); runScan(); };
$('scanRun').onclick = runScan;
$('scanClose').onclick = () => $('dlgScan').close();
$('scanOut').onclick = (e) => {
  const tr = e.target.closest('tr[data-s]'); if (!tr) return;
  S.symbol = tr.dataset.s; save(); renderHeader(); $('dlgScan').close(); load(true);
};

// ---------- multi-timeframe ----------
$('btnMtf').onclick = async () => {
  $('dlgMtf').showModal();
  $('mtfSym').textContent = S.symbol;
  const out = $('mtfOut');
  out.innerHTML = '<p class="muted">Memuat 15m, 1H, 4H, 1D…</p>';
  const tfs = ['15m', '1h', '4h', '1d'];
  const rows = await Promise.all(tfs.map(async (tf) => {
    try {
      const c = await fetchCandles(S.market, S.symbol, tf, 1000, S.td);
      const t = trendOf(c), r = analyze(c, { minWin: S.minWin, minSample: S.minN, fee: S.fee, mode: S.mode });
      return { tf, t, r };
    } catch (e) { return { tf, err: e.message }; }
  }));
  const ok = rows.filter((x) => !x.err);
  const sum = ok.reduce((a, x) => a + x.t.t, 0);
  out.innerHTML = `<table><tr><th>TF</th><th>Tren</th><th class="r">RSI</th><th class="r">Bias</th><th>Setup terbaik</th><th class="r">Win</th></tr>
  ${rows.map((x) => x.err ? `<tr><td>${tfOf(x.tf).label}</td><td colspan="5" class="muted">${esc(x.err)}</td></tr>` : `<tr class="click" data-tf="${x.tf}"><td><b>${tfOf(x.tf).label}</b></td><td class="${x.t.t > 0 ? 'up' : x.t.t < 0 ? 'down' : ''}">${x.t.trend}</td><td class="r">${x.t.rsi?.toFixed(1)}</td><td class="r">${x.r.bias}</td>
    <td>${x.r.qualified[0] ? `<span class="${x.r.qualified[0].dir === 1 ? 'up' : 'down'}">${x.r.qualified[0].dir === 1 ? 'LONG' : 'SHORT'}</span> ${esc(x.r.qualified[0].method.name)}` : '<span class="muted">-</span>'}</td>
    <td class="r">${x.r.qualified[0] ? pct(x.r.qualified[0].stats.win) : '-'}</td></tr>`).join('')}</table>
  <p>${sum >= 4 ? '<b class="up">Semua timeframe searah naik: utamakan LONG.</b>' : sum <= -4 ? '<b class="down">Semua timeframe searah turun: utamakan SHORT.</b>' : '<span class="muted">Timeframe belum searah: pilih setup yang searah dengan timeframe besar (4H/1D).</span>'}</p>`;
};
$('mtfOut').onclick = (e) => { const tr = e.target.closest('tr[data-tf]'); if (!tr) return; S.tf = tr.dataset.tf; save(); renderHeader(); $('dlgMtf').close(); load(true); };
$('mtfClose').onclick = () => $('dlgMtf').close();

// ---------- pengaturan ----------
const setFields = { sTd: 'td', sGem: 'gem', sModel: 'model', sBal: 'bal', sRisk: 'risk', sLev: 'lev', sFee: 'fee', sMinWin: 'minWin', sMinN: 'minN', sMode: 'mode' };
$('btnSet').onclick = () => { for (const [id, k] of Object.entries(setFields)) $(id).value = S[k]; $('dlgSet').showModal(); };
$('saveSet').onclick = () => {
  for (const [id, k] of Object.entries(setFields)) {
    const v = $(id).value;
    S[k] = ['td', 'gem', 'model', 'mode'].includes(k) ? v.trim() : +v;
  }
  S.lev = Math.min(125, Math.max(1, S.lev || 1));
  S.model = S.model || 'gemini-flash-latest';
  save(); $('aiModel').textContent = S.model;
  if (candles.length) { runAnalysis(false); } else load(true);
};

// ---------- mulai ----------
renderHeader(); renderAlerts(); renderFutures();
load(true);
