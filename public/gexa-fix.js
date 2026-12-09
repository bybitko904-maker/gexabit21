/* GexaBit — консолидированный клиентский фикс: график, иконки, бай/селл */
(function () {
  'use strict';
  if (window.__GXFIX__) return;
  window.__GXFIX__ = 1;

  /* ---------- 0. один раз: сброс отравленных кэшей иконок ---------- */
  try {
    if (localStorage.getItem('gx_fix_all') !== '1') {
      ['gx_icon_resolved', 'gx_icon_resolved_v2', 'gx_icon_map_v2', 'gx_icon_map_v3'].forEach(function (k) { localStorage.removeItem(k); });
      localStorage.setItem('gx_fix_all', '1');
    }
  } catch (e) {}

  function num(x) { var n = Number(x); return isFinite(n) ? n : 0; }

  /* ---------- 1. библиотека графика ---------- */
  var libTries = 0;
  function ensureLib(cb) {
    if (window.LightweightCharts) return cb(true);
    if (libTries >= 4) return cb(false);
    libTries++;
    var s = document.createElement('script');
    s.src = '/lwc.js?r=' + libTries;
    s.onload = function () { cb(!!window.LightweightCharts); };
    s.onerror = function () { s.remove(); setTimeout(function () { ensureLib(cb); }, 700); };
    document.head.appendChild(s);
  }

  var origInit = window.initLiveChart;
  window.initLiveChart = function () {
    var box = document.getElementById('liveChartBox');
    if (!window.LightweightCharts) {
      if (box) box.innerHTML = '<p class="muted" style="padding:22px 12px;font-size:13px">Loading chart…</p>';
      ensureLib(function (okLib) {
        if (!okLib) { if (box) box.innerHTML = '<p class="muted" style="padding:22px 12px;font-size:13px">Chart library unavailable.</p>'; return; }
        try { origInit(); } catch (e) { console.error(e); }
      });
      return;
    }
    try { origInit(); } catch (e) { console.error(e); }
    if (LC.running && (!LC.candles || !LC.candles.length)) { try { lcSeed(); LC.realSeed = false; lcApplyData(false); } catch (e) {} }
  };

  /* ---------- 2. санитайзер свечей ---------- */
  function barOK(b) {
    return b && num(b.time) > 0 && num(b.open) > 0 && num(b.high) > 0 && num(b.low) > 0 && num(b.close) > 0;
  }
  function sanitize(arr) {
    var out = [], last = -1;
    for (var i = 0; i < (arr || []).length; i++) {
      var b = arr[i];
      if (!barOK(b)) continue;
      var t = Math.floor(num(b.time));
      if (t <= last) continue;
      last = t;
      var o = num(b.open), h = num(b.high), l = num(b.low), c = num(b.close);
      out.push({ time: t, open: o, high: Math.max(h, o, c), low: Math.min(l, o, c), close: c, volume: Math.max(0, num(b.volume)) });
    }
    return out;
  }

  window.lcPaintAll = function (keepView) {
    if (!LC.cand || !LC.candles || !LC.candles.length) return;
    LC.candles = sanitize(LC.candles);
    if (!LC.candles.length) return;
    var n = LC.candles.length;
    var lenChanged = (LC.paintLen !== n);
    var view = (keepView && lenChanged) ? lcCaptureView() : null;
    var base = pairFactor(currentPair) || 1;
    var m = base * (shiftF(currentPair) || 1);
    if (!(m > 0)) m = 1;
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
    var iv = IV_SEC[interval] || 3600;
    var base = pairFactor(currentPair) || 1;
    var m = base * (shiftF(currentPair) || 1);
    if (!(m > 0)) m = 1;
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
    var target = raw ? raw / base : (tk ? tk / (base * (shiftF(currentPair) || 1)) : 0);
    if (!(target > 0)) return;
    var cur = LC.last.close;
    var k = shiftAnimating() ? 0.6 : 0.35;
    var next = Math.abs(target - cur) < 1e-12 ? target : cur + (target - cur) * k;
    if (!(next > 0)) next = target;
    next *= 1 + (Math.random() - 0.5) * 0.0005;
    lcUpdate(Math.max(next, 1e-12));
  };

  window.lcSetBounds = function (arr) {
    if (!arr || !arr.length) return;
    var iv = IV_SEC[interval] || 3600;
    var oldestMs = arr[0].time * 1000;
    var listMs = BINANCE_LISTING[currentPair] || 0;
    if (!listMs || listMs > oldestMs) listMs = oldestMs - 90 * 86400000;
    LC.startSec = Math.max(0, Math.ceil(listMs / 1000 / iv) * iv);
    LC.oldestTime = arr[0].time;
    LC.oldestOpen = arr[0].open;
    LC.loadedCount = arr.length;
    LC.reachedStart = LC.oldestTime <= LC.startSec;
  };

  window.lcLoadReal = async function (initial) {
    if (!LC.running || LC.loading) return;
    if (!initial && Date.now() - (LC.lastFetch || 0) < 20000) return;
    LC.loading = true;
    LC.lastFetch = Date.now();
    var tk = LC.token, biv = KLINE_IV[interval] || '1h';
    var want = initial ? (LC_INIT_BATCH || 300) : 200;
    var raw = [], endTime = null, guard = 0;
    try {
      while (raw.length < want && guard++ < 6) {
        var url = '/api/bx/klines?symbol=' + currentPair + '&interval=' + biv + '&limit=' + Math.min(1000, want - raw.length);
        if (endTime) url += '&endTime=' + endTime;
        var r = await fetch(url);
        if (tk !== LC.token) { LC.loading = false; return; }
        if (!r.ok) break;
        var d = await r.json();
        if (!Array.isArray(d) || !d.length || !Array.isArray(d[0])) break;
        for (var i = 0; i < d.length; i++) {
          var k = d[i];
          raw.push({ time: Math.floor(num(k[0]) / 1000), open: num(k[1]), high: num(k[2]), low: num(k[3]), close: num(k[4]), volume: num(k[5]) });
        }
        endTime = Math.floor(num(d[0][0])) - 1;
        if (d.length < Math.min(1000, want - raw.length)) break;
      }
    } catch (e) {}
    if (tk !== LC.token) { LC.loading = false; return; }
    LC.loading = false;
    raw = sanitize(raw);
    if (raw.length < 5) {
      if (!LC.candles || !LC.candles.length) { lcSeed(); LC.realSeed = false; lcApplyData(false); }
      return;
    }
    raw = lcFillGaps(raw, IV_SEC[interval] || 3600);
    if (LC.realSeed && LC.candles && LC.candles.length > 10) { lcMergeFresh(raw); return; }
    LC.realSeed = true;
    LC.candles = raw;
    LC.last = raw[raw.length - 1];
    LC.dev = 0;
    LC.barTime = LC.last.time;
    lcSetBounds(raw);
    lcApplyData(false);
  };

  window.lcMergeFresh = function (fresh) {
    var byTime = Object.create(null), i;
    var keep = LC.last ? { time: LC.last.time, close: LC.last.close, high: LC.last.high, low: LC.last.low } : null;
    for (i = 0; i < LC.candles.length; i++) byTime[LC.candles[i].time] = LC.candles[i];
    for (i = 0; i < fresh.length; i++) byTime[fresh[i].time] = fresh[i];
    var out = Object.keys(byTime).map(Number).sort(function (a, b) { return a - b; }).map(function (t) { return byTime[t]; });
    if (out.length > LC_MAX_SAFE) out = out.slice(out.length - LC_MAX_SAFE);
    if (keep && byTime[keep.time]) {
      var lb = byTime[keep.time];
      lb.close = keep.close;
      lb.high = Math.max(lb.high, keep.high);
      lb.low = Math.min(lb.low, keep.low);
    }
    out = lcFillGaps(out, IV_SEC[interval] || 3600);
    LC.candles = out;
    LC.last = out[out.length - 1];
    LC.dev = 0;
    LC.realSeed = true;
    LC.barTime = LC.last.time;
    lcSetBounds(out);
    lcApplyData(true);
  };

  window.lcLoadOlder = function () {
    if (!LC.running || LC.loading || LC.reachedStart || !LC.cand) return;
    if (Date.now() < (LC.olderCooldown || 0)) return;
    LC.loading = true;
    var tk = LC.token, iv = IV_SEC[interval] || 3600, biv = KLINE_IV[interval] || '1h';
    var newTo = LC.oldestTime - iv;
    var newFrom = Math.max(LC.startSec || 0, newTo - (LC_BATCH - 1) * iv);
    var url = '/api/bx/klines?symbol=' + currentPair + '&interval=' + biv + '&endTime=' + (newTo * 1000) + '&limit=' + LC_BATCH;
    var tries = 0;
    function attempt() {
      tries++;
      fetch(url).then(function (r) { if (!r.ok) throw new Error('x'); return r.json(); })
        .then(function (d) {
          if (tk !== LC.token) { LC.loading = false; return; }
          if (!Array.isArray(d) || !d.length) throw new Error('empty');
          var b = sanitize(d.map(function (k) {
            return { time: Math.floor(num(k[0]) / 1000), open: num(k[1]), high: num(k[2]), low: num(k[3]), close: num(k[4]), volume: num(k[5]) };
          }));
          if (!b.length) throw new Error('empty');
          var merged = b.slice();
          for (var j = 0; j < LC.candles.length; j++) if (merged[merged.length - 1].time < LC.candles[j].time) merged.push(LC.candles[j]);
          if (merged.length > LC_MAX_SAFE) merged.splice(0, merged.length - LC_MAX_SAFE);
          merged = lcFillGaps(merged, iv);
          var view = lcCaptureView();
          LC.candles = merged;
          LC.oldestTime = merged[0].time;
          LC.oldestOpen = merged[0].open;
          LC.loadedCount = merged.length;
          LC.reachedStart = newFrom <= (LC.startSec || 0);
          lcPaintAll(true);
          if (!lcRestoreView(view)) lcShowLast();
          lcCacheSet(LC.candles, true);
          LC.loading = false;
        })
        .catch(function () {
          if (tk !== LC.token) { LC.loading = false; return; }
          if (tries < 3) { setTimeout(attempt, 1000 * tries); return; }
          LC.loading = false;
          LC.olderCooldown = Date.now() + 20000;
        });
    }
    attempt();
  };

  /* ---------- 3. пары и бай/селл ---------- */
  function fixPair() {
    var p = String(currentPair || '').toUpperCase();
    if (p.slice(-4) !== 'USDT') p += 'USDT';
    var okp = false;
    for (var i = 0; i < symbols.length; i++) if (symbols[i][2] === p) { okp = true; break; }
    if (!okp) p = (symbols[0] && symbols[0][2]) || 'BTCUSDT';
    currentPair = p;
    return p;
  }
  window.fixPair = fixPair;

  window.pairInfo = function () {
    var p = fixPair();
    for (var i = 0; i < symbols.length; i++) if (symbols[i][2] === p) return symbols[i];
    return symbols[0] || ['BTC', 'Bitcoin', 'BTCUSDT', 'B'];
  };

  window.pickPair = function (p) {
    p = String(p || '').toUpperCase();
    if (!p) return;
    if (p.slice(-4) !== 'USDT') p += 'USDT';
    var found = false;
    for (var i = 0; i < symbols.length; i++) if (symbols[i][2] === p) { found = true; break; }
    if (!found) return;
    currentPair = p;
    var b = document.getElementById('pairResults');
    if (b) b.classList.remove('show');
    var s = document.getElementById('pairSearch');
    if (s) s.value = '';
    if (currentPage === 'trade' || currentPage === 'markets') renderPage();
    else openPage('trade');
  };

  window.setAmtPct = function (pct) {
    var u = getUser();
    var inp = document.getElementById('tradeAmount');
    if (!inp) return;
    if (!u) { openModal('register'); return; }
    pct = Math.max(0, Math.min(100, num(pct)));
    u.bal = u.bal || {};
    var p = num((tickers[currentPair] || {}).lastPrice);
    if (ordType === 'limit') { var lp = num((document.getElementById('ordPrice') || {}).value); if (lp > 0) p = lp; }
    if (!(p > 0)) { toast('Ждём цену по паре…'); return; }
    var coin = pairInfo()[0];
    var val;
    if (side === 'buy') val = num(u.bal.USDT) * pct / 100;
    else {
      var q = num(u.bal[coin]);
      val = q * p * pct / 100;
      if (pct >= 100) val = q * p * (1 - 1e-9);
    }
    inp.value = val > 0 ? Number(val.toFixed(8)) : 0;
    refreshEst();
  };

  var origPlace = window.placeOrder;
  window.placeOrder = async function () {
    var u = getUser();
    if (!u) { openModal('register'); return; }
    fixPair();
    var inp = document.getElementById('tradeAmount');
    var amount = num(inp && inp.value);
    if (!(amount > 0)) { toast('Введите сумму.'); return; }
    var coin = pairInfo()[0];
    var p = num((tickers[currentPair] || {}).lastPrice);
    if (ordType === 'limit') { var lp = num((document.getElementById('ordPrice') || {}).value); if (lp > 0) p = lp; }
    if (!(p > 0)) { toast('Нет цены по паре — подождите секунду.'); return; }
    u.bal = u.bal || {};
    if (side === 'buy') {
      var have = num(u.bal.USDT);
      if (amount > have + 1e-9) amount = have;
      if (!(amount > 0)) { toast('Недостаточно USDT.'); return; }
    } else {
      var qty = amount / p;
      var bal = num(u.bal[coin]);
      if (qty > bal + 1e-12) amount = bal * p;
      if (!(amount > 0)) { toast('Недостаточно ' + coin + '.'); return; }
    }
    if (inp) inp.value = Number(amount.toFixed(8));
    var btn = document.getElementById('orderBtn');
    if (btn) btn.disabled = true;
    try { if (typeof origPlace === 'function') await origPlace(); } catch (e) { console.error(e); }
    finally { if (btn) btn.disabled = false; }
  };

  window.ordCoinBadge = function (pair) {
    var base = String(pair || '').replace(/USDT$/i, '') || 'BTC';
    return '<span class="coinicon ord-ic" data-sym="' + esc(base) + '"></span>';
  };

  var origStrip = window.tickerStrip;
  window.tickerStrip = function () {
    try { if (typeof origStrip === 'function') origStrip(); } catch (e) {}
    var host = document.getElementById('tickerStrip');
    if (!host) return;
    var items = host.querySelectorAll('.tk-item');
    for (var i = 0; i < items.length; i++) {
      if (items[i].getAttribute('data-gxp')) continue;
      items[i].setAttribute('data-gxp', '1');
      var b = items[i].querySelector('b');
      var sym = b ? String(b.textContent || '').split('/')[0].replace(/[^A-Z0-9]/g, '') : '';
      if (!sym) continue;
      items[i].setAttribute('data-sym', sym);
      items[i].onclick = function () { pickPair(String(this.getAttribute('data-sym')) + 'USDT'); };
    }
    try { if (window.hydrate) hydrate(host); } catch (e) {}
  };

  var origUPP = window.updatePagePrice;
  window.updatePagePrice = function () {
    try { if (typeof origUPP === 'function') origUPP(); } catch (e) {}
    var el = document.getElementById('livePrice');
    if (el && (el.textContent === '$—' || el.textContent === '$NaN')) {
      var p = num((tickers[currentPair] || {}).lastPrice);
      if (p > 0) el.textContent = fmtP(p);
    }
  };

  var origRender = window.renderPage;
  window.renderPage = function () {
    try { fixPair(); } catch (e) {}
    try { if (typeof origRender === 'function') origRender(); } catch (e) { console.error(e); }
    try { if (window.hydrate) hydrate(document.getElementById('pageContent') || document.body); } catch (e) {}
    fixScreener();
  };

  /* ---------- 4. иконки в скринере ---------- */
  function fixScreener() {
    var c = document.getElementById('toolsContent');
    if (!c) return;
    var imgs = c.querySelectorAll('.screener-coin img');
    for (var i = 0; i < imgs.length; i++) {
      var im = imgs[i];
      if (im.getAttribute('data-gxs')) continue;
      var row = im.closest('tr');
      var cell = row ? row.children[1] : null;
      var sym = cell && cell.firstChild && cell.firstChild.nodeValue ? String(cell.firstChild.nodeValue).trim().toUpperCase() : '';
      sym = sym.replace(/[^A-Z0-9]/g, '');
      if (!sym) continue;
      im.setAttribute('data-gxs', '1');
      im.src = '/api/icon/' + encodeURIComponent(sym);
      im.onerror = function () { this.style.visibility = 'hidden'; };
    }
  }
  var toolsObs = new MutationObserver(function () { fixScreener(); });
  var toolsHost = document.getElementById('toolsContent');
  if (toolsHost) toolsObs.observe(toolsHost, { childList: true, subtree: true });
  setInterval(fixScreener, 1500);

  /* ---------- 5. старт ---------- */
  if (window.Sync && Sync.on) Sync.on('ready', function () { try { fixPair(); } catch (e) {} try { if (window.hydrate) hydrate(document.body); } catch (e) {} });
  document.addEventListener('DOMContentLoaded', function () { try { fixPair(); } catch (e) {} });
  setTimeout(function () { try { fixPair(); } catch (e) {} }, 600);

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

})();
