'use strict';
const crypto = require('crypto');
const dns = require('dns').promises;
const db = require('./db');
const ledger = require('./ledger');
const prices = require('./prices');
const sec = require('./security');
const mailblock = require('./mailblock');

const TOKEN_TTL = 14 * 24 * 3600 * 1000;
const MAX_FAILS = 8, LOCK_MS = 15 * 60000;
const PEPPER = String(process.env.PASS_PEPPER || 'gexabit');

const now = () => Date.now();
const norm = (e) => String(e == null ? '' : e).trim().toLowerCase();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const assert = (c, m) => { if (!c) { const e = new Error(m); e.status = 400; throw e; } };
const str = (v, n) => String(v == null ? '' : v).slice(0, n);

const FAKE_DOMAINS = /(^|\.)(example\.(com|org|net)|test|invalid|localhost)$/i;
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('dns_timeout')), ms))]);

const isDisposable = (email) => mailblock.isDisposable(email);

async function deliverable(email) {
  const dom = String(email).split('@')[1] || '';
  if (!dom) return false;
  if (FAKE_DOMAINS.test(dom) && String(process.env.ALLOW_FAKE_DOMAINS ?? '1') === '1') return true;
  try { if ((await withTimeout(dns.resolveMx(dom), 3000)).length) return true; } catch (e) {}
  try { return (await withTimeout(dns.resolve4(dom), 3000)).length > 0; } catch (e) { return false; }
}

let bus = () => {};
function setBus(fn) { bus = fn; }

function hashPass(p) {
  const s = crypto.randomBytes(16).toString('hex');
  return `scrypt$${s}$${crypto.scryptSync(String(p) + PEPPER, s, 64).toString('hex')}`;
}

function checkPass(p, stored) {
  if (!stored) return false;
  if (!String(stored).startsWith('scrypt$')) return stored === String(p);
  const parts = String(stored).split('$');
  if (parts.length !== 3) return false;
  const a = crypto.scryptSync(String(p) + PEPPER, parts[1], 64);
  const b = Buffer.from(parts[2], 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const getUser = (em) => db.get().users[norm(em)] || null;
const requireUser = (em) => { const u = getUser(em); assert(u, 'no_user'); return u; };
const listUsers = () => Object.values(db.get().users).sort((a, b) => b.createdAt - a.createdAt);

/* ---------- токены ---------- */
function issueToken(u, req) {
  const t = crypto.randomBytes(32).toString('hex');
  u.tokenHash = sec.sha256(t);
  u.tokenAt = now();
  u.tokenUA = str(req && req.headers['user-agent'], 160);
  u.tokenIP = sec.sha256(String((req && req.ip) || ''));
  u.fails = 0;
  u.lockedUntil = 0;
  db.save();
  return t;
}

function revoke(u) { delete u.tokenHash; delete u.tokenAt; db.save(); }

function userByToken(t) {
  if (!t) return null;
  const h = sec.sha256(t);
  const d = db.get();
  for (const em in d.users) {
    const u = d.users[em];
    if (!u.tokenHash || !sec.safeEq(u.tokenHash, h)) continue;
    if (now() - (u.tokenAt || 0) > TOKEN_TTL) { revoke(u); return null; }
    return u;
  }
  return null;
}

function login(em, pass, req) {
  const u = getUser(em);
  assert(u, 'bad_credentials');
  if (u.lockedUntil && now() < u.lockedUntil) {
    const e = new Error('locked'); e.status = 429; e.retryAfter = Math.ceil((u.lockedUntil - now()) / 1000); throw e;
  }
  if (!checkPass(pass, u.pass)) {
    u.fails = (u.fails || 0) + 1;
    if (u.fails >= MAX_FAILS) { u.lockedUntil = now() + LOCK_MS; u.fails = 0; }
    db.save();
    const e = new Error('bad_credentials');
    e.attemptsLeft = Math.max(0, MAX_FAILS - (u.fails || 0));
    throw e;
  }
  if (!String(u.pass).startsWith('scrypt$')) u.pass = hashPass(pass);
  return { email: u.email, token: issueToken(u, req), name: u.name };
}

/* ---------- модели ---------- */
function genRef() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 8; i++) s += A[crypto.randomInt(A.length)];
  return s;
}

function normalize(u) {
  u.bal = u.bal || {}; u.notifs = u.notifs || []; u.hist = u.hist || [];
  u.deposits = u.deposits || []; u.wd = u.wd || []; u.trades = u.trades || [];
  u.orders = u.orders || []; u.staked = u.staked || {}; u.stakeSince = u.stakeSince || {};
  u.journal = u.journal || [];
  u.hist = u.hist.filter((h) => h && typeof h === 'object').map((h) => ({ ...h, src: h.src === 'cli' ? 'cli' : 'srv' }));
  if (typeof u.verified !== 'boolean') u.verified = false;
  for (const k of ['refCount', 'refEarned', 'feesPaid']) if (typeof u[k] !== 'number') u[k] = 0;
  if (!u.refCode) u.refCode = genRef();
  return u;
}

function findByRef(code) {
  if (!code) return null;
  for (const em in db.get().users) if (db.get().users[em].refCode === code) return db.get().users[em];
  return null;
}

function maskEmail(e) { const p = String(e).split('@'); return (p[0] || '').slice(0, 2) + '•••@' + (p[1] || ''); }

function notify(u, title, body, kind) {
  u.notifs = u.notifs || [];
  u.notifs.unshift({ t: now(), title: str(title, 120), body: str(body, 400), kind: kind || 'info', read: false, src: 'srv' });
  if (u.notifs.length > 80) u.notifs.length = 80;
}

function pushHist(u, msg) {
  u.hist = u.hist || [];
  const prev = (u.hist[0] && Number(u.hist[0].t)) || 0;
  const t = Math.max(now(), prev + 1);
  u.hist.unshift({ t, msg: str(msg, 400), src: 'srv' });
  if (u.hist.length > 200) u.hist.length = 200;
}

function createUser(email, pass, extra) {
  const em = norm(email);
  assert(EMAIL_RE.test(em), 'bad_email');
  assert(!db.get().users[em], 'already_registered');
  assert(String(pass).length >= 8, 'bad_pass');
  const ok = !!(extra && extra.verified);
  const u = normalize({ email: em, createdAt: now(), bal: {}, verified: ok, verifiedAt: ok ? now() : 0, pass: hashPass(pass), name: str(extra && extra.name, 60) });
  db.get().users[em] = u;
  const ref = String((extra && extra.ref) || '').toUpperCase().slice(0, 12);
  if (ref) {
    const owner = findByRef(ref);
    if (owner && owner.email !== em) {
      u.refBy = ref;
      owner.refCount = (owner.refCount || 0) + 1;
      notify(owner, 'Referral activated', 'Invited: ' + maskEmail(em), 'ref');
      bus('user', owner.email, owner);
    }
  }
  db.save();
  return u;
}

/* ---------- представления ---------- */
function view(u, level) {
  const o = {
    email: u.email, name: u.name, supLang: u.supLang, cardWait: !!u.cardWait,
    verified: !!u.verified, kyc: !!u.kyc, frozen: !!u.frozen,
    refCode: u.refCode, refCount: u.refCount, createdAt: u.createdAt, refBy: u.refBy || '',
    kycFname: u.kycFname || '', kycLname: u.kycLname || '', kycDob: u.kycDob || '', kycCountry: u.kycCountry || '',
  };
  if (level && level !== 'public') {
    o.bal = u.bal; o.staked = u.staked; o.stakeSince = u.stakeSince;
    o.aml = u.aml || null; o.refEarned = u.refEarned; o.feesPaid = u.feesPaid;
    o.notifs = u.notifs;
    o.hist = level === 'admin'
      ? (u.hist || []).map((h) => ({ ...h, msg: h.src === 'cli' ? '~ ' + h.msg : h.msg }))
      : u.hist;
    o.deposits = u.deposits; o.wd = u.wd; o.trades = u.trades; o.orders = u.orders; o.kycReq = !!u.kycReq;
  }
  if (level === 'self' || level === 'admin') o.kycData = u.kycData || null;
  return o;
}
const publicUser = (u) => view(u, 'light');
const publicMin = (u) => ({ email: maskEmail(u.email), name: u.name, refCode: u.refCode, createdAt: u.createdAt, kyc: !!u.kyc, verified: !!u.verified });

/* ---------- схемы ---------- */
function cleanNotif(n) {
  if (!n || typeof n !== 'object') return null;
  const t = Math.min(Number(n.t) || now(), now() + 300000);
  return { t, title: str(n.title, 120), body: str(n.body, 400), kind: ['info', 'money', 'warn', 'bad', 'ref'].includes(n.kind) ? n.kind : 'info', read: !!n.read, src: 'cli' };
}
function cleanHist(h) {
  if (!h || typeof h !== 'object') return null;
  const t = Math.min(Number(h.t) || now(), now() + 300000);
  return { t, msg: str(h.msg, 400), src: 'cli' };
}

function sanitizePatch(p) {
  const out = {};
  if (!p || typeof p !== 'object') return out;
  if (p.name != null) out.name = str(p.name, 60);
  if (p.supLang != null) out.supLang = str(p.supLang, 4);
  if (p.cardWait != null) out.cardWait = !!p.cardWait;
  if (Array.isArray(p.notifs)) out.notifs = p.notifs.map(cleanNotif).filter(Boolean).slice(0, 80);
  if (Array.isArray(p.hist)) out.hist = p.hist.map(cleanHist).filter(Boolean).slice(0, 200);
  return out;
}

function sanitizeKyc(kd) {
  if (!kd || typeof kd !== 'object') return null;
  const o = {};
  for (const k of ['fname', 'lname', 'dob', 'country']) if (kd[k] != null) o[k] = str(kd[k], 60);
  for (const k of ['doc', 'selfie']) {
    const v = String(kd[k] || '');
    if (/^data:image\/(png|jpe?g|webp);base64,/.test(v) && v.length < 1_800_000) o[k] = v;
  }
  o.at = now();
  return o;
}

function mergeNotifs(server, client) {
  const map = new Map();
  const key = (n) => String(n.t) + '|' + String(n.msg || '');
  for (const n of client || []) if (n) map.set(key(n), n);
  for (const n of server || []) if (n) map.set(key(n), n);
  return [...map.values()].sort((a, b) => b.t - a.t).slice(0, 80);
}

function mergeHist(server, client) {
  const map = new Map();
  const key = (n) => String(n.t) + '|' + String(n.msg || '');
  for (const n of client || []) if (n) map.set(key(n), n);
  for (const n of server || []) if (n) map.set(key(n), n);
  return [...map.values()].sort((a, b) => b.t - a.t).slice(0, 200);
}

/* ---------- админ ---------- */
function admCredit(em, coin, amount, note) {
  const u = requireUser(em);
  const amt = ledger.round(amount);
  assert(amt !== 0, 'bad_amount');
  const c = String(coin || 'USDT').toUpperCase().slice(0, 12);
  if (amt > 0) {
    ledger.credit(u, c, amt, 'admin_credit', note || 'admin');
    u.deposits = u.deposits || [];
    u.deposits.unshift({ t: now(), time: new Date().toISOString(), coin: c, amt, status: 'completed' });
    if (u.deposits.length > 300) u.deposits.length = 300;
    pushHist(u, `Deposit credited: ${amt} ${c}`);
    notify(u, 'Deposit credited', `+${amt} ${c}`, 'money');
  } else {
    ledger.debit(u, c, -amt, 'admin_debit', note || 'admin');
    pushHist(u, `Admin debit: ${-amt} ${c}`);
    notify(u, 'Balance debited', `${amt} ${c}`, 'warn');
  }
  db.save();
  bus('user', u.email, u);
  return u;
}

function admPass(em, pass) {
  const u = requireUser(em);
  assert(String(pass || '').length >= 8, 'bad_pass');
  u.pass = hashPass(pass);
  revoke(u);
  pushHist(u, 'Password reset by operator');
  notify(u, 'Password changed', 'Пароль изменён оператором. Войдите заново.', 'warn');
  db.save();
  bus('user', u.email, u);
  return true;
}

function admAML(em) {
  const u = requireUser(em);
  let total = 0;
  for (const c in u.bal) total += (u.bal[c] || 0) * (c === 'USDT' ? 1 : prices.price(c + 'USDT'));
  assert(total > 0, 'empty');
  const coin = Object.keys(u.bal).find((c) => u.bal[c] > 0) || 'USDT';
  u.frozen = true;
  u.aml = { at: now(), coin, net: coin, addr: (db.get().wallets || {})[coin] || '—', amt: ledger.round(u.bal[coin] || total), usd: ledger.round(total), dep: '', conf: '' };
  pushHist(u, `AML check started, frozen: ${u.aml.amt} ${coin}`);
  notify(u, 'AML check started', 'Assets are temporarily frozen.', 'warn');
  db.save();
  bus('user', u.email, u);
  return u;
}

function admUnAML(em) {
  const u = requireUser(em);
  u.frozen = false; u.aml = null;
  pushHist(u, 'AML hold removed');
  notify(u, 'AML check passed', 'Hold lifted.', 'money');
  db.save();
  bus('user', u.email, u);
  return u;
}

function admKYC(em, decision) {
  const u = requireUser(em);
  const d = String(decision || '').toLowerCase();
  if (d === 'freeze') {
    u.frozen = true;
    pushHist(u, 'Account frozen pending KYC');
    notify(u, 'Account frozen', 'Identity verification required.', 'warn');
  } else if (d === 'unfreeze') {
    u.frozen = false;
    pushHist(u, 'Account unfrozen');
    notify(u, 'Account unfrozen', 'Access restored.', 'info');
  } else if (d === 'reject') {
    u.frozen = true; u.kyc = false; u.kycReq = false; u.aml = null;
    u.kycData = null; u.kycDoc = ''; u.kycSelfie = '';
    pushHist(u, 'Verification rejected');
    notify(u, 'Verification rejected', 'Documents rejected. Submit them again.', 'bad');
  } else {
    u.frozen = false; u.kyc = true; u.kycReq = false; u.aml = null;
    pushHist(u, 'Verification approved');
    notify(u, 'Verification passed', 'Access fully restored.', 'money');
  }
  db.save();
  bus('user', u.email, u);
  return u;
}

function admVerify(em, on) {
  const u = requireUser(em);
  u.verified = on !== false;
  notify(u,
    u.verified ? 'Email confirmed' : 'Email confirmation required',
    u.verified ? 'Адрес подтверждён оператором.' : 'Подтвердите адрес заново.',
    u.verified ? 'info' : 'warn');
  db.save();
  bus('user', u.email, u);
  return u;
}

function admDecide(em, wdId, ok) {
  const u = requireUser(em);
  const x = ledger.decide(u, wdId, !!ok);
  pushHist(u, x.status === 'completed' ? `Withdrawal completed: ${x.amt} ${x.coin}` : 'Withdrawal rejected, refunded');
  notify(u, x.status === 'completed' ? 'Withdrawal completed' : 'Withdrawal rejected',
    x.status === 'completed' ? `${x.amt} ${x.coin} sent.` : 'Funds returned to your balance.',
    x.status === 'completed' ? 'money' : 'bad');
  db.save();
  bus('user', u.email, u);
  return x;
}

function admBroadcast(title, body) {
  const b = { id: genRef(), title: str(title, 120), body: str(body, 600), at: now() };
  assert(b.title && b.body, 'need_text');
  db.get().broadcast = b;
  db.save();
  bus('broadcast', b);
  return b;
}

function normSym(s) {
  const v = String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  assert(v, 'need_symbol');
  return v.endsWith('USDT') ? v : v + 'USDT';
}

function setPrice(symbol, price) {
  const sym = normSym(symbol);
  const p = Number(price);
  const d = db.get();
  d.shift = d.shift || {};
  if (!(p > 0)) { delete d.prices[sym]; delete d.shift[sym]; }
  else d.prices[sym] = ledger.round(p);
  db.save();
  bus('prices', d.prices);
  bus('shift', d.shift);
  return d.prices;
}

function setShift(symbol, pct, seconds) {
  const sym = normSym(symbol);
  const p = Number(pct);
  const s = Math.round(Number(seconds));
  assert(Number.isFinite(p), 'bad_pct');
  assert(Number.isFinite(s) && s >= 1 && s <= 31536000, 'bad_sec');
  const d = db.get();
  d.shift = d.shift || {};
  if (!p) delete d.shift[sym];
  else d.shift[sym] = { pct: ledger.round(p), sec: s, at: now() };
  db.save();
  bus('shift', d.shift);
  return d.shift;
}

function clearShift(symbol) {
  const d = db.get();
  d.shift = d.shift || {};
  if (symbol) delete d.shift[normSym(symbol)];
  else d.shift = {};
  db.save();
  bus('shift', d.shift);
  return d.shift;
}

function resetPrice(symbol) {
  const d = db.get();
  d.shift = d.shift || {};
  if (symbol) { const s = normSym(symbol); delete d.shift[s]; delete d.prices[s]; }
  else { d.shift = {}; d.prices = {}; }
  db.save();
  bus('prices', d.prices);
  bus('shift', d.shift);
  return { prices: d.prices, shift: d.shift };
}

function setSettings(patch) {
  db.get().settings = Object.assign(db.get().settings || {}, patch || {});
  db.save();
  bus('settings', db.get().settings);
  return db.get().settings;
}

function setWallet(network, address) {
  const k = str(network, 60).trim();
  const a = str(address, 160).trim();
  assert(k && a, 'need_args');
  db.get().wallets[k] = a;
  db.save();
  bus('wallets', db.get().wallets);
  return db.get().wallets;
}

function delWallet(network) {
  const k = str(network, 60).trim();
  assert(k, 'need_net');
  delete db.get().wallets[k];
  db.save();
  bus('wallets', db.get().wallets);
  return db.get().wallets;
}

function chatPush(key, from, text) {
  const k = str(key, 120);
  assert(k, 'need_key');
  const d = db.get();
  const c = d.chats[k] || { thread: [], unreadUser: 0, unreadAdmin: 0, last: 0 };
  c.thread.push({ t: now(), from: from === 'admin' ? 'admin' : 'user', text: str(text, 1000) });
  if (c.thread.length > 300) c.thread = c.thread.slice(-300);
  c.last = now();
  if (from === 'user') c.unreadAdmin = (c.unreadAdmin || 0) + 1;
  else { c.unreadUser = (c.unreadUser || 0) + 1; c.unreadAdmin = 0; }
  d.chats[k] = c;
  db.save();
  bus('chat', k, c);
  return c;
}

module.exports = {
  setBus, hashPass, checkPass, login, revoke, logout: revoke, userByToken, issueToken,
  getUser, requireUser, listUsers, normalize, createUser, findByRef, notify, pushHist,
  maskEmail, genRef, sanitizePatch, sanitizeKyc, mergeNotifs, mergeHist, view, publicUser, publicMin,
  deliverable, EMAIL_RE, norm, assert, str, TOKEN_TTL, FEE: 0.001,
  isDisposable,
  admCredit, admPass, admAML, admUnAML, admKYC, admVerify, admDecide, admBroadcast,
  setPrice, setShift, clearShift, resetPrice, setSettings, setWallet, delWallet, chatPush, normSym,
};