// ⚡ Entry BUY / SELL untuk scalping & intraday.
// Sinyal di timeframe kecil, hanya yang searah tren timeframe besar; win rate, SL & TP
// diuji ulang di histori yang difilter dengan cara yang sama (tanpa melihat masa depan).
import { fetchCandles, tfOf } from './data.js';
import { analyze, METHODS, SL_BUFS } from './engine.js';
import { ema } from './indicators.js';

export const MODES = {
  scalp: { label: 'Scalping', entry: ['1m', '5m'], htf: '15m', maxBars: 30, rrs: [1, 1.5, 2], refresh: 60 },
  intraday: { label: 'Intraday', entry: ['15m', '1h'], htf: '4h', maxBars: 48, rrs: [1, 1.5, 2, 3], refresh: 300 },
};
const EXTRA = {
  orb: { name: 'Opening Range Breakout', short: 'ORB' },
  vwapd: { name: 'VWAP Harian Pullback', short: 'VWAP-D' },
  ema921: { name: 'EMA 9/21 Momentum', short: 'EMA9' },
};
const nameOf = (m) => (METHODS[m] || EXTRA[m] || { name: m }).name;

// ---------- sinyal khusus scalping ----------
function scalpSignals(c, ind, tfMs) {
  const S = [], A = ind.atr, close = ind.close;
  const e9 = ema(close, 9), e21 = ema(close, 21);
  const push = (m, dir, i, lo, hi) => { if (lo < hi) S.push({ m, dir, i, lo, hi, entry: c[i].close }); };
  const dv = new Array(c.length).fill(null); // VWAP harian, reset 00:00 UTC
  let pv = 0, v = 0, day = -1;
  for (let i = 0; i < c.length; i++) {
    const d = Math.floor(c[i].time / 86400);
    if (d !== day) { day = d; pv = 0; v = 0; }
    const tp = (c[i].high + c[i].low + c[i].close) / 3, vol = c[i].volume || 1;
    pv += tp * vol; v += vol; dv[i] = pv / v;
  }
  const step = tfMs / 1000, orbBars = Math.max(1, Math.round(1800 / step));
  const sessions = [0, 7 * 3600, 13.5 * 3600]; // Asia, London, New York (UTC)
  let rng = null;
  for (let i = 50; i < c.length; i++) {
    const a = A[i]; if (!a) continue;
    const x = c[i], cl = x.close, o = x.open, sod = x.time % 86400;
    // Opening range 30 menit pertama tiap sesi, breakout dalam 4 jam
    if (step <= 900) {
      if (sessions.includes(sod)) rng = { end: i + orbBars - 1, hi: -Infinity, lo: Infinity, used: false, until: x.time + 4 * 3600 };
      if (rng) {
        if (i <= rng.end) { rng.hi = Math.max(rng.hi, x.high); rng.lo = Math.min(rng.lo, x.low); }
        else if (!rng.used && x.time < rng.until && rng.hi - rng.lo < 3 * a) {
          const mid = (rng.hi + rng.lo) / 2;
          if (cl > rng.hi) { rng.used = true; push('orb', 1, i, mid, rng.hi); }
          else if (cl < rng.lo) { rng.used = true; push('orb', -1, i, rng.lo, mid); }
        }
      }
    }
    // Pullback ke VWAP harian searah arah hari itu
    if (sod >= 3600 && e9[i] && e21[i]) {
      let up = 0; for (let k = i - 10; k < i; k++) if (c[k].close > dv[k]) up++;
      if (up >= 8 && e9[i] > e21[i] && x.low <= dv[i] && cl > dv[i] && cl > o) push('vwapd', 1, i, x.low, dv[i]);
      if (up <= 2 && e9[i] < e21[i] && x.high >= dv[i] && cl < dv[i] && cl < o) push('vwapd', -1, i, dv[i], x.high);
    }
    // EMA 9/21: tren tersusun, sentuh EMA21, tutup lagi melewati EMA9
    const e50 = ind.e50[i];
    if (e50 && e9[i] && e21[i] && e21[i - 3]) {
      if (e9[i] > e21[i] && e21[i] > e50 && e21[i] > e21[i - 3] && x.low <= e21[i] && cl > e9[i] && cl > o) push('ema921', 1, i, x.low, e21[i]);
      if (e9[i] < e21[i] && e21[i] < e50 && e21[i] < e21[i - 3] && x.high >= e21[i] && cl < e9[i] && cl < o) push('ema921', -1, i, e21[i], x.high);
    }
  }
  return S;
}

// ---------- backtest (dipakai juga oleh panel news) ----------
export function levels(s, a, buf, rr) {
  const sl = s.dir === 1 ? s.lo - buf * a : s.hi + buf * a;
  const risk = (s.entry - sl) * s.dir;
  if (!(risk > 0) || risk < 0.05 * a) return null;
  return { sl, tp: s.entry + s.dir * rr * risk, tp1: s.entry + s.dir * risk, risk };
}
function simulate(c, s, a, buf, rr, fee, maxBars) {
  const L = levels(s, a, buf, rr); if (!L) return null;
  const { sl, tp, risk } = L, last = c.length - 1, feeR = (2 * fee * s.entry) / risk;
  if (s.zone) { const x = c[s.i]; if ((s.dir === 1 && x.low <= sl) || (s.dir === -1 && x.high >= sl)) return { r: -1 - feeR, w: 0 }; }
  for (let k = s.i + 1; k <= Math.min(last, s.i + maxBars); k++) {
    const x = c[k];
    if (s.dir === 1) { if (x.low <= sl) return { r: -1 - feeR, w: 0 }; if (x.high >= tp) return { r: rr - feeR, w: 1 }; }
    else { if (x.high >= sl) return { r: -1 - feeR, w: 0 }; if (x.low <= tp) return { r: rr - feeR, w: 1 }; }
  }
  if (s.i + maxBars > last) return null;
  return { r: ((c[s.i + maxBars].close - s.entry) * s.dir) / risk - feeR, w: 0 };
}
function stats(c, A, sigs, buf, rr, fee, maxBars) {
  let n = 0, w = 0, sum = 0;
  for (const s of sigs) {
    const a = A[s.i]; if (!a) continue;
    const r = simulate(c, s, a, buf, rr, fee, maxBars); if (!r) continue;
    n++; w += r.w; sum += r.r;
  }
  return { buf, rr, n, wins: w, win: n ? w / n : 0, exp: n ? sum / n : 0 };
}
// setelan SL & RR dengan win rate tertinggi yang tetap profit setelah fee
export function bestOf(c, A, sigs, rrs, fee, maxBars, minN) {
  let b = null;
  for (const buf of SL_BUFS) for (const rr of rrs) {
    const g = stats(c, A, sigs, buf, rr, fee, maxBars);
    if (g.n < minN || g.exp <= 0) continue;
    if (!b || g.win > b.win + 1e-9 || (Math.abs(g.win - b.win) < 1e-9 && g.exp > b.exp)) b = g;
  }
  return b;
}

// ---------- filter tren timeframe besar ----------
function htfDirs(h) {
  const close = h.map((x) => x.close), e20 = ema(close, 20), e50 = ema(close, 50);
  return h.map((x, i) => (!e50[i] || !e20[i] ? 0 : x.close > e50[i] && e20[i] > e50[i] ? 1 : x.close < e50[i] && e20[i] < e50[i] ? -1 : 0));
}
function makeAllow(c, h, dirs, ltfMs, htfMs) {
  const closeT = h.map((x) => x.time * 1000 + htfMs); // hanya candle besar yang sudah close
  return (s) => {
    const t = c[s.i].time * 1000 + ltfMs;
    let lo = 0, hi = closeT.length - 1, ans = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (closeT[m] <= t) { ans = m; lo = m + 1; } else hi = m - 1; }
    return ans >= 0 && dirs[ans] === s.dir;
  };
}

export async function quickEntries(market, sym, modeKey, o = {}) {
  const M = MODES[modeKey], fee = (o.fee ?? 0.05) / 100, minWin = o.minWin ?? 50, minN = o.minN ?? 8;
  const h = await fetchCandles(market, sym, M.htf, 1000, o.td);
  const dirs = htfDirs(h);
  const items = [], watch = [], errors = [];
  for (const tf of M.entry) {
    try {
      const c = await fetchCandles(market, sym, tf, 3000, o.td);
      if (c.length < 300) throw new Error(`data terlalu sedikit (${c.length} candle)`);
      const R = analyze(c, { minWin, minSample: minN, fee: o.fee ?? 0.05 });
      const A = R.ind.atr, last = R.last, ms = tfOf(tf).ms;
      const allow = makeAllow(c, h, dirs, ms, tfOf(M.htf).ms);
      const sigs = R.all.concat(scalpSignals(c, R.ind, ms)).filter(allow);
      const best = {};
      for (const m of new Set(sigs.map((s) => s.m))) {
        const b = bestOf(c, A, sigs.filter((s) => s.m === m), M.rrs, fee, M.maxBars, minN);
        if (b) best[m] = b;
      }
      const top = Object.entries(best).sort((x, y) => y[1].win - x[1].win)[0];
      if (top) watch.push({ tf, m: top[0], st: top[1] });
      const cands = [
        ...R.setups.filter((s) => s.kind === 'zona').map((s) => ({ m: s.m, dir: s.dir, lo: s.lo, hi: s.hi, entry: s.entry, i: last, zone: true, kind: 'zona' })),
        ...sigs.filter((s) => !s.zone && s.i >= last - 2).map((s) => ({ ...s, kind: 'sinyal' })),
      ];
      for (const s of cands) {
        const b = best[s.m];
        if (!b || b.win * 100 < minWin || !allow(s)) continue;
        const L = levels(s, A[s.i] || R.atr, b.buf, b.rr); if (!L) continue;
        if (items.some((u) => u.tf === tf && u.m === s.m && u.dir === s.dir && Math.abs(u.entry - s.entry) < 0.3 * R.atr)) continue;
        const far = [4, 8, 12].map((rr) => ({ rr, price: s.entry + s.dir * rr * L.risk, st: stats(c, A, sigs.filter((q) => q.m === s.m), b.buf, rr, fee, M.maxBars * 4) }));
        items.push({ ...s, ...L, tf, st: b, rr: b.rr, far });
      }
    } catch (e) { errors.push(`${tfOf(tf).label}: ${e.message}`); }
  }
  items.sort((a, b) => b.st.win - a.st.win || b.st.exp - a.st.exp);
  return { key: modeKey, mode: M, htfDir: dirs[dirs.length - 1], items, watch, errors };
}

// ---------- tampilan ----------
if (typeof document !== 'undefined' && document.getElementById('quick')) {
  const $ = (id) => document.getElementById(id);
  const cfg = () => ({ market: 'crypto', symbol: 'BTCUSDT', td: '', fee: 0.05, minWin: 50, minN: 8, qm: 'scalp', ...JSON.parse(localStorage.getItem('radarPasar.v1') || '{}') });
  const dec = (p) => { const a = Math.abs(p); return a >= 1000 ? 2 : a >= 10 ? 3 : a >= 1 ? 4 : a >= 0.01 ? 5 : 8; };
  const fmt = (p) => (p == null || !isFinite(p) ? '-' : p.toLocaleString('en-US', { minimumFractionDigits: dec(p), maximumFractionDigits: dec(p) }));
  const pct = (x) => Math.round(x * 100) + '%';
  const winCls = (w) => (w >= 0.65 ? 'g' : w >= 0.5 ? 'y' : 'r');
  const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  let QM = MODES[cfg().qm] ? cfg().qm : 'scalp', QR = null, seen = new Set(), timer = null, runId = 0;

  const beep = () => { try { const a = new AudioContext(), o = a.createOscillator(), g = a.createGain(); o.frequency.value = 880; g.gain.value = 0.08; o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + 0.25); } catch (e) { /* tanpa suara */ } };
  const notify = (t, b) => { if ('Notification' in window && Notification.permission === 'granted') new Notification(t, { body: b }); };

  function render() {
    $('qModes').innerHTML = Object.entries(MODES).map(([k, m]) => `<button data-q="${k}" class="${k === QM ? 'on' : ''}">${m.label}</button>`).join('');
    if (!QR) { $('quick').innerHTML = '<p class="muted">Menghitung… (mengambil 3 timeframe)</p>'; return; }
    const C = cfg(), M = QR.mode, d = QR.htfDir, H = tfOf(M.htf).label;
    const trend = d === 1 ? '<b class="up">NAIK</b>: hanya cari BUY' : d === -1 ? '<b class="down">TURUN</b>: hanya cari SELL' : '<b>DATAR</b>: tunggu, belum ada arah';
    let h = '';
    const g = window.__radarNewsGuard && window.__radarNewsGuard();
    if (g) h += `<div class="warn">📰 ${esc(g.text)}</div>`;
    h += `<p class="muted">Tren ${H}: ${trend}. Entry di ${M.entry.map((t) => tfOf(t).label).join(' & ')}; win rate dari histori yang difilter searah tren ${H}.</p>`;
    h += QR.items.length ? QR.items.slice(0, 8).map((s) => {
      const buy = s.dir === 1, slp = (Math.abs(s.entry - s.sl) / s.entry) * 100;
      return `<div class="setup ${buy ? 'long' : 'short'}" data-tf="${s.tf}">
        <div class="row"><span><span class="dir">${buy ? 'BUY' : 'SELL'}</span> · ${tfOf(s.tf).label} · ${esc(nameOf(s.m))}</span><span class="win ${winCls(s.st.win)}">${pct(s.st.win)}</span></div>
        <div class="muted">${s.kind === 'zona' ? 'Limit di' : 'Market sekarang'} <b>${fmt(s.entry)}</b> · SL ${fmt(s.sl)} · TP1 ${fmt(s.tp1)} · TP ${fmt(s.tp)}</div>
        <div class="muted">${s.far.map((f) => `RR 1:${f.rr} ${fmt(f.price)} <b class="${winCls(f.st.win)}">${f.st.n ? pct(f.st.win) : '-'}</b>`).join(' · ')}</div>
        <div><span class="badge">${s.st.wins}/${s.st.n} kena TP</span><span class="badge v">RR 1:${s.rr}</span><span class="badge ${s.st.exp >= 0.3 ? 'g' : 'y'}">+${s.st.exp.toFixed(2)}R</span><span class="badge">SL ${slp.toFixed(2)}%</span><span class="badge">buffer ${s.st.buf} ATR</span></div>
      </div>`;
    }).join('') : `<p class="muted">Belum ada entry yang lolos sekarang (win rate ≥ ${C.minWin}%, min ${C.minN} trade, searah tren ${H}). Panel ini cek ulang otomatis.</p>`;
    if (QR.watch.length) h += `<p class="muted">Metode terkuat: ${QR.watch.map((w) => `${tfOf(w.tf).label} ${esc(nameOf(w.m))} <b class="${winCls(w.st.win)}">${pct(w.st.win)}</b> (${w.st.wins}/${w.st.n})`).join(' · ')}</p>`;
    if (QR.errors.length) h += `<div class="warn">${QR.errors.map(esc).join('<br>')}</div>`;
    $('quick').innerHTML = h;
    const fresh = !seen.size;
    for (const s of QR.items) {
      const k = `${QR.key}|${s.tf}|${s.m}|${s.dir}|${fmt(s.entry)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      if (!fresh && $('autoAlert')?.checked) { beep(); notify(`${s.dir === 1 ? 'BUY' : 'SELL'} ${C.symbol} ${tfOf(s.tf).label}`, `${nameOf(s.m)} · entry ${fmt(s.entry)} · SL ${fmt(s.sl)} · TP ${fmt(s.tp)} · WR ${pct(s.st.win)}`); }
    }
    seen.add('init');
  }

  async function run() {
    clearTimeout(timer);
    const id = ++runId, C = cfg(), md = QM;
    render();
    $('quickInfo').textContent = 'menghitung…';
    try {
      const r = await quickEntries(C.market, C.symbol, md, C);
      if (id !== runId) return;
      QR = r; render(); $('quickInfo').textContent = new Date().toLocaleTimeString('id-ID');
    } catch (e) {
      if (id !== runId) return;
      $('quick').innerHTML = `<div class="warn">Gagal: ${esc(e.message)}${C.market !== 'crypto' ? '<br>Forex & komoditas butuh Twelve Data API key (⚙️ Pengaturan).' : ''}</div>`;
      $('quickInfo').textContent = '';
    }
    if ($('tgLive')?.checked) timer = setTimeout(run, MODES[QM].refresh * 1000);
  }
  const restart = () => setTimeout(() => { QR = null; seen = new Set(); run(); }, 80);

  $('qModes').onclick = (e) => {
    const q = e.target.dataset.q; if (!q || q === QM) return;
    QM = q; const C = JSON.parse(localStorage.getItem('radarPasar.v1') || '{}'); C.qm = q; localStorage.setItem('radarPasar.v1', JSON.stringify(C));
    restart();
  };
  $('quick').onclick = (e) => { const el = e.target.closest('.setup[data-tf]'); if (el) document.querySelector(`#tfs button[data-tf="${el.dataset.tf}"]`)?.click(); };
  $('symbol').addEventListener('change', restart);
  $('markets').addEventListener('click', (e) => { if (e.target.dataset.m) restart(); });
  $('saveSet')?.addEventListener('click', restart);
  $('tgLive')?.addEventListener('change', () => { if ($('tgLive').checked) run(); else clearTimeout(timer); });
  window.addEventListener('radar-news', render);
  run();
}
