'use strict';
const crypto = require('crypto');
const db = require('../db');

db.load();
const d = db.get();
let users = 0, toks = 0, refunded = 0;
const r8 = (n) => Math.round((Number(n) || 0) * 1e8) / 1e8;

for (const em in d.users) {
  const u = d.users[em];
  if (u.token) { u.tokenHash = crypto.createHash('sha256').update(u.token).digest('hex'); delete u.token; toks++; }
  if (u.tokenHash && !u.tokenAt) u.tokenAt = Date.now();

  u.bal = u.bal || {};
  u.orders = u.orders || [];

  // вернуть средства, заблокированные старыми лимитками (их держал клиент)
  for (const o of u.orders) {
    const coin = String(o.pair || '').slice(0, -4);
    if (!coin) continue;
    if (o.side === 'buy') u.bal.USDT = r8((u.bal.USDT || 0) + (Number(o.amount) || 0));
    else u.bal[coin] = r8((u.bal[coin] || 0) + (Number(o.qty) || 0));
    refunded++;
  }
  for (const c of Object.keys(u.bal)) if (!(Number(u.bal[c]) > 0)) delete u.bal[c];

  u.journal = []; u.jSeq = 0; u.jHead = null;
  u.jBase = { ...u.bal }; u.jBaseAt = 0;
  u.orders = [];
  u.wd = (u.wd || []).slice(0, 200).map((w) => ({ ...w, time: w.time || new Date().toISOString() }));
  u.deposits = (u.deposits || []).slice(0, 300).map((x) => ({ ...x, time: x.time || new Date().toISOString() }));
  u.trades = (u.trades || []).slice(0, 200);
  u.hist = (u.hist || []).slice(0, 200);
  u.notifs = (u.notifs || []).slice(0, 80);
  users++;
}
d.pendingReg = {};
db.save();

db.flush().then(() => console.log('ок: аккаунтов', users, '| токенов перехешировано', toks, '| ордеров возвращено', refunded));