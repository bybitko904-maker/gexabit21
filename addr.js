'use strict';
const crypto = require('crypto');
const { NETWORKS } = require('./network');

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function b58d(s) {
  let n = 0n;
  for (const ch of s) {
    const i = B58.indexOf(ch);
    if (i < 0) return null;
    n = n * 58n + BigInt(i);
  }
  let lead = 0;
  while (lead < s.length && s[lead] === '1') lead++;
  let h = n.toString(16);
  if (h === '0') h = '';
  if (h.length % 2) h = '0' + h;
  const o = [];
  for (let i = 0; i < h.length; i += 2) o.push(parseInt(h.substr(i, 2), 16));
  for (let i = 0; i < lead; i++) o.unshift(0);
  return o.length ? o : [0];
}

function b58c(a) {
  const b = b58d(a);
  if (!b || b.length < 5) return null;
  const payload = Buffer.from(b.slice(0, -4));
  const cs = Buffer.from(b.slice(-4));
  const h = crypto.createHash('sha256').update(crypto.createHash('sha256').update(payload).digest()).digest();
  for (let i = 0; i < 4; i++) if (h[i] !== cs[i]) return null;
  return payload;
}

const B32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function poly(v) {
  let c = 1;
  for (const p of v) {
    const t = c >> 25;
    c = ((c & 0x1ffffff) << 5) ^ p;
    for (let i = 0; i < 5; i++) if ((t >> i) & 1) c ^= GEN[i];
  }
  return c;
}
function hrpExpand(h) {
  const r = [];
  for (const ch of h) r.push(ch.charCodeAt(0) >> 5);
  r.push(0);
  for (const ch of h) r.push(ch.charCodeAt(0) & 31);
  return r;
}
function bech(a, allow) {
  a = a.toLowerCase();
  const p = a.lastIndexOf('1');
  if (p < 1 || p + 7 > a.length) return false;
  const h = a.slice(0, p);
  if (!allow.includes(h)) return false;
  const d = [];
  for (let i = p + 1; i < a.length; i++) {
    const x = B32.indexOf(a[i]);
    if (x < 0) return false;
    d.push(x);
  }
  return poly(hrpExpand(h).concat(d)) === 1;
}

function crc16(b) {
  let c = 0;
  for (const x of b) {
    c ^= x << 8;
    for (let i = 0; i < 8; i++) c = (c & 0x8000) ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff;
  }
  return c;
}

function b32d(s) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const o = [];
  let bits = 0, v = 0;
  for (const ch of s) {
    const i = A.indexOf(ch);
    if (i < 0) return null;
    v = (v << 5) | i;
    bits += 5;
    if (bits >= 8) {
      o.push((v >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return o;
}

function b58net(a, prefixes, label, re) {
  if (!re.test(a)) return 'Неверный формат ' + label;
  const p = b58c(a);
  if (!p) return 'Контрольная сумма не сходится';
  for (const pr of prefixes) {
    let ok = true;
    for (let j = 0; j < pr.length; j++) if (p[j] !== pr[j]) { ok = false; break; }
    if (ok) return '';
  }
  return 'Неверный префикс сети ' + label;
}

const V = {
  evm: (a) => {
    if (!/^0x[0-9a-fA-F]{40}$/.test(a)) return 'Нужен адрес 0x + 40 hex';
    if (/^0x0{40}$/i.test(a)) return 'Нулевой адрес';
    return '';
  },
  tron: (a) => {
    if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(a)) return 'Неверный формат TRC20';
    const p = b58c(a);
    if (!p) return 'Контрольная сумма не сходится';
    return p[0] === 0x41 ? '' : 'Неверный префикс TRON';
  },
  btc: (a) => {
    if (/^bc1[a-zA-Z0-9]{25,87}$/.test(a)) return bech(a, ['bc', 'tb']) ? '' : 'Неверная bech32-сумма';
    if (/^[13][1-9A-HJ-NP-Za-km-z]{24,34}$/.test(a)) {
      const p = b58c(a);
      if (!p) return 'Контрольная сумма не сходится';
      return p[0] === 0 || p[0] === 5 ? '' : 'Неверный префикс BTC';
    }
    return 'Неверный формат BTC (1, 3 или bc1)';
  },
  ltc: (a) => {
    if (/^ltc1[a-zA-Z0-9]{25,87}$/i.test(a)) return bech(a, ['ltc']) ? '' : 'Неверная bech32-сумма';
    if (/^[LM3][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(a)) {
      const p = b58c(a);
      if (!p) return 'Контрольная сумма не сходится';
      return [0x30, 0x32, 0x05].includes(p[0]) ? '' : 'Неверный префикс LTC';
    }
    return 'Неверный формат LTC';
  },
  sol: (a) => {
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a)) return 'Неверный формат SOL';
    const b = b58d(a);
    return b && b.length === 32 ? '' : 'Адрес Solana должен быть 32 байта';
  },
  doge: (a) => b58net(a, [[0x1e]], 'DOGE', /^D[1-9A-HJ-NP-Za-km-z]{33}$/),
  dash: (a) => b58net(a, [[0x4c]], 'DASH', /^X[1-9A-HJ-NP-Za-km-z]{33}$/),
  zec: (a) => b58net(a, [[0x1c, 0xb8], [0x1c, 0xbd]], 'ZEC', /^t[13][1-9A-HJ-NP-Za-km-z]{33}$/),
  bch: (a) => {
    if (/^[13][1-9A-HJ-NP-Za-km-z]{24,34}$/.test(a)) return b58c(a) ? '' : 'Контрольная сумма не сходится';
    const s = a.replace(/^bitcoincash:/i, '');
    if (!/^[qp][a-z0-9]{41}$/.test(s)) return 'Неверный формат BCH';
    return bech('bitcoincash:' + s, ['bitcoincash']) ? '' : 'CashAddr-сумма не сходится';
  },
  xrp: (a) => b58net(a, [[0]], 'XRP', /^r[1-9A-HJ-NP-Za-km-z]{24,34}$/),
  ada: (a) => (/^addr1[a-z0-9]{50,100}$/.test(a) ? (bech(a, ['addr', 'addr_test']) ? '' : 'Контрольная сумма не сходится') : 'Неверный формат ADA'),
  ton: (a) => {
    if (/^-?\d+:[0-9a-fA-F]{64}$/.test(a)) return '';
    if (!/^[A-Za-z0-9_-]{48}$/.test(a)) return 'Неверный формат TON';
    const raw = Buffer.from(a.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    if (raw.length !== 36) return 'Неверная длина адреса TON';
    return (raw[34] | (raw[35] << 8)) === crc16(raw.slice(0, 34)) ? '' : 'Контрольная сумма не сходится';
  },
  xlm: (a) => {
    if (!/^G[A-Z2-7]{55}$/.test(a)) return 'Неверный формат XLM';
    const b = b32d(a);
    if (!b || b.length !== 35) return 'Неверный адрес XLM';
    const c = crc16(b.slice(0, 33));
    return b[33] === (c & 0xff) && b[34] === (c >> 8) ? '' : 'Контрольная сумма не сходится';
  },
  dot: (a) => b58net(a, [[0]], 'DOT', /^1[1-9A-HJ-NP-Za-km-z]{45,47}$/),
  ksm: (a) => b58net(a, [[2]], 'KSM', /^[C-FGHJKLMNPRSTUVWXYZ][1-9A-HJ-NP-Za-km-z]{45,47}$/),
  xtz: (a) => b58net(a, [[6, 161, 159], [6, 161, 161], [6, 161, 164]], 'XTZ', /^(tz1|tz2|tz3)[1-9A-HJ-NP-Za-km-z]{33}$/),
  atom: (a) => (bech(a, ['cosmos']) ? '' : 'Неверный адрес Cosmos'),
  inj: (a) => (bech(a, ['inj']) ? '' : 'Неверный адрес Injective'),
  sei: (a) => (bech(a, ['sei']) ? '' : 'Неверный адрес Sei'),
  rose: (a) => (bech(a, ['oasis']) ? '' : 'Неверный адрес Oasis'),
  bnb: (a) => (bech(a, ['bnb']) ? '' : 'Неверный адрес BEP2'),
  algo: (a) => (/^[A-Z2-7]{58}$/.test(a) ? '' : 'Неверный адрес ALGO'),
  near: (a) => ((/^[a-z0-9._-]{2,64}\.near$/.test(a) || /^[0-9a-fA-F]{64}$/.test(a) || /^0x[0-9a-fA-F]{40}$/.test(a)) ? '' : 'Нужен name.near или 64 hex'),
  apt: (a) => (/^0x[0-9a-fA-F]{1,64}$/.test(a) ? '' : 'Неверный адрес APT'),
  sui: (a) => (/^0x[0-9a-fA-F]{64}$/.test(a) ? '' : 'Нужен адрес 0x + 64 hex'),
  hbar: (a) => (/^0\.0\.\d{1,10}$/.test(a) ? '' : 'Формат HBAR: 0.0.12345'),
  icp: (a) => (/^[a-z0-9]{5}(-[a-z0-9]{5}){3,}(-cai)?$/.test(a) ? '' : 'Неверный адрес ICP'),
  fil: (a) => (/^(f[0-4][a-z2-7]{38,}|0x[0-9a-fA-F]{40})$/.test(a) ? '' : 'Неверный адрес FIL'),
  eos: (a) => (/^[a-z1-5.]{12}$/.test(a) ? '' : 'Неверный адрес EOS'),
};

function validate(key, address) {
  const n = NETWORKS[key];
  if (!n) return 'Неизвестная сеть';
  const a = String(address || '').trim();
  if (!a) return 'Пустой адрес';
  const f = V[n.val];
  if (!f) return 'Нет валидатора для сети';
  const r = f(a);
  return r === '' ? null : (r || 'Неверный адрес');
}

module.exports = { validate };