#!/usr/bin/env node
/* GexaBit — единый патч: графики + иконки + бай/селл.
   Запуск: node fix-all.js        Откат: node fix-all.js --revert */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const R = __dirname;
const IDX = path.join(R, 'public', 'index.html');
const SRV = path.join(R, 'server.js');
const SEC = path.join(R, 'security.js');
const TIK = path.join(R, 'tickers.js');
const UIF = path.join(R, 'ui-fix.js');
const ICONS = path.join(R, 'public', 'token-icons.js');
const GXF = path.join(R, 'public', 'gexa-fix.js');
const LWC = path.join(R, 'public', 'lwc.js');
const BAK = (f) => f + '.bak-all';

const die = (m) => { console.error('✗ ' + m); process.exit(1); };
const ok = (m) => console.log('✓ ' + m);
const warn = (m) => console.log('… ' + m);
const keep = (f) => { if (fs.existsSync(f) && !fs.existsSync(BAK(f))) fs.copyFileSync(f, BAK(f)); };

for (const f of [IDX, SRV, SEC, TIK, UIF, ICONS]) if (!fs.existsSync(f)) die('нет ' + f + ' — запускай из /opt/gexabit');

/* ---------------- откат ---------------- */
if (process.argv.includes('--revert')) {
  for (const f of [IDX, SRV, SEC, TIK, UIF, ICONS]) {
    if (fs.existsSync(BAK(f))) { fs.copyFileSync(BAK(f), f); console.log('↩ ' + path.basename(f)); }
  }
  for (const f of [GXF, LWC]) if (fs.existsSync(f)) { fs.unlinkSync(f); console.log('− ' + path.basename(f)); }
  try { execFileSync('systemctl', ['restart', 'gexabit'], { stdio: 'inherit' }); } catch (e) {}
  console.log('Готово. Ctrl+F5.');
  process.exit(0);
}

/* =======================================================================
   1. SERVER — прокси рынка v2 + прокси иконок
   ======================================================================= */
let srv = fs.readFileSync(SRV, 'utf8');
const srv0 = srv;

const BX_BLOCK = String.raw`
/* GX-BX-V2 — прокси рынка: Binance → Bybit → OKX → Gate → CoinGecko. Плюс /api/icon. */
const BX_HOSTS = ['https://api.binance.com/api/v3', 'https://data-api.binance.vision/api/v3'];
const BX_CACHE = new Map();
const BX_TTL = 5000;
const BX_IV = { '1s': '1m', '1m': '1m', '5m': '5m', '15m': '15m', '1h': '1h', '4h': '4h', '1d': '1d' };
const BX_BYBIT = { '1m': '1', '5m': '5', '15m': '15', '1h': '60', '4h': '240', '1d': 'D' };
const BX_OKX = { '1m': '1m', '5m': '5m', '15m': '15m', '1h': '1H', '4h': '4H', '1d': '1D' };
const BX_RE = /^[A-Z0-9]{2,15}USDT$/;
const BX_STABLE = { USDT: 1, USDC: 1, FDUSD: 1, TUSD: 1, DAI: 1, BUSD: 1, PYUSD: 1, USDE: 1, USDS: 1 };
let BX_BIN_DEAD = 0;
let BX_BYBIT_ALL = { at: 0, map: new Map() };
let BX_CG = { at: 0, map: new Map() };

const bxNum = (x) => { const n = Number(x); return isFinite(n) ? n : 0; };

async function bxJson(url, ms) {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(ms || 5000),
    headers: { 'User-Agent': 'GexaBit/1.0', Accept: 'application/json' },
  });
  if (!r.ok) throw new Error('upstream ' + r.status);
  return r.json();
}

/* приводит любые свечи к [t, o, h, l, c, v] в возрастающем порядке, без дыр и мусора */
function bxClean(rows) {
  const out = [], seen = Object.create(null);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;
    const t = Number(r[0]);
    if (!isFinite(t) || t <= 0 || seen[t]) continue;
    const o = bxNum(r[1]), c = bxNum(r[4]);
    let h = bxNum(r[2]), l = bxNum(r[3]);
    if (!(o > 0) || !(c > 0) || !(h > 0) || !(l > 0)) continue;
    if (h < o || h < c) h = Math.max(o, c);
    if (l > o || l > c) l = Math.min(o, c);
    seen[t] = 1;
    out.push([t, o, h, l, c, Math.max(0, bxNum(r[5]))]);
  }
  out.sort((a, b) => a[0] - b[0]);
  return out;
}

async function bxKlines(sym, iv, limit, endTime) {
  const biv = BX_IV[iv] || '1h';
  if (Date.now() > BX_BIN_DEAD) {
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
  }
  try {
    let u = 'https://api.bybit.com/v5/market/kline?category=spot&symbol=' + encodeURIComponent(sym) + '&interval=' + (BX_BYBIT[biv] || '60') + '&limit=' + Math.min(1000, limit);
    if (endTime) u += '&end=' + endTime;
    const d = await bxJson(u, 4000);
    const list = d && d.result && d.result.list;
    if (Array.isArray(list) && list.length) {
      const c = bxClean(list.map((k) => [Number(k[0]), k[1], k[2], k[3], k[4], k[5]]));
      if (c.length) return c;
    }
  } catch (e) {}
  try {
    const b = sym.replace(/USDT$/, '');
    const d = await bxJson('https://www.okx.com/api/v5/market/history-candles?instId=' + b + '-USDT&bar=' + (BX_OKX[biv] || '1H') + '&limit=' + Math.min(100, limit), 4000);
    const list = d && d.data;
    if (Array.isArray(list) && list.length) {
      const c = bxClean(list.map((k) => [Number(k[0]), k[1], k[2], k[3], k[4], k[5]]));
      if (c.length) return c;
    }
  } catch (e) {}
  try {
    const b = sym.replace(/USDT$/, '');
    const d = await bxJson('https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=' + b + '_USDT&interval=' + biv + '&limit=' + Math.min(100, limit), 4000);
    if (Array.isArray(d) && d.length) {
      /* Gate: [ts, quoteVol, close, high, low, open, baseVol] */
      const c = bxClean(d.map((k) => [Number(k[0]) * 1000, k[5], k[3], k[4], k[2], k[6] || k[1]]));
      if (c.length) return c;
    }
  } catch (e) {}
  return [];
}

async function bxBybitAll() {
  if (BX_BYBIT_ALL.map.size && Date.now() - BX_BYBIT_ALL.at < 5000) return BX_BYBIT_ALL.map;
  const map = new Map();
  try {
    const d = await bxJson('https://api.bybit.com/v5/market/tickers?category=spot', 6000);
    const list = d && d.result && d.result.list;
    if (Array.isArray(list)) for (const r of list) {
      if (!r || !r.symbol) continue;
      if (!(bxNum(r.lastPrice) > 0)) continue;
      map.set(String(r.symbol).toUpperCase(), r);
    }
  } catch (e) {}
  if (map.size) BX_BYBIT_ALL = { at: Date.now(), map };
  return map.size ? map : BX_BYBIT_ALL.map;
}

async function bxCgMap() {
  if (BX_CG.map.size && Date.now() - BX_CG.at < 600000) return BX_CG.map;
  const map = new Map();
  for (let p = 1; p <= 4; p++) {
    try {
      const d = await bxJson('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=' + p + '&price_change_percentage=7d', 7000);
      if (!Array.isArray(d) || !d.length) break;
      for (const c of d) {
        const s = String(c.symbol || '').toUpperCase();
        if (s && bxNum(c.current_price) > 0 && !map.has(s)) map.set(s, c);
      }
    } catch (e) { break; }
  }
  if (map.size) BX_CG = { at: Date.now(), map };
  return BX_CG.map;
}

async function bxPool(list, n, fn) {
  let i = 0;
  const workers = [];
  for (let k = 0; k < Math.min(n, list.length); k++) {
    workers.push((async () => { while (i < list.length) { const x = list[i++]; try { await fn(x); } catch (e) {} } })());
  }
  await Promise.all(workers);
}

async function bxTickers(syms, win) {
  const out = [];
  const have = new Set();
  const push = (row) => { if (!row || have.has(row.symbol)) return; have.add(row.symbol); out.push(row); };

  if (Date.now() > BX_BIN_DEAD) {
    try {
      const q = encodeURIComponent(JSON.stringify(syms));
      const u = win ? BX_HOSTS[0] + '/ticker?symbols=' + q + '&windowSize=' + win : BX_HOSTS[0] + '/ticker/24hr?symbols=' + q;
      const d = await bxJson(u, 4000);
      if (Array.isArray(d)) d.forEach(push);
    } catch (e) { BX_BIN_DEAD = Date.now() + 60000; }
  }

  if (!win && have.size < syms.length) {
    const all = await bxBybitAll();
    for (const s of syms) {
      if (have.has(s)) continue;
      const r = all.get(s);
      if (!r) continue;
      push({
        symbol: s, lastPrice: String(bxNum(r.lastPrice)),
        priceChangePercent: String(bxNum(r.price24hPcnt) * 100),
        highPrice: String(bxNum(r.highPrice24h)), lowPrice: String(bxNum(r.lowPrice24h)),
        quoteVolume: String(bxNum(r.turnover24h)), volume: String(bxNum(r.volume24h)),
      });
    }
  }

  const miss = syms.filter((s) => !have.has(s));
  if (miss.length) {
    await bxPool(miss, 8, async (s) => {
      const k = await bxKlines(s, win ? '1d' : '1h', win ? 8 : 24, 0);
      if (!k.length) return;
      const hi = Math.max.apply(null, k.map((x) => x[2]));
      const lo = Math.min.apply(null, k.map((x) => x[3]));
      const first = k[0][1], last = k[k.length - 1][4];
      push({
        symbol: s, lastPrice: String(last), highPrice: String(hi), lowPrice: String(lo),
        quoteVolume: String(k.reduce((a, x) => a + x[5] * x[4], 0)),
        priceChangePercent: first ? String(((last - first) / first) * 100) : '0',
      });
    });
  }

  const left = syms.filter((s) => !have.has(s));
  if (left.length) {
    const map = await bxCgMap();
    for (const s of left) {
      const b = s.slice(0, -4);
      const c = map.get(b);
      if (c) {
        const pct = win && c.price_change_percentage_7d_in_currency != null ? c.price_change_percentage_7d_in_currency : c.price_change_percentage_24h;
        push({
          symbol: s, lastPrice: String(c.current_price), priceChangePercent: String(bxNum(pct)),
          highPrice: String(bxNum(c.high_24h) || c.current_price), lowPrice: String(bxNum(c.low_24h) || c.current_price),
          quoteVolume: String(bxNum(c.total_volume)), openPrice: String(c.current_price),
        });
      } else if (BX_STABLE[b]) {
        push({ symbol: s, lastPrice: '1', priceChangePercent: '0', highPrice: '1', lowPrice: '1', quoteVolume: '0' });
      }
    }
  }
  return out;
}

app.get('/api/bx/exchangeInfo', async (req, res) => {
  if (BX_CACHE.has('ei') && Date.now() - BX_CACHE.get('ei').t < 3600000) return res.json(BX_CACHE.get('ei').d);
  for (const host of BX_HOSTS) {
    try {
      const d = await bxJson(host + '/exchangeInfo', 8000);
      if (d && Array.isArray(d.symbols)) { BX_CACHE.set('ei', { t: Date.now(), d }); return res.json(d); }
    } catch (e) {}
  }
  res.status(502).json({ error: 'upstream' });
});

const bxHandler = (sub) => async (req, res) => {
  try {
    const q = req.query || {};
    let body, key;
    if (sub === 'klines') {
      const sym = String(q.symbol || '').toUpperCase();
      if (!BX_RE.test(sym)) return res.status(400).json({ error: 'bad_symbol' });
      const limit = Math.min(1000, Math.max(1, parseInt(q.limit, 10) || 300));
      const end = parseInt(q.endTime, 10) || 0;
      const iv = BX_IV[String(q.interval || '1h')] ? String(q.interval || '1h') : '1h';
      key = 'k|' + sym + '|' + iv + '|' + limit + '|' + end;
      const hit = BX_CACHE.get(key);
      if (hit && Date.now() - hit.t < BX_TTL) { res.set('Cache-Control', 'public, max-age=5'); return res.json(hit.d); }
      body = await bxKlines(sym, iv, limit, end);
      if (!body.length) return res.status(502).json({ error: 'no_data' });
    } else {
      let syms = [];
      try { syms = JSON.parse(String(q.symbols || '[]')); } catch (e) { syms = []; }
      syms = (Array.isArray(syms) ? syms : []).map((s) => String(s).toUpperCase()).filter((s) => BX_RE.test(s)).slice(0, 100);
      if (!syms.length) return res.status(400).json({ error: 'bad_symbols' });
      const win = sub === 'ticker' ? String(q.windowSize || '7d') : '';
      key = 't|' + win + '|' + syms.join(',');
      const hit = BX_CACHE.get(key);
      if (hit && Date.now() - hit.t < (win ? 60000 : BX_TTL)) { res.set('Cache-Control', 'public, max-age=5'); return res.json(hit.d); }
      body = await bxTickers(syms, win);
      if (!body.length) body = [];
    }
    BX_CACHE.set(key, { t: Date.now(), d: body });
    if (BX_CACHE.size > 500) BX_CACHE.delete(BX_CACHE.keys().next().value);
    res.set('Cache-Control', 'public, max-age=5');
    res.json(body);
  } catch (e) {
    res.status(502).json({ error: 'upstream' });
  }
};

app.get('/api/bx/klines', bxHandler('klines'));
app.get('/api/bx/ticker/24hr', bxHandler('ticker/24hr'));
app.get('/api/bx/ticker', bxHandler('ticker'));

/* ---------- /api/icon: логотипы через сервер (CSP img-src self) ---------- */
const ICON_DIR = path.join(__dirname, 'icons-cache');
try { fs.mkdirSync(ICON_DIR, { recursive: true }); } catch (e) {}
const ICON_ALIAS = {
  GRAM: 'TON', '1000SATS': 'SATS', '1000PEPE': 'PEPE', '1000BONK': 'BONK',
  '1000FLOKI': 'FLOKI', '1000SHIB': 'SHIB', '1000XEC': 'XEC', '1MBABYDOGE': 'BABYDOGE',
  WBTC: 'BTC', WETH: 'ETH', LUNA2: 'LUNA',
};
const ICON_MISS = new Map();
let ICON_MAP = { at: 0, map: new Map() };

async function iconMap() {
  if (ICON_MAP.map.size && Date.now() - ICON_MAP.at < 21600000) return ICON_MAP.map;
  const map = new Map();
  for (let p = 1; p <= 4; p++) {
    try {
      const r = await fetch('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=' + p, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'GexaBit/1.0' } });
      if (!r.ok) break;
      const d = await r.json();
      if (!Array.isArray(d) || !d.length) break;
      for (const c of d) {
        const s = String(c.symbol || '').toUpperCase();
        if (s && c.image && !map.has(s)) map.set(s, c.image);
      }
    } catch (e) { break; }
  }
  if (map.size) ICON_MAP = { at: Date.now(), map };
  return ICON_MAP.map;
}

function iconSources(sym) {
  const l = String(sym).toLowerCase();
  return [
    'https://assets.coincap.io/assets/icons/' + l + '@2x.png',
    'https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/128/color/' + l + '.png',
    'https://cdn.jsdelivr.net/gh/spothq/cryptocurrency-icons@master/128/color/' + l + '.png',
    'https://bin.bnbstatic.com/static/assets/logos/' + encodeURIComponent(String(sym).toUpperCase()) + '.png',
  ];
}

app.get('/api/icon/:sym', async (req, res) => {
  const clean = String(req.params.sym || '').toUpperCase().replace(/\.[A-Z0-9]+$/, '').replace(/[^A-Z0-9]/g, '').slice(0, 16);
  if (!clean) return res.status(400).end();
  const sym = ICON_ALIAS[clean] ? String(ICON_ALIAS[clean]).toUpperCase() : clean;
  const file = path.join(ICON_DIR, sym + '.img');
  const ctFile = path.join(ICON_DIR, sym + '.ct');
  res.set('Cache-Control', 'public, max-age=2592000, immutable');
  try {
    if (fs.existsSync(file)) {
      res.type(fs.existsSync(ctFile) ? String(fs.readFileSync(ctFile, 'utf8')).trim() : 'image/png');
      return res.send(fs.readFileSync(file));
    }
  } catch (e) {}
  const miss = ICON_MISS.get(sym);
  if (miss && Date.now() - miss < 600000) return res.status(404).end();
  const urls = [];
  try { const m = await iconMap(); const hit = m.get(sym); if (hit) urls.push(hit); } catch (e) {}
  for (const u of iconSources(sym)) urls.push(u);
  for (const u of urls) {
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(6000), headers: { 'User-Agent': 'GexaBit/1.0', Accept: 'image/*' }, redirect: 'follow' });
      if (!r.ok) continue;
      const ct = String(r.headers.get('content-type') || '');
      if (ct && !/^image\//.test(ct)) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 120 || buf.length > 400000) continue;
      try { fs.writeFileSync(file, buf); fs.writeFileSync(ctFile, ct || 'image/png'); } catch (e) {}
      ICON_MISS.delete(sym);
      res.type(ct || 'image/png');
      return res.send(buf);
    } catch (e) {}
  }
  ICON_MISS.set(sym, Date.now());
  if (ICON_MISS.size > 4000) ICON_MISS.clear();
  res.status(404).end();
});
`.trim();

const BX_START = "/* --- /api/bx: прокси Binance";
const BX_END = "app.get('/api/bx/ticker', bxHandler('ticker'));";

if (srv.includes('GX-BX-V2')) {
  warn('серверный прокси уже v2 — пропуск');
} else {
  const a = srv.indexOf(BX_START);
  const b = srv.indexOf(BX_END);
  if (a < 0 || b < 0) {
    const h = srv.indexOf("app.get('/health'");
    if (h < 0) die('не найден якорь /health в server.js');
    srv = srv.slice(0, h) + BX_BLOCK + '\n\n' + srv.slice(h);
  } else {
    srv = srv.slice(0, a) + BX_BLOCK + srv.slice(b + BX_END.length);
  }
  ok('server.js: прокси v2 (правильный OHLC, Bybit bulk, CoinGecko, иконки)');
}

if (srv.includes('<script src="/ops.js"></script>')) {
  if (!srv.includes('/gexa-fix.js')) {
    srv = srv.replace('<script src="/ops.js"></script>', '<script src="/ops.js"></script>\\n<script src="/gexa-fix.js?v=1"></script>');
    ok('server.js: подключён /gexa-fix.js (последним)');
  }
} else warn('server.js: не найдена инъекция /ops.js — проверь вручную');

/* =======================================================================
   2. CSP — разрешить jsdelivr для скриптов
   ======================================================================= */
let sec = fs.readFileSync(SEC, 'utf8');
if (!sec.includes('cdn.jsdelivr.net')) {
  sec = sec.replace('https://unpkg.com"', 'https://unpkg.com https://cdn.jsdelivr.net"');
  ok('security.js: script-src + cdn.jsdelivr.net');
} else warn('security.js уже пропатчен');

/* =======================================================================
   3. tickers.js — перехват на /api/bx (иначе фолбэки по ценам мертвы)
   ======================================================================= */
let tik = fs.readFileSync(TIK, 'utf8');
const tik0 = tik;
tik = tik.replace("var API = 'https://api.binance.com/api/v3';", "var API = '/api/bx';");
tik = tik.replace('new URL(url)', 'new URL(url, location.origin)');
if (tik !== tik0) ok('tickers.js: перехват переведён на /api/bx');
else warn('tickers.js уже пропатчен');

/* =======================================================================
   4. ui-fix.js — бейджи через /api/icon
   ======================================================================= */
let uif = fs.readFileSync(UIF, 'utf8');
const uif0 = uif;
uif = uif.replace("var HOST = 'https://bin.bnbstatic.com/static/assets/logos/';", "var HOST = '/api/icon/';");
if (uif !== uif0) ok('ui-fix.js: логотипы через /api/icon');
else warn('ui-fix.js уже пропатчен');

/* =======================================================================
   5. token-icons.js v4
   ======================================================================= */
const ICONS_JS = String.raw`/* GexaBit — логотипы монет через /api/icon (CSP: img-src self) */
(function () {
  'use strict';
  if (window.__GX_ICONS__) return;
  window.__GX_ICONS__ = 1;

  var ALIAS = {
    GRAM: 'TON', '1000SATS': 'SATS', '1000PEPE': 'PEPE', '1000BONK': 'BONK',
    '1000FLOKI': 'FLOKI', '1000SHIB': 'SHIB', '1000XEC': 'XEC', '1MBABYDOGE': 'BABYDOGE',
    '1000LUNC': 'LUNC', WBTC: 'BTC', WETH: 'ETH', LUNA2: 'LUNA'
  };
  var CK = 'gx_icon_v4', HIT = 7 * 86400000, MISS = 3 * 3600000;
  var CACHE = {};
  try { var r0 = JSON.parse(localStorage.getItem(CK) || '{}'); if (r0 && typeof r0 === 'object') CACHE = r0; } catch (e) { CACHE = {}; }

  window.GX_ICON = window.GX_ICON || {};

  (function () {
    if (document.getElementById('gx-token-icons')) return;
    var st = document.createElement('style');
    st.id = 'gx-token-icons';
    st.textContent =
      '.coinicon{overflow:hidden;flex:none;position:relative;background:#333236}' +
      '.coinicon img{width:100%;height:100%;object-fit:cover;border-radius:50%;display:block}' +
      '.coinicon.has-ic{background:transparent}' +
      '.pair-hit .coinicon{width:24px;height:24px;font-size:11px}' +
      '.pair-active .coinicon{width:22px;height:22px;font-size:11px}' +
      '.tk-item .coinicon{width:15px;height:15px;font-size:8px;margin-right:1px}' +
      '.hist-item .coinicon{width:20px;height:20px;font-size:10px;margin-right:7px}' +
      '.ord-ic{width:20px;height:20px;font-size:10px;margin-right:7px;vertical-align:middle}';
    (document.head || document.documentElement).appendChild(st);
  })();

  function norm(sym) {
    sym = String(sym || '').trim().toUpperCase().split('/')[0].split('\u00b7')[0].split(' ')[0];
    var base = sym.replace(/(USDT|USDC|BUSD)$/, '');
    if (!base) base = sym || 'USDT';
    if (ALIAS[base]) return ALIAS[base];
    var m = base.match(/^(?:1000|1M)([A-Z0-9]{2,})$/);
    return m ? m[1] : base;
  }

  function hue(sym) { var h = 0, i; for (i = 0; i < sym.length; i++) h = (h * 31 + sym.charCodeAt(i)) % 360; return h; }
  function letterSvg(sym) {
    var h = hue(sym), h2 = (h + 42) % 360, ch = sym[0] || '?';
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0" stop-color="hsl(' + h + ',62%,46%)"/>' +
      '<stop offset="1" stop-color="hsl(' + h2 + ',68%,26%)"/></linearGradient></defs>' +
      '<rect width="64" height="64" fill="url(#g)"/>' +
      '<text x="32" y="44" font-family="Inter,Arial,sans-serif" font-size="31" font-weight="700" ' +
      'fill="#fff" text-anchor="middle">' + ch + '</text></svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  var timer = 0;
  function save() {
    clearTimeout(timer);
    timer = setTimeout(function () {
      try { localStorage.setItem(CK, JSON.stringify(CACHE)); } catch (e) {}
    }, 700);
  }

  function resolve(sym, cb) {
    var hit = CACHE[sym];
    if (hit) {
      var ttl = hit.u ? HIT : MISS;
      if (Date.now() - (hit.t || 0) < ttl) { cb(hit.u || ''); return; }
    }
    var url = '/api/icon/' + encodeURIComponent(sym);
    var probe = new Image();
    probe.onload = function () {
      if (!probe.width) return fail();
      CACHE[sym] = { u: url, t: Date.now() };
      save();
      cb(url);
    };
    probe.onerror = fail;
    function fail() { CACHE[sym] = { u: null, t: Date.now() }; save(); cb(''); }
    probe.src = url;
  }

  function paint(box, sym) {
    if (!box || !sym) return;
    sym = norm(sym);
    if (!sym || box.getAttribute('data-gxi')) return;
    box.setAttribute('data-gxi', '1');
    box.setAttribute('data-sym', sym);
    box.classList.add('has-ic');
    box.textContent = '';
    var img = document.createElement('img');
    img.alt = sym;
    img.decoding = 'async';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.src = letterSvg(sym);
    img.onerror = function () { img.onerror = null; img.src = letterSvg(sym); };
    box.appendChild(img);
    resolve(sym, function (url) { if (url && box.isConnected && img.isConnected) img.src = url; });
  }

  function symFromNext(box) {
    var n = box.nextElementSibling;
    if (!n) return '';
    var m = (n.textContent || '').trim().match(/^[A-Z0-9][A-Z0-9.]{1,11}/);
    return m ? norm(m[0]) : '';
  }

  window.coinIcon = function (sym) {
    return '<span class="coinicon" data-sym="' + norm(sym) + '"></span>';
  };
  window.GXIconURL = function (sym) { return '/api/icon/' + encodeURIComponent(norm(sym)); };

  window.marketRows = function () {
    var rows = '', list = trendingPairs(10);
    for (var i = 0; i < list.length; i++) {
      var s = list[i].s, t = list[i].t, ex = list[i].ex,
          p = Number(t.lastPrice) || 0, chg = Number(t.priceChangePercent) || 0,
          high = Number(t.highPrice) || 0, low = Number(t.lowPrice) || 0;
      var pc = p ? fmtP(p) : '—';
      if (p && prevPrices[s[2]] !== undefined && Math.abs(prevPrices[s[2]] - p) > 1e-12)
        pc = '<span class="' + (p > prevPrices[s[2]] ? 'flash-up' : 'flash-dn') + '">' + pc + '</span>';
      prevPrices[s[2]] = p;
      var c7 = ex.change7;
      rows += '<tr><td><div class="coinname">' + coinIcon(s[0]) +
        '<span>' + s[0] + ' <small>' + s[1] + '</small></span></div></td><td>' + pc + '</td><td>' +
        (high ? fmtP(low) + ' – ' + fmtP(high) : '—') + '</td><td class="' + (chg >= 0 ? 'green' : 'red') + '">' +
        (p ? ((chg >= 0 ? '+' : '') + fmt(chg, 2) + '%') : '—') + '</td><td class="' + ((c7 || 0) >= 0 ? 'green' : 'red') + '">' +
        (c7 == null ? '—' : ((c7 >= 0 ? '+' : '') + fmt(c7, 2) + '%')) + '</td><td class="muted">' +
        (ex.marketCap ? usd(ex.marketCap) : '—') + '</td></tr>';
    }
    var m = document.getElementById('marketRows');
    if (m) m.innerHTML = rows;
    hydrate(m);
  };

  window.pairSearchInput = function (v) {
    var box = document.getElementById('pairResults');
    if (!box) return;
    var q = String(v || '').trim().toUpperCase();
    var hits = q
      ? symbols.filter(function (s) { return s[0].indexOf(q) > -1 || String(s[1]).toUpperCase().indexOf(q) > -1; })
      : trendingPairs(symbols.length).map(function (x) { return x.s; });
    if (!hits.length) {
      box.innerHTML = '<div class="pair-empty">No coins found</div>';
      box.classList.add('show');
      return;
    }
    box.innerHTML = hits.map(function (s) {
      var t = tickers[s[2]] || {};
      return '<button class="pair-hit" onclick="pickPair(\'' + jsq(s[2]) + '\')">' + coinIcon(s[0]) +
        '<span>' + s[0] + ' <small>' + esc(s[1]) + '</small></span><b>' +
        (t.lastPrice ? fmtP(+t.lastPrice) : '—') + '</b></button>';
    }).join('');
    box.classList.add('show');
    hydrate(box);
  };

  function tkIcon(it) {
    if (!it || it.querySelector('.coinicon')) return;
    var b = it.querySelector('b');
    var sym = b ? norm(b.textContent) : (it.getAttribute('data-sym') || '');
    if (!sym) return;
    var box = document.createElement('span');
    box.className = 'coinicon';
    if (b) it.insertBefore(box, b); else it.insertBefore(box, it.firstChild);
    paint(box, sym);
  }
  function walletIcon(row) {
    if (!row || row.querySelector('.coinicon')) return;
    var panel = row.closest('.panel');
    if (!panel) return;
    var tt = panel.querySelector('.panel-title');
    if (!tt || tt.textContent.trim() !== 'Total balance') return;
    var first = row.firstElementChild;
    if (!first) return;
    var m = (first.textContent || '').trim().match(/^[A-Z0-9][A-Z0-9.]{1,11}(?=\s\u00b7)/);
    if (!m) return;
    var box = document.createElement('span');
    box.className = 'coinicon';
    first.insertBefore(box, first.firstChild);
    paint(box, norm(m[0]));
  }

  function hydrate(root) {
    if (!root || root.nodeType !== 1) return;
    try {
      if (root.classList && root.classList.contains('coinicon')) paint(root, root.getAttribute('data-sym') || symFromNext(root));
      if (root.querySelectorAll) {
        root.querySelectorAll('.coinicon:not([data-gxi])').forEach(function (b) {
          try { paint(b, b.getAttribute('data-sym') || symFromNext(b)); } catch (e) {}
        });
        root.querySelectorAll('.tk-item').forEach(function (x) { try { tkIcon(x); } catch (e) {} });
        root.querySelectorAll('.hist-item').forEach(function (x) { try { walletIcon(x); } catch (e) {} });
      }
      if (root.classList && root.classList.contains('tk-item')) tkIcon(root);
      if (root.classList && root.classList.contains('hist-item')) walletIcon(root);
    } catch (e) {}
  }
  window.hydrate = hydrate;

  var pending = [], raf = 0;
  function flush() {
    raf = 0;
    var batch = pending;
    pending = [];
    batch.forEach(function (n) { try { hydrate(n); } catch (e) {} });
  }
  new MutationObserver(function (muts) {
    for (var i = 0; i < muts.length; i++) {
      var added = muts[i].addedNodes;
      for (var j = 0; j < added.length; j++) if (added[j].nodeType === 1) pending.push(added[j]);
    }
    if (pending.length && !raf) raf = requestAnimationFrame(flush);
  }).observe(document.documentElement, { childList: true, subtree: true });

  function boot() {
    hydrate(document.body);
    if (window.marketRows) { try { window.marketRows(); } catch (e) {} }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
  setTimeout(boot, 900);
  setTimeout(boot, 3000);
})();
`;

/* =======================================================================
   6. gexa-fix.js — графики + бай/селл
   ======================================================================= */
const FIX_JS = String.raw`/* GexaBit — консолидированный клиентский фикс: график, иконки, бай/селл */
(function () {
  'use strict';
  if (window.__GXFIX__) return;
  window.__GXFIX__ = 1;

  /* ---------- 0. один раз: сброс отравленных кэшей иконок ---------- */
  try {
    if (localStorage.getItem('gx_fix_all') !== '1') {
      ['gx_icon_resolved', 'gx_icon_resolved_v2', 'gx_icon_map_v2', 'gx_icon_map_v3'].forEach(function (k) { localStorage.removeItem(k); });
      localStorage.setItem('gx_fix_all', '1');
    }
  } catch (e) {}

  function num(x) { var n = Number(x); return isFinite(n) ? n : 0; }

  /* ---------- 1. библиотека графика ---------- */
  var libTries = 0;
  function ensureLib(cb) {
    if (window.LightweightCharts) return cb(true);
    if (libTries >= 4) return cb(false);
    libTries++;
    var s = document.createElement('script');
    s.src = '/lwc.js?r=' + libTries;
    s.onload = function () { cb(!!window.LightweightCharts); };
    s.onerror = function () { s.remove(); setTimeout(function () { ensureLib(cb); }, 700); };
    document.head.appendChild(s);
  }

  var origInit = window.initLiveChart;
  window.initLiveChart = function () {
    var box = document.getElementById('liveChartBox');
    if (!window.LightweightCharts) {
      if (box) box.innerHTML = '<p class="muted" style="padding:22px 12px;font-size:13px">Loading chart…</p>';
      ensureLib(function (okLib) {
        if (!okLib) { if (box) box.innerHTML = '<p class="muted" style="padding:22px 12px;font-size:13px">Chart library unavailable.</p>'; return; }
        try { origInit(); } catch (e) { console.error(e); }
      });
      return;
    }
    try { origInit(); } catch (e) { console.error(e); }
    if (LC.running && (!LC.candles || !LC.candles.length)) { try { lcSeed(); LC.realSeed = false; lcApplyData(false); } catch (e) {} }
  };

  /* ---------- 2. санитайзер свечей ---------- */
  function barOK(b) {
    return b && num(b.time) > 0 && num(b.open) > 0 && num(b.high) > 0 && num(b.low) > 0 && num(b.close) > 0;
  }
  function sanitize(arr) {
    var out = [], last = -1;
    for (var i = 0; i < (arr || []).length; i++) {
      var b = arr[i];
      if (!barOK(b)) continue;
      var t = Math.floor(num(b.time));
      if (t <= last) continue;
      last = t;
      var o = num(b.open), h = num(b.high), l = num(b.low), c = num(b.close);
      out.push({ time: t, open: o, high: Math.max(h, o, c), low: Math.min(l, o, c), close: c, volume: Math.max(0, num(b.volume)) });
    }
    return out;
  }

  window.lcPaintAll = function (keepView) {
    if (!LC.cand || !LC.candles || !LC.candles.length) return;
    LC.candles = sanitize(LC.candles);
    if (!LC.candles.length) return;
    var n = LC.candles.length;
    var lenChanged = (LC.paintLen !== n);
    var view = (keepView && lenChanged) ? lcCaptureView() : null;
    var base = pairFactor(currentPair) || 1;
    var m = base * (shiftF(currentPair) || 1);
    if (!(m > 0)) m = 1;
    var out = [], vol = [];
    for (var i = 0; i < n; i++) {
      var c = LC.candles[i];
      out.push({ time: c.time, open: c.open * m, high: c.high * m, low: c.low * m, close: c.close * m });
      vol.push({ time: c.time, value: c.volume, color: (c.close >= c.open ? 'rgba(8,153,129,0.35)' : 'rgba(242,54,69,0.35)') });
    }
    try {
      LC.cand.setData(out);
      LC.vol.setData(vol);
      LC.paintLen = out.length;
      if (lenChanged) { if (LC.follow) lcFollowEnd(); else if (view) lcRestoreView(view); }
      lcLegend(LC.last);
    } catch (e) {}
    LC.paintKey = base + '|' + shiftKey();
    LC.paintBase = base;
    LC.paintAt = Date.now();
  };

  window.lcUpdate = function (np) {
    if (!LC.cand || !LC.candles || !LC.candles.length) return;
    np = num(np);
    if (!(np > 0)) return;
    var iv = IV_SEC[interval] || 3600;
    var base = pairFactor(currentPair) || 1;
    var m = base * (shiftF(currentPair) || 1);
    if (!(m > 0)) m = 1;
    var b = Math.floor(Date.now() / 1000 / iv) * iv;
    if (b < LC.barTime) b = LC.barTime;
    var guard = 0;
    while (b > LC.barTime && guard++ < 2000) {
      LC.barTime += iv;
      var pc = LC.last ? LC.last.close : np;
      var nc = { time: LC.barTime, open: pc, high: pc, low: pc, close: pc, volume: 0.2 };
      LC.candles.push(nc);
      LC.last = nc;
      try {
        LC.cand.update({ time: nc.time, open: pc * m, high: pc * m, low: pc * m, close: pc * m });
        LC.vol.update({ time: nc.time, value: nc.volume, color: 'rgba(8,153,129,0.35)' });
      } catch (e) {}
    }
    if (b > LC.barTime) { LC.barTime = b; lcLoadReal(); }
    var c = LC.last;
    if (!c) return;
    if (np > c.high) c.high = np;
    if (np < c.low) c.low = np;
    c.close = np;
    try {
      LC.cand.update({ time: c.time, open: c.open * m, high: c.high * m, low: c.low * m, close: c.close * m });
      LC.vol.update({ time: c.time, value: c.volume, color: (c.close >= c.open ? 'rgba(8,153,129,0.35)' : 'rgba(242,54,69,0.35)') });
    } catch (e) {}
    var el = document.getElementById('livePrice');
    if (el) el.textContent = fmtP(c.close * m);
  };

  window.lcTick = function () {
    if (!LC.running || !LC.chart || !LC.last) return;
    var base = pairFactor(currentPair) || 1;
    if (LC.factor !== base) { LC.factor = base; lcPaintAll(true); }
    var sym = currentPair.slice(0, -4);
    var raw = num((RAW_T[sym] || {}).last);
    var tk = num((tickers[currentPair] || {}).lastPrice);
    var target = raw ? raw / base : (tk ? tk / (base * (shiftF(currentPair) || 1)) : 0);
    if (!(target > 0)) return;
    var cur = LC.last.close;
    var k = shiftAnimating() ? 0.6 : 0.35;
    var next = Math.abs(target - cur) < 1e-12 ? target : cur + (target - cur) * k;
    if (!(next > 0)) next = target;
    next *= 1 + (Math.random() - 0.5) * 0.0005;
    lcUpdate(Math.max(next, 1e-12));
  };

  window.lcSetBounds = function (arr) {
    if (!arr || !arr.length) return;
    var iv = IV_SEC[interval] || 3600;
    var oldestMs = arr[0].time * 1000;
    var listMs = BINANCE_LISTING[currentPair] || 0;
    if (!listMs || listMs > oldestMs) listMs = oldestMs - 90 * 86400000;
    LC.startSec = Math.max(0, Math.ceil(listMs / 1000 / iv) * iv);
    LC.oldestTime = arr[0].time;
    LC.oldestOpen = arr[0].open;
    LC.loadedCount = arr.length;
    LC.reachedStart = LC.oldestTime <= LC.startSec;
  };

  window.lcLoadReal = async function (initial) {
    if (!LC.running || LC.loading) return;
    if (!initial && Date.now() - (LC.lastFetch || 0) < 20000) return;
    LC.loading = true;
    LC.lastFetch = Date.now();
    var tk = LC.token, biv = KLINE_IV[interval] || '1h';
    var want = initial ? (LC_INIT_BATCH || 300) : 200;
    var raw = [], endTime = null, guard = 0;
    try {
      while (raw.length < want && guard++ < 6) {
        var url = '/api/bx/klines?symbol=' + currentPair + '&interval=' + biv + '&limit=' + Math.min(1000, want - raw.length);
        if (endTime) url += '&endTime=' + endTime;
        var r = await fetch(url);
        if (tk !== LC.token) { LC.loading = false; return; }
        if (!r.ok) break;
        var d = await r.json();
        if (!Array.isArray(d) || !d.length || !Array.isArray(d[0])) break;
        for (var i = 0; i < d.length; i++) {
          var k = d[i];
          raw.push({ time: Math.floor(num(k[0]) / 1000), open: num(k[1]), high: num(k[2]), low: num(k[3]), close: num(k[4]), volume: num(k[5]) });
        }
        endTime = Math.floor(num(d[0][0])) - 1;
        if (d.length < Math.min(1000, want - raw.length)) break;
      }
    } catch (e) {}
    if (tk !== LC.token) { LC.loading = false; return; }
    LC.loading = false;
    raw = sanitize(raw);
    if (raw.length < 5) {
      if (!LC.candles || !LC.candles.length) { lcSeed(); LC.realSeed = false; lcApplyData(false); }
      return;
    }
    raw = lcFillGaps(raw, IV_SEC[interval] || 3600);
    if (LC.realSeed && LC.candles && LC.candles.length > 10) { lcMergeFresh(raw); return; }
    LC.realSeed = true;
    LC.candles = raw;
    LC.last = raw[raw.length - 1];
    LC.dev = 0;
    LC.barTime = LC.last.time;
    lcSetBounds(raw);
    lcApplyData(false);
  };

  window.lcMergeFresh = function (fresh) {
    var byTime = Object.create(null), i;
    var keep = LC.last ? { time: LC.last.time, close: LC.last.close, high: LC.last.high, low: LC.last.low } : null;
    for (i = 0; i < LC.candles.length; i++) byTime[LC.candles[i].time] = LC.candles[i];
    for (i = 0; i < fresh.length; i++) byTime[fresh[i].time] = fresh[i];
    var out = Object.keys(byTime).map(Number).sort(function (a, b) { return a - b; }).map(function (t) { return byTime[t]; });
    if (out.length > LC_MAX_SAFE) out = out.slice(out.length - LC_MAX_SAFE);
    if (keep && byTime[keep.time]) {
      var lb = byTime[keep.time];
      lb.close = keep.close;
      lb.high = Math.max(lb.high, keep.high);
      lb.low = Math.min(lb.low, keep.low);
    }
    out = lcFillGaps(out, IV_SEC[interval] || 3600);
    LC.candles = out;
    LC.last = out[out.length - 1];
    LC.dev = 0;
    LC.realSeed = true;
    LC.barTime = LC.last.time;
    lcSetBounds(out);
    lcApplyData(true);
  };

  window.lcLoadOlder = function () {
    if (!LC.running || LC.loading || LC.reachedStart || !LC.cand) return;
    if (Date.now() < (LC.olderCooldown || 0)) return;
    LC.loading = true;
    var tk = LC.token, iv = IV_SEC[interval] || 3600, biv = KLINE_IV[interval] || '1h';
    var newTo = LC.oldestTime - iv;
    var newFrom = Math.max(LC.startSec || 0, newTo - (LC_BATCH - 1) * iv);
    var url = '/api/bx/klines?symbol=' + currentPair + '&interval=' + biv + '&endTime=' + (newTo * 1000) + '&limit=' + LC_BATCH;
    var tries = 0;
    function attempt() {
      tries++;
      fetch(url).then(function (r) { if (!r.ok) throw new Error('x'); return r.json(); })
        .then(function (d) {
          if (tk !== LC.token) { LC.loading = false; return; }
          if (!Array.isArray(d) || !d.length) throw new Error('empty');
          var b = sanitize(d.map(function (k) {
            return { time: Math.floor(num(k[0]) / 1000), open: num(k[1]), high: num(k[2]), low: num(k[3]), close: num(k[4]), volume: num(k[5]) };
          }));
          if (!b.length) throw new Error('empty');
          var merged = b.slice();
          for (var j = 0; j < LC.candles.length; j++) if (merged[merged.length - 1].time < LC.candles[j].time) merged.push(LC.candles[j]);
          if (merged.length > LC_MAX_SAFE) merged.splice(0, merged.length - LC_MAX_SAFE);
          merged = lcFillGaps(merged, iv);
          var view = lcCaptureView();
          LC.candles = merged;
          LC.oldestTime = merged[0].time;
          LC.oldestOpen = merged[0].open;
          LC.loadedCount = merged.length;
          LC.reachedStart = newFrom <= (LC.startSec || 0);
          lcPaintAll(true);
          if (!lcRestoreView(view)) lcShowLast();
          lcCacheSet(LC.candles, true);
          LC.loading = false;
        })
        .catch(function () {
          if (tk !== LC.token) { LC.loading = false; return; }
          if (tries < 3) { setTimeout(attempt, 1000 * tries); return; }
          LC.loading = false;
          LC.olderCooldown = Date.now() + 20000;
        });
    }
    attempt();
  };

  /* ---------- 3. пары и бай/селл ---------- */
  function fixPair() {
    var p = String(currentPair || '').toUpperCase();
    if (p.slice(-4) !== 'USDT') p += 'USDT';
    var okp = false;
    for (var i = 0; i < symbols.length; i++) if (symbols[i][2] === p) { okp = true; break; }
    if (!okp) p = (symbols[0] && symbols[0][2]) || 'BTCUSDT';
    currentPair = p;
    return p;
  }
  window.fixPair = fixPair;

  window.pairInfo = function () {
    var p = fixPair();
    for (var i = 0; i < symbols.length; i++) if (symbols[i][2] === p) return symbols[i];
    return symbols[0] || ['BTC', 'Bitcoin', 'BTCUSDT', 'B'];
  };

  window.pickPair = function (p) {
    p = String(p || '').toUpperCase();
    if (!p) return;
    if (p.slice(-4) !== 'USDT') p += 'USDT';
    var found = false;
    for (var i = 0; i < symbols.length; i++) if (symbols[i][2] === p) { found = true; break; }
    if (!found) return;
    currentPair = p;
    var b = document.getElementById('pairResults');
    if (b) b.classList.remove('show');
    var s = document.getElementById('pairSearch');
    if (s) s.value = '';
    if (currentPage === 'trade' || currentPage === 'markets') renderPage();
    else openPage('trade');
  };

  window.setAmtPct = function (pct) {
    var u = getUser();
    var inp = document.getElementById('tradeAmount');
    if (!inp) return;
    if (!u) { openModal('register'); return; }
    pct = Math.max(0, Math.min(100, num(pct)));
    u.bal = u.bal || {};
    var p = num((tickers[currentPair] || {}).lastPrice);
    if (ordType === 'limit') { var lp = num((document.getElementById('ordPrice') || {}).value); if (lp > 0) p = lp; }
    if (!(p > 0)) { toast('Ждём цену по паре…'); return; }
    var coin = pairInfo()[0];
    var val;
    if (side === 'buy') val = num(u.bal.USDT) * pct / 100;
    else {
      var q = num(u.bal[coin]);
      val = q * p * pct / 100;
      if (pct >= 100) val = q * p * (1 - 1e-9);
    }
    inp.value = val > 0 ? Number(val.toFixed(8)) : 0;
    refreshEst();
  };

  var origPlace = window.placeOrder;
  window.placeOrder = async function () {
    var u = getUser();
    if (!u) { openModal('register'); return; }
    fixPair();
    var inp = document.getElementById('tradeAmount');
    var amount = num(inp && inp.value);
    if (!(amount > 0)) { toast('Введите сумму.'); return; }
    var coin = pairInfo()[0];
    var p = num((tickers[currentPair] || {}).lastPrice);
    if (ordType === 'limit') { var lp = num((document.getElementById('ordPrice') || {}).value); if (lp > 0) p = lp; }
    if (!(p > 0)) { toast('Нет цены по паре — подождите секунду.'); return; }
    u.bal = u.bal || {};
    if (side === 'buy') {
      var have = num(u.bal.USDT);
      if (amount > have + 1e-9) amount = have;
      if (!(amount > 0)) { toast('Недостаточно USDT.'); return; }
    } else {
      var qty = amount / p;
      var bal = num(u.bal[coin]);
      if (qty > bal + 1e-12) amount = bal * p;
      if (!(amount > 0)) { toast('Недостаточно ' + coin + '.'); return; }
    }
    if (inp) inp.value = Number(amount.toFixed(8));
    var btn = document.getElementById('orderBtn');
    if (btn) btn.disabled = true;
    try { if (typeof origPlace === 'function') await origPlace(); } catch (e) { console.error(e); }
    finally { if (btn) btn.disabled = false; }
  };

  window.ordCoinBadge = function (pair) {
    var base = String(pair || '').replace(/USDT$/i, '') || 'BTC';
    return '<span class="coinicon ord-ic" data-sym="' + esc(base) + '"></span>';
  };

  var origStrip = window.tickerStrip;
  window.tickerStrip = function () {
    try { if (typeof origStrip === 'function') origStrip(); } catch (e) {}
    var host = document.getElementById('tickerStrip');
    if (!host) return;
    var items = host.querySelectorAll('.tk-item');
    for (var i = 0; i < items.length; i++) {
      if (items[i].getAttribute('data-gxp')) continue;
      items[i].setAttribute('data-gxp', '1');
      var b = items[i].querySelector('b');
      var sym = b ? String(b.textContent || '').split('/')[0].replace(/[^A-Z0-9]/g, '') : '';
      if (!sym) continue;
      items[i].setAttribute('data-sym', sym);
      items[i].onclick = function () { pickPair(String(this.getAttribute('data-sym')) + 'USDT'); };
    }
    try { if (window.hydrate) hydrate(host); } catch (e) {}
  };

  var origUPP = window.updatePagePrice;
  window.updatePagePrice = function () {
    try { if (typeof origUPP === 'function') origUPP(); } catch (e) {}
    var el = document.getElementById('livePrice');
    if (el && (el.textContent === '$—' || el.textContent === '$NaN')) {
      var p = num((tickers[currentPair] || {}).lastPrice);
      if (p > 0) el.textContent = fmtP(p);
    }
  };

  var origRender = window.renderPage;
  window.renderPage = function () {
    try { fixPair(); } catch (e) {}
    try { if (typeof origRender === 'function') origRender(); } catch (e) { console.error(e); }
    try { if (window.hydrate) hydrate(document.getElementById('pageContent') || document.body); } catch (e) {}
    fixScreener();
  };

  /* ---------- 4. иконки в скринере ---------- */
  function fixScreener() {
    var c = document.getElementById('toolsContent');
    if (!c) return;
    var imgs = c.querySelectorAll('.screener-coin img');
    for (var i = 0; i < imgs.length; i++) {
      var im = imgs[i];
      if (im.getAttribute('data-gxs')) continue;
      var row = im.closest('tr');
      var cell = row ? row.children[1] : null;
      var sym = cell && cell.firstChild && cell.firstChild.nodeValue ? String(cell.firstChild.nodeValue).trim().toUpperCase() : '';
      sym = sym.replace(/[^A-Z0-9]/g, '');
      if (!sym) continue;
      im.setAttribute('data-gxs', '1');
      im.src = '/api/icon/' + encodeURIComponent(sym);
      im.onerror = function () { this.style.visibility = 'hidden'; };
    }
  }
  var toolsObs = new MutationObserver(function () { fixScreener(); });
  var toolsHost = document.getElementById('toolsContent');
  if (toolsHost) toolsObs.observe(toolsHost, { childList: true, subtree: true });
  setInterval(fixScreener, 1500);

  /* ---------- 5. старт ---------- */
  if (window.Sync && Sync.on) Sync.on('ready', function () { try { fixPair(); } catch (e) {} try { if (window.hydrate) hydrate(document.body); } catch (e) {} });
  document.addEventListener('DOMContentLoaded', function () { try { fixPair(); } catch (e) {} });
  setTimeout(function () { try { fixPair(); } catch (e) {} }, 600);
})();
`;

/* =======================================================================
   7. index.html — локальная библиотека графика + v4 иконок
   ======================================================================= */
let idx = fs.readFileSync(IDX, 'utf8');
const idx0 = idx;

/* библиотека: пробуем положить рядом с сайтом */
let lwcOk = fs.existsSync(LWC) && fs.statSync(LWC).size > 100000;
if (!lwcOk) {
  for (const u of [
    'https://unpkg.com/lightweight-charts@4.1.3/dist/lightweight-charts.standalone.production.js',
    'https://cdn.jsdelivr.net/npm/lightweight-charts@4.1.3/dist/lightweight-charts.standalone.production.js',
  ]) {
    try {
      const buf = execFileSync('curl', ['-fsSL', '--max-time', '30', u], { maxBuffer: 1 << 26 });
      if (buf.length > 100000 && String(buf).indexOf('LightweightCharts') > -1) {
        fs.writeFileSync(LWC, buf);
        lwcOk = true;
        ok('библиотека графика сохранена локально (' + Math.round(buf.length / 1024) + ' КБ)');
        break;
      }
    } catch (e) {}
  }
}
if (lwcOk) {
  const CDN = '<script src="https://unpkg.com/lightweight-charts@4.1.3/dist/lightweight-charts.standalone.production.js"></script>';
  if (idx.includes(CDN)) { idx = idx.replace(CDN, '<script src="/lwc.js?v=1"></script>'); ok('index.html: график с локального /lwc.js'); }
  else if (idx.includes('/lwc.js')) warn('index.html уже на /lwc.js');
} else warn('не удалось скачать библиотеку — останется CDN (нужен интернет)');

if (idx.includes('/token-icons.js?v=4')) warn('иконки уже v4');
else if (idx.includes('/token-icons.js?v=3')) { idx = idx.replace('/token-icons.js?v=3', '/token-icons.js?v=4'); ok('index.html: иконки v4'); }
else warn('не найден тег token-icons в index.html');

/* =======================================================================
   8. запись
   ======================================================================= */
keep(SRV); keep(SEC); keep(TIK); keep(UIF); keep(IDX); keep(ICONS);
fs.writeFileSync(SRV, srv);
fs.writeFileSync(SEC, sec);
fs.writeFileSync(TIK, tik);
fs.writeFileSync(UIF, uif);
fs.writeFileSync(IDX, idx);
fs.writeFileSync(ICONS, ICONS_JS);
fs.writeFileSync(GXF, FIX_JS);

/* =======================================================================
   9. проверка синтаксиса
   ======================================================================= */
for (const f of [SRV, SEC, TIK, UIF, ICONS, GXF]) {
  try { execFileSync('node', ['--check', f], { stdio: 'pipe' }); }
  catch (e) { console.error(String(e.stderr || e.message)); die('синтаксис ' + path.basename(f) + ' битый — откат: node fix-all.js --revert'); }
}
ok('синтаксис всех файлов');

if (!srv.includes('GX-BX-V2')) die('маркер прокси не записался');
if (!srv.includes('/gexa-fix.js')) die('/gexa-fix.js не подключён');
if (!idx.includes('/gexa-fix.js') && !srv.includes('/gexa-fix.js')) die('клиентский фикс не подключён');

/* =======================================================================
   10. рестарт + тесты
   ======================================================================= */
try { execFileSync('systemctl', ['restart', 'gexabit'], { stdio: 'inherit' }); ok('служба перезапущена'); }
catch (e) { warn('рестарт вручную: systemctl restart gexabit'); }

const PORT = process.env.PORT || 3000;
setTimeout(() => {
  let fails = 0;
  const get = (u) => execFileSync('curl', ['-s', '--max-time', '15', '-w', '\n%{http_code}\n%{content_type}', u], { encoding: 'utf8', maxBuffer: 1 << 24 });

  try {
    const o = get('http://127.0.0.1:' + PORT + '/api/bx/klines?symbol=BTCUSDT&interval=1h&limit=5');
    const body = o.split('\n%{http_code}')[0].trim();
    const j = JSON.parse(body);
    let bad = 0, prev = 0;
    if (!Array.isArray(j) || !j.length) bad++;
    else for (const k of j) {
      const [, o1, h, l, c] = k.map(Number);
      if (!(o1 > 0 && h > 0 && l > 0 && c > 0)) bad++;
      if (h < Math.max(o1, c) - 1e-12 || l > Math.min(o1, c) + 1e-12) bad++;
      if (Number(k[0]) <= prev) bad++;
      prev = Number(k[0]);
    }
    if (bad) { console.error('✗ свечи невалидны, ошибок: ' + bad); fails++; }
    else ok('свечи: ' + j.length + ' бар(ов), OHLC и порядок корректны');
  } catch (e) { console.error('✗ тест свечей: ' + e.message); fails++; }

  try {
    const o = get('http://127.0.0.1:' + PORT + '/api/icon/BTC');
    if (!/200/.test(o.split('\n')[1] || '') || !/image\//.test(o.split('\n')[2] || '')) { console.error('✗ /api/icon/BTC'); fails++; }
    else ok('иконки: /api/icon/BTC отдаёт картинку');
  } catch (e) { console.error('✗ тест иконок: ' + e.message); fails++; }

  try {
    const o = get('http://127.0.0.1:' + PORT + '/api/bx/ticker/24hr?symbols=' + encodeURIComponent('["BTCUSDT","KASUSDT","GRAMUSDT"]'));
    const j = JSON.parse(o.split('\n%{http_code}')[0].trim());
    const n = Array.isArray(j) ? j.length : 0;
    if (n >= 2) ok('тикеры: ' + n + ' из 3 (фолбэки работают)');
    else { console.error('✗ тикеры: только ' + n); fails++; }
  } catch (e) { console.error('✗ тест тикеров: ' + e.message); fails++; }

  try {
    const o = get('http://127.0.0.1:' + PORT + '/');
    if (!/gexa-fix\.js/.test(o)) { console.error('✗ /gexa-fix.js не отдаётся страницей'); fails++; }
    else ok('страница отдаёт /gexa-fix.js');
  } catch (e) { console.error('✗ тест страницы: ' + e.message); fails++; }

  console.log('');
  if (fails) console.log('⚠ проверок с ошибкой: ' + fails + ' — смотри лог выше (journalctl -u gexabit -n 40).');
  else console.log('Готово. На сайте Ctrl+F5. Откат: node fix-all.js --revert');
  if (fails) process.exitCode = 1;
}, 2200);