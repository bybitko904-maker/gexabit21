'use strict';
const crypto = require('crypto');

const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const hmac = (k, v) => crypto.createHmac('sha256', k).update(String(v)).digest('hex');

function safeEq(a, b) {
  const A = Buffer.from(String(a == null ? '' : a));
  const B = Buffer.from(String(b == null ? '' : b));
  return A.length === B.length && A.length > 0 && crypto.timingSafeEqual(A, B);
}

const buckets = new Map();
const MAX_KEYS = 150000;

function hit(key, max, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || now > b.reset) { b = { n: 0, reset: now + windowMs }; buckets.set(key, b); }
  b.n += 1;
  return b.n <= max;
}
const retry = (key) => { const b = buckets.get(key); return b ? Math.max(0, Math.ceil((b.reset - Date.now()) / 1000)) : 0; };
const clearHits = (key) => buckets.delete(key);

setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (now > b.reset) buckets.delete(k);
  if (buckets.size > MAX_KEYS) { let i = 0; for (const k of buckets.keys()) { buckets.delete(k); if (++i > MAX_KEYS / 2) break; } }
}, 60000).unref();

const nonce = () => crypto.randomBytes(18).toString('base64');

function headers(res, n) {
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    `script-src 'self' 'nonce-${n}' https://unpkg.com`,
    "script-src-attr 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob: https://api.qrserver.com https://assets.coingecko.com https://coin-images.coingecko.com https://bin.bnbstatic.com",
    "connect-src 'self' https://api.binance.com https://api.coingecko.com https://open.er-api.com",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    "worker-src 'self' blob:",
  ].join('; '));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.removeHeader('X-Powered-By');
}

function originOk(req) {
  const o = String(req.headers.origin || '');
  if (!o || o === 'null') return true;
  let h;
  try { h = new URL(o).host.toLowerCase(); } catch (e) { return false; }
  const hosts = new Set();
  for (const v of [req.headers.host, req.headers['x-forwarded-host'], process.env.PUBLIC_HOST]) {
    if (v) for (const x of String(v).split(',')) if (x.trim()) hosts.add(x.trim().toLowerCase());
  }
  return hosts.has(h);
}

module.exports = { sha256, hmac, safeEq, hit, retry, clearHits, nonce, headers, originOk };