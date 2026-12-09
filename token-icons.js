/* GexaBit — логотипы токенов: CoinGecko → CoinCap → crypto-icons → Binance → буква-аватар */
(function () {
  'use strict';
  if (window.__GX_ICONS__) return;
  window.__GX_ICONS__ = 1;

  var ALIAS = {
    GRAM: 'TON', MKR: 'SKY', FTM: 'S', EOS: 'A', '1000SATS': 'SATS',
    '1000PEPE': 'PEPE', '1000BONK': 'BONK', '1000FLOKI': 'FLOKI', '1000LUNC': 'LUNC',
    '1000SHIB': 'SHIB', '1000XEC': 'XEC', '1MBABYDOGE': 'BABYDOGE', LUNA2: 'LUNA',
    WBTC: 'BTC', WETH: 'ETH'
  };
  var CK = 'gx_icon_map_v2', TTL = 7 * 24 * 3600 * 1000, MAX_PAGES = 6;

  window.GX_ICON = window.GX_ICON || {};

  (function () {
    var st = document.createElement('style');
    st.id = 'gx-token-icons';
    st.textContent =
      '.coinicon{overflow:hidden;flex:none;position:relative;background:#333236}' +
      '.coinicon img{width:100%;height:100%;object-fit:cover;border-radius:50%;display:block}' +
      '.coinicon.has-ic{background:transparent}' +
      '.pair-hit .coinicon{width:24px;height:24px;font-size:11px}' +
      '.pair-active .coinicon{width:22px;height:22px;font-size:11px}' +
      '.tk-item .coinicon{width:15px;height:15px;font-size:8px;margin-right:1px}' +
      '.hist-item .coinicon{width:20px;height:20px;font-size:10px;margin-right:7px}' +
      '.ord-ic{width:20px;height:20px;font-size:10px;margin-right:7px;vertical-align:middle}';
    (document.head || document.documentElement).appendChild(st);
  })();

  /* ---------- нормализация символа ---------- */
  function norm(sym) {
    sym = String(sym || '').trim().toUpperCase().split('/')[0].split('·')[0].split(' ')[0];
    var base = sym.replace(/(USDT|USDC|BUSD)$/, '');
    if (!base) base = sym || 'USDT';
    if (ALIAS[base]) return ALIAS[base];
    var m = base.match(/^(?:1000|1M)([A-Z0-9]{2,})$/);
    return m ? m[1] : base;
  }

  /* ---------- заглушка: детерминированный аватар-буква ---------- */
  function hue(sym) { var h = 0, i; for (i = 0; i < sym.length; i++) h = (h * 31 + sym.charCodeAt(i)) % 360; return h; }
  function letterSvg(sym) {
    var h = hue(sym), h2 = (h + 42) % 360, ch = sym[0] || '?';
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0" stop-color="hsl(' + h + ',62%,46%)"/>' +
      '<stop offset="1" stop-color="hsl(' + h2 + ',68%,26%)"/></linearGradient></defs>' +
      '<rect width="64" height="64" fill="url(#g)"/>' +
      '<text x="32" y="44" font-family="Inter,Arial,sans-serif" font-size="31" font-weight="700" ' +
      'fill="#fff" text-anchor="middle">' + ch + '</text></svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  /* ---------- цепочка источников ---------- */
  var SOURCES = [
    function (s) { return (window.GX_ICON && window.GX_ICON[s]) || ''; },
    function (s) { return 'https://assets.coincap.io/assets/icons/' + s.toLowerCase() + '@2x.png'; },
    function (s) { return 'https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/128/color/' + s.toLowerCase() + '.png'; },
    function (s) { return 'https://bin.bnbstatic.com/static/assets/logos/' + encodeURIComponent(s) + '.png'; }
  ];

  var CACHE = {};
  try { CACHE = JSON.parse(localStorage.getItem('gx_icon_resolved') || '{}') || {}; } catch (e) { CACHE = {}; }
  var cacheTimer = 0;
  function saveCache() {
    clearTimeout(cacheTimer);
    cacheTimer = setTimeout(function () {
      try { localStorage.setItem('gx_icon_resolved', JSON.stringify(CACHE)); } catch (e) {}
    }, 800);
  }

  function resolve(sym, cb) {
    if (CACHE[sym] !== undefined) { cb(CACHE[sym]); return; }
    var i = 0;
    (function step() {
      if (i >= SOURCES.length) { CACHE[sym] = null; saveCache(); return; }
      var url = SOURCES[i++]();
      if (!url) return step();
      var probe = new Image();
      probe.referrerPolicy = 'no-referrer';
      probe.onload = function () { if (!probe.width) return step(); CACHE[sym] = url; saveCache(); cb(url); };
      probe.onerror = step;
      probe.src = url;
    })();
  }

  /* ---------- отрисовка ---------- */
  function paint(box, sym) {
    if (!box || !sym || box.getAttribute('data-gxi')) return;
    box.setAttribute('data-gxi', '1');
    box.classList.add('has-ic');
    var img = document.createElement('img');
    img.alt = sym;
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.src = letterSvg(sym);
    box.textContent = '';
    box.appendChild(img);
    resolve(sym, function (url) {
      if (url && box.isConnected) img.src = url;
    });
  }
  function symFromNext(box) {
    var n = box.nextElementSibling;
    if (!n) return '';
    var m = (n.textContent || '').trim().match(/^[A-Z0-9][A-Z0-9.]{1,11}/);
    return m ? norm(m[0]) : '';
  }

  window.coinIcon = function (sym) {
    return '<span class="coinicon" data-sym="' + norm(sym) + '"></span>';
  };

  window.marketRows = function () {
    var rows = '', list = trendingPairs(10);
    for (var i = 0; i < list.length; i++) {
      var s = list[i].s, t = list[i].t, ex = list[i].ex,
          p = Number(t.lastPrice) || 0, chg = Number(t.priceChangePercent) || 0,
          high = Number(t.highPrice) || 0, low = Number(t.lowPrice) || 0;
      var pc = p ? fmtP(p) : '—';
      if (p && prevPrices[s[2]] !== undefined && Math.abs(prevPrices[s[2]] - p) > 1e-12)
        pc = '<span class="' + (p > prevPrices[s[2]] ? 'flash-up' : 'flash-dn') + '">' + pc + '</span>';
      prevPrices[s[2]] = p;
      var c7 = ex.change7;
      rows += '<tr><td><div class="coinname">' + coinIcon(s[0]) +
        '<span>' + s[0] + ' <small>' + s[1] + '</small></span></div></td><td>' + pc + '</td><td>' +
        (high ? fmtP(low) + ' – ' + fmtP(high) : '—') + '</td><td class="' + (chg >= 0 ? 'green' : 'red') + '">' +
        (p ? ((chg >= 0 ? '+' : '') + fmt(chg, 2) + '%') : '—') + '</td><td class="' + ((c7 || 0) >= 0 ? 'green' : 'red') + '">' +
        (c7 == null ? '—' : ((c7 >= 0 ? '+' : '') + fmt(c7, 2) + '%')) + '</td><td class="muted">' +
        (ex.marketCap ? usd(ex.marketCap) : '—') + '</td></tr>';
    }
    var m = document.getElementById('marketRows');
    if (m) m.innerHTML = rows;
    hydrate(m);
  };

  window.pairSearchInput = function (v) {
    var box = document.getElementById('pairResults');
    if (!box) return;
    var q = String(v || '').trim().toUpperCase();
    var hits = q
      ? symbols.filter(function (s) { return s[0].indexOf(q) > -1 || String(s[1]).toUpperCase().indexOf(q) > -1; })
      : trendingPairs(symbols.length).map(function (x) { return x.s; });
    if (!hits.length) {
      box.innerHTML = '<div class="pair-empty">No coins found</div>';
      box.classList.add('show');
      return;
    }
    box.innerHTML = hits.map(function (s) {
      var t = tickers[s[2]] || {};
      return '<button class="pair-hit" onclick="pickPair(\'' + jsq(s[2]) + '\')">' + coinIcon(s[0]) +
        '<span>' + s[0] + ' <small>' + esc(s[1]) + '</small></span><b>' +
        (t.lastPrice ? fmtP(+t.lastPrice) : '—') + '</b></button>';
    }).join('');
    box.classList.add('show');
    hydrate(box);
  };

  function tkIcon(it) {
    if (!it || it.querySelector('.coinicon')) return;
    var b = it.querySelector('b');
    if (!b) return;
    var sym = norm(b.textContent);
    if (!sym) return;
    var box = document.createElement('span');
    box.className = 'coinicon';
    it.insertBefore(box, b);
    paint(box, sym);
  }
  function walletIcon(row) {
    if (!row || row.querySelector('.coinicon')) return;
    var panel = row.closest('.panel');
    if (!panel) return;
    var tt = panel.querySelector('.panel-title');
    if (!tt || tt.textContent.trim() !== 'Total balance') return;
    var first = row.firstElementChild;
    if (!first) return;
    var m = (first.textContent || '').trim().match(/^[A-Z0-9][A-Z0-9.]{1,11}(?=\s·)/);
    if (!m) return;
    var box = document.createElement('span');
    box.className = 'coinicon';
    first.insertBefore(box, first.firstChild);
    paint(box, norm(m[0]));
  }

  function hydrate(root) {
    if (!root || root.nodeType !== 1) return;
    if (root.classList && root.classList.contains('coinicon')) paint(root, root.getAttribute('data-sym') || symFromNext(root));
    if (root.querySelectorAll) {
      root.querySelectorAll('.coinicon:not([data-gxi])').forEach(function (b) { paint(b, b.getAttribute('data-sym') || symFromNext(b)); });
      root.querySelectorAll('.tk-item').forEach(tkIcon);
      root.querySelectorAll('.hist-item').forEach(walletIcon);
    }
    if (root.classList && root.classList.contains('tk-item')) tkIcon(root);
    if (root.classList && root.classList.contains('hist-item')) walletIcon(root);
  }

  var pending = [], raf = 0;
  function flush() {
    raf = 0;
    var batch = pending;
    pending = [];
    batch.forEach(hydrate);
  }
  new MutationObserver(function (muts) {
    for (var i = 0; i < muts.length; i++) {
      var added = muts[i].addedNodes;
      for (var j = 0; j < added.length; j++) if (added[j].nodeType === 1) pending.push(added[j]);
    }
    if (pending.length && !raf) raf = requestAnimationFrame(flush);
  }).observe(document.documentElement, { childList: true, subtree: true });

  /* ---------- карта CoinGecko ---------- */
  function fromCache() {
    try {
      var r = JSON.parse(localStorage.getItem(CK) || 'null');
      if (!r || Date.now() - r.at > TTL) return false;
      Object.keys(r.map).forEach(function (k) { if (!window.GX_ICON[k]) window.GX_ICON[k] = r.map[k]; });
      return true;
    } catch (e) { return false; }
  }
  function fetchIcons() {
    var map = {}, page = 0;
    function next() {
      if (++page > MAX_PAGES) {
        try { localStorage.setItem(CK, JSON.stringify({ at: Date.now(), map: map })); } catch (e) {}
        hydrate(document.body);
        return;
      }
      fetch('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=' + page)
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) {
          if (Array.isArray(d)) d.forEach(function (c) {
            if (!c || !c.symbol || !c.image) return;
            var s = String(c.symbol).toUpperCase();
            if (!map[s]) map[s] = c.image;
            if (!window.GX_ICON[s]) window.GX_ICON[s] = c.image;
          });
          setTimeout(next, 250);
        })
        .catch(function () { setTimeout(next, 250); });
    }
    next();
  }
  if (!fromCache()) fetchIcons();

  function boot() {
    hydrate(document.body);
    if (window.marketRows) { try { window.marketRows(); } catch (e) {} }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
  setTimeout(boot, 1200);
})();