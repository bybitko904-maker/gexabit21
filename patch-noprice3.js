#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const R = __dirname;
const PRICES = path.join(R, 'prices.js');
const LEDGER = path.join(R, 'ledger.js');
const SERVER = path.join(R, 'server.js');
const REVERT = process.argv.includes('--revert');

const PRICES_SRC = `'use strict';
const db = require('./db');

const TTL = 60000, TICK = 90000, EXT_TTL = 180000, MAX_WANT = 400, PAGES = 4;
const cache = new Map();
const ids = new Map();
const ext = new Map();
const wanted = new Set();
let at = 0, timer = null;

const CG = 'https://api.coingecko.com/api/v3';
const BIN = 'https://api.binance.com/api/v3/ticker/price';
const PAIR_RE = /^[A-Z0-9]{2,12}USDT$/;

const norm = (s) => String(s || '').toUpperCase();
const base = (s) => norm(s).replace(/USDT$/, '');
const valid = (s) => PAIR_RE.test(norm(s));
const t = (ms) => AbortSignal.timeout(ms);

function orderSyms() {
  const out = new Set();
  const d = db.get();
  for (const em in d.users) for (const o of d.users[em].orders || []) if (o && o.pair) out.add(o.pair);
  return [...out];
}

function want(s) {
  if (!valid(s) || wanted.has(s)) return;
  wanted.add(s);
  if (wanted.size > MAX_WANT) wanted.delete(wanted.values().next().value);
}

async function bulk() {
  let ok = false;
  for (let p = 1; p <= PAGES; p++) {
    try {
      const r = await fetch(CG + '/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=' + p, { signal: t(6000) });
      if (!r.ok) break;
      const arr = await r.json();
      if (!Array.isArray(arr) || !arr.length) break;
      for (const c of arr) {
        const s = String(c.symbol || '').toUpperCase();
        const pr = Number(c.current_price);
        if (!s || !(pr > 0)) continue;
        cache.set(s, pr);
        if (c.id && !ids.has(s)) ids.set(s, c.id);
        ok = true;
      }
    } catch (e) { break; }
  }
  if (ok) at = Date.now();
  return ok;
}

async function cgSingle(sym) {
  const b = base(sym);
  let id = ids.get(b);
  if (!id) {
    try {
      const r = await fetch(CG + '/search?query=' + encodeURIComponent(b), { signal: t(4000) });
      if (r.ok) {
        const d = await r.json();
        const hit = (d.coins || []).find((c) => String(c.symbol).toUpperCase() === b);
        if (hit && hit.id) { id = hit.id; ids.set(b, id); }
      }
    } catch (e) {}
  }
  if (!id) return 0;
  try {
    const r = await fetch(CG + '/simple/price?ids=' + encodeURIComponent(id) + '&vs_currencies=usd', { signal: t(4000) });
    if (!r.ok) return 0;
    const d = await r.json();
    const pr = Number(d && d[id] && d[id].usd);
    if (pr > 0) { cache.set(b, pr); return pr; }
  } catch (e) {}
  return 0;
}

async function binSingle(sym) {
  try {
    const r = await fetch(BIN + '?symbol=' + encodeURIComponent(norm(sym)), { signal: t(3500) });
    if (!r.ok) return 0;
    const d = await r.json();
    const pr = Number(d && d.price);
    if (pr > 0) { cache.set(base(sym), pr); return pr; }
  } catch (e) {}
  return 0;
}

async function tick() {
  await bulk();
  const now = Date.now();
  for (const s of orderSyms()) { const e = ext.get(s); if (e && !cache.has(base(s))) e.at = now; }
  for (const [k, e] of [...ext]) if (now - e.at > EXT_TTL) ext.delete(k);
}

function fresh() {
  if (at > 0 && Date.now() - at < TTL) return true;
  const now = Date.now();
  for (const e of ext.values()) if (now - e.at < EXT_TTL) return true;
  return false;
}

function native(sym) { return cache.has(base(sym)); }

async function ensure(sym) {
  const s = norm(sym);
  if (!valid(s)) return 0;
  const now = price(s);
  want(s);
  if (now > 0) return now;
  if (await cgSingle(s)) return price(s);
  if (await binSingle(s)) return price(s);
  return 0;
}

function soft(sym, p) {
  const s = norm(sym), v = Number(p);
  if (!valid(s) || !(v > 0)) return 0;
  ext.set(s, { p: v, at: Date.now() });
  want(s);
  return v;
}

function price(sym) {
  const s = norm(sym), b = base(s);
  const d = db.get();
  const ov = (d.prices || {})[s];
  if (ov > 0) return ov;
  let v = cache.get(b);
  if (!v) { const e = ext.get(s); if (e && Date.now() - e.at < EXT_TTL) v = e.p; }
  if (!v) return 0;
  const sh = (d.shift || {})[s];
  if (!sh || !sh.sec) return v;
  const k = Math.min(1, Math.max(0, (Date.now() - (sh.at || 0)) / (sh.sec * 1000)));
  return v * (1 + (sh.pct / 100) * k);
}

function start() {
  if (timer) return;
  tick();
  timer = setInterval(tick, TICK);
  timer.unref();
}

module.exports = { price, fresh, start, ensure, soft, native };
`;

const PLACE = `async function placeOrder(u, b) {
  assert(!u.frozen, 'frozen');
  const pair = String(b.pair || '').toUpperCase();
  assert(PAIR_RE.test(pair), 'bad_pair');
  const side = b.side === 'sell' ? 'sell' : 'buy';
  const type = b.type === 'limit' ? 'limit' : 'market';
  const coin = pair.slice(0, -4);
  const amount = round(b.amount);
  assert(amount > 0, 'bad_amount');

  const guess = round(b.seen) || round(b.price) || 0;
  let mkt = prices.price(pair);
  const native = mkt > 0;
  if (!native) {
    mkt = (await Promise.race([
      prices.ensure(pair).catch(() => 0),
      new Promise((r) => setTimeout(() => r(0), 3500)),
    ])) || (guess > 0 ? prices.soft(pair, guess) : 0);
  }
  assert(mkt > 0, 'no_price');

  let p;
  if (type === 'limit') {
    p = round(b.price);
    assert(p > 0, 'bad_price');
    const band = native ? 1 : 1.05;
    if (side === 'buy') assert(p <= mkt * band, 'price_above_market');
    else assert(p >= mkt / band, 'price_below_market');
  } else {
    p = mkt;
    const seen = Number(b.seen);
    if (native && seen > 0) {
      const tol = (db.get().shift || {})[pair] ? 0.15 : 0.03;
      assert(Math.abs(seen - p) / p <= tol, 'price_moved');
    }
  }

  const qty = round(amount / p);
  assert(qty > 0, 'bad_qty');

  if (side === 'buy') debit(u, 'USDT', amount, 'order_lock', pair);
  else debit(u, coin, qty, 'order_lock', pair);

  const id = 'o' + crypto.randomBytes(6).toString('hex');
  const o = { id, pair, side, type, price: p, qty, amount, t: Date.now(), time: new Date().toISOString(), createdAt: Date.now(), filledAt: 0 };

  if (type === 'limit') {
    u.orders = u.orders || [];
    u.orders.unshift(o);
    if (u.orders.length > 200) u.orders.length = 200;
  } else {
    u.trades = u.trades || [];
    u.trades.unshift({ id: 't' + crypto.randomBytes(6).toString('hex'), side, pair, amount, price: p, qty, type: 'MARKET', status: 'FILLED', createdAt: o.createdAt, filledAt: Date.now(), time: o.time });
    if (u.trades.length > 200) u.trades.length = 200;
    if (side === 'buy') credit(u, coin, qty, 'trade_buy', pair);
    else credit(u, 'USDT', round(p * qty), 'trade_sell', pair);
  }
  return o;
}`;

const SWAP_HEAD = `async function swap(u, b) {
  assert(!u.frozen, 'frozen');
  const from = String(b.from || '').toUpperCase().slice(0, 12);
  const to = String(b.to || '').toUpperCase().slice(0, 12);
  assert(from && to && from !== to, 'bad_pair');
  const amount = round(b.amount);
  assert(amount > 0, 'bad_amount');
  const pf = from === 'USDT' ? 1 : ((await prices.ensure(from + 'USDT')) || prices.price(from + 'USDT'));
  const pt = to === 'USDT' ? 1 : ((await prices.ensure(to + 'USDT')) || prices.price(to + 'USDT'));
  assert(pf > 0 && pt > 0, 'no_price');
  const usd = amount * pf;
  assert(usd >= MIN_SWAP_USD, 'min_swap');
  debit(u, from, amount, 'swap_out', to);
  const out = round((amount * (1 - SWAP_FEE) * pf) / pt);
  assert(out > 0, 'bad_amount');
  credit(u, to, out, 'swap_in', from);
  return { out, feeUsd: round(usd * SWAP_FEE) };
}`;

const WD_HEAD = `async function withdraw(u, b) {
  assert(!u.frozen, 'frozen');
  const net = String(b.net || '').trim().slice(0, 40);
  assert(net, 'bad_net');
  const coin = net.split(' | ')[0].trim().toUpperCase();
  assert(coin, 'bad_net');
  const addr = String(b.addr || '').trim().slice(0, 160);
  assert(addr.length >= 8, 'bad_addr');
  const amt = round(b.amt);
  assert(amt > 0, 'bad_amount');
  const p = coin === 'USDT' ? 1 : ((await prices.ensure(coin + 'USDT')) || prices.price(coin + 'USDT'));
  assert(p > 0, 'no_price');
  assert(amt * p >= MIN_WD_USD, 'min_wd');
  const fee = round(WITHDRAW_FEE_USD / p);
  debit(u, coin, round(amt + fee), 'wd_lock', net);
  u.wd = u.wd || [];
  const rec = { t: Date.now(), time: new Date().toISOString(), coin: net, amt, fee, addr, status: 'processing' };
  u.wd.unshift(rec);
  if (u.wd.length > 200) u.wd.length = 200;
  return rec;
}`;

function die(m) { console.error('✗ ' + m); process.exit(1); }

function replaceFn(src, name, body) {
  const re = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\([^)]*\\)\\s*\\{');
  const m = src.match(re);
  if (!m) throw new Error('нет функции ' + name);
  let depth = 0, i = m.index + m[0].length - 1;
  for (; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (!depth) break; }
    else if (ch === "'" || ch === '"' || ch === '\`') {
      const q = ch; i++;
      while (i < src.length && src[i] !== q) { if (src[i] === '\\\\') i++; i++; }
    } else if (ch === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\\n') i++; }
  }
  return src.slice(0, m.index) + body + src.slice(i + 1);
}

if (REVERT) {
  for (const f of [PRICES, LEDGER, SERVER]) {
    const b = f + '.bak-np3';
    if (fs.existsSync(b)) { fs.copyFileSync(b, f); console.log('↩ ' + path.basename(f)); }
  }
  console.log('Готово. systemctl restart gexabit');
  process.exit(0);
}

for (const f of [PRICES, LEDGER, SERVER]) {
  if (!fs.existsSync(f)) die('нет файла ' + f);
  fs.copyFileSync(f, f + '.bak-np3');
}
console.log('✓ бэкапы .bak-np3');

try {
  let L = fs.readFileSync(LEDGER, 'utf8');
  L = replaceFn(L, 'placeOrder', PLACE);
  L = replaceFn(L, 'swap', SWAP_HEAD);
  L = replaceFn(L, 'withdraw', WD_HEAD);
  fs.writeFileSync(LEDGER, L);

  let S = fs.readFileSync(SERVER, 'utf8');
  if (!S.includes('const out = await fn(req.user')) {
    S = S.replace('const op = (fn) => wrap((req) => {', 'const op = (fn) => wrap(async (req) => {');
    S = S.replace('const out = fn(req.user, req.body || {});', 'const out = await fn(req.user, req.body || {});');
    if (!S.includes('const out = await fn(req.user')) die('не удалось пропатчить op');
    console.log('+ op await');
  }
  fs.writeFileSync(SERVER, S);

  fs.writeFileSync(PRICES, PRICES_SRC);
  console.log('✓ функции переписаны, prices.js → CoinGecko + мягкая цена');
} catch (e) {
  for (const f of [PRICES, LEDGER, SERVER]) {
    const b = f + '.bak-np3';
    if (fs.existsSync(b)) fs.copyFileSync(b, f);
  }
  die(e.message + ' — откатано');
}

for (const f of [PRICES, LEDGER, SERVER]) {
  try { execFileSync('node', ['--check', f], { stdio: 'pipe' }); }
  catch (e) {
    console.error('✗ синтаксис ' + path.basename(f));
    console.error(String(e.stderr || e.message));
    for (const g of [PRICES, LEDGER, SERVER]) fs.copyFileSync(g + '.bak-np3', g);
    die('откатано');
  }
}
console.log('✓ синтаксис');

const TEST = `
const ledger = require('./ledger');
const mk = () => ({ bal: { USDT: 1000 }, journal: [], orders: [], trades: [] });
(async () => {
  let ok = 0;
  try { const u = mk(); const o = await ledger.placeOrder(u, { pair: 'XMRUSDT', side: 'buy', type: 'market', amount: 100, seen: 345 }); console.log('MARKET OK', o.price, o.qty); ok++; }
  catch (e) { console.log('MARKET FAIL', e.message); }
  try { const u = mk(); const o = await ledger.placeOrder(u, { pair: 'XMRUSDT', side: 'buy', type: 'limit', price: 340, amount: 100, seen: 345 }); console.log('LIMIT OK', o.price); ok++; }
  catch (e) { console.log('LIMIT FAIL', e.message); }
  try { const u = mk(); const o = await ledger.placeOrder(u, { pair: 'BTCUSDT', side: 'buy', type: 'market', amount: 100, seen: 0 }); console.log('BTC OK', o.price); ok++; }
  catch (e) { console.log('BTC FAIL', e.message); }
  process.exit(ok === 3 ? 0 : 1);
})();
`;
fs.writeFileSync(path.join(R, '.np-test.js'), TEST);

let pass = true;
try {
  console.log(execFileSync('node', ['.np-test.js'], { cwd: R, encoding: 'utf8', timeout: 30000 }));
} catch (e) {
  pass = false;
  console.log(String(e.stdout || ''));
  console.log(String(e.stderr || ''));
}

if (!pass) {
  for (const f of [PRICES, LEDGER, SERVER]) fs.copyFileSync(f + '.bak-np3', f);
  console.log('\n✗ тест не прошёл — файлы откатаны, служба не тронута');
  process.exit(1);
}

console.log('\n✓ тест пройден. Перезапускаю службу');
execFileSync('systemctl', ['restart', 'gexabit']);
console.log('Готово. Ctrl+F5 в браузере.');
console.log('Откат: node patch-noprice3.js --revert && systemctl restart gexabit');