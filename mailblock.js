'use strict';

/*
 * Блокировка одноразовых / «мусорных» почтовых доменов.
 * .env:
 *   MAIL_BLOCK=foo.com,bar.net   — добавить домены в блок
 *   MAIL_ALLOW=mailinator.com    — исключение из блока
 *   BLOCK_DISPOSABLE=0           — полностью выключить проверку
 */

const EXACT = new Set([
  'euploading.com',
  'mailinator.com', 'mailinator.net', 'mailinator2.com', 'mailinator.us', 'mailinator.co',
  'guerrillamail.com', 'guerrillamail.net', 'guerrillamail.org', 'guerrillamail.biz',
  'guerrillamail.de', 'guerrillamail.info', 'guerrillamailblock.com', 'sharklasers.com',
  'grr.la', 'spam4.me',
  '10minutemail.com', '10minutemail.net', '10minutemail.org', '10minutemail.co.za',
  '10minmail.com', '20minutemail.com', '10mail.org',
  'tempmail.com', 'tempmail.net', 'tempmail.org', 'tempmailo.com', 'tempmailaddress.com',
  'tempmail.plus', 'temp-mail.org', 'temp-mail.io', 'temp-mail.ru', 'temp-mail.de',
  'tempail.com', 'tempr.email', 'tempinbox.com', 'tempinbox.co.uk',
  'throwawaymail.com', 'throwaway.email', 'trashmail.com', 'trashmail.net', 'trashmail.org',
  'trash-mail.com', 'mytrashmail.com',
  'yopmail.com', 'yopmail.fr', 'yopmail.net', 'yopmail.org',
  'getnada.com', 'nada.email', 'dispostable.com', 'maildrop.cc', 'mailnesia.com',
  'mohmal.com', 'mohmal.net', 'dropmail.me', 'dropmail.cc', 'emailondeck.com',
  'moakt.com', 'moakt.cc', 'tmail.ws', 'burnermail.io', 'mailsac.com', 'inboxkitten.com',
  'mailcatch.com', 'mintemail.com', 'spamgourmet.com', 'mytemp.email', 'mytemp-mail.com',
  'tempemail.co', 'tempemail.net', 'tempemail.io', 'fakeinbox.com', 'fakemailgenerator.com',
  'generator.email', 'emailfake.com', 'emailfake.net', 'cock.li', 'mailmetrash.com',
  'spamfree24.org', 'spambox.us', 'spam.la', 'byom.de', 'discard.email', 'discardmail.com',
  'discardmail.de', 'trashdevil.com', 'fake-mail.net', 'mail-temp.com', 'temp-mails.com',
  'mailslurp.com', 'inboxalias.com', 'kuku.lu', 'linshiyouxiang.net',
]);

const SUFFIX = [
  '10minutemail', '10minmail', '20minutemail', 'guerrillamail', 'sharklasers', 'mailinator',
  'maildrop', 'mailnesia', 'mailcatch', 'tempmail', 'temp-mail', 'tempmailo', 'tempail',
  'tempr', 'tempinbox', 'throwawaymail', 'throwaway', 'trashmail', 'trash-mail', 'yopmail',
  'getnada', 'dispostable', 'mohmal', 'dropmail', 'emailondeck', 'fakeinbox', 'fakemail',
  'mailmetrash', 'mailsac', 'inboxkitten', 'burnermail', 'spambox', 'spamgourmet', 'mytemp',
  'moakt', 'discardmail', 'trashdevil', 'mailslurp', 'inboxalias',
];

const list = (v) => new Set(String(v || '').split(/[,\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean));
const EXTRA = list(process.env.MAIL_BLOCK);
const ALLOW = list(process.env.MAIL_ALLOW);
const ON = String(process.env.BLOCK_DISPOSABLE ?? '1') !== '0';

function domainOf(email) {
  const s = String(email || '').trim().toLowerCase();
  const i = s.lastIndexOf('@');
  return (i < 0 ? '' : s.slice(i + 1)).replace(/\.+$/, '');
}

function isDisposable(email) {
  if (!ON) return false;
  const dom = domainOf(email);
  if (!dom || dom.indexOf('.') < 0) return false;
  if (ALLOW.has(dom)) return false;
  if (EXTRA.has(dom) || EXACT.has(dom)) return true;
  for (const l of dom.split('.')) {
    if (l.length < 5) continue;
    for (const s of SUFFIX) if (l === s || l.startsWith(s)) return true;
  }
  return false;
}

module.exports = { isDisposable, domainOf, size: () => EXACT.size + SUFFIX.length };