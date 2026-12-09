'use strict';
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
