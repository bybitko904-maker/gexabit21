'use strict';
const crypto = require('crypto');

const KEY = String(process.env.BREVO_API_KEY || '').trim();
const FROM = String(process.env.MAIL_FROM || 'noreply@gexabit.com').trim();
const FROM_NAME = String(process.env.MAIL_FROM_NAME || 'GexaBit').trim();
const ENDPOINT = 'https://api.brevo.com/v3/smtp/email';

const TTL = 10 * 60000, COOLDOWN = 60000, TRIES = 5;
const codes = new Map();

class MailError extends Error {
  constructor(code, retryAfter) { super(code); this.code = code; this.retryAfter = retryAfter; }
}

const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
const F = '-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,sans-serif';
const M = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';

function html(t, code, email) {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark light">'
    + '<title>' + esc(t.title) + '</title></head>'
    + '<body style="margin:0;padding:0;background:#0c0d0f">'
    + '<div style="display:none;max-height:0;overflow:hidden;opacity:0">' + esc(t.title) + ' — ' + code + '</div>'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0c0d0f;padding:36px 12px">'
    + '<tr><td align="center">'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#15171a;border:1px solid #23272c;border-radius:18px">'
    + '<tr><td style="padding:30px 30px 0">'
    + '<div style="font:700 13px/1 ' + F + ';letter-spacing:3px;color:#02a86d">GEXABIT</div></td></tr>'
    + '<tr><td style="padding:20px 30px 0">'
    + '<h1 style="margin:0 0 10px;font:700 23px/1.3 ' + F + ';color:#f5f6f8">' + esc(t.title) + '</h1>'
    + '<p style="margin:0 0 22px;font:15px/1.6 ' + F + ';color:#a6abb3">' + esc(t.lead) + '</p>'
    + '<div style="margin:0 0 22px;padding:20px 10px;text-align:center;background:#0e1013;border:1px solid #2a2f35;border-radius:14px">'
    + '<div style="font:700 34px/1.1 ' + M + ';letter-spacing:11px;text-indent:11px;color:#ffffff">' + code + '</div></div>'
    + '<p style="margin:0 0 8px;font:13px/1.6 ' + F + ';color:#868c95">' + esc(t.note) + '</p>'
    + '<p style="margin:0 0 26px;font:13px/1.6 ' + F + ';color:#868c95">' + esc(t.footer) + '</p>'
    + '</td></tr>'
    + '<tr><td style="padding:0 30px 26px"><div style="border-top:1px solid #23272c;padding-top:16px;font:12px/1.6 ' + F + ';color:#6b7078">'
    + 'GexaBit · gexabit.com<br>Sent to ' + esc(email) + '</div></td></tr>'
    + '</table></td></tr></table></body></html>';
}

const TPL = {
  register: {
    subject: (c) => 'GexaBit · your confirmation code is ' + c,
    title: 'Confirm your email',
    lead: 'Welcome to GexaBit. Enter the code below to finish creating your account.',
    note: 'The code is valid for 10 minutes and works once.',
    footer: "Didn't sign up? You can safely ignore this email.",
    text: (c) => `Welcome to GexaBit.\n\nYour confirmation code: ${c}\n\nValid for 10 minutes, single use.\nDidn't sign up? Ignore this email.\n\nGexaBit · gexabit.com`,
  },
  account: {
    subject: (c) => 'GexaBit · confirm this address: ' + c,
    title: 'Confirm this email address',
    lead: 'Use the code below to confirm this address on your GexaBit account.',
    note: 'The code is valid for 10 minutes and works once.',
    footer: "If this wasn't you, no action is needed.",
    text: (c) => `Confirm this email address on GexaBit.\n\nYour code: ${c}\n\nValid for 10 minutes, single use.\n\nGexaBit · gexabit.com`,
  },
  reset: {
    subject: (c) => 'GexaBit · password reset code ' + c,
    title: 'Reset your password',
    lead: 'Use the code below to set a new password for your GexaBit account.',
    note: 'The code is valid for 10 minutes and works once.',
    footer: "Didn't request a reset? Your current password stays active.",
    text: (c) => `Reset your GexaBit password.\n\nYour code: ${c}\n\nValid for 10 minutes, single use.\nDidn't request it? Ignore this email.\n\nGexaBit · gexabit.com`,
  },
};

async function send(email, mode) {
  const prev = codes.get(email);
  if (prev && Date.now() - prev.sent < COOLDOWN) throw new MailError('cooldown', Math.ceil((COOLDOWN - (Date.now() - prev.sent)) / 1000));

  const t = TPL[mode] || TPL.account;
  const code = String(crypto.randomInt(100000, 1000000));

  if (!KEY) {
    codes.set(email, { code, exp: Date.now() + TTL, tries: TRIES, mode, sent: Date.now() });
    console.warn('[mail] нет BREVO_API_KEY, код:', email, code);
    return 60;
  }

  let r;
  try {
    r = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'api-key': KEY, 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: { email: FROM, name: FROM_NAME },
        to: [{ email }],
        replyTo: { email: FROM, name: FROM_NAME },
        subject: t.subject(code),
        htmlContent: html(t, code, email),
        textContent: t.text(code),
        tags: ['confirm-code', mode],
      }),
      signal: AbortSignal.timeout(12000),
    });
  } catch (e) {
    console.error('[mail] network:', e.message);
    throw new MailError('server');
  }

  if (!r.ok) {
    let detail = '';
    try { detail = await r.text(); } catch (e) {}
    console.error('[mail] brevo ' + r.status + ': ' + String(detail).slice(0, 300));
    if (r.status === 401 || r.status === 403) throw new MailError('auth');
    if (r.status === 429) throw new MailError('rate', 60);
    throw new MailError('server');
  }

  codes.set(email, { code, exp: Date.now() + TTL, tries: TRIES, mode, sent: Date.now() });
  return 60;
}

function verify(email, input, allow) {
  const c = codes.get(email);
  if (!c || !c.code) return { error: 'missing' };
  if (Date.now() > c.exp) { codes.delete(email); return { error: 'expired' }; }
  if (allow && allow.length && c.mode && !allow.includes(c.mode)) return { error: 'wrong_mode' };
  const given = String(input || '').trim();
  if (!/^\d{6}$/.test(given)) return { error: 'bad_code_format' };
  const a = Buffer.from(String(c.code)), b = Buffer.from(given);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    c.tries -= 1;
    if (c.tries <= 0) { codes.delete(email); return { error: 'attempts' }; }
    return { error: 'wrong', left: c.tries };
  }
  codes.delete(email);
  return { error: null };
}

const consume = (email) => codes.delete(email);

setInterval(() => {
  const n = Date.now();
  for (const [e, c] of codes) if (c.exp < n) codes.delete(e);
}, 300000).unref();

module.exports = { send, verify, consume, configured: () => !!KEY };