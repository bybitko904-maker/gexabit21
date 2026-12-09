'use strict';
const crypto = require('crypto');
const db = require('./db');
const prices = require('./prices');

const SWAP_FEE = 0.01, MIN_SWAP_USD = 1, MIN_WD_USD = 10, WITHDRAW_FEE_USD = 1;
const APR = { USDT: 8.9, BTC: 2.1 };
const MIN_STAKE = { USDT: 1, BTC: 0.0001 };
const EPS = 1e-9;

const assert = (c, m) => { if (!c) { const e = new Error(m); e.status = 400; throw e; } };
const round = (n) => { const v = Number(n); return Number.isFinite(v) ? Math.round(v * 1e8) / 1e8 : 0; };
const balOf = (u, c) => round((u.bal || {})[c] || 0);

function journal(u, type, coin, delta, ref) {
  u.journal = u.journal || [];
  const prev = u.jHead || '0'.repeat(64);
  const e = { i: (u.jSeq = (u.jSeq || 0) + 1), t: Date.now(), type, coin: String(coin), delta: round(delta), ref: String(ref || '').slice(0, 64) };
  e.h = crypto.createHash('sha256').update(prev + JSON.stringify(e)).digest('hex');
  u.jHead = e.h;
  u.journal.push(e);

  if (u.journal.length > 4000) {
    u.journal = u.journal.slice(u.journal.length - 3000);
    u.jBaseAt = u.journal[0].i - 1;
    const base = { ...u.bal };
    for (const x of u.journal) base[x.coin] = round((base[x.coin] || 0) - x.delta);
    u.jBase = base;
  }
}

function credit(u, coin, amt, type, ref) {
  const v = round(amt);
  assert(v > 0, 'bad_amount');
  u.bal[coin] = round(balOf(u, coin) + v);
  journal(u, type, coin, v, ref);
  return u.bal[coin];
}

function debit(u, coin, amt, type, ref) {
  const v = round(amt);
  assert(v > 0, 'bad_amount');
  assert(balOf(u, coin) + EPS >= v, 'insufficient');
  u.bal[coin] = round(balOf(u, coin) - v);
  if (u.bal[coin] <= EPS) delete u.bal[coin];
  journal(u, type, coin, -v, ref);
  return u.bal[coin] || 0;
}

function replay(u) {
  const sum = { ...(u.jBase || {}) };
  const from = u.jBaseAt || 0;
  for (const e of u.journal || []) if (e.i > from) sum[e.coin] = round((sum[e.coin] || 0) + e.delta);
  for (const c of Object.keys(sum)) if (Math.abs(sum[c]) < EPS) delete sum[c];
  return sum;
}

function recompute(u) {
  const sum = replay(u);
  const drift = {};
  for (const c of new Set([...Object.keys(sum), ...Object.keys(u.bal || {})])) {
    const d = round((u.bal[c] || 0) - (sum[c] || 0));
    if (Math.abs(d) > 1e-6) drift[c] = d;
  }
  return drift;
}

function repair(u) {
  if (!u.jBase && !(u.journal || []).length) {
    u.jBase = { ...(u.bal || {}) };
    u.jBaseAt = 0;
    return u.bal;
  }
  if (!u.jBase) { u.jBase = {}; u.jBaseAt = 0; }
  u.bal = replay(u);
  return u.bal;
}

/* ---------- ордера ---------- */
const PAIR_RE = /^[A-Z0-9]{2,12}USDT$/;

async function placeOrder(u, b) {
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
      const tol = (db.get().shift || {})[pair] ? 0.15 : 0.06;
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
}

function cancel(u, id) {
  const i = (u.orders || []).findIndex((o) => o.id === id);
  assert(i > -1, 'no_order');
  const o = u.orders[i];
  const coin = o.pair.slice(0, -4);
  if (o.side === 'buy') credit(u, 'USDT', o.amount, 'order_refund', o.pair);
  else credit(u, coin, o.qty, 'order_refund', o.pair);
  u.orders.splice(i, 1);
  return true;
}

function matchAll() {
  const fresh = prices.fresh();
  const d = db.get();
  const fills = [];
  for (const em in d.users) {
    const u = d.users[em];
    if (!u.orders || !u.orders.length) continue;
    for (let i = u.orders.length - 1; i >= 0; i--) {
      const o = u.orders[i];
      const p = prices.price(o.pair);
      if (!p) continue;
      if (!fresh && !(db.get().prices || {})[o.pair]) continue;
      if (!(o.side === 'buy' ? p <= o.price : p >= o.price)) continue;
      const coin = o.pair.slice(0, -4);
      const fill = o.side === 'buy' ? Math.min(o.price, p) : Math.max(o.price, p);
      if (o.side === 'buy') {
        credit(u, coin, o.qty, 'trade_buy', o.pair);
        const back = round(o.amount - fill * o.qty);
        if (back > 0) credit(u, 'USDT', back, 'order_refund', o.pair);
      } else credit(u, 'USDT', round(fill * o.qty), 'trade_sell', o.pair);
      u.trades = u.trades || [];
      o.filledAt = Date.now();
      const trade = { id: 't' + crypto.randomBytes(6).toString('hex'), side: o.side, pair: o.pair, amount: round(fill * o.qty), price: fill, qty: o.qty, type: 'LIMIT', status: 'FILLED', createdAt: o.createdAt || o.t, filledAt: o.filledAt, time: new Date(o.filledAt).toISOString() };
      u.trades.unshift(trade);
      if (u.trades.length > 200) u.trades.length = 200;
      u.orders.splice(i, 1);
      fills.push({ email: em, user: u, order: o, trade });
    }
  }
  if (fills.length) db.save();
  return fills;
}

/* ---------- swap / стейкинг ---------- */
async function swap(u, b) {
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
}

function stakeReward(u, coin) {
  const amt = (u.staked || {})[coin] || 0;
  if (!amt || !APR[coin]) return 0;
  const since = (u.stakeSince || {})[coin] || Date.now();
  const years = Math.max(0, Date.now() - since) / (365 * 24 * 3600 * 1000);
  return round(amt * (APR[coin] / 100) * years);
}

function stake(u, coin, amt) {
  assert(!u.frozen, 'frozen');
  coin = String(coin || '').toUpperCase();
  assert(APR[coin], 'no_apr');
  const a = round(amt);
  assert(a >= (MIN_STAKE[coin] || 1), 'min_stake');
  u.staked = u.staked || {};
  u.stakeSince = u.stakeSince || {};
  const reward = stakeReward(u, coin);
  debit(u, coin, a, 'stake', coin);
  u.staked[coin] = round((u.staked[coin] || 0) + a + reward);
  u.stakeSince[coin] = Date.now();
  return u.staked[coin];
}

function unstake(u, coin) {
  assert(!u.frozen, 'frozen');
  coin = String(coin || '').toUpperCase();
  const a = (u.staked || {})[coin];
  assert(a > 0, 'no_stake');
  const total = round(a + stakeReward(u, coin));
  delete u.staked[coin];
  if (u.stakeSince) delete u.stakeSince[coin];
  credit(u, coin, total, 'unstake', coin);
  return total;
}

/* ---------- вывод ---------- */
async function withdraw(u, b) {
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
}

function decide(u, wdId, ok) {
  const x = (u.wd || []).find((w) => String(w.t) === String(wdId));
  assert(x, 'no_request');
  assert(x.status === 'processing', 'already');
  const coin = String(x.coin).split(' | ')[0];
  if (ok) { x.status = 'completed'; x.decidedAt = Date.now(); }
  else { x.status = 'rejected'; x.decidedAt = Date.now(); credit(u, coin, round(x.amt + (x.fee || 0)), 'wd_refund', String(wdId)); }
  return x;
}

module.exports = {
  placeOrder, cancel, matchAll, swap, stake, unstake, stakeReward, withdraw, decide,
  credit, debit, replay, recompute, repair, balOf, round, APR, SWAP_FEE, MIN_WD_USD, EPS,
};