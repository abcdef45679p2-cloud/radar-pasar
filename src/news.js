// 📰 News high impact: kalender ekonomi minggu ini + setup reaksi news.
// Setup reaksi diuji di histori 5m pada candle "ledakan" (range ≥ 3 ATR & volume ≥ 2× rata-rata),
// jejak harga yang biasanya muncul saat rilis data besar.
import { fetchCandles } from './data.js';
import { atr, sma } from './indicators.js';
import { levels, bestOf } from './quick.js';

const FF = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
const CK = 'radarPasar.news';
const RRS = [1, 1.5, 2, 3], MAX_BARS = 24; // 2 jam di 5m

export function currenciesOf(market, sym) {
  if (market === 'forex') return sym.split('/');
  return ['USD']; // crypto & komoditas paling bereaksi ke data AS
}

async function viaGemini(key, model) {
  const today = new Date().toISOString().slice(0, 10);
  const prompt = `Cari kalender ekonomi minggu ini (minggu yang memuat ${today}). Daftar SEMUA event HIGH impact (folder merah ForexFactory) untuk USD, EUR, GBP, JPY, CAD, AUD, NZD, CHF. Jawab HANYA array JSON tanpa teks lain: [{"title":"...","cur":"USD","time":"2026-12-23T13:30:00Z","forecast":"...","previous":"...","actual":"..."}]. Waktu dalam UTC ISO.`;
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model || 'gemini-flash-latest')}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], tools: [{ google_search: {} }], generationConfig: { temperature: 0 } }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || `Gemini HTTP ${r.status}`);
  const txt = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  const arr = JSON.parse(txt.slice(txt.indexOf('['), txt.lastIndexOf(']') + 1));
  return arr.map((e) => ({ title: e.title, cur: e.cur, t: Date.parse(e.time), forecast: e.forecast || '', previous: e.previous || '', actual: e.actual || '' })).filter((e) => e.t);
}

export async function loadCalendar(o = {}, force = false) {
  const c = JSON.parse(localStorage.getItem(CK) || 'null');
  if (!force && c && Date.now() - c.at < 3600e3 && c.events.length) return c;
  for (const u of [FF, '/ff/ff_calendar_thisweek.json']) {
    try {
      const r = await fetch(u); if (!r.ok) continue;
      const j = await r.json();
      if (!Array.isArray(j)) continue;
      const out = { at: Date.now(), src: 'ForexFactory', events: j.filter((e) => e.impact === 'High').map((e) => ({ title: e.title, cur: e.country, t: Date.parse(e.date), forecast: e.forecast, previous: e.previous, actual: e.actual || '' })) };
      localStorage.setItem(CK, JSON.stringify(out)); return out;
    } catch (e) { /* coba sumber berikutnya */ }
  }
  if (o.gem) {
    const out = { at: Date.now(), src: 'Gemini + Google Search', events: await viaGemini(o.gem, o.model) };
    localStorage.setItem(CK, JSON.stringify(out)); return out;
  }
  if (c && c.events.length) return { ...c, stale: true };
  throw new Error('Kalender ForexFactory diblokir browser (CORS) di sini. Isi Gemini API key di ⚙️ Pengaturan, atau jalankan lewat npm run dev / Vercel (proxy /ff sudah disiapkan).');
}

// ---------- setup reaksi news ----------
function spikeSignals(c, A, V) {
  const S = [];
  for (let i = 30; i < c.length; i++) {
    const a = A[i - 1], x = c[i], rng = x.high - x.low;
    if (!a || !V[i - 1] || rng < 3 * a || x.volume < 2 * V[i - 1]) continue;
    const up = x.close > x.open, h = x.high, l = x.low, mid = (h + l) / 2;
    // Lanjutan: harga balik ke 50% candle ledakan dalam 6 candle, ikut arah ledakan
    for (let k = i + 1; k <= Math.min(c.length - 1, i + 6); k++) {
      if (up ? c[k].low <= mid : c[k].high >= mid) {
        S.push(up ? { m: 'go', dir: 1, i: k, zone: true, entry: mid, lo: l + 0.25 * rng, hi: mid, spike: i } : { m: 'go', dir: -1, i: k, zone: true, entry: mid, lo: mid, hi: h - 0.25 * rng, spike: i });
        break;
      }
    }
    // Fade: 2 candle berikutnya gagal menembus ujung ledakan, masuk berlawanan
    const k = i + 2;
    if (k < c.length) {
      const e = c[k].close;
      if (up && Math.max(c[i + 1].high, c[k].high) < h && e < x.close) S.push({ m: 'fade', dir: -1, i: k, entry: e, lo: e - 1e-9, hi: h, spike: i });
      if (!up && Math.min(c[i + 1].low, c[k].low) > l && e > x.close) S.push({ m: 'fade', dir: 1, i: k, entry: e, lo: l, hi: e + 1e-9, spike: i });
    }
    i += 2;
  }
  return S;
}

export async function newsSetups(market, sym, o = {}) {
  const c = await fetchCandles(market, sym, '5m', 3000, o.td);
  const A = atr(c, 14), V = sma(c.map((x) => x.volume || 0), 20), last = c.length - 1;
  const fee = (o.fee ?? 0.05) / 100, minN = Math.max(5, Math.round((o.minN ?? 8) * 0.75));
  const sigs = spikeSignals(c, A, V);
  const spikes = new Set(sigs.map((s) => s.spike)).size;
  const best = { go: bestOf(c, A, sigs.filter((s) => s.m === 'go'), RRS, fee, MAX_BARS, minN), fade: bestOf(c, A, sigs.filter((s) => s.m === 'fade'), RRS, fee, MAX_BARS, minN) };
  // setup hidup: ledakan dalam 6 candle terakhir
  const live = [];
  for (let i = Math.max(30, last - 6); i <= last; i++) {
    const a = A[i - 1], x = c[i], rng = x.high - x.low;
    if (!a || !V[i - 1] || rng < 3 * a || x.volume < 2 * V[i - 1]) continue;
    const up = x.close > x.open, mid = (x.high + x.low) / 2;
    const go = up ? { m: 'go', dir: 1, entry: mid, lo: x.low + 0.25 * rng, hi: mid } : { m: 'go', dir: -1, entry: mid, lo: mid, hi: x.high - 0.25 * rng };
    const touched = c.slice(i + 1).some((k) => (up ? k.low <= mid : k.high >= mid));
    if (!touched && best.go) { const L = levels(go, a, best.go.buf, best.go.rr); if (L) live.push({ ...go, ...L, st: best.go, kind: 'Limit di', time: x.time }); }
    for (const s of sigs) if (s.m === 'fade' && s.spike === i && s.i >= last - 1 && best.fade) { const L = levels(s, A[s.i], best.fade.buf, best.fade.rr); if (L) live.push({ ...s, ...L, st: best.fade, kind: 'Market sekarang', time: x.time }); }
  }
  // level breakout sebelum news: range 1 jam terakhir
  const r12 = c.slice(-12), preHi = Math.max(...r12.map((x) => x.high)), preLo = Math.min(...r12.map((x) => x.low));
  return { spikes, best, live, preHi, preLo, atr: A[last], price: c[last].close };
}

// ---------- tampilan ----------
if (typeof document !== 'undefined' && document.getElementById('news')) {
  const $ = (id) => document.getElementById(id);
  const cfg = () => ({ market: 'crypto', symbol: 'BTCUSDT', td: '', gem: '', model: 'gemini-flash-latest', fee: 0.05, minN: 8, ...JSON.parse(localStorage.getItem('radarPasar.v1') || '{}') });
  const dec = (p) => { const a = Math.abs(p); return a >= 1000 ? 2 : a >= 10 ? 3 : a >= 1 ? 4 : a >= 0.01 ? 5 : 8; };
  const fmt = (p) => (p == null || !isFinite(p) ? '-' : p.toLocaleString('en-US', { minimumFractionDigits: dec(p), maximumFractionDigits: dec(p) }));
  const pct = (x) => Math.round(x * 100) + '%';
  const winCls = (w) => (w >= 0.65 ? 'g' : w >= 0.5 ? 'y' : 'r');
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const when = (t) => new Date(t).toLocaleString('id-ID', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  const inMin = (t) => { const m = Math.round((t - Date.now()) / 6e4); return m >= 0 ? (m >= 60 ? `${Math.floor(m / 60)}j ${m % 60}m lagi` : `${m} menit lagi`) : `${-m >= 60 ? Math.floor(-m / 60) + 'j ' : ''}${-m % 60}m lalu`; };
  let CAL = null, NS = null, calErr = '', timer = null, runId = 0;

  const relevant = () => { const C = cfg(), curs = currenciesOf(C.market, C.symbol); return (CAL?.events || []).filter((e) => curs.includes(e.cur)).sort((a, b) => a.t - b.t); };
  window.__radarNewsGuard = () => {
    const now = Date.now();
    const e = relevant().find((x) => x.t - now <= 30 * 6e4 && now - x.t <= 15 * 6e4);
    if (!e) return null;
    const m = Math.round((e.t - now) / 6e4);
    return { ev: e, text: m >= 0 ? `${e.cur} ${e.title} rilis ${m} menit lagi: jangan buka posisi baru, spread & slippage melebar. Lihat setup reaksi news.` : `${e.cur} ${e.title} baru rilis ${-m} menit lalu: tunggu setup reaksi news, jangan kejar candle pertama.` };
  };

  function render() {
    const C = cfg(), ev = relevant(), now = Date.now();
    let h = '';
    if (calErr) h += `<div class="warn">${esc(calErr)}</div>`;
    if (CAL) {
      const up = ev.filter((e) => e.t > now - 3 * 3600e3).slice(0, 7);
      h += `<p class="muted">High impact untuk ${currenciesOf(C.market, C.symbol).join(' & ')} · sumber ${esc(CAL.src)}${CAL.stale ? ' (data lama)' : ''}</p>`;
      h += up.length ? `<table>${up.map((e) => `<tr class="${Math.abs(e.t - now) < 30 * 6e4 ? 'gold' : ''}"><td><b>${esc(e.cur)}</b> ${esc(e.title)}<br><small>${when(e.t)} · ${inMin(e.t)}</small></td><td class="r"><small>F ${esc(e.forecast) || '-'}<br>P ${esc(e.previous) || '-'}${e.actual ? `<br><b>A ${esc(e.actual)}</b>` : ''}</small></td></tr>`).join('')}</table>` : '<p class="muted">Tidak ada news high impact tersisa minggu ini.</p>';
    }
    const g = window.__radarNewsGuard();
    if (g) h += `<div class="warn">${esc(g.text)}</div>`;
    if (NS) {
      const row = (k, label, how) => { const b = NS.best[k]; return `<tr><td>${label}<br><small>${how}</small></td>${b ? `<td class="r"><b class="${winCls(b.win)}">${pct(b.win)}</b><br><small>${b.wins}/${b.n} · RR 1:${b.rr} · buf ${b.buf}</small></td>` : '<td class="r muted"><small>tidak profit / sampel kurang</small></td>'}</tr>`; };
      h += `<div class="card-h" style="margin-top:8px">Setup reaksi news <small>diuji di ${NS.spikes} ledakan 5m</small></div><table>
        ${row('go', 'Lanjutan', 'tunggu balik ke 50% candle ledakan, ikut arahnya')}
        ${row('fade', 'Fade', '2 candle gagal tembus ujung ledakan, masuk berlawanan')}</table>`;
      h += NS.live.length ? NS.live.map((s) => `<div class="setup ${s.dir === 1 ? 'long' : 'short'}"><div class="row"><span><span class="dir">${s.dir === 1 ? 'BUY' : 'SELL'}</span> · 5m · ${s.m === 'go' ? 'Lanjutan news' : 'Fade news'}</span><span class="win ${winCls(s.st.win)}">${pct(s.st.win)}</span></div>
        <div class="muted">${s.kind} <b>${fmt(s.entry)}</b> · SL ${fmt(s.sl)} · TP1 ${fmt(s.tp1)} · TP ${fmt(s.tp)}</div><div><span class="badge">${s.st.wins}/${s.st.n} kena TP</span><span class="badge v">RR 1:${s.st.rr}</span><span class="badge">SL ${((Math.abs(s.entry - s.sl) / s.entry) * 100).toFixed(2)}%</span></div></div>`).join('')
        : '<p class="muted">Belum ada candle ledakan dalam 30 menit terakhir.</p>';
      const next = ev.find((e) => e.t > now && e.t - now < 2 * 3600e3);
      if (next) h += `<p class="muted">Sebelum ${esc(next.title)}: range 1 jam <b>${fmt(NS.preLo)}</b> – <b>${fmt(NS.preHi)}</b>. Breakout yang ditutup candle 5m di luar range ini setelah rilis adalah arah pertama; setup di atas tetap yang terukur.</p>`;
    } else h += '<p class="muted">Menguji reaksi news…</p>';
    $('news').innerHTML = h;
    window.dispatchEvent(new Event('radar-news'));
  }

  async function run(force = false) {
    clearTimeout(timer);
    const id = ++runId, C = cfg();
    try { CAL = await loadCalendar(C, force); calErr = ''; } catch (e) { calErr = e.message; }
    render();
    try { const r = await newsSetups(C.market, C.symbol, C); if (id === runId) NS = r; } catch (e) { if (id === runId) { NS = null; calErr = (calErr ? calErr + ' · ' : '') + 'Data 5m gagal: ' + e.message; } }
    if (id === runId) { render(); $('newsInfo').textContent = new Date().toLocaleTimeString('id-ID'); }
    if ($('tgLive')?.checked) timer = setTimeout(run, 60e3);
  }
  const restart = () => setTimeout(() => { NS = null; run(); }, 120);
  $('symbol').addEventListener('change', restart);
  $('markets').addEventListener('click', (e) => { if (e.target.dataset.m) restart(); });
  $('saveSet')?.addEventListener('click', () => setTimeout(() => run(true), 120));
  $('btnNews').onclick = () => run(true);
  run();
}
