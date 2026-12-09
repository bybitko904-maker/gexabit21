#!/usr/bin/env node
/* GexaBit — единый патч: графики по всем парам, покупка, админ-сдвиг
   node patch-all.js
   Меняет: server.js, ops.js, public/index.html; создаёт public/gexa-chart3.js.
   При промахе якоря или ошибке синтаксиса — полный откат. */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = __dirname;
const SERVER = path.join(ROOT, 'server.js');
const OPS = path.join(ROOT, 'ops.js');
const INDEX = path.join(ROOT, 'public', 'index.html');
const CLIENT = path.join(ROOT, 'public', 'gexa-chart3.js');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');

const read = (p) => fs.readFileSync(p, 'utf8');
const staged = [];
const clientExisted = fs.existsSync(CLIENT);

function stage(file) {
  if (!fs.existsSync(file)) return;
  const bak = file + '.bak-' + stamp;
  fs.writeFileSync(bak, read(file));
  staged.push([file, bak]);
  console.log('  backup: ' + path.basename(bak));
}
function restore() {
  for (const [file, bak] of staged) { try { fs.copyFileSync(bak, file); } catch (e) {} }
  if (!clientExisted) { try { fs.unlinkSync(CLIENT); } catch (e) {} }
  console.log('  откат выполнен, файлы прежние');
}

let miss = 0, hit = 0;
function mk(file, label) {
  let src = read(file);
  const sub = (oldStr, newStr, name) => {
    if (src.includes(newStr)) { console.log('= ' + label + ' · ' + name + ': уже пропатчено'); return; }
    if (!src.includes(oldStr)) { console.error('!! НЕ НАЙДЕНО: ' + label + ' · ' + name); miss++; return; }
    src = src.replace(oldStr, newStr); hit++; console.log('+ ' + label + ' · ' + name);
  };
  return { sub, save: () => fs.writeFileSync(file, src) };
}

/* ============================ server.js ============================ */
stage(SERVER);
const S = mk(SERVER, 'server');

S.sub(
`app.post('/api/op/order', auth, op((u, b) => {
  const o = ledger.placeOrder(u, b);
  const coin = o.pair.slice(0, -4);`,
`app.post('/api/op/order', auth, op(async (u, b) => {
  const o = await ledger.placeOrder(u, b);
  const pair = String((o && o.pair) || b.pair || '').toUpperCase();
  const coin = pair.slice(0, -4);`,
'order: await placeOrder');

S.sub(
`async function bxJson(url, ms) {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(ms || 5000),
    headers: { 'User-Agent': 'GexaBit/1.0', Accept: 'application/json' },
  });
  if (!r.ok) throw new Error('upstream ' + r.status);
  return r.json();
}`,
`async function bxJson(url, ms) {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(ms || 5000),
    headers: { 'User-Agent': 'GexaBit/1.0', Accept: 'application/json' },
  });
  if (!r.ok) throw new Error('upstream ' + r.status);
  return r.json();
}

/* 400/404 = "символа нет на бирже", а не "биржа недоступна" */
const BX_BIN_NO = new Map();
async function bxTry(url, ms) {
  try {
    const r = await fetch(url, {
      signal: AbortSignal.timeout(ms || 5000),
      headers: { 'User-Agent': 'GexaBit/1.0', Accept: 'application/json' },
    });
    if (!r.ok) return { ok: false, status: r.status, d: null };
    return { ok: true, status: r.status, d: await r.json() };
  } catch (e) {
    return { ok: false, status: 0, d: null };
  }
}`,
'bxTry + негативный кэш');

S.sub(
`  if (Date.now() > BX_BIN_DEAD) {
    let alive = false;
    for (const host of BX_HOSTS) {
      try {
        let u = host + '/klines?symbol=' + encodeURIComponent(sym) + '&interval=' + biv + '&limit=' + limit;
        if (endTime) u += '&endTime=' + endTime;
        const d = await bxJson(u, 2500);
        if (Array.isArray(d) && d.length) {
          const c = bxClean(d.map((k) => [k[0], k[1], k[2], k[3], k[4], k[5]]));
          if (c.length) { alive = true; return c; }
        }
      } catch (e) {}
    }
    if (!alive) BX_BIN_DEAD = Date.now() + 60000;
  }`,
`  const binListed = !(BX_BIN_NO.get(sym) && Date.now() - BX_BIN_NO.get(sym) < 600000);
  if (binListed && Date.now() > BX_BIN_DEAD) {
    let hard = false;
    for (const host of BX_HOSTS) {
      let u = host + '/klines?symbol=' + encodeURIComponent(sym) + '&interval=' + biv + '&limit=' + limit;
      if (endTime) u += '&endTime=' + endTime;
      const r = await bxTry(u, 3000);
      if (r.ok && Array.isArray(r.d) && r.d.length) {
        const c = bxClean(r.d.map((k) => [k[0], k[1], k[2], k[3], k[4], k[5]]));
        if (c.length) return c;
      } else if (!r.ok && r.status === 400) { BX_BIN_NO.set(sym, Date.now()); break; }
      else if (!r.ok) hard = true;
    }
    if (hard) BX_BIN_DEAD = Date.now() + 60000;
  }`,
'klines: мягкий Binance');

S.sub(
`  } catch (e) {}
  return [];
}

async function bxBybitAll() {`,
`  } catch (e) {}
  try { const cg = await bxCgKlines(sym, biv, limit); if (cg.length) return cg; } catch (e) {}
  return [];
}

const BX_CG_FAIL = new Map();
const BX_CG_STEP = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 };
let BX_CG_IN = 0;
async function bxCgGate(fn) {
  const t0 = Date.now();
  while (BX_CG_IN >= 3 && Date.now() - t0 < 4000) await new Promise((r) => setTimeout(r, 120));
  BX_CG_IN++;
  try { return await fn(); } finally { BX_CG_IN--; }
}

/* последний рубеж: market_chart по id монеты, агрегация в нужный интервал */
async function bxCgKlines(sym, iv, limit) {
  const b = String(sym).replace(/USDT$/, '');
  if (BX_CG_FAIL.has(b) && Date.now() - BX_CG_FAIL.get(b) < 300000) return [];
  let c = null;
  try { const m = await bxCgMap(); c = m.get(b) || null; } catch (e) {}
  if (!c || !c.id) { BX_CG_FAIL.set(b, Date.now()); return []; }
  const step = BX_CG_STEP[iv] || 900;
  const key = 'cgk|' + c.id + '|' + step;
  const cached = BX_CACHE.get(key);
  if (cached && Date.now() - cached.t < 60000) return cached.d;
  const days = Math.max(1, Math.min(90, Math.ceil((step * limit) / 86400) + 1));
  try {
    const d = await bxCgGate(() => bxJson('https://api.coingecko.com/api/v3/coins/' + encodeURIComponent(c.id) + '/market_chart?vs_currency=usd&days=' + days, 9000));
    const prices = d && Array.isArray(d.prices) ? d.prices : [];
    const bucket = new Map();
    for (const row of prices) {
      const ms = Number(row[0]), v = bxNum(row[1]);
      if (!isFinite(ms) || !(v > 0)) continue;
      const t = Math.floor(ms / 1000 / step) * step;
      const cur = bucket.get(t);
      if (!cur) bucket.set(t, { o: v, h: v, l: v, c: v });
      else { if (v > cur.h) cur.h = v; if (v < cur.l) cur.l = v; cur.c = v; }
    }
    const rows = bxClean([...bucket.entries()].sort((a, b2) => a[0] - b2[0])
      .map(([t, k]) => [t * 1000, k.o, k.h, k.l, k.c, 0])).slice(-limit);
    if (rows.length) { BX_CACHE.set(key, { t: Date.now(), d: rows }); BX_CG_FAIL.delete(b); }
    else BX_CG_FAIL.set(b, Date.now());
    return rows;
  } catch (e) { BX_CG_FAIL.set(b, Date.now()); return []; }
}

async function bxBybitAll() {`,
'klines: CoinGecko fallback');

S.sub(
`  if (Date.now() > BX_BIN_DEAD) {
    try {
      const q = encodeURIComponent(JSON.stringify(syms));
      const u = win ? BX_HOSTS[0] + '/ticker?symbols=' + q + '&windowSize=' + win : BX_HOSTS[0] + '/ticker/24hr?symbols=' + q;
      const d = await bxJson(u, 4000);
      if (Array.isArray(d)) d.forEach(push);
    } catch (e) { BX_BIN_DEAD = Date.now() + 60000; }
  }`,
`  if (Date.now() > BX_BIN_DEAD) {
    const rows = await bxBinTickers(syms, win);
    rows.forEach(push);
  }`,
'tickers: батч');

S.sub(
`async function bxTickers(syms, win) {`,
`async function bxBinTickers(syms, win) {
  const live = syms.filter((s) => !(BX_BIN_NO.get(s) && Date.now() - BX_BIN_NO.get(s) < 600000));
  const out = [];
  if (!live.length) return out;
  const q = encodeURIComponent(JSON.stringify(live));
  const u = win ? BX_HOSTS[0] + '/ticker?symbols=' + q + '&windowSize=' + win : BX_HOSTS[0] + '/ticker/24hr?symbols=' + q;
  const r = await bxTry(u, 5000);
  if (r.ok) return Array.isArray(r.d) ? r.d : out;
  if (r.status !== 400) { BX_BIN_DEAD = Date.now() + 60000; return out; }
  await bxPool(live, 6, async (s) => {
    const rr = await bxTry(BX_HOSTS[0] + (win ? '/ticker?symbol=' + s + '&windowSize=' + win : '/ticker/24hr?symbol=' + s), 4000);
    if (!rr.ok) { BX_BIN_NO.set(s, Date.now()); return; }
    if (rr.d && rr.d.symbol) out.push(rr.d);
  });
  return out;
}

async function bxTickers(syms, win) {`,
'tickers: bxBinTickers');

S.sub(
`        push({
          symbol: s, lastPrice: String(c.current_price), priceChangePercent: String(bxNum(pct)),
          highPrice: String(bxNum(c.high_24h) || c.current_price), lowPrice: String(bxNum(c.low_24h) || c.current_price),
          quoteVolume: String(bxNum(c.total_volume)), volume: String(bxNum(c.total_volume) / Math.max(1, bxNum(c.current_price))), openPrice: String(c.current_price),
        });`,
`        const hi = bxNum(c.high_24h), lo = bxNum(c.low_24h);
        const qv = bxNum(c.total_volume) || bxNum(c.volume) * bxNum(c.current_price);
        push({
          symbol: s, lastPrice: String(c.current_price), priceChangePercent: String(bxNum(pct)),
          highPrice: String(hi > 0 ? hi : c.current_price), lowPrice: String(lo > 0 ? lo : c.current_price),
          quoteVolume: String(qv), volume: String(qv / Math.max(1, bxNum(c.current_price))), openPrice: String(c.current_price),
        });`,
'tickers: 24h high/low/volume');

S.sub(
`<script src="/gexa-fix.js?v=1"></script>\\n</body>`,
`<script src="/gexa-fix.js?v=1"></script>\\n<script src="/gexa-chart3.js?v=1"></script>\\n</body>`,
'inject: gexa-chart3.js');
S.save();

/* ============================== ops.js ============================== */
stage(OPS);
const O = mk(OPS, 'ops');
O.sub(
`    const seenNow = () => Number(((window.RAW_T || {})[sym] || {}).last) || Number((tickers[currentPair] || {}).lastPrice) || 0;`,
`    const seenNow = () => Number((tickers[currentPair] || {}).lastPrice) || Number(((window.RAW_T || {})[sym] || {}).last) || 0;`,
'seen = отображаемая цена');
O.save();

/* =========================== index.html =========================== */
stage(INDEX);
const I = mk(INDEX, 'index');
I.sub(
` var at=Number(s.at)||0;
 if(at>1e11)at=at/1000;
 var a=at?(at-sec):(Date.now()/1000-sec);`,
` var at=Number(s.at)||0;
 if(at>1e11)at=at/1000;
 var a=at?at/1000:(Date.now()/1000);`,
'shiftAnchor: без -sec');
I.sub(
` var tgt=1+pct/100,k=p+'|'+pct+'|'+s.sec;
 if(!SHIFT_T0[k])SHIFT_T0[k]=Date.now();
 var u=(Date.now()-SHIFT_T0[k])/SHIFT_ANIM_MS;
 if(u>=1)return tgt;
 if(u<0)u=0;
 return 1+(tgt-1)*(1-Math.pow(1-u,3));`,
` var sec=Math.max(1,Number(s.sec)||1);
 var u=(Date.now()/1000-shiftAnchor(p,s))/sec;
 if(u<=0)return 1;
 if(u>=1)return 1+pct/100;
 return 1+(pct/100)*u;`,
'shiftF: линейно как сервер');
I.sub(
` var now=Date.now();
 for(var p in SHIFT){
  var s=SHIFT[p];if(!s||!Number(s.pct))continue;
  var t0=SHIFT_T0[p+'|'+s.pct+'|'+s.sec];
  if(!t0||now-t0<SHIFT_ANIM_MS)return true;
 }
 return false;`,
` for(var p in SHIFT){
  var s=SHIFT[p];if(!s||!Number(s.pct))continue;
  var u=(Date.now()/1000-shiftAnchor(p,s))/Math.max(1,Number(s.sec)||1);
  if(u<1)return true;
 }
 return false;`,
'shiftAnimating: по окну сдвига');
I.save();

/* ====================== клиентский движок графика ====================== */
const CLIENT_SRC = `/* GexaBit chart engine v3 — реальные данные по каждой паре, один масштаб */
(function () {
  'use strict';
  if (window.__GXC3__) return;
  window.__GXC3__ = 1;

  var LC = window.LC;
  var S = {
    bars: [], chart: null, cand: null, vol: null, timer: 0, epoch: 0, loading: false,
    reachedStart: false, startSec: 0, oldest: 0, lastFetch: 0, follow: true,
    paintKey: '', paintLen: 0, lib: 0, repAt: 0
  };
  var MAXB = 20000, BATCH = 400, INIT = 300;

  function n(x) { var v = Number(x); return isFinite(v) ? v : 0; }
  function ivs() { return (window.IV_SEC && IV_SEC[interval]) || 900; }
  function pair() { return String(window.currentPair || '').toUpperCase(); }
  function mult() {
    var m = 1;
    try { m = n(pairFactor(currentPair)) * n(shiftF(currentPair)); } catch (e) { m = 1; }
    return m > 0 && isFinite(m) ? m : 1;
  }
  function skey() { try { return shiftKey(); } catch (e) { return '0'; } }
  function rawPrice() {
    var sym = pair().slice(0, -4);
    var r = n(((window.RAW_T || {})[sym] || {}).last);
    if (r > 0) return r;
    var t = n(((window.tickers || {})[pair()] || {}).lastPrice);
    return t > 0 ? t / mult() : 0;
  }
  function setBars(a) { S.bars = a; LC.candles = a; }
  function clean(arr) {
    var out = [], last = -1, horizon = Math.floor(Date.now() / 1000) + 3 * 3600;
    for (var i = 0; i < (arr || []).length; i++) {
      var b = arr[i];
      if (!b) continue;
      var t = Math.floor(n(b.time));
      if (t <= last || t > horizon) continue;
      var o = n(b.open), h = n(b.high), l = n(b.low), c = n(b.close);
      if (!(o > 0) || !(c > 0) || !(h > 0) || !(l > 0)) continue;
      last = t;
      out.push({ time: t, open: o, high: Math.max(h, o, c), low: Math.min(l, o, c), close: c, volume: Math.max(0, n(b.volume)) });
    }
    return out;
  }
  function fill(arr) {
    var iv = ivs();
    if (!arr.length) return arr;
    var out = [arr[0]], gaps = 0;
    for (var i = 1; i < arr.length; i++) {
      var p = out[out.length - 1], t = arr[i].time;
      var miss = Math.round((t - p.time) / iv) - 1;
      if (miss > 0 && miss < 400) {
        gaps += miss;
        for (var g = 1; g <= miss; g++) {
          var c = p.close + (arr[i].open - p.close) * (g / (miss + 1));
          out.push({ time: p.time + g * iv, open: c, high: c, low: c, close: c, volume: 0 });
        }
      }
      out.push(arr[i]);
    }
    return gaps > arr.length * 3 ? arr : out;
  }
  function merge(fresh) {
    var map = {}, i;
    var keep = LC.last ? { time: LC.last.time, close: LC.last.close, high: LC.last.high, low: LC.last.low } : null;
    for (i = 0; i < S.bars.length; i++) map[S.bars[i].time] = S.bars[i];
    for (i = 0; i < fresh.length; i++) map[fresh[i].time] = fresh[i];
    var out = Object.keys(map).map(Number).sort(function (a, b) { return a - b; }).map(function (t) { return map[t]; });
    if (out.length > MAXB) out = out.slice(out.length - MAXB);
    if (keep && map[keep.time]) {
      var lb = map[keep.time];
      lb.close = keep.close;
      if (keep.high > lb.high) lb.high = keep.high;
      if (keep.low < lb.low) lb.low = keep.low;
    }
    setBars(fill(out));
    LC.last = S.bars[S.bars.length - 1];
    LC.barTime = LC.last.time;
  }
  function rng(seed) {
    var h = 2166136261;
    for (var i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
    return function () {
      h += 0x6D2B79F5; var t = h;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function seedNow() {
    var p = rawPrice() || 1, iv = ivs(), cnt = INIT, r = rng(pair() + '|' + interval);
    var sig = 0.002 * Math.sqrt(iv / 3600) + 0.0002;
    var nowB = Math.floor(Date.now() / 1000 / iv) * iv;
    var bars = [], price = p;
    for (var i = 0; i < cnt; i++) {
      var o = price, c = o * (1 + (r() - 0.5) * 2 * sig);
      bars.push({ time: nowB - (cnt - 1 - i) * iv, open: o, high: Math.max(o, c) * (1 + r() * sig), low: Math.min(o, c) * (1 - r() * sig), close: c, volume: 0 });
      price = c;
    }
    var k = p > 0 && price > 0 ? p / price : 1;
    for (var j = 0; j < cnt; j++) { var b = bars[j]; b.open *= k; b.high *= k; b.low *= k; b.close *= k; }
    setBars(bars);
    LC.last = bars[bars.length - 1];
    LC.realSeed = false;
    LC.barTime = LC.last.time;
    S.oldest = bars[0].time;
    try { lcCacheSet(bars, false); } catch (e) {}
    paint(false);
  }
  function bound() {
    var iv = ivs();
    var list = (window.BINANCE_LISTING || {})[pair()] || 0;
    if (!list || list > Date.now()) list = Date.now() - 400 * 86400000;
    S.startSec = Math.ceil(list / 1000 / iv) * iv;
  }
  function follow() {
    if (!S.chart || !S.bars.length) return;
    var n2 = S.bars.length;
    try { S.chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n2 - 120), to: n2 + 2 }); } catch (e) {}
  }
  function legend(bar) {
    var el = document.getElementById('lcLegend');
    if (!el) return;
    if (!bar) { el.innerHTML = '<span style="color:#b2b5be">Loading market data…</span>'; return; }
    var m = mult();
    var o = bar.open * m, h = bar.high * m, l = bar.low * m, c = bar.close * m;
    var pct = o ? (c - o) / o * 100 : 0;
    el.innerHTML = '<span style="color:#d1d4dc;font-weight:600">' + pair().slice(0, -4) + '/USDT · ' + interval + ' · GEXABIT</span><br>'
      + '<span style="color:#b2b5be">O ' + numP(o) + '&nbsp;&nbsp;H ' + numP(h) + '&nbsp;&nbsp;L ' + numP(l) + '&nbsp;&nbsp;C ' + numP(c) + '&nbsp;&nbsp;</span>'
      + '<span style="color:' + (c >= o ? '#089981' : '#f23645') + '">' + (pct >= 0 ? '+' : '') + fmt(pct, 2) + '%</span>';
  }
  function paint(keep) {
    if (!S.cand || !S.bars.length) return;
    var m = mult(), bars = S.bars, n2 = bars.length;
    var out = new Array(n2), vol = new Array(n2);
    for (var i = 0; i < n2; i++) {
      var b = bars[i];
      out[i] = { time: b.time, open: b.open * m, high: b.high * m, low: b.low * m, close: b.close * m };
      vol[i] = { time: b.time, value: b.volume, color: b.close >= b.open ? 'rgba(8,153,129,0.35)' : 'rgba(242,54,69,0.35)' };
    }
    try { S.cand.setData(out); S.vol.setData(vol); } catch (e) {}
    S.paintLen = n2;
    S.paintKey = pair() + '|' + m + '|' + skey();
    S.repAt = Date.now();
    if (S.follow && !keep) follow();
    legend(LC.last);
  }
  function tick() {
    if (!S.chart || !S.bars.length) return;
    var p = rawPrice();
    if (!(p > 0)) return;
    var iv = ivs(), now = Math.floor(Date.now() / 1000 / iv) * iv;
    var last = S.bars[S.bars.length - 1];
    var gap = now - last.time;
    if (gap >= iv) {
      var b = { time: now, open: last.close, high: last.close, low: last.close, close: last.close, volume: 0 };
      S.bars.push(b);
      last = b;
      if (S.bars.length > MAXB) S.bars.splice(0, S.bars.length - MAXB);
    }
    var px = p * (1 + (Math.random() - 0.5) * 0.0004);
    if (px > last.high) last.high = px;
    if (px < last.low) last.low = px;
    last.close = px;
    var m = mult();
    try { S.cand.update({ time: last.time, open: last.open * m, high: last.high * m, low: last.low * m, close: last.close * m }); } catch (e) {}
    LC.last = last;
    S.paintLen = S.bars.length;
    var el = document.getElementById('livePrice');
    if (el) el.textContent = fmtP(last.close * m);
    if (gap > iv * 3) load(false);
  }
  async function load(initial) {
    if (!S.chart || S.loading) return;
    if (!initial && Date.now() - S.lastFetch < 15000) return;
    var ep = S.epoch, sym = pair(), biv = (window.KLINE_IV && KLINE_IV[interval]) || '15m';
    var want = initial ? INIT : 200, raw = [], end = 0, guard = 0;
    S.loading = true;
    S.lastFetch = Date.now();
    try {
      while (raw.length < want && guard++ < 6) {
        var u = '/api/bx/klines?symbol=' + sym + '&interval=' + biv + '&limit=' + Math.min(1000, want - raw.length);
        if (end) u += '&endTime=' + end;
        var res = await fetch(u);
        if (ep !== S.epoch) { S.loading = false; return; }
        if (!res.ok) break;
        var d = await res.json();
        if (!Array.isArray(d) || !d.length || !Array.isArray(d[0])) break;
        for (var i = 0; i < d.length; i++) {
          var k = d[i];
          raw.push({ time: Math.floor(n(k[0]) / 1000), open: n(k[1]), high: n(k[2]), low: n(k[3]), close: n(k[4]), volume: n(k[5]) });
        }
        end = Math.floor(n(d[0][0])) - 1;
        if (d.length < Math.min(1000, want - raw.length)) break;
      }
    } catch (e) {}
    if (ep !== S.epoch) { S.loading = false; return; }
    S.loading = false;
    raw = clean(raw);
    if (raw.length < 5) { if (S.bars.length < 5) seedNow(); return; }
    if (raw.length > MAXB) raw = raw.slice(raw.length - MAXB);
    var keepView = !S.follow;
    if (S.bars.length > 10) merge(raw);
    else setBars(fill(raw));
    S.oldest = S.bars[0].time;
    S.reachedStart = false;
    LC.realSeed = true;
    bound();
    paint(keepView);
    try { lcCacheSet(S.bars, true); } catch (e) {}
  }
  function older() {
    if (!S.chart || S.loading || S.reachedStart || !S.bars.length) return;
    var ep = S.epoch, iv = ivs(), biv = (window.KLINE_IV && KLINE_IV[interval]) || '15m';
    var to = S.oldest - iv, from = Math.max(S.startSec, to - (BATCH - 1) * iv);
    if (to <= S.startSec) { S.reachedStart = true; return; }
    S.loading = true;
    fetch('/api/bx/klines?symbol=' + pair() + '&interval=' + biv + '&endTime=' + (to * 1000) + '&limit=' + BATCH)
      .then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .then(function (d) {
        if (ep !== S.epoch) { S.loading = false; return; }
        if (!Array.isArray(d) || !d.length) throw 0;
        var add = clean(d.map(function (k) {
          return { time: Math.floor(n(k[0]) / 1000), open: n(k[1]), high: n(k[2]), low: n(k[3]), close: n(k[4]), volume: n(k[5]) };
        }));
        if (!add.length) throw 0;
        var map = {}, prevOldest = S.oldest;
        S.bars.forEach(function (b) { map[b.time] = b; });
        add.forEach(function (b) { map[b.time] = b; });
        var merged = Object.keys(map).map(Number).sort(function (a, b) { return a - b; }).map(function (t) { return map[t]; });
        setBars(fill(merged));
        S.oldest = S.bars[0].time;
        S.reachedStart = S.oldest >= prevOldest || from <= S.startSec;
        S.loading = false;
        paint(true);
      })
      .catch(function () {
        if (ep !== S.epoch) return;
        S.loading = false;
        S.reachedStart = from <= S.startSec;
      });
  }
  function stop() {
    S.epoch++;
    if (S.timer) { clearInterval(S.timer); S.timer = 0; }
    if (LC.timer) { clearInterval(LC.timer); LC.timer = 0; }
    S.chart = S.cand = S.vol = null;
    LC.running = false;
    if (LC.ro) { try { LC.ro.disconnect(); } catch (e) {} LC.ro = null; }
    if (LC.chart) { try { LC.chart.remove(); } catch (e) {} }
    LC.chart = LC.cand = LC.vol = null;
  }
  function init() {
    var box = document.getElementById('liveChartBox');
    if (!box) return;
    var TVL = window.LightweightCharts;
    if (!TVL) {
      box.innerHTML = '<p class="muted" style="padding:22px 12px;font-size:13px">Loading chart…</p>';
      var sc = document.createElement('script');
      sc.src = '/lwc.js?r=' + (++S.lib);
      sc.onload = function () { if (window.LightweightCharts) init(); };
      sc.onerror = function () { if (S.lib < 4) setTimeout(init, 800); };
      document.head.appendChild(sc);
      return;
    }
    stop();
    setBars([]);
    S.follow = true; S.reachedStart = false; S.loading = false; S.paintLen = 0; S.paintKey = ''; S.repAt = 0;
    LC.chart = TVL.createChart(box, {
      width: box.clientWidth, height: box.clientHeight,
      layout: { background: { type: 'solid', color: '#131722' }, textColor: '#b2b5be', fontFamily: "'Trebuchet MS', Verdana, sans-serif", fontSize: 11 },
      grid: { vertLines: { color: '#2a2e39' }, horzLines: { color: '#2a2e39' } },
      rightPriceScale: { borderColor: '#2a2e39', scaleMargins: { top: 0.08, bottom: 0.26 } },
      timeScale: { borderColor: '#2a2e39', timeVisible: true, secondsVisible: false, rightOffset: 3, barSpacing: 8, minBarSpacing: 0.5 },
      crosshair: { mode: TVL.CrosshairMode.Normal },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: true },
      localization: { priceFormatter: function (p) { return numP(p); } }
    });
    LC.cand = LC.chart.addCandlestickSeries({ upColor: '#089981', downColor: '#f23645', borderUpColor: '#089981', borderDownColor: '#f23645', wickUpColor: '#089981', wickDownColor: '#f23645' });
    LC.vol = LC.chart.addHistogramSeries({ priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
    LC.chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 }, visible: false, borderVisible: false });
    S.chart = LC.chart; S.cand = LC.cand; S.vol = LC.vol;
    LC.running = true;
    LC.timer = setInterval(tick, Math.max(150, Math.min(500, ivs() * 1000 / 4)));
    S.timer = LC.timer;
    legend(null);
    var cached = null;
    try { cached = lcCacheGet(); } catch (e) {}
    if (cached && cached.t && cached.t.length > 10) {
      setBars(clean(cached.t));
      LC.last = S.bars[S.bars.length - 1] || null;
      S.oldest = S.bars.length ? S.bars[0].time : 0;
      bound();
      paint(false);
    }
    LC.chart.subscribeCrosshairMove(function (p) {
      if (!p || !p.time) { legend(LC.last); return; }
      var d = p.seriesData.get(LC.cand);
      var m = mult();
      if (d) legend({ open: d.open / m, high: d.high / m, low: d.low / m, close: d.close / m });
    });
    LC.chart.timeScale().subscribeVisibleTimeRangeChange(function (r) {
      if (!r) return;
      S.follow = r.to >= S.bars.length - 3;
      if (S.loading || S.reachedStart) return;
      if (r.from <= S.oldest + ivs() * 3) older();
    });
    if (window.ResizeObserver) {
      LC.ro = new ResizeObserver(function () { if (LC.chart) LC.chart.applyOptions({ width: box.clientWidth, height: box.clientHeight }); });
      LC.ro.observe(box);
    }
    if (!S.bars.length) seedNow();
    load(true);
  }

  window.initLiveChart = init;
  window.lcStop = stop;
  window.lcTick = tick;
  window.lcLoadReal = load;
  window.lcLoadOlder = older;
  window.lcPaintAll = paint;
  window.lcLegend = legend;
  window.lcSeed = seedNow;
  window.lcApplyData = function (keep) { paint(!!keep); };
  window.lcMaybeReseed = function () { if (S.chart && !S.loading) load(false); };
  window.lcRepaint = function () {
    if (!S.chart) return;
    if (pair() + '|' + mult() + '|' + skey() === S.paintKey) return;
    if (Date.now() - S.repAt < 250) return;
    paint(true);
  };
  window.lcUpdate = function (px) {
    px = n(px);
    if (!(px > 0) || !S.bars.length) return;
    var last = S.bars[S.bars.length - 1], m = mult();
    if (px > last.high) last.high = px;
    if (px < last.low) last.low = px;
    last.close = px;
    try { S.cand.update({ time: last.time, open: last.open * m, high: last.high * m, low: last.low * m, close: last.close * m }); } catch (e) {}
  };

  var prevUPP = window.updatePagePrice;
  window.updatePagePrice = function () {
    try { if (typeof prevUPP === 'function') prevUPP(); } catch (e) {}
    var since = Date.now() / 1000 - 86400, hi = 0, lo = 0;
    for (var i = S.bars.length - 1; i >= 0; i--) {
      var b = S.bars[i];
      if (b.time < since) break;
      if (!hi || b.high > hi) hi = b.high;
      if (!lo || b.low < lo) lo = b.low;
    }
    var m = mult();
    var eHi = document.getElementById('high24'), eLo = document.getElementById('low24'), eV = document.getElementById('vol24');
    if (eHi && hi) eHi.textContent = fmtP(hi * m);
    if (eLo && lo) eLo.textContent = fmtP(lo * m);
    if (eV) {
      var tk = (window.tickers || {})[pair()] || {};
      var v = n(tk.quoteVolume) || n(tk.volume) * n(tk.lastPrice);
      eV.textContent = v > 0 ? fmt(v, 0) + ' USD' : '—';
    }
  };
})();
`;

if (clientExisted) stage(CLIENT);
fs.writeFileSync(CLIENT, CLIENT_SRC);
console.log('+ public/gexa-chart3.js');

/* =========================== проверки =========================== */
if (miss) { console.error('\n' + miss + ' якор(ей) не найдено — откат.'); restore(); process.exit(1); }
for (const f of [SERVER, OPS, CLIENT]) {
  try { execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' }); }
  catch (e) { console.error('!! синтаксис: ' + f + '\n' + e.stderr.toString()); restore(); process.exit(1); }
}
console.log('\nOK. Правок: ' + hit + '. Синтаксис чистый. Дальше: pm2 restart gexabit');