'use strict';
require('dotenv').config();
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const db = require('./db');
const core = require('./core');
const ledger = require('./ledger');
const prices = require('./prices');
const sec = require('./security');
const bot = require('./bot');
const mail = require('./mail');
const mailblock = require('./mailblock');

const PORT = Number(process.env.PORT || 8080);
const SESSION_KEY = String(process.env.SESSION_KEY || process.env.PASS_PEPPER || "gexabit-key");
const GUEST_KEY = String(process.env.GUEST_KEY || SESSION_KEY);
const PUB = path.join(__dirname, 'public');
const ADM_TOKEN = String(process.env.ADMIN_TOKEN || '');

if (!mail.configured()) console.warn('[mail] BREVO_API_KEY пуст — коды только в логе, почта не проверяется');
if (!process.env.PASS_PEPPER || process.env.PASS_PEPPER === 'gexabit') console.warn('[sec] PASS_PEPPER по умолчанию — смените в .env');
if (!ADM_TOKEN) console.warn('[adm] ADMIN_TOKEN пуст — админка выключена');

db.load();
const d0 = db.get();
for (const em in d0.users) core.normalize(d0.users[em]);
db.save();

const INDEX = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8')
  .replace(/<script>/g, '<script nonce="__NONCE__">')
  .replace('</body>', '<script src="/tickers.js"></script>\n<script src="/ui-fix.js"></script>\n<script src="/ops.js"></script>\n<script src="/gexa-fix.js?v=1"></script>\n<script src="/gexa-chart3.js?v=1"></script>\n</body>');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use((req, res, next) => { const n = sec.nonce(); res.locals.nonce = n; sec.headers(res, n); next(); });
app.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  if (sec.originOk(req)) return next();
  return res.status(403).json({ error: 'bad_origin', data: { error: 'bad_origin' } });
});
app.use(express.static(PUB, { index: false, maxAge: '1h' }));
app.get('/sync.js', (_q, s) => s.sendFile(path.join(__dirname, 'sync.js')));
app.get('/tickers.js', (_q, s) => s.sendFile(path.join(__dirname, 'tickers.js')));
app.get('/ui-fix.js', (_q, s) => s.sendFile(path.join(__dirname, 'ui-fix.js')));
app.get('/ops.js', (_q, s) => s.sendFile(path.join(__dirname, 'ops.js')));
app.get('/', (req, res) => res.type('html').set('Cache-Control', 'no-cache').send(INDEX.replace(/__NONCE__/g, res.locals.nonce)));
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
  const binListed = !(BX_BIN_NO.get(sym) && Date.now() - BX_BIN_NO.get(sym) < 600000);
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

async function bxBinTickers(syms, win) {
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

async function bxTickers(syms, win) {
  const out = [];
  const have = new Set();
  const push = (row) => { if (!row || have.has(row.symbol)) return; have.add(row.symbol); out.push(row); };

  if (Date.now() > BX_BIN_DEAD) {
    const rows = await bxBinTickers(syms, win);
    rows.forEach(push);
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
        quoteVolume: String(k.reduce((a, x) => a + x[5] * x[4], 0)), volume: String(k.reduce((a, x) => a + x[5], 0)),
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
        const hi = bxNum(c.high_24h), lo = bxNum(c.low_24h);
        const qv = bxNum(c.total_volume) || bxNum(c.volume) * bxNum(c.current_price);
        push({
          symbol: s, lastPrice: String(c.current_price), priceChangePercent: String(bxNum(pct)),
          highPrice: String(hi > 0 ? hi : c.current_price), lowPrice: String(lo > 0 ? lo : c.current_price),
          quoteVolume: String(qv), volume: String(qv / Math.max(1, bxNum(c.current_price))), openPrice: String(c.current_price),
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

app.get('/health', (req, s) => {
  if (!sec.hit('health:' + req.ip, 60, 60000)) return s.status(429).json({ error: 'rate' });
  s.json({ ok: true, price: prices.fresh() ? 'fresh' : 'stale' });
});

const json = express.json({ limit: '4mb', strict: true });
app.use((req, res, next) => {
  if (!req.is('application/json')) return next();
  json(req, res, (e) => (e ? res.status(413).json({ error: e.type === 'entity.too.large' ? 'too_large' : 'bad_json' }) : next()));
});

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: false }, maxHttpBufferSize: 1e5 });

core.setBus((type, a, b) => {
  if (type === 'user') { io.to('c:' + a).emit('user', core.view(b, 'light')); io.to('a').emit('user', core.view(b, 'admin')); }
  else if (type === 'prices') io.emit('prices', a);
  else if (type === 'shift') io.emit('shift', a);
  else if (type === 'wallets') io.emit('wallets', a);
  else if (type === 'settings') io.emit('settings', a);
  else if (type === 'broadcast') io.emit('broadcast', a);
  else if (type === 'chat') io.to('c:' + a).to('a').emit('chat', a, b);
});



io.use((s, next) => {
  if (ADM_TOKEN && sec.safeEq(String((s.handshake.auth && s.handshake.auth.admin) || ''), ADM_TOKEN)) s.join('a');
  const u = core.userByToken(s.handshake.auth && s.handshake.auth.token);
  if (u) { s.data.email = u.email; s.join('c:' + u.email); }
  const g = String((s.handshake.auth && s.handshake.auth.guest) || '');
  if (/^guest_[a-z0-9]{10,32}$/.test(g)) s.join('c:' + g);
    next();
});

io.on('connection', (s) => {
  s.on('sub', (em) => {
    const k = core.norm(em);
    if (k) s.join('c:' + k);
  });
});

const wrap = (fn) => (req, res) => {
  Promise.resolve().then(() => fn(req, res))
    .then((data) => { if (!res.headersSent) res.json({ ok: true, data }); })
    .catch((e) => {
      if (res.headersSent) return;
      const st = e.status || 400;
      if (st >= 500) console.error('[http]', e.message);
      const body = { error: e.message };
      if (e.retryAfter) body.retryAfter = e.retryAfter;
      if (e.attemptsLeft != null) { body.attemptsLeft = e.attemptsLeft; body.left = e.attemptsLeft; }
      body.data = { error: e.message };
      res.status(st).json(body);
    });
};

const bearer = (req) => String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();

function isAdmin(req) {
  return !!ADM_TOKEN && sec.safeEq(String(req.headers['x-admin-token'] || ''), ADM_TOKEN);
}
function auth(req, _res, next) {
  const u = core.userByToken(bearer(req));
  if (!u) return next(Object.assign(new Error('no_auth'), { status: 401 }));
  req.user = u;
  next();
}
function optAuth(req, _res, next) { req.user = core.userByToken(bearer(req)) || null; next(); }


const guestSig = (k) => sec.hmac(GUEST_KEY, k);

/* ---------- состояние ---------- */
app.get('/api/state', optAuth, wrap((req) => {
  if (!sec.hit('state:' + req.ip, 90, 60000)) { const e = new Error('rate'); e.status = 429; throw e; }
  const d = db.get();
  const adm = isAdmin(req);
  const users = {};
  const stats = { users: 0, volume: {} };
  for (const em in d.users) {
    const u = d.users[em];
    stats.users++;
    for (const c in u.bal || {}) stats.volume[c] = ledger.round((stats.volume[c] || 0) + (u.bal[c] || 0));
    if (adm) users[em] = core.view(u, 'admin');
    else if (req.user && req.user.email === em) users[em] = core.view(u, 'self');
    else if (req.user) users[sec.sha256(em).slice(0, 12)] = core.publicMin(u);
  }
  const chats = {};
  if (adm) Object.assign(chats, d.chats);
  else if (req.user && d.chats[req.user.email]) chats[req.user.email] = d.chats[req.user.email];
  return {
    users, stats, chats,
    guestContacts: adm ? d.guestContacts : {},
    settings: d.settings, prices: d.prices, shift: d.shift, wallets: d.wallets,
    broadcast: d.broadcast || null, admin: adm,
  };
}));

app.get('/api/me', auth, wrap((req) => ({ user: core.view(req.user, 'self'), drift: ledger.recompute(req.user) })));
app.get('/api/me/audit', auth, wrap((req) => ({
  drift: ledger.recompute(req.user),
  head: req.user.jHead || null,
  entries: (req.user.journal || []).slice(-200).reverse(),
})));

app.post('/api/guest', wrap((req) => {
  if (!sec.hit('guest:' + req.ip, 30, 600000)) { const e = new Error('rate'); e.status = 429; throw e; }
  const key = 'guest_' + crypto.randomBytes(10).toString('hex');
  return { key, token: guestSig(key) };
}));

/* ---------- auth ---------- */
app.post('/api/auth/send-code', wrap(async (req) => {
  const email = core.norm(req.body && req.body.email);
  const raw = String((req.body && req.body.mode) || 'account');
  const mode = raw === 'register' ? 'register' : raw === 'reset' ? 'reset' : 'account';
  core.assert(core.EMAIL_RE.test(email), 'bad_email');
  if (!sec.hit('code:' + req.ip, 10, 600000)) { const e = new Error('rate'); e.status = 429; e.retryAfter = sec.retry('code:' + req.ip); throw e; }
  if (mode === 'register') core.assert(!db.get().users[email], 'already_registered');
  else core.assert(db.get().users[email], 'no_account');
  if (mode === 'register') core.assert(!mailblock.isDisposable(email), 'disposable');
  core.assert(await core.deliverable(email), 'bad_domain');
  return { retryAfter: await mail.send(email, mode) };
}));

app.post('/api/auth/verify-code', wrap((req) => {
  const email = core.norm(req.body && req.body.email);
  if (!sec.hit('ver:' + req.ip, 30, 600000)) { const e = new Error('rate'); e.status = 429; throw e; }
  const v = mail.verify(email, req.body && req.body.code, ['register', 'account']);
  if (v.error) { const e = new Error(v.error); if (v.left != null) e.attemptsLeft = v.left; throw e; }
  const u = core.getUser(email);
  if (!u) {
    const t = Date.now(), p = db.get().pendingReg;
    for (const em in p) if (t - (p[em].at || 0) > 30 * 60000) delete p[em];
    p[email] = { at: t };
    db.save();
    return { verified: false, pending: true };
  }
  if (!u.verified) { u.verified = true; u.verifiedAt = Date.now(); db.save(); io.to('c:' + u.email).emit('user', core.view(u, 'light')); }
  return { verified: true };
}));

app.post('/api/auth/register', wrap((req) => {
  const b = req.body || {};
  const email = core.norm(b.email);
  core.assert(core.EMAIL_RE.test(email), 'bad_email');
  core.assert(String(b.pass || '').length >= 8, 'bad_pass');
  core.assert(!mailblock.isDisposable(email), 'disposable');
  if (!sec.hit('reg:' + req.ip, 8, 3600000)) { const e = new Error('rate'); e.status = 429; throw e; }
  const pr = db.get().pendingReg[email];
  core.assert(pr && Date.now() - (pr.at || 0) < 30 * 60000, 'verify_first');
  delete db.get().pendingReg[email];
  const ref = b.ref || (b.blob && b.blob.refBy) || '';
  const u = core.createUser(email, b.pass, { name: b.name || (b.blob && b.blob.name), ref, verified: true });
  return { email: u.email, token: core.issueToken(u, req), name: u.name };
}));

app.post('/api/auth/login', wrap((req) => {
  const email = core.norm(req.body && req.body.email);
  if (!sec.hit('login:' + req.ip, 25, 300000)) { const e = new Error('rate'); e.status = 429; e.retryAfter = sec.retry('login:' + req.ip); throw e; }
  if (!sec.hit('acct:' + email, 10, 600000)) { const e = new Error('rate'); e.status = 429; throw e; }
  const out = core.login(email, req.body && req.body.pw, req);
  sec.clearHits('acct:' + email);
  return out;
}));

app.post('/api/auth/logout', optAuth, wrap((req) => { if (req.user) core.revoke(req.user); return true; }));

app.post('/api/auth/reset', wrap((req) => {
  const email = core.norm(req.body && req.body.email);
  const pass = String((req.body && req.body.pass) || '');
  if (!sec.hit('reset:' + req.ip, 10, 600000)) { const e = new Error('rate'); e.status = 429; throw e; }
  const u = core.getUser(email);
  core.assert(u, 'no_account');
  core.assert(pass.length >= 8, 'bad_pass');
  const v = mail.verify(email, req.body && req.body.code, ['reset']);
  if (v.error) throw new Error(v.error);
  u.pass = core.hashPass(pass);
  u.verified = true;
  core.revoke(u);
  db.save();
  return true;
}));

/* ---------- профиль ---------- */
app.put('/api/user/:id', auth, wrap((req) => {
  const em = core.norm(req.params.id);
  core.assert(em === req.user.email || isAdmin(req), 'no_auth');
  if (!sec.hit('put:' + req.ip, 120, 60000)) { const e = new Error('rate'); e.status = 429; throw e; }
  const u = core.getUser(em);
  core.assert(u, 'no_user');
  const p = core.sanitizePatch(req.body);
  if (p.name != null) u.name = p.name;
  if (p.supLang != null) u.supLang = p.supLang;
  if (p.cardWait != null) u.cardWait = p.cardWait;
  if (req.body && req.body.clearNotifs) u.notifs = [];
  if (p.notifs) u.notifs = core.mergeNotifs(u.notifs, p.notifs);
  if (p.hist) u.hist = core.mergeHist(u.hist, p.hist);
  u.updatedAt = Date.now();
  db.save();
  const light = core.view(u, 'light');
  io.to('c:' + em).emit('user', light);
  return light;
}));

/* ---------- операции ---------- */
const op = (fn) => wrap(async (req) => {
  if (!sec.hit('op:' + req.user.email, 120, 60000)) { const e = new Error('rate'); e.status = 429; throw e; }
  const out = await fn(req.user, req.body || {});
  db.save();
  const light = core.view(req.user, 'light');
  io.to('c:' + req.user.email).emit('user', light);
  io.to('a').emit('user', core.view(req.user, 'admin'));
  return { result: out, user: light };
});

app.post('/api/op/order', auth, op(async (u, b) => {
  const o = await ledger.placeOrder(u, b);
  const pair = String((o && o.pair) || b.pair || '').toUpperCase();
  const coin = pair.slice(0, -4);
  core.pushHist(u, `${o.type === 'limit' ? 'Limit' : 'Market'} ${o.side} ${o.qty} ${coin} @ ${o.price}`);
  if (o.type === 'limit') core.notify(u, 'Limit order placed', `${o.side.toUpperCase()} ${o.qty} ${coin} @ ${o.price}`, 'info');
  return o;
}));
app.post('/api/op/cancel', auth, op((u, b) => {
  const id = String(b.id || '');
  const o = (u.orders || []).find((x) => x.id === id) || null;
  const r = ledger.cancel(u, id);
  if (o) core.pushHist(u, `Limit order cancelled: ${o.qty} ${o.pair.slice(0, -4)} @ ${o.price}`);
  return r;
}));
app.post('/api/op/swap', auth, op((u, b) => {
  const r = ledger.swap(u, b);
  u.feesPaid = ledger.round((u.feesPaid || 0) + r.feeUsd);
  core.pushHist(u, `Swap fee: ${r.feeUsd} USDT`);
  return r;
}));
app.post('/api/op/stake', auth, op((u, b) => ledger.stake(u, b.coin, b.amount)));
app.post('/api/op/unstake', auth, op((u, b) => ledger.unstake(u, b.coin)));
app.post('/api/op/withdraw', auth, op((u, b) => {
  core.assert(u.verified, 'not_verified');
  core.assert(!u.frozen, 'frozen');
  const rec = ledger.withdraw(u, b);
  core.pushHist(u, `Withdrawal request: ${rec.amt} ${rec.coin}`);
  core.notify(u, 'Withdrawal request created', `${rec.amt} ${String(rec.coin).split(' | ')[0]} · ${rec.addr.slice(0, 10)}…`, 'warn');
  bot.notifyWithdraw(u.email, rec.t, rec).catch(() => {});
  return rec;
}));
app.post('/api/op/kyc', auth, op((u, b) => {
  const kd = core.sanitizeKyc(b);
  core.assert(kd && kd.fname && kd.lname && kd.dob && kd.country, 'bad_kyc');
  core.assert(kd.selfie, 'no_selfie');
  u.kycData = kd;
  u.kycReq = true;
  u.kycFname = kd.fname; u.kycLname = kd.lname; u.kycDob = kd.dob; u.kycCountry = kd.country;
  u.kycDoc = kd.doc || ''; u.kycSelfie = kd.selfie || '';
  core.pushHist(u, `KYC submitted: ${kd.fname} ${kd.lname}`);
  core.notify(u, 'Verification submitted', 'Documents are under review.', 'info');
  bot.notifyKYC(u.email, kd).catch(() => {});
  return true;
}));
app.post('/api/op/ref', auth, op((u, b) => {
  const code = String(b.code || '').toUpperCase().slice(0, 12);
  if (!code || u.refBy) return u.refBy || '';
  const owner = core.findByRef(code);
  core.assert(owner && owner.email !== u.email, 'bad_ref');
  u.refBy = code;
  owner.refCount = (owner.refCount || 0) + 1;
  core.notify(owner, 'Referral activated', 'Invited: ' + core.maskEmail(u.email), 'ref');
  io.to('c:' + owner.email).emit('user', core.view(owner, 'light'));
  return code;
}));

/* ---------- чат ---------- */
function chatKey(req, strict) {
  const key = String(req.params.id || '').slice(0, 120);
  core.assert(key, 'key');
  if (key.startsWith('guest_')) {
    core.assert(/^guest_[a-z0-9]{10,32}$/.test(key), 'bad_key');
    if (strict) core.assert(sec.safeEq(String(req.headers['x-guest-token'] || ''), guestSig(key)), 'bad_key');
    return key;
  }
  const me = core.userByToken(bearer(req));
  core.assert(me && (me.email === key || isAdmin(req)), 'no_auth');
  return key;
}

app.put('/api/chat/:id', wrap((req) => {
  const key = chatKey(req, true);
  if (!sec.hit('chat:' + req.ip, 150, 60000)) { const e = new Error('rate'); e.status = 429; throw e; }
  const b = req.body || {};
  const d = db.get();
  const prev = (d.chats[key] || {}).thread || [];
  const map = new Map();
  for (const m of prev) map.set(m.t, m);
  for (const m of (Array.isArray(b.thread) ? b.thread.slice(-300) : [])) {
    const t = Number(m && m.t) || Date.now();
    map.set(t, { t, from: m && m.from === 'admin' ? 'admin' : 'user', text: core.str(m && m.text, 1000) });
  }
  const thread = [...map.values()].sort((a, z) => a.t - z.t).slice(-300);
  let unreadAdmin = 0;
  for (let i = thread.length - 1; i >= 0; i--) { if (thread[i].from === 'admin') break; unreadAdmin++; }
  const c = {
    thread,
    unreadUser: Math.max(0, Math.min(999, Number(b.unreadUser) || 0)),
    unreadAdmin: Math.min(999, unreadAdmin),
    last: thread.length ? thread[thread.length - 1].t : Date.now(),
  };
  d.chats[key] = c;
  db.save();
  io.to('c:' + key).to('a').emit('chat', key, c);
  return c;
}));

app.get('/api/support/thread', wrap((req, res) => {
  const key = chatKey({ params: { id: String(req.query.key || '') }, headers: req.headers, ip: req.ip }, false);
  const c = db.get().chats[key];
  const out = { thread: (c && c.thread) || [], unreadUser: (c && c.unreadUser) || 0 };
  res.json({ ok: true, data: out, thread: out.thread, unreadUser: out.unreadUser });
}));

function supportKey(req) {
  const key = String((req.body && req.body.key) || '').slice(0, 120);
  core.assert(key, 'key');
  if (key.startsWith('guest_')) {
    core.assert(/^guest_[a-z0-9]{10,32}$/.test(key), 'bad_key');
    core.assert(sec.safeEq(String(req.headers['x-guest-token'] || ''), guestSig(key)), 'bad_key');
    return key;
  }
  const me = core.userByToken(bearer(req));
  core.assert(me && me.email === key, 'no_auth');
  return key;
}

app.post('/api/support/notify', wrap((req) => {
  if (!sec.hit('sup:' + req.ip, 40, 60000)) { const e = new Error('rate'); e.status = 429; throw e; }
  const b = req.body || {};
  const key = supportKey(req);
  const text = core.str(b.text, 1000).trim();
  core.assert(key && text, 'key_text');
  if (b.email && core.EMAIL_RE.test(String(b.email))) {
    db.get().guestContacts[key] = core.str(b.email, 120);
    db.save();
  }
  const c = core.chatPush(key, 'user', text);
  bot.notifySupport(key, text, b.email).catch(() => {});
  return c;
}));

app.post('/api/support/contact', wrap((req) => {
  const key = String((req.body && req.body.key) || '');
  const email = core.str(req.body && req.body.email, 120);
  if (key && core.EMAIL_RE.test(email)) { db.get().guestContacts[key] = email; db.save(); }
  return true;
}));

/* ---------- админ ---------- */


const emitUser = (u) => {
  io.to('c:' + u.email).emit('user', core.view(u, 'light'));
  io.to('a').emit('user', core.view(u, 'admin'));
};

const adm = (fn) => wrap((req) => {
  if (!ADM_TOKEN) { const e = new Error('no_admin'); e.status = 403; throw e; }
  if (!isAdmin(req)) { const e = new Error('bad_token'); e.status = 401; throw e; }
  if (!sec.hit('adm:' + req.ip, 240, 60000)) { const e = new Error('rate'); e.status = 429; throw e; }
  const out = fn(req.body || {});
  db.save();
  return out;
});

app.post('/api/admin/login', wrap((req) => {
  if (!ADM_TOKEN) { const e = new Error('no_admin'); e.status = 403; throw e; }
  if (!sec.hit('adm_login:' + req.ip, 20, 600000)) { const e = new Error('rate'); e.status = 429; throw e; }
  core.assert(sec.safeEq(String((req.body || {}).token || ''), ADM_TOKEN), 'bad_token');
  return true;
}));

app.post('/api/admin/credit', adm((b) => { const u = core.admCredit(core.norm(b.email), b.coin, Number(b.amount), core.str(b.note, 60)); emitUser(u); return core.view(u, 'admin'); }));
app.post('/api/admin/aml', adm((b) => { const u = core.admAML(core.norm(b.email)); emitUser(u); return core.view(u, 'admin'); }));
app.post('/api/admin/unaml', adm((b) => { const u = core.admUnAML(core.norm(b.email)); emitUser(u); return core.view(u, 'admin'); }));
app.post('/api/admin/kyc', adm((b) => { const u = core.admKYC(core.norm(b.email), b.decision); emitUser(u); return core.view(u, 'admin'); }));
app.post('/api/admin/verify', adm((b) => { const u = core.admVerify(core.norm(b.email), b.on); emitUser(u); return core.view(u, 'admin'); }));
app.post('/api/admin/decide', adm((b) => { const u = core.getUser(b.email); core.assert(u, 'no_user'); const x = core.admDecide(u.email, String(b.wdId || ''), !!b.ok); emitUser(u); return x; }));
app.post('/api/admin/broadcast', adm((b) => core.admBroadcast(b.title, b.body)));
app.post('/api/admin/refpct', adm((b) => core.setSettings({ refPct: Math.max(0, Math.min(100, Number(b.value) || 0)) })));
app.post('/api/admin/price', adm((b) => core.setPrice(b.symbol, b.price)));
app.post('/api/admin/shift', adm((b) => core.setShift(b.symbol, b.pct, b.seconds)));
app.post('/api/admin/wallet', adm((b) => core.setWallet(b.network, b.address)));
app.post('/api/admin/delwallet', adm((b) => core.delWallet(b.network)));
app.post('/api/admin/chat', adm((b) => {
  const key = core.str(b.key || b.email, 120);
  const c = core.chatPush(key, 'admin', b.text);
  io.to('c:' + key).to('a').emit('chat', key, c);
  return c;
}));

app.post('/api/price/reset', wrap((req) => {
  if (!isAdmin(req)) { const e = new Error('bad_token'); e.status = 401; throw e; }
  if (!sec.hit('pr:' + req.ip, 30, 60000)) { const e = new Error('rate'); e.status = 429; throw e; }
  const d = core.resetPrice((req.body || {}).symbol || '');
  io.emit('prices', d.prices);
  io.emit('shift', d.shift);
  return d;
}));

app.use('/api', (_q, s) => s.status(404).json({ error: 'not_found' }));
app.use((err, _q, s, _n) => {
  const st = err.status || 500;
  if (st >= 500) console.error('[http]', err.message);
  s.status(st).json({ error: err.message || 'server', data: { error: err.message || 'server' } });
});

prices.start();
setInterval(() => {
  let fills = [];
  try { fills = ledger.matchAll() || []; } catch (e) { console.error('[match]', e.message); }
  for (const f of fills) {
    const coin = f.order.pair.slice(0, -4);
    core.pushHist(f.user, `Limit order filled: ${f.order.side} ${f.order.qty} ${coin} @ ${f.trade.price}`);
    core.notify(f.user, 'Order filled', `${f.order.side.toUpperCase()} ${f.order.qty} ${coin} @ ${f.trade.price}`, 'money');
    emitUser(f.user);
  }
}, 2000).unref();
setInterval(() => {
  const d = db.get();
  for (const em in d.users) {
    const dr = ledger.recompute(d.users[em]);
    if (Object.keys(dr).length) { console.error('[drift]', em, JSON.stringify(dr)); ledger.repair(d.users[em]); db.save(); }
  }
}, 600000).unref();
setInterval(() => {
  const p = db.get().pendingReg, t = Date.now(); let n = 0;
  for (const em in p) if (t - (p[em].at || 0) > 30 * 60000) { delete p[em]; n++; }
  if (n) db.save();
}, 300000).unref();

server.listen(PORT, '127.0.0.1', () => console.log('127.0.0.1:' + PORT));
if (process.env.BOT_TOKEN && process.env.OWNER_ID) bot.start().start({ drop_pending_updates: true });