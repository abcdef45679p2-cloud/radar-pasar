// Mesin probabilitas: mendeteksi setup dari semua metode, menguji tiap metode
// pada histori koin & timeframe yang sama, lalu hanya menandai setup yang terbukti.
import { ema, rsi, atr, bollinger, macd, rollingVwap, sma } from './indicators.js';

export const METHODS = {
  ob: { name: 'Order Block', group: 'Smart Money', short: 'OB' },
  fvg: { name: 'Fair Value Gap', group: 'Smart Money', short: 'FVG' },
  sweep: { name: 'Liquidity Sweep', group: 'Smart Money', short: 'SWEEP' },
  bos: { name: 'BOS / Breakout + Retest', group: 'Smart Money', short: 'BOS' },
  sd: { name: 'Supply & Demand', group: 'Zona', short: 'S&D' },
  sr: { name: 'Support & Resistance', group: 'Zona', short: 'S/R' },
  fib: { name: 'Fibonacci Golden Pocket', group: 'Fibonacci', short: 'FIB' },
  engulf: { name: 'Engulfing', group: 'Price Action', short: 'ENG' },
  pin: { name: 'Pin Bar', group: 'Price Action', short: 'PIN' },
  inside: { name: 'Inside Bar Breakout', group: 'Price Action', short: 'IB' },
  div: { name: 'RSI Divergence', group: 'Indikator', short: 'DIV' },
  emapb: { name: 'EMA Pullback', group: 'Indikator', short: 'EMA' },
  squeeze: { name: 'Bollinger Squeeze', group: 'Indikator', short: 'BB' },
  vwap: { name: 'VWAP Reclaim', group: 'Indikator', short: 'VWAP' },
  macd: { name: 'MACD Cross + Trend', group: 'Indikator', short: 'MACD' },
  wyckoff: { name: 'Wyckoff Spring / Upthrust', group: 'Wyckoff', short: 'WYK' },
};

const PIV = 3; // kekuatan pivot (candle kiri/kanan)
export const SL_BUFS = [0.1, 0.2, 0.3, 0.5, 0.8, 1.2]; // buffer SL dalam ATR (dari tipis ke lebar)
export const RRS = [1, 1.5, 2, 3];
export const FAR_RRS = [4, 8, 12]; // SL 1/4 dari 1R, 2R, 3R
const FAR_BARS = 200;
const MAX_BARS = 60; // batas waktu trade di backtest
const ZONE_AGE = 150;

function pivots(c) {
  const hi = [], lo = [];
  for (let i = PIV; i < c.length - PIV; i++) {
    let isH = true, isL = true;
    for (let k = 1; k <= PIV; k++) {
      if (c[i].high <= c[i - k].high || c[i].high < c[i + k].high) isH = false;
      if (c[i].low >= c[i - k].low || c[i].low > c[i + k].low) isL = false;
    }
    if (isH) hi.push({ i, p: c[i].high, c: i + PIV });
    if (isL) lo.push({ i, p: c[i].low, c: i + PIV });
  }
  return { hi, lo };
}

export function prepare(c) {
  const close = c.map((x) => x.close);
  return {
    close,
    e20: ema(close, 20), e50: ema(close, 50), e200: ema(close, 200),
    rsi: rsi(close, 14), atr: atr(c, 14), bb: bollinger(close, 20, 2),
    macd: macd(close), vwap: rollingVwap(c, 50), vol: sma(c.map((x) => x.volume || 0), 20),
    piv: pivots(c),
  };
}

const maxHigh = (c, a, b) => { let m = -Infinity; for (let j = a; j <= b; j++) m = Math.max(m, c[j].high); return m; };
const minLow = (c, a, b) => { let m = Infinity; for (let j = a; j <= b; j++) m = Math.min(m, c[j].low); return m; };

// ---------- Zona (masuk saat harga kembali ke zona) ----------
function zoneCandidates(c, ind) {
  const Z = [], A = ind.atr;
  const body = (i) => Math.abs(c[i].close - c[i].open);
  for (let i = 12; i < c.length; i++) {
    const a = A[i]; if (!a) continue;
    const up = c[i].close - c[i].open, dn = -up;
    // Order block: candle berlawanan terakhir sebelum displacement yang mematahkan struktur
    if (up > 1.2 * a && c[i].close > maxHigh(c, i - 10, i - 1)) {
      for (let j = i - 1; j >= i - 3; j--) if (c[j].close < c[j].open) { Z.push({ m: 'ob', dir: 1, lo: c[j].low, hi: c[j].high, born: i }); break; }
    }
    if (dn > 1.2 * a && c[i].close < minLow(c, i - 10, i - 1)) {
      for (let j = i - 1; j >= i - 3; j--) if (c[j].close > c[j].open) { Z.push({ m: 'ob', dir: -1, lo: c[j].low, hi: c[j].high, born: i }); break; }
    }
    // Fair value gap
    if (c[i].low > c[i - 2].high && c[i].low - c[i - 2].high >= 0.3 * a) Z.push({ m: 'fvg', dir: 1, lo: c[i - 2].high, hi: c[i].low, born: i });
    if (c[i].high < c[i - 2].low && c[i - 2].low - c[i].high >= 0.3 * a) Z.push({ m: 'fvg', dir: -1, lo: c[i].high, hi: c[i - 2].low, born: i });
    // Supply & demand: base 2-4 candle kecil lalu ledakan
    if (body(i) > 1.5 * a) {
      for (let L = 4; L >= 2; L--) {
        let ok = true;
        for (let j = i - L; j < i; j++) if (body(j) > 0.5 * a) { ok = false; break; }
        if (ok) { Z.push({ m: 'sd', dir: up > 0 ? 1 : -1, lo: minLow(c, i - L, i - 1), hi: maxHigh(c, i - L, i - 1), born: i }); break; }
      }
    }
  }
  // Support & resistance dari swing
  for (const p of ind.piv.lo) { const a = A[p.i]; if (a && p.c < c.length) Z.push({ m: 'sr', dir: 1, lo: p.p, hi: p.p + 0.3 * a, born: p.c }); }
  for (const p of ind.piv.hi) { const a = A[p.i]; if (a && p.c < c.length) Z.push({ m: 'sr', dir: -1, lo: p.p - 0.3 * a, hi: p.p, born: p.c }); }
  // BOS: level swing yang ditembus menjadi zona retest
  const usedH = new Set(), usedL = new Set();
  let ph = -1, pl = -1;
  for (let i = 1; i < c.length; i++) {
    while (ph + 1 < ind.piv.hi.length && ind.piv.hi[ph + 1].c <= i - 1) ph++;
    while (pl + 1 < ind.piv.lo.length && ind.piv.lo[pl + 1].c <= i - 1) pl++;
    const a = A[i]; if (!a) continue;
    const sh = ind.piv.hi[ph], sl = ind.piv.lo[pl];
    if (sh && !usedH.has(sh.i) && c[i].close > sh.p) { usedH.add(sh.i); Z.push({ m: 'bos', dir: 1, lo: sh.p - 0.3 * a, hi: sh.p, born: i }); }
    if (sl && !usedL.has(sl.i) && c[i].close < sl.p) { usedL.add(sl.i); Z.push({ m: 'bos', dir: -1, lo: sl.p, hi: sl.p + 0.3 * a, born: i }); }
  }
  // Fibonacci golden pocket 0.618-0.786 dari impuls swing
  const { hi, lo } = ind.piv;
  for (const h of hi) {
    let l = null; for (const x of lo) { if (x.i < h.i) l = x; else break; }
    const a = A[h.i];
    if (l && a && h.p - l.p >= 4 * a && h.i - l.i <= 60 && h.c < c.length) { const r = h.p - l.p; Z.push({ m: 'fib', dir: 1, lo: h.p - 0.786 * r, hi: h.p - 0.618 * r, born: h.c }); }
  }
  for (const l of lo) {
    let h = null; for (const x of hi) { if (x.i < l.i) h = x; else break; }
    const a = A[l.i];
    if (h && a && h.p - l.p >= 4 * a && l.i - h.i <= 60 && l.c < c.length) { const r = h.p - l.p; Z.push({ m: 'fib', dir: -1, lo: l.p + 0.618 * r, hi: l.p + 0.786 * r, born: l.c }); }
  }
  return Z;
}

function zoneRetests(c, Z) {
  const sig = [], pending = [], last = c.length - 1;
  for (const z of Z) {
    const b = c[z.born];
    if (z.dir === 1 && b.close <= z.hi) continue;
    if (z.dir === -1 && b.close >= z.lo) continue;
    let done = false;
    for (let k = z.born + 1; k <= Math.min(last, z.born + ZONE_AGE); k++) {
      const x = c[k];
      if (z.dir === 1) {
        if (x.close < z.lo) { done = true; break; }
        if (x.low <= z.hi) { sig.push({ ...z, i: k, zone: true, entry: Math.min(z.hi, x.open) }); done = true; break; }
      } else {
        if (x.close > z.hi) { done = true; break; }
        if (x.high >= z.lo) { sig.push({ ...z, i: k, zone: true, entry: Math.max(z.lo, x.open) }); done = true; break; }
      }
    }
    if (!done && last - z.born <= ZONE_AGE) pending.push(z);
  }
  return { sig, pending };
}

// ---------- Event (sinyal saat candle close) ----------
function eventSignals(c, ind) {
  const S = [], A = ind.atr, { e20, e50, e200, rsi: R, bb, macd: M, vwap, vol } = ind;
  const push = (m, dir, i, lo, hi) => { if (lo < hi) S.push({ m, dir, i, lo, hi, entry: c[i].close }); };
  const usedL = new Set(), usedH = new Set();
  let ph = -1, pl = -1;
  const { hi: PH, lo: PL } = ind.piv;
  for (let i = 50; i < c.length; i++) {
    const a = A[i]; if (!a) continue;
    const x = c[i], p = c[i - 1], o = x.open, cl = x.close;
    while (ph + 1 < PH.length && PH[ph + 1].c <= i - 1) ph++;
    while (pl + 1 < PL.length && PL[pl + 1].c <= i - 1) pl++;
    const sl = PL[pl], sh = PH[ph];
    // Liquidity sweep
    if (sl && !usedL.has(sl.i) && x.low < sl.p && cl > sl.p && sl.p - x.low < 1.5 * a) { usedL.add(sl.i); push('sweep', 1, i, x.low, sl.p); }
    if (sh && !usedH.has(sh.i) && x.high > sh.p && cl < sh.p && x.high - sh.p < 1.5 * a) { usedH.add(sh.i); push('sweep', -1, i, sh.p, x.high); }
    // Wyckoff spring / upthrust dari range 40 candle
    const rH = maxHigh(c, i - 41, i - 1), rL = minLow(c, i - 41, i - 1);
    const volUp = vol[i] && x.volume > 1.3 * vol[i];
    if (rH - rL < 6 * a && volUp) {
      if (x.low < rL && cl > rL) push('wyckoff', 1, i, x.low, rL);
      if (x.high > rH && cl < rH) push('wyckoff', -1, i, rH, x.high);
    }
    // Engulfing di ujung swing
    const atLow = x.low <= minLow(c, i - 9, i), atHigh = x.high >= maxHigh(c, i - 9, i);
    const lowest2 = Math.min(x.low, p.low), highest2 = Math.max(x.high, p.high);
    if (p.close < p.open && cl > o && cl >= p.open && o <= p.close && cl - o > 0.6 * a && (atLow || p.low <= minLow(c, i - 9, i))) push('engulf', 1, i, lowest2, Math.min(o, cl));
    if (p.close > p.open && cl < o && cl <= p.open && o >= p.close && o - cl > 0.6 * a && (atHigh || p.high >= maxHigh(c, i - 9, i))) push('engulf', -1, i, Math.max(o, cl), highest2);
    // Pin bar
    const rng = x.high - x.low, bd = Math.abs(cl - o);
    if (rng > 0.5 * a) {
      const lw = Math.min(o, cl) - x.low, uw = x.high - Math.max(o, cl);
      if (lw >= 2 * bd && lw >= 0.6 * rng && cl >= x.low + rng * 0.66 && atLow) push('pin', 1, i, x.low, Math.min(o, cl));
      if (uw >= 2 * bd && uw >= 0.6 * rng && cl <= x.high - rng * 0.66 && atHigh) push('pin', -1, i, Math.max(o, cl), x.high);
    }
    // Inside bar breakout
    const mo = c[i - 2], ib = c[i - 1];
    if (ib.high <= mo.high && ib.low >= mo.low) {
      if (cl > mo.high) push('inside', 1, i, ib.low, ib.high);
      if (cl < mo.low) push('inside', -1, i, ib.low, ib.high);
    }
    // EMA pullback searah tren
    if (e50[i] && e200[i]) {
      if (e50[i] > e200[i] && cl > e50[i] && x.low <= e20[i] && cl > e20[i] && cl > o) push('emapb', 1, i, x.low, e20[i]);
      if (e50[i] < e200[i] && cl < e50[i] && x.high >= e20[i] && cl < e20[i] && cl < o) push('emapb', -1, i, e20[i], x.high);
    }
    // Bollinger squeeze breakout
    if (bb.width[i - 1] != null && i > 120) {
      let mn = Infinity; for (let j = i - 120; j < i; j++) if (bb.width[j] != null) mn = Math.min(mn, bb.width[j]);
      if (bb.width[i - 1] <= mn * 1.1) {
        if (cl > bb.up[i]) push('squeeze', 1, i, bb.mid[i], cl);
        if (cl < bb.lo[i]) push('squeeze', -1, i, cl, bb.mid[i]);
      }
    }
    // VWAP reclaim searah tren
    if (vwap[i] && vwap[i - 1] && e50[i] && e200[i]) {
      if (e50[i] > e200[i] && p.close < vwap[i - 1] && cl > vwap[i]) push('vwap', 1, i, x.low, cl);
      if (e50[i] < e200[i] && p.close > vwap[i - 1] && cl < vwap[i]) push('vwap', -1, i, cl, x.high);
    }
    // MACD cross searah EMA200
    if (M.hist[i] != null && M.hist[i - 1] != null && e200[i]) {
      if (M.hist[i - 1] <= 0 && M.hist[i] > 0 && cl > e200[i]) push('macd', 1, i, minLow(c, i - 2, i), cl);
      if (M.hist[i - 1] >= 0 && M.hist[i] < 0 && cl < e200[i]) push('macd', -1, i, cl, maxHigh(c, i - 2, i));
    }
  }
  // RSI divergence: dua pivot berturut-turut, dikonfirmasi di candle pivot.c
  for (let k = 1; k < PL.length; k++) {
    const a1 = PL[k - 1], a2 = PL[k];
    if (a2.c >= c.length || a2.i - a1.i > 40 || R[a1.i] == null) continue;
    if (a2.p < a1.p && R[a2.i] > R[a1.i] + 2 && R[a2.i] < 45 && A[a2.c]) push('div', 1, a2.c, a2.p, a2.p + 0.3 * A[a2.c]);
  }
  for (let k = 1; k < PH.length; k++) {
    const a1 = PH[k - 1], a2 = PH[k];
    if (a2.c >= c.length || a2.i - a1.i > 40 || R[a1.i] == null) continue;
    if (a2.p > a1.p && R[a2.i] < R[a1.i] - 2 && R[a2.i] > 55 && A[a2.c]) push('div', -1, a2.c, a2.p - 0.3 * A[a2.c], a2.p);
  }
  return S;
}

// ---------- Simulasi ----------
function levels(s, a, buf, rr) {
  const entry = s.entry;
  const sl = s.dir === 1 ? s.lo - buf * a : s.hi + buf * a;
  const risk = (entry - sl) * s.dir;
  if (!(risk > 0) || risk < 0.05 * a) return null;
  return { entry, sl, tp: entry + s.dir * rr * risk, tp1: entry + s.dir * risk, risk };
}

function simulate(c, s, a, buf, rr, fee, maxB = MAX_BARS) {
  const L = levels(s, a, buf, rr); if (!L) return null;
  const { sl, tp, risk, entry } = L, last = c.length - 1;
  const feeR = (2 * fee * entry) / risk;
  if (s.zone) {
    const x = c[s.i];
    if ((s.dir === 1 && x.low <= sl) || (s.dir === -1 && x.high >= sl)) return { r: -1 - feeR, w: 0 };
  }
  for (let k = s.i + 1; k <= Math.min(last, s.i + maxB); k++) {
    const x = c[k];
    if (s.dir === 1) { if (x.low <= sl) return { r: -1 - feeR, w: 0 }; if (x.high >= tp) return { r: rr - feeR, w: 1 }; }
    else { if (x.high >= sl) return { r: -1 - feeR, w: 0 }; if (x.low <= tp) return { r: rr - feeR, w: 1 }; }
  }
  if (s.i + maxB > last) return null; // masih berjalan, tidak dihitung
  return { r: ((c[s.i + maxB].close - entry) * s.dir) / risk - feeR, w: 0 };
}

function statsFor(c, ind, sigs, buf, rr, fee, maxB = MAX_BARS) {
  let n = 0, w = 0, sum = 0, slPct = 0;
  for (const s of sigs) {
    const a = ind.atr[s.i]; if (!a) continue;
    const r = simulate(c, s, a, buf, rr, fee, maxB); if (!r) continue;
    n++; w += r.w; sum += r.r;
    slPct += Math.abs(s.entry - (s.dir === 1 ? s.lo - buf * a : s.hi + buf * a)) / s.entry;
  }
  return { buf, rr, n, wins: w, win: n ? w / n : 0, exp: n ? sum / n : 0, slPct: n ? (slPct / n) * 100 : 0 };
}

// ---------- Analisa lengkap ----------
export function analyze(c, opts = {}) {
  const o = { minWin: 60, minSample: 8, fee: 0.05, mode: 'exp', ...opts };
  const fee = o.fee / 100;
  const ind = prepare(c);
  const last = c.length - 1, a = ind.atr[last];
  const Z = zoneCandidates(c, ind);
  const { sig: zoneSig, pending } = zoneRetests(c, Z);
  const all = [...zoneSig, ...eventSignals(c, ind)];

  // uji setiap metode di semua kombinasi SL & RR
  const methods = {};
  for (const m of Object.keys(METHODS)) {
    const sigs = all.filter((s) => s.m === m);
    const grid = [];
    for (const buf of SL_BUFS) for (const rr of RRS) grid.push(statsFor(c, ind, sigs, buf, rr, fee));
    const ok = grid.filter((g) => g.n >= o.minSample && g.exp > 0);
    let best = null;
    for (const g of ok) {
      if (!best) { best = g; continue; }
      const better = o.mode === 'win' ? g.win > best.win + 1e-9 || (Math.abs(g.win - best.win) < 1e-9 && g.exp > best.exp) : g.exp > best.exp + 1e-9;
      if (better) best = g;
    }
    // SL tertipis yang tetap menguntungkan dengan RR yang sama
    let tight = null;
    if (best) tight = grid.filter((g) => g.rr === best.rr && g.n >= o.minSample && g.exp > 0).sort((x, y) => x.buf - y.buf)[0];
    const farGrid = [];
    for (const buf of SL_BUFS) for (const rr of FAR_RRS) farGrid.push(statsFor(c, ind, sigs, buf, rr, fee, FAR_BARS));
    methods[m] = { key: m, ...METHODS[m], count: sigs.length, grid, farGrid, best, tight };
  }

  // setup yang hidup sekarang
  const live = [];
  const recent = all.filter((s) => !s.zone && s.i >= last - 2);
  const cands = [...recent.map((s) => ({ ...s, kind: 'sinyal' })), ...pending.map((z) => ({ ...z, kind: 'zona', i: last, entry: z.dir === 1 ? z.hi : z.lo }))];
  for (const s of cands) {
    if (!a) break;
    if (s.kind === 'zona' && Math.abs(c[last].close - s.entry) > 3 * a) continue;
    if (s.kind === 'zona' && ((s.dir === 1 && c[last].close < s.entry) || (s.dir === -1 && c[last].close > s.entry))) continue;
    const M = methods[s.m];
    const p = M.best || { buf: 0.3, rr: 2, n: 0, win: 0, exp: 0 };
    const L = levels(s, ind.atr[s.i] || a, p.buf, p.rr);
    if (!L) continue;
    live.push({ ...s, ...L, method: M, stats: M.best, tightStats: M.tight, buf: p.buf, rr: p.rr });
  }
  // konfluensi: metode lain searah yang zonanya bertumpuk
  for (const s of live) {
    const lo = Math.min(s.lo, s.entry), hi = Math.max(s.hi, s.entry);
    const set = new Set([s.m]);
    for (const t of live) {
      if (t.dir !== s.dir || t.m === s.m) continue;
      const tl = Math.min(t.lo, t.entry), th = Math.max(t.hi, t.entry);
      if (tl <= hi + 0.5 * a && th >= lo - 0.5 * a) set.add(t.m);
    }
    s.conf = set.size; s.confMethods = [...set];
    const hh = maxHigh(c, Math.max(0, last - 100), last), ll = minLow(c, Math.max(0, last - 100), last);
    const mid = (hh + ll) / 2;
    s.pd = s.dir === 1 ? (s.entry < mid ? 'discount' : 'premium') : (s.entry > mid ? 'premium' : 'discount');
    s.pdGood = (s.dir === 1 && s.pd === 'discount') || (s.dir === -1 && s.pd === 'premium');
    s.qualified = !!(s.stats && s.stats.win * 100 >= o.minWin && s.stats.exp > 0 && s.stats.n >= o.minSample);
    s.score = s.stats ? s.stats.exp * (1 + 0.2 * (s.conf - 1)) * (s.pdGood ? 1.1 : 1) : -9;
  }
  // buang duplikat (metode & arah sama, zona mirip)
  const uniq = [];
  for (const s of live.sort((x, y) => y.score - x.score)) {
    if (uniq.some((u) => u.m === s.m && u.dir === s.dir && Math.abs(u.entry - s.entry) < 0.3 * a)) continue;
    uniq.push(s);
  }

  // bias keseluruhan -100..100
  const cl = c[last].close;
  let bias = 0;
  if (ind.e200[last]) bias += cl > ind.e200[last] ? 25 : -25;
  if (ind.e50[last] && ind.e200[last]) bias += ind.e50[last] > ind.e200[last] ? 20 : -20;
  if (ind.rsi[last] != null) bias += ((ind.rsi[last] - 50) / 50) * 25;
  if (ind.macd.hist[last] != null) bias += ind.macd.hist[last] > 0 ? 15 : -15;
  const q = uniq.filter((s) => s.qualified);
  if (q.length) bias += (q.filter((s) => s.dir === 1).length / q.length - 0.5) * 30;
  bias = Math.max(-100, Math.min(100, Math.round(bias)));

  return { ind, methods, setups: uniq, qualified: q, all, bias, atr: a, last, price: cl };
}

// ---------- Kalkulator futures ----------
export function futuresCalc({ entry, sl, dir, balance, riskPct, lev, mmr = 0.005 }) {
  const dist = Math.abs(entry - sl);
  const d = dist / entry;
  const riskAmt = (balance * riskPct) / 100;
  const qty = riskAmt / dist;
  const notional = qty * entry;
  const margin = notional / lev;
  const liq = dir === 1 ? entry * (1 - 1 / lev + mmr) : entry * (1 + 1 / lev - mmr);
  const maxLev = Math.max(1, Math.min(125, Math.floor(1 / (1.5 * d + mmr))));
  const liqFirst = dir === 1 ? liq >= sl : liq <= sl;
  return { riskAmt, qty, notional, margin, liq, maxLev, liqFirst, slPct: d * 100, marginTooBig: margin > balance };
}

// ---------- Ringkasan tren untuk multi-timeframe ----------
export function trendOf(c) {
  const ind = prepare(c), i = c.length - 1;
  const cl = c[i].close, e50 = ind.e50[i], e200 = ind.e200[i], r = ind.rsi[i];
  let t = 0;
  if (e200) t += cl > e200 ? 1 : -1;
  if (e50 && e200) t += e50 > e200 ? 1 : -1;
  if (ind.macd.hist[i] != null) t += ind.macd.hist[i] > 0 ? 0.5 : -0.5;
  return { trend: t >= 1.5 ? 'Naik kuat' : t > 0 ? 'Naik' : t <= -1.5 ? 'Turun kuat' : t < 0 ? 'Turun' : 'Datar', t, rsi: r };
}
