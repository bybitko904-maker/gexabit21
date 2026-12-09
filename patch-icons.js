#!/usr/bin/env node
/* Патч: настоящие логотипы токенов. Запуск: node patch-icons.js   Откат: node patch-icons.js --revert */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const INDEX = path.join(ROOT, 'public', 'index.html');
const BAK = path.join(ROOT, 'public', 'index.html.bak-icons');
const ICONS = path.join(ROOT, 'public', 'token-icons.js');
const TAG = '<script src="/token-icons.js"></script>';
const REVERT = process.argv.includes('--revert');

const PAYLOAD = String.raw`/* GexaBit — настоящие логотипы токенов (CoinGecko → CDN Binance → CoinCap → буква) */
(function () {
  'use strict';
  if (window.__GX_ICONS__) return;
  window.__GX_ICONS__ = 1;

  var CDN = [
    'https://bin.bnbstatic.com/static/assets/logos/',
    'https://assets.coincap.io/assets/icons/'
  ];
  var ALIAS = { GRAM: 'TON', MKR: 'SKY', FTM: 'S', EOS: 'A', '1000SATS': 'SATS' };
  var CK = 'gx_icon_map_v1', TTL = 6 * 3600 * 1000;

  window.GX_ICON = window.GX_ICON || {};

  (function () {
    var st = document.createElement('style');
    st.id = 'gx-token-icons';
    st.textContent =
      '.coinicon{overflow:hidden;flex:none;position:relative}' +
      '.coinicon.has-ic{background:transparent}' +
      '.coinicon img{width:100%;height:100%;object-fit:cover;border-radius:50%;display:block}' +
      '.pair-hit .coinicon{width:24px;height:24px;font-size:11px}' +
      '.pair-active .coinicon{width:22px;height:22px;font-size:11px}' +
      '.tk-item .coinicon{width:15px;height:15px;font-size:8px;margin-right:1px}' +
      '.hist-item .coinicon{width:20px;height:20px;font-size:10px;margin-right:7px}';
    (document.head || document.documentElement).appendChild(st);
  })();

  function norm(sym) {
    sym = String(sym || '').trim().toUpperCase().split('/')[0];
    var base = sym.replace(/USDT$/, '');
    if (!base) base = sym || 'USDT';
    return ALIAS[base] || base;
  }
  function srcFor(sym) {
    return (window.GX_ICON && window.GX_ICON[sym]) || (CDN[0] + encodeURIComponent(sym) + '.png');
  }
  function onErr(img) {
    var step = Number(img.getAttribute('data-step') || 0), sym = img.getAttribute('data-sym') || '';
    var box = img.parentNode;
    if (!sym || !box) return;
    if (step === 0) { img.setAttribute('data-step', '1'); img.src = CDN[0] + encodeURIComponent(sym) + '.png'; return; }
    if (step === 1) { img.setAttribute('data-step', '2'); img.src = CDN[1] + sym.toLowerCase() + '@2x.png'; return; }
    box.classList.remove('has-ic');
    box.textContent = sym[0] || '?';
  }

  function paint(box, sym) {
    if (!box || !sym || box.getAttribute('data-gxi')) return;
    box.setAttribute('data-gxi', '1');
    box.classList.add('has-ic');
    var img = document.createElement('img');
    img.alt = sym;
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.setAttribute('data-sym', sym);
    img.setAttribute('data-step', '0');
    img.onerror = function () { onErr(img); };
    img.src = srcFor(sym);
    box.textContent = '';
    box.appendChild(img);
  }
  function symFromNext(box) {
    var n = box.nextElementSibling;
    if (!n) return '';
    var m = (n.textContent || '').trim().match(/^[A-Z0-9][A-Z0-9.]{1,11}/);
    return m ? norm(m[0]) : '';
  }

  window.coinIcon = function (sym) {
    var s = norm(sym);
    return '<span class="coinicon" data-gxi="1" data-sym="' + s + '"></span>';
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
      root.querySelectorAll('.coinicon:not([data-gxi])').forEach(function (b) { paint(b, symFromNext(b)); });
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
      if (++page > 2) {
        try { localStorage.setItem(CK, JSON.stringify({ at: Date.now(), map: map })); } catch (e) {}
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
          next();
        })
        .catch(function () {});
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
`;

function die(msg) { console.error('✗ ' + msg); process.exit(1); }
function ok(msg) { console.log('✓ ' + msg); }

if (!fs.existsSync(INDEX)) die('Не найден public/index.html — запусти скрипт из корня репозитория.');

if (REVERT) {
  let html = fs.readFileSync(INDEX, 'utf8');
  const before = html.length;
  html = html.replace(/\s*<script src="\/token-icons\.js"><\/script>\s*/g, '\n');
  if (html.length === before) console.log('… строка подключения не найдена, править нечего.');
  else { fs.writeFileSync(INDEX, html); ok('строка подключения удалена из index.html'); }
  if (fs.existsSync(ICONS)) { fs.unlinkSync(ICONS); ok('public/token-icons.js удалён'); }
  console.log('\nГотово. Заливай index.html на сервер.');
  process.exit(0);
}

fs.writeFileSync(ICONS, PAYLOAD, 'utf8');
ok('создан public/token-icons.js (' + Buffer.byteLength(PAYLOAD) + ' байт)');

let html = fs.readFileSync(INDEX, 'utf8');

if (html.includes('/token-icons.js')) {
  ok('index.html уже содержит подключение — правка пропущена');
} else {
  if (!/<\/body>/i.test(html)) die('В index.html нет </body> — патч не применить.');
  if (!fs.existsSync(BAK)) { fs.copyFileSync(INDEX, BAK); ok('бэкап: public/index.html.bak-icons'); }
  html = html.replace(/<\/body>/i, '  ' + TAG + '\n</body>');
  fs.writeFileSync(INDEX, html, 'utf8');
  ok('скрипт подключён в index.html перед </body>');
}

console.log('\nГотово. Дальше:');
console.log('  rsync -av public/token-icons.js public/index.html root@83.141.82.136:/opt/gexabit/public/');
console.log('  — затем на сайте Ctrl+F5 (жёсткое обновление)');
console.log('\nОткат: node patch-icons.js --revert');