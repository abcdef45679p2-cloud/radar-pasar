// Indikator teknikal. Semua fungsi mengembalikan array sepanjang input (null jika belum cukup data).

export function sma(vals, p) {
  const out = new Array(vals.length).fill(null);
  let sum = 0;
  for (let i = 0; i < vals.length; i++) {
    sum += vals[i];
    if (i >= p) sum -= vals[i - p];
    if (i >= p - 1) out[i] = sum / p;
  }
  return out;
}

export function ema(vals, p) {
  const out = new Array(vals.length).fill(null);
  const k = 2 / (p + 1);
  let prev = null, sum = 0, count = 0;
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    if (v == null) continue;
    if (prev == null) {
      sum += v; count++;
      if (count === p) { prev = sum / p; out[i] = prev; }
      continue;
    }
    prev = v * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function rsi(closes, p = 14) {
  const out = new Array(closes.length).fill(null);
  let g = 0, l = 0;
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    const up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= p) {
      g += up; l += dn;
      if (i === p) { g /= p; l /= p; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); }
    } else {
      g = (g * (p - 1) + up) / p;
      l = (l * (p - 1) + dn) / p;
      out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
    }
  }
  return out;
}

export function atr(c, p = 14) {
  const out = new Array(c.length).fill(null);
  let a = 0;
  for (let i = 1; i < c.length; i++) {
    const tr = Math.max(c[i].high - c[i].low, Math.abs(c[i].high - c[i - 1].close), Math.abs(c[i].low - c[i - 1].close));
    if (i <= p) { a += tr; if (i === p) { a /= p; out[i] = a; } }
    else { a = (a * (p - 1) + tr) / p; out[i] = a; }
  }
  return out;
}

export function bollinger(closes, p = 20, m = 2) {
  const mid = sma(closes, p);
  const up = new Array(closes.length).fill(null), lo = up.slice(), width = up.slice();
  for (let i = p - 1; i < closes.length; i++) {
    let s = 0;
    for (let j = i - p + 1; j <= i; j++) s += (closes[j] - mid[i]) ** 2;
    const sd = Math.sqrt(s / p);
    up[i] = mid[i] + m * sd; lo[i] = mid[i] - m * sd;
    width[i] = mid[i] ? (up[i] - lo[i]) / mid[i] : null;
  }
  return { mid, up, lo, width };
}

export function macd(closes, f = 12, s = 26, sig = 9) {
  const ef = ema(closes, f), es = ema(closes, s);
  const line = closes.map((_, i) => (ef[i] != null && es[i] != null ? ef[i] - es[i] : null));
  const signal = ema(line, sig);
  const hist = line.map((v, i) => (v != null && signal[i] != null ? v - signal[i] : null));
  return { line, signal, hist };
}

// VWAP bergulir (n candle terakhir), cocok untuk pasar 24 jam.
export function rollingVwap(c, p = 50) {
  const out = new Array(c.length).fill(null);
  let pv = 0, v = 0;
  for (let i = 0; i < c.length; i++) {
    const tp = (c[i].high + c[i].low + c[i].close) / 3;
    const vol = c[i].volume || 1;
    pv += tp * vol; v += vol;
    if (i >= p) {
      const o = c[i - p];
      const otp = (o.high + o.low + o.close) / 3, ov = o.volume || 1;
      pv -= otp * ov; v -= ov;
    }
    if (i >= p - 1) out[i] = pv / v;
  }
  return out;
}
