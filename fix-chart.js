#!/usr/bin/env node
/* GexaBit — прокси Binance для чарта и 24h-полей. Запуск: node fix-chart.js    Откат: node fix-chart.js --revert */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const R = __dirname;
const IDX = path.join(R, 'public', 'index.html');
const SRV = path.join(R, 'server.js');
const REVERT = process.argv.includes('--revert');

function die(m) { console.error('✗ ' + m); process.exit(1); }
function ok(m) { console.log('✓ ' + m); }

for (const f of [IDX, SRV]) if (!fs.existsSync(f)) die('нет ' + f + ' — запускай из /opt/gexabit');

if (REVERT) {
  for (const f of [IDX, SRV]) {
    const b = f + '.bak-chart';
    if (fs.existsSync(b)) { fs.copyFileSync(b, f); console.log('↩ ' + path.basename(f)); }
  }
  try { execFileSync('systemctl', ['restart', 'gexabit'], { stdio: 'inherit' }); } catch (e) {}
  console.log('Готово. Ctrl+F5.');
  process.exit(0);
}

/* ---------------- 1. серверный прокси ---------------- */
const BLOCK = `
/* --- /api/bx: прокси Binance (браузер в РФ до него не достаёт) --- */
const BX = 'https://api.binance.com/api/v3';
const BX_CACHE = new Map();
const BX_TTL = 6000;
const BX_IV = { '1s': '1m', '1m': '1m', '5m': '5m', '15m': '15m', '1h': '1h', '4h': '4h', '1d': '1d' };
const BX_BYBIT = { '1m': '1', '5m': '5', '15m': '15', '1h': '60', '4h': '240', '1d': 'D' };
const BX_OKX = { '1m': '1m', '5m': '5m', '15m': '15m', '1h': '1H', '4h': '4H', '1d': '1D' };
const BX_RE = /^[A-Z0-9]{2,15}USDT$/;

async function bxJson(url, ms) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms || 6000), headers: { 'User-Agent': 'GexaBit/1.0' } });
  if (!r.ok) throw new Error('upstream ' + r.status);
  return r.json();
}

async function bxKlines(sym, iv, limit, endTime) {
  const biv = BX_IV[iv] || '1h';
  try {
    let u = BX + '/klines?symbol=' + encodeURIComponent(sym) + '&interval=' + biv + '&limit=' + limit;
    if (endTime) u += '&endTime=' + endTime;
    const d = await bxJson(u, 5000);
    if (Array.isArray(d) && d.length) return d.map((k) => [k[0], k[1], k[2], k[3], k[4], k[5]]);
  } catch (e) {}
  try {
    let u = 'https://api.bybit.com/v5/market/kline?category=spot&symbol=' + encodeURIComponent(sym) + '&interval=' + (BX_BYBIT[biv] || '60') + '&limit=' + Math.min(1000, limit);
    if (endTime) u += '&end=' + endTime;
    const d = await bxJson(u, 5000);
    const list = d && d.result && d.result.list;
    if (Array.isArray(list) && list.length) return list.map((k) => [Number(k[0]), k[1], k[2], k[3], k[4], k[5]]).sort((a, b) => a[0] - b[0]);
  } catch (e) {}
  try {
    const b = sym.replace(/USDT$/, '');
    const d = await bxJson('https://www.okx.com/api/v5/market/history-candles?instId=' + b + '-USDT&bar=' + (BX_OKX[biv] || '1H') + '&limit=' + Math.min(100, limit), 5000);
    const list = d && d.data;
    if (Array.isArray(list) && list.length) return list.map((k) => [Number(k[0]), k[1], k[2], k[3], k[4], k[5]]).sort((a, b2) => a[0] - b2[0]);
  } catch (e) {}
  try {
    const b = sym.replace(/USDT$/, '');
    const d = await bxJson('https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=' + b + '_USDT&interval=' + biv + '&limit=' + Math.min(100, limit), 5000);
    if (Array.isArray(d) && d.length) return d.map((k) => [Number(k[0]) * 1000, k[5], k[3], k[4], k[2], k[6]]).sort((a, b2) => a[0] - b2[0]);
  } catch (e) {}
  return [];
}

async function bxTickers(syms, win) {
  try {
    const q = encodeURIComponent(JSON.stringify(syms));
    const u = win ? BX + '/ticker?symbols=' + q + '&windowSize=' + win : BX + '/ticker/24hr?symbols=' + q;
    const d = await bxJson(u, 6000);
    if (Array.isArray(d) && d.length) return d;
  } catch (e) {}
  const out = [];
  for (const s of syms) {
    try {
      const k = await bxKlines(s, win ? '1d' : '1h', win ? 8 : 24, 0);
      if (!k.length) continue;
      const hi = k.map((x) => Number(x[2])), lo = k.map((x) => Number(x[3]));
      const first = Number(k[0][1]), last = Number(k[k.length - 1][4]);
      const vol = k.reduce((a, x) => a + Number(x[5]) * Number(x[4]), 0);
      out.push({
        symbol: s, lastPrice: String(last),
        highPrice: String(Math.max.apply(null, hi)), lowPrice: String(Math.min.apply(null, lo)),
        quoteVolume: String(vol),
        priceChangePercent: first ? String(((last - first) / first) * 100) : '0',
      });
    } catch (e) {}
  }
  return out;
}

const bxHandler = (sub) => async (req, res) => {
  try {
    const q = req.query || {};
    let body, key;
    if (sub === 'klines') {
      const sym = String(q.symbol || '').toUpperCase();
      if (!BX_RE.test(sym)) return res.status(400).json({ error: 'bad_symbol' });
      const limit = Math.min(1000, Math.max(1, parseInt(q.limit, 10) || 300));
      const end = parseInt(q.endTime, 10) || 0;
      key = 'k|' + sym + '|' + q.interval + '|' + limit + '|' + end;
      const hit = BX_CACHE.get(key);
      if (hit && Date.now() - hit.t < BX_TTL) { res.set('Cache-Control', 'public, max-age=5'); return res.json(hit.d); }
      body = await bxKlines(sym, String(q.interval || '1h'), limit, end);
      if (!body.length) return res.status(502).json({ error: 'no_data' });
    } else {
      let syms = [];
      try { syms = JSON.parse(String(q.symbols || '[]')); } catch (e) { syms = []; }
      syms = (Array.isArray(syms) ? syms : []).map((s) => String(s).toUpperCase()).filter((s) => BX_RE.test(s)).slice(0, 100);
      if (!syms.length) return res.status(400).json({ error: 'bad_symbols' });
      const win = sub === 'ticker' ? String(q.windowSize || '7d') : '';
      key = 't|' + win + '|' + syms.join(',');
      const hit = BX_CACHE.get(key);
      if (hit && Date.now() - hit.t < BX_TTL) { res.set('Cache-Control', 'public, max-age=5'); return res.json(hit.d); }
      body = await bxTickers(syms, win);
      if (!body.length) return res.status(502).json({ error: 'no_data' });
    }
    BX_CACHE.set(key, { t: Date.now(), d: body });
    if (BX_CACHE.size > 400) BX_CACHE.delete(BX_CACHE.keys().next().value);
    res.set('Cache-Control', 'public, max-age=5');
    res.json(body);
  } catch (e) {
    res.status(502).json({ error: 'upstream' });
  }
};

app.get('/api/bx/klines', bxHandler('klines'));
app.get('/api/bx/ticker/24hr', bxHandler('ticker/24hr'));
app.get('/api/bx/ticker', bxHandler('ticker'));
`;

/* ---------------- 2. правки ---------------- */
let srv = fs.readFileSync(SRV, 'utf8');
let idx = fs.readFileSync(IDX, 'utf8');
const srv0 = srv, idx0 = idx;

if (srv.includes("app.get('/api/bx/klines'")) {
  console.log('… прокси уже вставлен — пропуск');
} else {
  const anchor = "app.get('/health', (req, s) => {";
  if (!srv.includes(anchor)) die('не найден якорь /health в server.js');
  srv = srv.replace(anchor, BLOCK.trim() + '\n\n' + anchor);
  ok('server.js: добавлен /api/bx (klines + ticker, фолбэки Bybit/OKX/Gate)');
}

const BIN = 'https://api.binance.com/api/v3';
const cnt = (idx.match(/https:\/\/api\.binance\.com\/api\/v3/g) || []).length;
if (cnt === 0) console.log('… клиент уже на /api/bx — пропуск');
else {
  idx = idx.split(BIN).join('/api/bx');
  ok('index.html: ' + cnt + ' запрос(ов) переведены на /api/bx');
}

/* ---------------- 3. проверка синтаксиса ---------------- */
if (srv !== srv0) {
  try { execFileSync('node', ['--check', SRV], { stdio: 'pipe' }); ok('синтаксис server.js'); }
  catch (e) { console.error(String(e.stderr || e.message)); die('синтаксис server.js битый — файлы не тронуты'); }
}

/* ---------------- 4. запись ---------------- */
if (srv !== srv0) { if (!fs.existsSync(SRV + '.bak-chart')) fs.writeFileSync(SRV + '.bak-chart', srv0); fs.writeFileSync(SRV, srv); }
if (idx !== idx0) { if (!fs.existsSync(IDX + '.bak-chart')) fs.writeFileSync(IDX + '.bak-chart', idx0); fs.writeFileSync(IDX, idx); }

console.log('\nСтроки с toLowerCase (для следующего фикса):');
try { console.log(execFileSync('grep', ['-n', 'toLowerCase', IDX], { encoding: 'utf8' })); } catch (e) {}

/* ---------------- 5. рестарт + тест ---------------- */
try { execFileSync('systemctl', ['restart', 'gexabit'], { stdio: 'inherit' }); ok('служба перезапущена'); }
catch (e) { console.log('рестарт вручную: systemctl restart gexabit'); }

setTimeout(() => {
  const t1 = 'http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/bx/klines?symbol=BTCUSDT&interval=1h&limit=3';
  try {
    const o = execFileSync('curl', ['-s', '--max-time', '12', t1], { encoding: 'utf8' });
    const j = JSON.parse(o);
    if (Array.isArray(j) && j.length) ok('тест klines: ' + j.length + ' бар(ов)');
    else die('klines пустой');
  } catch (e) { die('тест klines не прошёл: ' + (e.message || '')); }
  console.log('\nГотово. На сайте Ctrl+F5, открой XMR/USDT — свечи должны пойти.');
  console.log('Откат: node fix-chart.js --revert');
}, 1500);