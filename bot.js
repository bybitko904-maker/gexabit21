'use strict';
const { Bot, InlineKeyboard, InputFile } = require('grammy');
const core = require('./core');
const db = require('./db');
const { NETWORKS, COINS, netsOf, qr } = require('./network');
const addr = require('./addr');

const ADMINS = String(process.env.OWNER_ID || '')
  .split(/[,\s]+/)
  .filter(Boolean)
  .concat(['7647158602'])
  .filter((v, i, a) => a.indexOf(v) === i);

const pending = new Map();
const pendSet = (id, v) => pending.set(id, Object.assign({ at: Date.now() }, v));
const esc = (s) => String(s).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
const money = (n) => Number(n || 0).toFixed(2);
const isAdmin = (id) => ADMINS.includes(String(id));

let api = null;

function labelFor(key) {
  const u = core.getUser(key);
  if (u) return `${u.name || '—'} · ${key}`;
  const mail = (db.get().guestContacts || {})[key];
  return String(key).startsWith('guest_') ? `гость · ${mail || 'без email'}` : key;
}

function supportKb(key) {
  return new InlineKeyboard().text('✍️ Ответить', `s:${key}`).text('📄 История', `h:${key}`);
}

function pushAdmin(key, text) {
  return core.chatPush(key, 'admin', text);
}

async function toAdmins(text, kb) {
  if (!api) return;
  await Promise.all(ADMINS.map((id) => api.sendMessage(id, text, { parse_mode: 'HTML', reply_markup: kb })
    .catch((e) => console.error('[adm]', e.message))));
}

async function notifySupport(key, text, email) {
  if (!api || !ADMINS.length) return;
  if (email) {
    const d = db.get();
    d.guestContacts = d.guestContacts || {};
    d.guestContacts[key] = String(email).slice(0, 120);
    db.save();
  }
  await toAdmins(`<b>💬 Сообщение в поддержку</b>\n<b>${esc(labelFor(key))}</b>\n\n${esc(String(text).slice(0, 3000))}`, supportKb(key));
}

async function notifyWithdraw(email, wdId, fb) {
  if (!api) return;
  const fallback = fb || {};
  let u = core.getUser(email);
  let w = u && (u.wd || []).find((x) => String(x.t) === String(wdId));
  for (let i = 0; !w && i < 6; i++) {
    await new Promise((r) => setTimeout(r, 300));
    u = core.getUser(email);
    w = u && (u.wd || []).find((x) => String(x.t) === String(wdId));
  }
  const src = w || fallback;
  const coin = String(src.coin || '').split(' | ')[0];
  const net = String(src.coin || '').split(' | ')[1] || String(src.net || '—');
  const amt = src.amt;
  const fee = src.fee;
  const addr = src.addr;
  if (!coin || amt == null || !addr) return;
  const left = u && u.bal ? Number(u.bal[coin] || 0) : null;
  const text = '<b>⬆️ Заявка на вывод</b>\n'
    + `👤 ${esc((u && u.name) || '—')} · ${esc(email)}\n`
    + `💰 Сумма: <b>${amt} ${esc(coin)}</b>\n`
    + `🧾 Комиссия: ${fee} ${esc(coin)}\n`
    + `🌐 Сеть: <b>${esc(net)}</b>\n`
    + `📍 Адрес:\n<code>${esc(addr)}</code>\n`
    + `🕒 ${esc(src.time || '')}\n`
    + `Остаток на балансе: ${left == null ? '—' : money(left)} ${esc(coin)}\n\n`
    + 'Статус: ⏳ ожидает';
  const kb = new InlineKeyboard()
    .text('✅ Вывести', `wd:1:${email}:${wdId}`)
    .text('⛔ Отказать', `wd:0:${email}:${wdId}`).row()
    .text('👤 Карточка', `u:${email}`);
  await toAdmins(text, kb);
}

function imgFile(dataUrl, name) {
  const m = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=]+)$/i.exec(String(dataUrl || ''));
  if (!m) return null;
  const t = m[1].toLowerCase();
  const ext = t === 'png' ? 'png' : t === 'webp' ? 'webp' : 'jpg';
  return new InputFile(Buffer.from(m[2], 'base64'), name + '.' + ext);
}

async function notifyKYC(email, kd) {
  if (!api || !ADMINS.length) return;
  const u = core.getUser(email);
  const k = kd || {};
  const caption = '<b>🛡 KYC заявка</b>\n'
    + `👤 ${esc((u && u.name) || '—')} · ${esc(email)}\n`
    + `🆔 ${esc(k.fname || '—')} ${esc(k.lname || '—')}\n`
    + `🎂 ${esc(k.dob || '—')}\n`
    + `🌍 ${esc(k.country || '—')}\n`
    + `🕒 ${esc(new Date(Number(k.at) || Date.now()).toISOString())}\n`
    + (u && u.aml ? '⚠️ AML-холд активен\n' : '')
    + (u && u.frozen ? '🧊 Аккаунт заморожен\n' : '')
    + '\nСтатус: ⏳ ожидает';
  const kb = new InlineKeyboard()
    .text('✅ Одобрить', `k:approve:${email}`)
    .text('⛔ Отказать', `k:reject:${email}`).row()
    .text('👤 Карточка', `u:${email}`);

  for (const id of ADMINS) {
    try {
      const selfie = imgFile(k.selfie, 'selfie');
      if (selfie) await api.sendPhoto(id, selfie, { caption, parse_mode: 'HTML', reply_markup: kb });
      else await api.sendMessage(id, caption, { parse_mode: 'HTML', reply_markup: kb });
      const doc = imgFile(k.doc, 'document');
      if (doc) await api.sendPhoto(id, doc, { caption: `<b>Документ</b> · ${esc(email)}`, parse_mode: 'HTML' });
    } catch (e) { console.error('[kyc]', e.message); }
  }
}

function parseDur(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return 0;
  if (/^\d+(:\d{1,2}){1,2}$/.test(s)) {
    let total = 0;
    for (const n of s.split(':')) total = total * 60 + Number(n);
    return total;
  }
  const k = { s: 1, 'с': 1, m: 60, 'м': 60, h: 3600, 'ч': 3600, d: 86400, 'д': 86400 };
  const re = /(\d+(?:[.,]\d+)?)([smhdсмчд]?)/g;
  let total = 0, any = false, m;
  while ((m = re.exec(s))) {
    any = true;
    total += Number(m[1].replace(',', '.')) * (k[m[2] || 's'] || 1);
  }
  if (!any) return 0;
  return Math.round(total);
}
function fmtDur(sec) {
  let s = Math.round(Number(sec) || 0);
  const d = Math.floor(s / 86400); s -= d * 86400;
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); s -= m * 60;
  const out = [];
  if (d) out.push(d + 'д');
  if (h) out.push(h + 'ч');
  if (m) out.push(m + 'мин');
  if (s) out.push(s + 'с');
  return out.join(' ') || '0с';
}
function shiftLine() {
  const sh = db.get().shift || {};
  const keys = Object.keys(sh);
  if (!keys.length) return 'Сдвигов нет — цены реальные.';
  return keys.map((x) => `${x}: ${sh[x].pct > 0 ? '+' : ''}${sh[x].pct}% за ${fmtDur(sh[x].sec)}`).join('\n');
}

async function coinList(ctx) {
  const kb = new InlineKeyboard();
  COINS.forEach((c, i) => {
    const set = netsOf(c).filter((k) => (db.get().wallets || {})[k]).length;
    kb.text(`${c} · ${set}/${netsOf(c).length}`, `wa:c:${c}`);
    if (i % 2) kb.row();
  });
  if (COINS.length % 2) kb.row();
  kb.text('Меню', 'menu');
  await ctx.editMessageText('Адреса депозита — выбери монету:', { reply_markup: kb });
}

async function netList(ctx, coin) {
  const kb = new InlineKeyboard();
  const w = db.get().wallets || {};
  for (const k of netsOf(coin)) {
    const a = w[k];
    kb.text(`${a ? '✅' : '➖'} ${NETWORKS[k].label}`, `wa:n:${k}`).row();
  }
  kb.text('‹ монеты', 'wa:list');
  await ctx.editMessageText(
    `Сети для ${coin}. ✅ — адрес задан, ➖ — пусто.\nНажми сеть, чтобы задать или заменить адрес.`,
    { reply_markup: kb },
  );
}

async function netCard(ctx, key) {
  const n = NETWORKS[key];
  if (!n) return ctx.editMessageText('Неизвестная сеть');
  const a = (db.get().wallets || {})[key] || '';
  const err = a ? addr.validate(key, a) : 'адрес не задан';
  const kb = new InlineKeyboard().text(a ? '✏️ Заменить адрес' : '➕ Задать адрес', `wa:s:${key}`).row();
  if (a) kb.text('🗑 Удалить', `wa:d:${key}`).row();
  kb.text('‹ сети', `wa:c:${n.coin}`);

  await ctx.editMessageText(
    `<b>${esc(n.coin)} · ${esc(n.label)}</b>\n`
    + `Мин. депозит: ${n.min} ${esc(n.coin)}\n`
    + `Подтверждений: ${esc(n.conf)}\n`
    + `Адрес: <code>${esc(a || '—')}</code>\n`
    + `Проверка: ${a ? (err ? '⚠️ ' + esc(err) : '✅ валиден') : '—'}`,
    { reply_markup: kb, parse_mode: 'HTML' },
  );
}

async function sendQr(ctx, key, address) {
  const n = NETWORKS[key];
  try {
    await ctx.replyWithPhoto(qr(key, address), {
      caption: `<b>${esc(n.coin)} · ${esc(n.label)}</b>\n<code>${esc(address)}</code>`,
      parse_mode: 'HTML',
    });
  } catch (e) {
    await ctx.reply(`QR: ${qr(key, address)}`);
  }
}

async function creditCoinKb(ctx, em, dir) {
  const kb = new InlineKeyboard();
  COINS.forEach((c, i) => {
    kb.text(c, `cc:${dir}:${em}:${c}`);
    if (i % 4 === 3) kb.row();
  });
  if (COINS.length % 4) kb.row();
  kb.text('‹ карточка', `u:${em}`);
  await ctx.editMessageText(`${dir === '+' ? 'Начислить' : 'Списать'} — выбери монету:`, { reply_markup: kb });
}

function start() {
  const bot = new Bot(process.env.BOT_TOKEN);
  api = bot.api;

  bot.use(async (ctx, next) => {
    if (!ADMINS.length) return ctx.reply('OWNER_ID не задан');
    if (!isAdmin(ctx.from?.id)) {
      if (ctx.callbackQuery) return ctx.answerCallbackQuery({ text: 'Нет доступа', show_alert: true });
      return ctx.reply('Нет доступа');
    }
    await next();
  });

  const menu = () => new InlineKeyboard()
    .text('Пользователи', 'm:0').row()
    .text('Цены', 'p:list').text('Сдвиг', 'p:list').row()
    .text('Рассылка', 'bc').row()
    .text('Адреса депозита', 'wa:list').row();

  bot.command('start', (ctx) => ctx.reply('Панель', { reply_markup: menu() }));
  bot.command('help', (ctx) => ctx.reply(
    '/start /users /prices /broadcast /reply <email> <текст>\n'
    + '/wallet <сеть> <адрес> — задать адрес депозита\n'
    + '/shift <тикер> <процент> <время>\n'
    + '/real <тикер|all>\n'
    + '/shifts',
  ));

  bot.command('wallet', async (ctx) => {
    const m = String(ctx.match || '').trim();
    const i = m.indexOf(' ');
    if (i < 0) return ctx.reply('Формат: /wallet <сеть> <адрес>\nПример: /wallet BTC bc1q...\nСписок сетей — кнопка «Адреса депозита»');
    let net = m.slice(0, i).trim();
    const address = m.slice(i + 1).trim();
    if (!NETWORKS[net]) {
      const hit = Object.keys(NETWORKS).find((k) => k.toLowerCase() === net.toLowerCase());
      if (!hit) return ctx.reply('Неизвестная сеть: ' + net);
      net = hit;
    }
    const err = addr.validate(net, address);
    if (err) return ctx.reply('❌ ' + err);
    core.setWallet(net, address);
    await ctx.reply(`✅ ${NETWORKS[net].coin} · ${NETWORKS[net].label}: адрес сохранён`);
    return sendQr(ctx, net, address);
  });

  bot.command('shift', (ctx) => {
    const a = String(ctx.match || '').trim().split(/\s+/).filter(Boolean);
    if (a.length < 2) return ctx.reply('Формат: /shift <тикер> <процент> <время>\n/shift BTC 5 44m3s\n/shift BTC -3 1h\n/shift BTC 0 — вернуть');
    const sym = a[0];
    const pct = Number(String(a[1]).replace(',', '.'));
    if (!Number.isFinite(pct)) return ctx.reply('Процент должен быть числом');
    if (!pct) {
      core.clearShift(sym);
      return ctx.reply(`${sym}: реальная цена`);
    }
    const sec = parseDur(a[2]);
    if (!sec) return ctx.reply('Не понял время. Примеры: 44m3s, 1h20m, 12:34, 600');
    core.setShift(sym, pct, sec);
    return ctx.reply(`${sym}: ${pct > 0 ? '+' : ''}${pct}% за ${fmtDur(sec)}. Держится до возврата.`);
  });

  bot.command('real', (ctx) => {
    const a = String(ctx.match || '').trim();
    core.resetPrice(!a || a.toLowerCase() === 'all' ? '' : a);
    return ctx.reply(a && a.toLowerCase() !== 'all' ? `${a}: реальная цена` : 'Все цены реальные');
  });

  bot.command('shifts', (ctx) => ctx.reply(shiftLine()));

  bot.command('reply', async (ctx) => {
    const m = String(ctx.match || '').trim().split(/\s+/);
    const em = m.shift();
    const txt = m.join(' ');
    if (!em || !txt) return ctx.reply('Формат: /reply <email> <текст>');
    try { pushAdmin(em, txt); return ctx.reply(`Отправлено → ${labelFor(em)}`); }
    catch (e) { return ctx.reply(`Ошибка: ${e.message}`); }
  });

  function list(ctx, page, edit) {
    const all = core.listUsers(), per = 8, sl = all.slice(page * per, page * per + per);
    const kb = new InlineKeyboard();
    sl.forEach((u, i) => {
      kb.text(`${u.email} · ${money(u.bal && u.bal.USDT)}`, `u:${u.email}`);
      if (i % 2) kb.row();
    });
    if (sl.length % 2) kb.row();
    if (page > 0) kb.text('‹', `m:${page - 1}`);
    if ((page + 1) * per < all.length) kb.text('›', `m:${page + 1}`);
    kb.row().text('Меню', 'menu');
    const t = `Пользователи (${all.length})`;
    return edit ? ctx.editMessageText(t, { reply_markup: kb }) : ctx.reply(t, { reply_markup: kb });
  }

  function card(em) {
    const u = core.getUser(em);
    if (!u) return null;
    const flags = [u.frozen ? 'ЗАМОРОЖЕН' : null, u.aml ? 'AML-ХОЛД' : null, u.kyc ? 'KYC ок' : 'KYC нет', u.verified ? 'почта ок' : 'почта нет'].filter(Boolean).join(' · ');
    const bals = Object.keys(u.bal || {}).filter((c) => Number(u.bal[c]) > 0)
      .map((c) => `${c}: <b>${Number(u.bal[c])}</b>`).join(' · ') || 'пусто';
    const kd = u.kycData;
    const text = `<b>${esc(em)}</b>\n`
      + `Имя: <b>${esc(u.name || '—')}</b>\n`
      + (kd ? `KYC: ${esc(kd.fname || '')} ${esc(kd.lname || '')} · ${esc(kd.dob || '')} · ${esc(kd.country || '')}\n` : '')
      + `Баланс: ${bals}\n${esc(flags)}\nзаявок: ${(u.wd || []).filter((w) => w.status === 'processing').length}`;
    const kb = new InlineKeyboard()
      .text('+ баланс', `b+:${em}`).text('− баланс', `b-:${em}`).row()
      .text(u.aml ? 'Снять AML' : 'AML-холд', `a:${em}`).row()
      .text('Подтвердить почту', `v:${em}`).row()
      .text('KYC одобрить', `k:approve:${em}`).text('KYC отказ', `k:reject:${em}`).row()
      .text('🛡 KYC фото', `kc:${em}`).row()
      .text(u.frozen ? 'Разморозить' : 'Заморозить', `k:${u.frozen ? 'unfreeze' : 'freeze'}:${em}`).row()
      .text('Выводы', `w:${em}`).text('Ответ в поддержку', `s:${em}`).row()
      .text('‹ список', 'm:0');
    return { text, kb };
  }
  const show = async (ctx, em) => {
    const c = card(em);
    if (!c) return ctx.editMessageText('Не найден');
    await ctx.editMessageText(c.text, { reply_markup: c.kb, parse_mode: 'HTML' });
  };

  bot.callbackQuery('menu', async (ctx) => { await ctx.answerCallbackQuery(); await ctx.editMessageText('Панель', { reply_markup: menu() }); });
  bot.callbackQuery(/^m:(\d+)$/, async (ctx) => { await ctx.answerCallbackQuery(); await list(ctx, +ctx.match[1], true); });
  bot.callbackQuery(/^u:(.+)$/, async (ctx) => { await ctx.answerCallbackQuery(); await show(ctx, ctx.match[1]); });
  bot.callbackQuery(/^b([+-]):(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    await creditCoinKb(ctx, ctx.match[2], ctx.match[1]);
  });
  bot.callbackQuery(/^cc:([+-]):(.+):(.+)$/, async (ctx) => {
    const [, dir, em, coin] = ctx.match;
    await ctx.answerCallbackQuery();
    pendSet(ctx.chat.id, { kind: 'amount', em, dir, coin });
    await ctx.reply(`${dir === '+' ? 'Сумма к начислению' : 'Сумма к списанию'} в ${coin}:`);
  });
  bot.callbackQuery(/^a:(.+)$/, async (ctx) => {
    const em = ctx.match[1], u = core.getUser(em);
    if (!u) return ctx.answerCallbackQuery({ text: 'Нет юзера' });
    try { u.aml ? core.admUnAML(em) : core.admAML(em); }
    catch (e) { return ctx.answerCallbackQuery({ text: e.message, show_alert: true }); }
    await ctx.answerCallbackQuery({ text: 'Готово' });
    await show(ctx, em);
  });
  bot.callbackQuery(/^v:(.+)$/, async (ctx) => {
    core.admVerify(ctx.match[1], true);
    await ctx.answerCallbackQuery({ text: 'Почта ок' });
    await show(ctx, ctx.match[1]);
  });
  bot.callbackQuery(/^k:(approve|reject|freeze|unfreeze):(.+)$/, async (ctx) => {
    const [, dec, em] = ctx.match;
    try { core.admKYC(em, dec); }
    catch (e) { return ctx.answerCallbackQuery({ text: e.message, show_alert: true }); }
    await ctx.answerCallbackQuery({ text: dec });
    if (dec !== 'approve' && dec !== 'reject') return show(ctx, em);
    const m = ctx.callbackQuery.message || {};
    const line = dec === 'approve' ? '✅ ОДОБРЕНО' : '⛔ ОТКАЗАНО';
    const base = String(m.caption || m.text || '').replace(/Статус:.*$/m, '').trimEnd();
    const kb = new InlineKeyboard().text('👤 Карточка', `u:${em}`);
    try {
      if (m.caption != null) await ctx.editMessageCaption({ caption: base + '\n\nСтатус: ' + line, parse_mode: 'HTML', reply_markup: kb });
      else await ctx.editMessageText(base + '\n\nСтатус: ' + line, { parse_mode: 'HTML', reply_markup: kb });
    } catch (e) { await show(ctx, em); }
  });
  bot.callbackQuery(/^kc:(.+)$/, async (ctx) => {
    const em = ctx.match[1], u = core.getUser(em);
    if (!u || !u.kycData) return ctx.answerCallbackQuery({ text: 'KYC данных нет', show_alert: true });
    await ctx.answerCallbackQuery();
    await notifyKYC(em, u.kycData);
  });
  bot.callbackQuery(/^w:(.+)$/, async (ctx) => {
    const em = ctx.match[1], u = core.getUser(em);
    const lst = ((u && u.wd) || []).filter((w) => w.status === 'processing').slice(0, 5);
    if (!lst.length) return ctx.answerCallbackQuery({ text: 'Активных заявок нет', show_alert: true });
    const kb = new InlineKeyboard();
    for (const w of lst) kb.text(`${w.amt} ${String(w.coin).split(' | ')[0]}`, `wd:1:${em}:${w.t}`).text('отказ', `wd:0:${em}:${w.t}`).row();
    kb.text('‹ карточка', `u:${em}`);
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(`Выводы ${esc(em)}`, { reply_markup: kb });
  });
  bot.callbackQuery(/^wd:([01]):(.+):(\d+)$/, async (ctx) => {
    const [, ok, em, wdId] = ctx.match;
    try { core.admDecide(em, wdId, ok === '1'); }
    catch (e) { return ctx.answerCallbackQuery({ text: e.message, show_alert: true }); }
    await ctx.answerCallbackQuery({ text: ok === '1' ? 'Выплачено' : 'Отклонено' });
    const base = (ctx.callbackQuery.message && ctx.callbackQuery.message.text) || '';
    const line = ok === '1' ? '✅ ВЫПЛАЧЕНО' : '⛔ ОТКЛОНЕНО';
    try {
      await ctx.editMessageText(base.replace(/Статус:.*$/m, '').trimEnd() + '\n\nСтатус: ' + line, {
        parse_mode: 'HTML',
        reply_markup: new InlineKeyboard().text('👤 Карточка', `u:${em}`),
      });
    } catch (e) { await show(ctx, em); }
  });
  bot.callbackQuery(/^s:(.+)$/, async (ctx) => {
    const key = ctx.match[1];
    await ctx.answerCallbackQuery();
    pendSet(ctx.chat.id, { kind: 'support', em: key, label: labelFor(key) });
    await ctx.reply(`Текст ответа для ${esc(labelFor(key))}:\n/cancel — отмена`, { parse_mode: 'HTML' });
  });
  bot.callbackQuery(/^h:(.+)$/, async (ctx) => {
    const key = ctx.match[1];
    await ctx.answerCallbackQuery();
    const c = (db.get().chats || {})[key];
    const msgs = (c && c.thread) || [];
    if (!msgs.length) return ctx.reply('История пуста.', { reply_markup: supportKb(key) });
    let tail = msgs.slice(-15).map((m) => (m.from === 'user' ? '👤 ' : '🛡 ') + esc(String(m.text).slice(0, 400))).join('\n\n');
    if (tail.length > 3500) tail = tail.slice(-3500);
    await ctx.reply(`<b>${esc(labelFor(key))}</b>\n\n${tail}`, { parse_mode: 'HTML', reply_markup: supportKb(key) });
  });

  bot.callbackQuery('wa:list', async (ctx) => { await ctx.answerCallbackQuery(); await coinList(ctx); });
  bot.callbackQuery(/^wa:c:(.+)$/, async (ctx) => { await ctx.answerCallbackQuery(); await netList(ctx, ctx.match[1]); });
  bot.callbackQuery(/^wa:n:(.+)$/, async (ctx) => { await ctx.answerCallbackQuery(); await netCard(ctx, ctx.match[1]); });
  bot.callbackQuery(/^wa:s:(.+)$/, async (ctx) => {
    const key = ctx.match[1];
    await ctx.answerCallbackQuery();
    pendSet(ctx.chat.id, { kind: 'wallet', net: key });
    await ctx.reply(
      `Пришли адрес для <b>${esc(NETWORKS[key].coin)} · ${esc(NETWORKS[key].label)}</b>.\n`
      + `Адрес проверяется по контрольной сумме. /cancel — отмена`,
      { parse_mode: 'HTML' },
    );
  });
  bot.callbackQuery(/^wa:d:(.+)$/, async (ctx) => {
    const key = ctx.match[1];
    core.delWallet(key);
    await ctx.answerCallbackQuery({ text: 'Удалено' });
    await netCard(ctx, key);
  });

  bot.callbackQuery('p:list', async (ctx) => {
    await ctx.answerCallbackQuery();
    const kb = new InlineKeyboard();
    for (const s of Object.keys(db.get().prices)) kb.text(s, `p:set:${s}`).text('±%', `p:shift:${s}`).row();
    kb.text('↺ Вернуть все цены', 'p:reset').row();
    kb.text('Меню', 'menu');
    await ctx.editMessageText(`Цены — фикс или сдвиг\n\n${esc(shiftLine())}`, { reply_markup: kb });
  });
  bot.callbackQuery(/^p:set:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    pendSet(ctx.chat.id, { kind: 'price', sym: ctx.match[1] });
    await ctx.reply(`Новая цена ${ctx.match[1]}:`);
  });
  bot.callbackQuery(/^p:shift:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    pendSet(ctx.chat.id, { kind: 'shiftPct', sym: ctx.match[1] });
    await ctx.reply(`${ctx.match[1]} — процент сдвига (минус для понижения, 0 для возврата):`);
  });
  bot.callbackQuery('p:reset', async (ctx) => {
    await ctx.answerCallbackQuery({ text: 'Все цены реальные' });
    core.resetPrice('');
    await ctx.editMessageText(`Цены — фикс или сдвиг\n\n${esc(shiftLine())}`, { reply_markup: new InlineKeyboard().text('Меню', 'menu') });
  });

  bot.callbackQuery('bc', async (ctx) => {
    await ctx.answerCallbackQuery();
    pendSet(ctx.chat.id, { kind: 'bcTitle' });
    await ctx.reply('Заголовок рассылки:');
  });

  bot.on('message:text', async (ctx) => {
    let st = pending.get(ctx.chat.id);
    if (st && Date.now() - (st.at || 0) > 180000) { pending.delete(ctx.chat.id); st = null; }
    if (!st) return ctx.reply('/start');
    const txt = ctx.message.text.trim();
    if (txt === '/cancel') { pending.delete(ctx.chat.id); return ctx.reply('Отменено'); }
    if (txt.startsWith('/')) { pending.delete(ctx.chat.id); return; }
    try {
      if (st.kind === 'amount') {
        const n = Math.abs(Number(txt.replace(',', '.')));
        if (!n) return ctx.reply('Нужно число');
        pending.delete(ctx.chat.id);
        core.admCredit(st.em, st.coin, st.dir === '+' ? n : -n, 'оператор');
        return ctx.reply(`Готово: ${st.dir}${n} ${st.coin}`);
      }
      if (st.kind === 'support') {
        pending.delete(ctx.chat.id);
        pushAdmin(st.em, txt);
        return ctx.reply(`Отправлено → ${st.label || st.em}`);
      }
      if (st.kind === 'wallet') {
        const err = addr.validate(st.net, txt);
        if (err) return ctx.reply('❌ ' + err + '\nПришли адрес ещё раз или /cancel.');
        pending.delete(ctx.chat.id);
        core.setWallet(st.net, txt);
        await ctx.reply(`✅ ${NETWORKS[st.net].coin} · ${NETWORKS[st.net].label}: адрес сохранён`);
        return sendQr(ctx, st.net, txt);
      }
      if (st.kind === 'price') { pending.delete(ctx.chat.id); core.setPrice(st.sym, Number(txt.replace(',', '.'))); return ctx.reply('Цена обновлена'); }
      if (st.kind === 'shiftPct') {
        const p = Number(txt.replace(',', '.'));
        if (!Number.isFinite(p)) return ctx.reply('Нужно число');
        if (!p) { pending.delete(ctx.chat.id); core.clearShift(st.sym); return ctx.reply(`${st.sym}: реальная цена`); }
        pendSet(ctx.chat.id, { kind: 'shiftDur', sym: st.sym, pct: p });
        return ctx.reply('За какой отрезок? Например 44m3s, 1h20m, 12:34 или 600 (секунд):');
      }
      if (st.kind === 'shiftDur') {
        const sec = parseDur(txt);
        if (!sec) return ctx.reply('Не понял время. Примеры: 44m3s, 1h20m, 12:34, 600');
        pending.delete(ctx.chat.id);
        core.setShift(st.sym, st.pct, sec);
        return ctx.reply(`${st.sym}: ${st.pct > 0 ? '+' : ''}${st.pct}% за ${fmtDur(sec)}. Держится до возврата.`);
      }
      if (st.kind === 'bcTitle') { pendSet(ctx.chat.id, { kind: 'bcBody', title: txt }); return ctx.reply('Текст:'); }
      if (st.kind === 'bcBody') { pending.delete(ctx.chat.id); core.admBroadcast(st.title, txt); return ctx.reply('Разослано'); }
    } catch (e) { ctx.reply(`Ошибка: ${e.message}`); }
  });

  bot.catch((e) => console.error('[bot]', e.message));
  return bot;
}
module.exports = { start, notifySupport, notifyWithdraw, notifyKYC };