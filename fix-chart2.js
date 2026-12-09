#!/usr/bin/env node
/* GexaBit — фикс графика (шкала, мусорные бары) и понятных ошибок ордера.
   Запуск: node fix-chart2.js    Откат: node fix-chart2.js --revert */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const R = __dirname;
const GXF = path.join(R, 'public', 'gexa-fix.js');
const OPS = path.join(R, 'ops.js');
const LED = path.join(R, 'ledger.js');
const SRV = path.join(R, 'server.js');
const BAK = (f) => f + '.bak-chart2';
const ok = (m) => console.log('✓ ' + m);
const warn = (m) => console.log('… ' + m);
const die = (m) => { console.error('✗ ' + m); process.exit(1); };
const keep = (f) => { if (!fs.existsSync(BAK(f))) fs.copyFileSync(f, BAK(f)); };

for (const f of [GXF, OPS, LED, SRV]) if (!fs.existsSync(f)) die('нет ' + f + ' — запускай из /opt/gexabit');

if (process.argv.includes('--revert')) {
  for (const f of [GXF, OPS, LED, SRV]) if (fs.existsSync(BAK(f))) { fs.copyFileSync(BAK(f), f); console.log('↩ ' + path.basename(f)); }
  try { execFileSync('systemctl', ['restart', 'gexabit'], { stdio: 'inherit' }); } catch (e) {}
  console.log('Готово. Ctrl+F5.');
  process.exit(0);
}

/* =====================================================================
   1. ГРАФИК — отдельная шкала объёма + единый множитель + фильтр мусора
   ===================================================================== */
const CLIENT = String.raw`
  /* ---- v2: масштаб, единый множитель, мусорные бары ---- */
  function gxMult() {
    var b = 1, s = 1;
    try { b = Number(pairFactor(currentPair)); } catch (e) {}
    try { s = Number(shiftF(currentPair)); } catch (e) {}
    if (!isFinite(b) || b <= 0) b = 1;
    if (!isFinite(s) || s <= 0) s = 1;
    var m = b * s;
    return isFinite(m) && m > 0 ? m : 1;
  }

  var pf0 = window.pairFactor;
  window.pairFactor = function (p) {
    var v = 1;
    try { v = Number(pf0(p)); } catch (e) {}
    return isFinite(v) && v > 0 ? v : 1;
  };

  window.initLiveChart = function () {
    var box = document.getElementById('liveChartBox');
    if (!window.LightweightCharts) {
      if (box) box.innerHTML = '<p class="muted" style="padding:22px 12px;font-size:13px">Loading chart…</p>';
      ensureLib(function (okLib) {
        if (!okLib) { if (box) box.innerHTML = '<p class="muted" style="padding:22px 12px;font-size:13px">Chart library unavailable.</p>'; return; }
        try { origInit(); } catch (e) { console.error(e); }
        gxScales();
      });
      return;
    }
    try { origInit(); } catch (e) { console.error(e); }
    gxScales();
    if (LC.running && (!LC.candles || !LC.candles.length)) { try { lcSeed(); LC.realSeed = false; lcApplyData(false); } catch (e) {} }
  };

  function gxScales() {
    try {
      if (LC.vol) LC.vol.applyOptions({ priceScaleId: 'vol', lastValueVisible: false, priceLineVisible: false });
      if (LC.chart) {
        LC.chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.8, bottom: 0 }, visible: false, borderVisible: false });
        LC.chart.priceScale('right').applyOptions({ scaleMargins: { top: 0.08, bottom: 0.26 } });
      }
    } catch (e) {}
  }

  sanitize = function (arr) {
    var out = [], last = -1, horizon = Date.now() + 3 * 3600000;
    for (var i = 0; i < (arr || []).length; i++) {
      var b = arr[i];
      if (!b) continue;
      var t = Math.floor(num(b.time));
      if (t <= last) continue;
      var o = num(b.open), h = num(b.high), l = num(b.low), c = num(b.close);
      if (!(o > 0) || !(h > 0) || !(l > 0) || !(c > 0)) continue;
      if (t * 1000 > horizon) continue;
      last = t;
      out.push({ time: t, open: o, high: Math.max(h, o, c), low: Math.min(l, o, c), close: c, volume: Math.max(0, num(b.volume)) });
    }
    if (out.length > 4) {
      var cl = out.map(function (x) { return x.close; }).sort(function (a, b2) { return a - b2; });
      var med = cl[cl.length >> 1];
      if (med > 0) out = out.filter(function (x) { return x.close > med / 6 && x.close < med * 6; });
    }
    return out;
  };

  window.lcPaintAll = function (keepView) {
    if (!LC.cand || !LC.candles || !LC.candles.length) return;
    LC.candles = sanitize(LC.candles);
    if (!LC.candles.length) return;
    var n = LC.candles.length;
    var lenChanged = (LC.paintLen !== n);
    var view = (keepView && lenChanged) ? lcCaptureView() : null;
    var base = pairFactor(currentPair) || 1;
    var m = gxMult();
    var out = [], vol = [];
    for (var i = 0; i < n; i++) {
      var c = LC.candles[i];
      out.push({ time: c.time, open: c.open * m, high: c.high * m, low: c.low * m, close: c.close * m });
      vol.push({ time: c.time, value: c.volume, color: (c.close >= c.open ? 'rgba(8,153,129,0.35)' : 'rgba(242,54,69,0.35)') });
    }
    try {
      LC.cand.setData(out);
      LC.vol.setData(vol);
      LC.paintLen = out.length;
      if (lenChanged) { if (LC.follow) lcFollowEnd(); else if (view) lcRestoreView(view); }
      lcLegend(LC.last);
    } catch (e) {}
    LC.paintKey = base + '|' + shiftKey();
    LC.paintBase = base;
    LC.paintAt = Date.now();
  };

  window.lcUpdate = function (np) {
    if (!LC.cand || !LC.candles || !LC.candles.length) return;
    np = num(np);
    if (!(np > 0)) return;
    var prev = LC.last ? LC.last.close : 0;
    if (prev > 0 && Math.abs(np / prev - 1) > 0.6) np = prev;
    var iv = IV_SEC[interval] || 3600;
    var m = gxMult();
    var b = Math.floor(Date.now() / 1000 / iv) * iv;
    if (b < LC.barTime) b = LC.barTime;
    var guard = 0;
    while (b > LC.barTime && guard++ < 2000) {
      LC.barTime += iv;
      var pc = LC.last ? LC.last.close : np;
      var nc = { time: LC.barTime, open: pc, high: pc, low: pc, close: pc, volume: 0.2 };
      LC.candles.push(nc);
      LC.last = nc;
      try {
        LC.cand.update({ time: nc.time, open: pc * m, high: pc * m, low: pc * m, close: pc * m });
        LC.vol.update({ time: nc.time, value: nc.volume, color: 'rgba(8,153,129,0.35)' });
      } catch (e) {}
    }
    if (b > LC.barTime) { LC.barTime = b; lcLoadReal(); }
    var c = LC.last;
    if (!c) return;
    if (np > c.high) c.high = np;
    if (np < c.low) c.low = np;
    c.close = np;
    try {
      LC.cand.update({ time: c.time, open: c.open * m, high: c.high * m, low: c.low * m, close: c.close * m });
      LC.vol.update({ time: c.time, value: c.volume, color: (c.close >= c.open ? 'rgba(8,153,129,0.35)' : 'rgba(242,54,69,0.35)') });
    } catch (e) {}
    var el = document.getElementById('livePrice');
    if (el) el.textContent = fmtP(c.close * m);
  };

  window.lcTick = function () {
    if (!LC.running || !LC.chart || !LC.last) return;
    var base = pairFactor(currentPair) || 1;
    if (LC.factor !== base) { LC.factor = base; lcPaintAll(true); }
    var sym = currentPair.slice(0, -4);
    var raw = num((RAW_T[sym] || {}).last);
    var tk = num((tickers[currentPair] || {}).lastPrice);
    var m = gxMult();
    var target = raw > 0 ? raw / m : (tk > 0 ? tk / m : 0);
    if (!(target > 0)) return;
    var cur = LC.last.close;
    var k = shiftAnimating() ? 0.6 : 0.35;
    var next = Math.abs(target - cur) < 1e-12 ? target : cur + (target - cur) * k;
    if (!(next > 0)) next = target;
    next *= 1 + (Math.random() - 0.5) * 0.0005;
    lcUpdate(Math.max(next, 1e-12));
  };
`;

let gxf = fs.readFileSync(GXF, 'utf8');
if (gxf.includes('function gxMult(')) warn('клиент уже пропатчен (v2)');
else {
  const i = gxf.lastIndexOf('})();');
  if (i < 0) die('не найден конец IIFE в public/gexa-fix.js');
  keep(GXF);
  gxf = gxf.slice(0, i) + CLIENT + '\n' + gxf.slice(i);
  fs.writeFileSync(GXF, gxf);
  ok('график: отдельная шкала объёма, единый множитель, фильтр мусорных баров');
}

/* =====================================================================
   2. ОРДЕРА — понятные тексты вместо "Ошибка" + автоповтор
   ===================================================================== */
let ops = fs.readFileSync(OPS, 'utf8');
const ops0 = ops;

const OLD_ERR = `  const err = (e) => {
    const m = RU[(e && e.message) || ''] || 'Ошибка';
    if (window.toast) toast(m); else console.warn(e);
  };`;
const NEW_ERR = `  const RU2 = {
    bad_qty: 'Слишком маленькая сумма — увеличьте', bad_price: 'Укажите цену',
    price_above_market: 'Цена выше рынка — сдвиньте вниз', price_below_market: 'Цена ниже рынка — сдвиньте вверх',
    bad_origin: 'Домен не разрешён (откройте сайт по домену)', bad_json: 'Кривой запрос', too_large: 'Слишком большой запрос',
    min_stake: 'Сумма меньше минимума', no_order: 'Ордер не найден', already: 'Уже обработано',
    no_price: 'Нет цены по паре — подождите', stale_price: 'Цены устарели — повторите', price_moved: 'Цена сдвинулась — повторяю',
  };
  Object.keys(RU2).forEach((k) => { if (!RU[k]) RU[k] = RU2[k]; });
  const err = (e) => {
    const code = (e && e.message) || 'fail';
    const m = RU[code] || 'Ошибка';
    if (window.toast) toast(m + ' [' + code + ']'); else console.warn(code, e);
  };`;

if (ops.includes('const RU2 = {')) warn('ops.js уже пропатчен');
else if (!ops.includes(OLD_ERR)) warn('ops.js: не найден блок err — правь вручную');
else { ops = ops.replace(OLD_ERR, NEW_ERR); ok('ops.js: полный словарь ошибок + код в тексте'); }

const OLD_PLACE = `  window.placeOrder = async function () {
    const u = getUser(); if (!u) return openModal('register');
    if (u.frozen) return toast('Нужна верификация.');
    const amount = Number(document.getElementById('tradeAmount').value);
    const type = document.getElementById('ordType').value === 'limit' ? 'limit' : 'market';
    const price = Number((document.getElementById('ordPrice') || {}).value);
    if (!amount || amount <= 0) return toast('Введите сумму.');
    try {
      await call('order', { pair: currentPair, side, type, price, amount, seen: Number((tickers[currentPair] || {}).lastPrice) || 0 });
      toast(type === 'limit' ? 'Лимитный ордер выставлен.' : 'Ордер исполнен.');
      refreshTrade();
    } catch (e) { err(e); }
  };`;
const NEW_PLACE = `  window.placeOrder = async function () {
    const u = getUser(); if (!u) return openModal('register');
    if (u.frozen) return toast('Нужна верификация.');
    const amount = Number(document.getElementById('tradeAmount').value);
    const type = document.getElementById('ordType').value === 'limit' ? 'limit' : 'market';
    const price = Number((document.getElementById('ordPrice') || {}).value);
    if (!amount || amount <= 0) return toast('Введите сумму.');
    const sym = String(currentPair || '').slice(0, -4);
    const seenNow = () => Number(((window.RAW_T || {})[sym] || {}).last) || Number((tickers[currentPair] || {}).lastPrice) || 0;
    const send = () => call('order', { pair: currentPair, side, type, price, amount, seen: seenNow() });
    try {
      await send();
      toast(type === 'limit' ? 'Лимитный ордер выставлен.' : 'Ордер исполнен.');
      refreshTrade();
    } catch (e) {
      const code = e && e.message;
      if (code === 'price_moved' || code === 'no_price' || code === 'stale_price') {
        try { if (window.fetchTickers) await fetchTickers(); } catch (x) {}
        await new Promise((r) => setTimeout(r, 900));
        try { await send(); toast('Ордер исполнен.'); refreshTrade(); return; } catch (e2) { err(e2); return; }
      }
      err(e);
    }
  };`;

if (ops.includes('const seenNow = () =>')) warn('ops.js: placeOrder уже пропатчен');
else if (!ops.includes(OLD_PLACE)) warn('ops.js: не найден placeOrder — правь вручную');
else { ops = ops.replace(OLD_PLACE, NEW_PLACE); ok('ops.js: автоповтор при сдвиге цены, без ложного seen'); }

if (ops !== ops0) { keep(OPS); fs.writeFileSync(OPS, ops); }

/* =====================================================================
   3. LEDGER — допуск по цене 3% → 6%
   ===================================================================== */
let led = fs.readFileSync(LED, 'utf8');
const led0 = led;
led = led.replace("? 0.15 : 0.03;", "? 0.15 : 0.06;");
if (led !== led0) { keep(LED); fs.writeFileSync(LED, led); ok('ledger.js: допуск цены 6%'); }
else warn('ledger.js уже с допуском 6%');

/* =====================================================================
   4. SERVER — поле volume в тикерах (чтобы 24h volume не был пустым)
   ===================================================================== */
let srv = fs.readFileSync(SRV, 'utf8');
const srv0 = srv;
srv = srv.replace(
  "quoteVolume: String(k.reduce((a, x) => a + x[5] * x[4], 0)),",
  "quoteVolume: String(k.reduce((a, x) => a + x[5] * x[4], 0)), volume: String(k.reduce((a, x) => a + x[5], 0)),"
);
srv = srv.replace(
  "quoteVolume: String(bxNum(c.total_volume)), openPrice: String(c.current_price),",
  "quoteVolume: String(bxNum(c.total_volume)), volume: String(bxNum(c.total_volume) / Math.max(1, bxNum(c.current_price))), openPrice: String(c.current_price),"
);
if (srv !== srv0) { keep(SRV); fs.writeFileSync(SRV, srv); ok('server.js: поле volume в фолбэках'); }
else warn('server.js: поле volume уже есть');

/* =====================================================================
   5. проверки
   ===================================================================== */
for (const f of [GXF, OPS, LED, SRV]) {
  try { execFileSync('node', ['--check', f], { stdio: 'pipe' }); }
  catch (e) { console.error(String(e.stderr || e.message)); die('синтаксис ' + path.basename(f) + ' битый — откат: node fix-chart2.js --revert'); }
}
ok('синтаксис всех файлов');
if (!fs.readFileSync(GXF, 'utf8').includes('function gxMult(')) die('клиентский блок не записался');
if (!fs.readFileSync(OPS, 'utf8').includes('const RU2 = {')) die('словарь ошибок не записался');

try { execFileSync('systemctl', ['restart', 'gexabit'], { stdio: 'inherit' }); ok('служба перезапущена'); }
catch (e) { warn('рестарт вручную: systemctl restart gexabit'); }

setTimeout(() => {
  const PORT = (() => {
    try { const m = fs.readFileSync(path.join(R, '.env'), 'utf8').match(/^\s*PORT\s*=\s*(\d+)/m); if (m) return m[1]; } catch (e) {}
    return process.env.PORT || 8080;
  })();
  const base = 'http://127.0.0.1:' + PORT;

  const r1 = spawnSync('curl', ['-sS', '--max-time', '20', base + '/api/bx/klines?symbol=ZECUSDT&interval=15m&limit=6'], { encoding: 'utf8' });
  try {
    const j = JSON.parse(r1.stdout || '[]');
    const okBars = Array.isArray(j) && j.length && j.every((k) => { const [o, h, l, c] = k.slice(1, 5).map(Number); return o > 0 && h >= Math.max(o, c) && l <= Math.min(o, c); });
    okBars ? ok('свечи ZEC: ' + j.length + ' бар(ов), OHLC ок') : console.error('✗ свечи ZEC битые');
  } catch (e) { console.error('✗ свечи ZEC: ' + e.message); }

  const r2 = spawnSync('curl', ['-sS', '--max-time', '20', base + '/api/bx/ticker/24hr?symbols=' + encodeURIComponent('["ZECUSDT"]')], { encoding: 'utf8' });
  try {
    const j = JSON.parse(r2.stdout || '[]');
    const t = Array.isArray(j) && j[0];
    t && Number(t.lastPrice) > 0 && t.volume !== undefined
      ? ok('тикер ZEC: цена ' + t.lastPrice + ', volume ' + t.volume)
      : console.error('✗ тикер ZEC без volume/цены');
  } catch (e) { console.error('✗ тикер ZEC: ' + e.message); }

  const r3 = spawnSync('curl', ['-sS', '--max-time', '20', base + '/gexa-fix.js'], { encoding: 'utf8' });
  r3.stdout && r3.stdout.includes('gxMult') && r3.stdout.includes("priceScale('vol')")
    ? ok('клиент отдаёт новую версию графика')
    : console.error('✗ клиент отдаёт старую версию');

  console.log('\nГотово. Ctrl+F5, открой ZEC/USDT — свечи должны быть во всю высоту, объём отдельной полосой снизу.');
  console.log('Откат: node fix-chart2.js --revert');
}, 2200);