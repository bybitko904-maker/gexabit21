#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd)
[ -f server.js ] && [ -f public/index.html ] || { echo "✗ Запускай из корня проекта"; exit 1; }

TS=$(date +%F-%H%M%S)
BK="/root/gexabit-patch4-$TS.tgz"
tar czf "$BK" -C "$ROOT" --exclude node_modules . 2>/dev/null || true
echo "→ Бэкап: $BK"

cat > tickers.js <<'GXEOF'
(function () {
  var API = 'https://api.binance.com/api/v3';
  var CG = 'https://api.coingecko.com/api/v3';
  var KEY = 'gx_sym_ok';
  var TTL = 6 * 3600000;

  var ALIAS = { FTM: 'SUSDT', MKR: 'SKYUSDT', EOS: 'AUSDT' };
  var CGID = { KAS: 'kaspa', BLAST: 'blast', TAIKO: 'taiko', IP: 'story-io' };
  var STABLE = { USDT: 1, USDC: 1, DAI: 1, PYUSD: 1, USDE: 1, USDS: 1, USD1: 1, USDG: 1, RLUSD: 1, OUSD: 1, USDF: 1, U: 1, USYC: 1, BUIDL: 1, USDY: 1 };

  var orig = window.fetch.bind(window);
  var cache = null, at = 0, inflight = null;
  window.GX_ICON = window.GX_ICON || {};

  function load() {
    try {
      var r = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (r && Array.isArray(r.list) && Date.now() - r.at < TTL) { cache = new Set(r.list); at = r.at; }
    } catch (e) {}
  }
  load();

  function valid() {
    if (cache && Date.now() - at < TTL) return Promise.resolve(cache);
    if (inflight) return inflight;
    inflight = orig(API + '/exchangeInfo')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !Array.isArray(d.symbols)) return cache;
        var set = new Set();
        for (var i = 0; i < d.symbols.length; i++) {
          var s = d.symbols[i];
          if (s && s.status === 'TRADING' && s.quoteAsset === 'USDT' && s.isSpotTradingAllowed !== false) set.add(s.symbol);
        }
        if (set.size) {
          cache = set; at = Date.now();
          try { localStorage.setItem(KEY, JSON.stringify({ at: at, list: Array.from(set) })); } catch (e) {}
        }
        return cache;
      })
      .catch(function () { return cache; })
      .finally(function () { inflight = null; });
    return inflight;
  }

  var mkCache = { at: 0, map: null };
  async function markets() {
    if (mkCache.map && Date.now() - mkCache.at < TTL) return mkCache.map;
    var map = mkCache.map || new Map();
    for (var pg = 1; pg <= 2; pg++) {
      try {
        var r = await orig(CG + '/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=' + pg);
        if (!r.ok) break;
        var arr = await r.json();
        if (!Array.isArray(arr) || !arr.length) break;
        for (var i = 0; i < arr.length; i++) {
          var c = arr[i];
          if (!c || !c.symbol) continue;
          var s = String(c.symbol).toUpperCase();
          if (map.has(s)) continue;
          map.set(s, { id: c.id, img: c.image, price: c.current_price, chg: c.price_change_percentage_24h });
          if (c.image) window.GX_ICON[s] = c.image;
        }
      } catch (e) { break; }
    }
    if (map.size) { mkCache.map = map; mkCache.at = Date.now(); }
    return map;
  }

  var cgCache = { at: 0, data: {} };
  async function simple(ids) {
    var miss = ids.filter(function (id) { return !(Date.now() - cgCache.at < 60000 && cgCache.data[id] != null); });
    if (miss.length) {
      try {
        var r = await orig(CG + '/simple/price?ids=' + miss.join(',') + '&vs_currencies=usd&include_24hr_change=true');
        if (r.ok) {
          var d = await r.json();
          for (var k in d) cgCache.data[k] = d[k];
          cgCache.at = Date.now();
        }
      } catch (e) {}
    }
    return cgCache.data;
  }

  function mk(arr) {
    return new Response(JSON.stringify(arr), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  function row(sym, price, pct) {
    var p = String(price);
    return {
      symbol: sym, lastPrice: p, priceChangePercent: String(pct == null ? 0 : pct), priceChange: '0',
      openPrice: p, highPrice: p, lowPrice: p, prevClosePrice: p, weightedAvgPrice: p,
      bidPrice: p, askPrice: p, volume: '0', quoteVolume: '0', count: 0,
    };
  }

  window.fetch = async function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.indexOf(API + '/ticker/24hr') !== 0) return orig(input, init);
    var u;
    try { u = new URL(url); } catch (e) { return orig(input, init); }
    var raw = u.searchParams.get('symbols');
    if (!raw) return orig(input, init);
    var want;
    try { want = JSON.parse(raw); } catch (e) { return orig(input, init); }
    if (!Array.isArray(want) || !want.length) return orig(input, init);

    var ok = await valid();
    var list = ok ? want.filter(function (s) { return ok.has(s); }) : want.slice();
    var aliasMap = new Map();
    if (ok) {
      want.forEach(function (sym) {
        var a = ALIAS[sym.slice(0, -4)];
        if (a && ok.has(a) && !ok.has(sym) && !aliasMap.has(a)) aliasMap.set(a, sym);
      });
      aliasMap.forEach(function (_, a) { if (list.indexOf(a) < 0) list.push(a); });
    }

    var out = [];
    for (var i = 0; i < list.length; i += 40) {
      var chunk = list.slice(i, i + 40);
      var r = null;
      try { r = await orig(API + '/ticker/24hr?symbols=' + encodeURIComponent(JSON.stringify(chunk)), init); } catch (e) { r = null; }
      if (r && r.ok) {
        try { out = out.concat(await r.json()); } catch (e) {}
        continue;
      }
      for (var j = 0; j < chunk.length; j++) {
        try {
          var one = await orig(API + '/ticker/24hr?symbol=' + chunk[j], init);
          if (one.ok) { var o = await one.json(); if (o && o.symbol) out.push(o); }
        } catch (e) {}
      }
    }

    out = out.map(function (x) {
      var w = aliasMap.get(x.symbol);
      if (!w) return x;
      var c = Object.assign({}, x);
      c.symbol = w;
      return c;
    });

    var have = new Set(out.map(function (x) { return x.symbol; }));
    var missing = want.filter(function (s) { return !have.has(s); });

    if (missing.length) {
      var m = await markets();
      missing = missing.filter(function (sym) {
        var c = m.get(sym.slice(0, -4));
        if (!c || c.price == null) return true;
        out.push(row(sym, c.price, c.chg));
        have.add(sym);
        return false;
      });
    }

    if (missing.length) {
      var ids = [], idMap = new Map();
      missing.forEach(function (sym) {
        var id = CGID[sym.slice(0, -4)];
        if (!id || idMap.has(id)) return;
        idMap.set(id, sym);
        ids.push(id);
      });
      if (ids.length) {
        var data = await simple(ids);
        idMap.forEach(function (sym, id) {
          var d = data[id];
          if (!d || d.usd == null) return;
          out.push(row(sym, d.usd, d.usd_24h_change));
          have.add(sym);
        });
      }
    }

    want.forEach(function (sym) {
      if (have.has(sym)) return;
      if (STABLE[sym.slice(0, -4)]) { out.push(row(sym, STABLE[sym.slice(0, -4)], 0)); have.add(sym); }
    });

    return mk(out);
  };

  markets().catch(function () {});
  setTimeout(function () { try { if (window.fetchTickers) window.fetchTickers(); } catch (e) {} }, 500);
})();
GXEOF
echo "  ✓ tickers.js"

cat > ui-fix.js <<'GXEOF'
(function () {
  var CSS = ''
    + '.gx-tw{width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch}'
    + 'table.gx-tb{width:100%;min-width:520px;border-collapse:collapse;table-layout:auto}'
    + 'table.gx-tb th,table.gx-tb td{padding:9px 10px;border-bottom:1px solid #1e2126;white-space:nowrap;vertical-align:middle;font-size:13px;text-align:right;font-variant-numeric:tabular-nums}'
    + 'table.gx-tb th{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#7c828b;font-weight:600}'
    + 'table.gx-tb th:first-child,table.gx-tb td:first-child{text-align:left;font-variant-numeric:normal}'
    + 'table.gx-tb tbody tr:last-child td{border-bottom:0}'
    + 'table.gx-tb tbody tr:hover td{background:rgba(255,255,255,.02)}'
    + '.gx-ic{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;margin-right:6px;border-radius:50%;background:#22262b;color:#9aa1a9;font-size:9px;font-weight:700;line-height:1;vertical-align:-4px;overflow:hidden;text-transform:uppercase;flex:0 0 auto}'
    + '.gx-ic img{width:100%;height:100%;object-fit:cover;display:block}'
    + 'td.gx-has-ic,th.gx-has-ic{display:table-cell}'
    + 'a.gx-has-ic,span.gx-has-ic,div.gx-has-ic{display:inline-flex;align-items:center}';
  var st = document.createElement('style');
  st.textContent = CSS;
  document.head.appendChild(st);

  function norm(t) {
    if (!t || t.classList.contains('gx-tb')) return;
    var head = t.querySelector('thead tr') || t.rows[0];
    if (!head || t.rows.length < 2) return;
    if (!/24h|change|volume|price|объ/i.test(String(head.textContent || ''))) return;
    t.classList.add('gx-tb');
    var p = t.parentElement;
    if (p && p.classList.contains('gx-tw')) return;
    if (!p) return;
    var w = document.createElement('div');
    w.className = 'gx-tw';
    p.insertBefore(w, t);
    w.appendChild(t);
  }

  var HOST = 'https://bin.bnbstatic.com/static/assets/logos/';
  var SKIP = { USDT: 1, USDC: 1, PRICE: 1, CHANGE: 1, VOLUME: 1, PAIR: 1, ACTION: 1, BUY: 1, SELL: 1, TIME: 1, STATUS: 1, AMOUNT: 1, TOTAL: 1, ORDER: 1, ORDERS: 1, MARKET: 1, LIMIT: 1, SWAP: 1, DATA: 1, MORE: 1, ALL: 1 };
  var SEL = 'table.gx-tb td:first-child, [data-sym], [data-symbol], [class*="pair"], [class*="coin"], [class*="sym"]';

  function badge(sym) {
    var d = document.createElement('span');
    d.className = 'gx-ic';
    d.textContent = sym.slice(0, 2);
    var cg = window.GX_ICON && window.GX_ICON[sym];
    var alt = HOST + sym + '.png';
    var img = new Image();
    img.alt = '';
    img.loading = 'lazy';
    img.onload = function () { d.textContent = ''; d.appendChild(img); };
    img.onerror = function () {
      img.onerror = null;
      if (cg && img.src !== alt) img.src = alt;
    };
    img.src = cg || alt;
    return d;
  }

  function paint() {
    var nodes = document.querySelectorAll(SEL);
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.tagName === 'OPTION' || el.tagName === 'TH') continue;
      if (el.querySelector('.gx-ic')) continue;
      if (el.children.length > 2) continue;
      var txt = String(el.textContent || '').trim().toUpperCase();
      if (!txt || txt.length > 16) continue;
      var base = txt.replace(/[\s/|]*(USDT|USDC|BUSD)$/, '').replace(/[^A-Z0-9]/g, '');
      if (base.length < 2 || base.length > 10 || SKIP[base]) continue;
      el.insertBefore(badge(base), el.firstChild);
      el.classList.add('gx-has-ic');
    }
  }

  var q = 0;
  function scan() { q = 0; var l = document.querySelectorAll('table'); for (var i = 0; i < l.length; i++) norm(l[i]); paint(); }
  function queue() { if (!q) q = setTimeout(scan, 120); }

  document.addEventListener('DOMContentLoaded', queue);
  new MutationObserver(queue).observe(document.documentElement, { childList: true, subtree: true });
  if (window.Sync && Sync.on) Sync.on('ready', queue);

  var esc2 = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  window.kycSummary = function (u) {
    var k = (u && u.kycData) || {};
    var rows = [
      ['First name', k.fname || u.kycFname],
      ['Last name', k.lname || u.kycLname],
      ['Date of birth', k.dob || u.kycDob],
      ['Country', k.country || u.kycCountry],
    ];
    var h = '<div class="kyc-grid">';
    for (var i = 0; i < rows.length; i++) {
      h += '<div class="field"><label>' + rows[i][0] + '</label><div style="padding:10px 0;color:#e8eaed">' + esc2(rows[i][1] || '—') + '</div></div>';
    }
    h += '</div>';
    var img = k.selfie || u.kycSelfie;
    if (img) {
      h += '<div style="margin-top:12px;display:flex;gap:10px;flex-wrap:wrap">';
      var doc = k.doc || u.kycDoc;
      if (doc) h += '<a href="' + esc2(doc) + '" target="_blank" rel="noopener"><img src="' + esc2(doc) + '" style="width:130px;height:86px;object-fit:cover;border-radius:8px;border:1px solid #2a2e33"></a>';
      h += '<a href="' + esc2(img) + '" target="_blank" rel="noopener"><img src="' + esc2(img) + '" style="width:130px;height:86px;object-fit:cover;border-radius:8px;border:1px solid #2a2e33"></a></div>';
    }
    return h;
  };

  if (window.Sync && Sync.on) {
    Sync.on('user', function (u) {
      if (!u) return;
      if (window.KYC_LAST_REQ && !u.kycReq && !u.kyc) {
        window.KYC_REJECT = 1;
        window.KYC_STEP = 1;
        window.KYC_DRAFT = null;
        window.KYC_IMG = { doc: '', selfie: '' };
        if (window.currentPage === 'verify' && window.renderPage) renderPage();
      }
      window.KYC_LAST_REQ = !!u.kycReq;
    });
  }
})();
GXEOF
echo "  ✓ ui-fix.js"

TMP=$(mktemp -d)
cat > "$TMP/p.js" <<'GXEOF'
const fs = require('fs');
let bad = 0;
const ok = (m) => console.log('  ✓ ' + m);
const skip = (m) => console.log('  · ' + m + ' — уже есть');
const fail = (m) => { console.error('  ✗ ' + m); bad++; };

function apply(file, label, from, to) {
  let s = fs.readFileSync(file, 'utf8');
  if (s.includes(to)) return skip(label);
  let f = from;
  if (!s.includes(f)) f = from.replace(/\n/g, '\r\n');
  if (!s.includes(f)) return fail(label + ' — маркер не найден');
  s = s.replace(f, to);
  fs.writeFileSync(file, s);
  ok(label);
}

apply('ledger.js', 'ledger.js: снят общий стоп по свежести',
  `function matchAll() {\n  if (!prices.fresh()) return false;`,
  `function matchAll() {\n  const fresh = prices.fresh();`);

apply('ledger.js', 'ledger.js: исполнение по лучшей цене',
  `      const p = prices.price(o.pair);
      if (!p) continue;
      if (!(o.side === 'buy' ? p <= o.price : p >= o.price)) continue;
      const coin = o.pair.slice(0, -4);
      if (o.side === 'buy') credit(u, coin, o.qty, 'trade_buy', o.pair);
      else credit(u, 'USDT', round(o.price * o.qty), 'trade_sell', o.pair);`,
  `      const p = prices.price(o.pair);
      if (!p) continue;
      if (!fresh && !(db.get().prices || {})[o.pair]) continue;
      if (!(o.side === 'buy' ? p <= o.price : p >= o.price)) continue;
      const coin = o.pair.slice(0, -4);
      const fill = o.side === 'buy' ? Math.min(o.price, p) : Math.max(o.price, p);
      if (o.side === 'buy') {
        credit(u, coin, o.qty, 'trade_buy', o.pair);
        const back = round(o.amount - fill * o.qty);
        if (back > 0) credit(u, 'USDT', back, 'order_refund', o.pair);
      } else credit(u, 'USDT', round(fill * o.qty), 'trade_sell', o.pair);`);

apply('ledger.js', 'ledger.js: цена сделки = цена исполнения',
  `      u.trades.unshift({ side: o.side, pair: o.pair, amount: round(o.price * o.qty), price: o.price, qty: o.qty, type: 'LIMIT', status: 'FILLED', createdAt: o.createdAt || o.t, filledAt: o.filledAt, time: new Date(o.filledAt).toISOString() });`,
  `      u.trades.unshift({ side: o.side, pair: o.pair, amount: round(fill * o.qty), price: fill, qty: o.qty, type: 'LIMIT', status: 'FILLED', createdAt: o.createdAt || o.t, filledAt: o.filledAt, time: new Date(o.filledAt).toISOString() });`);

process.exit(bad ? 1 : 0);
GXEOF

echo "→ Правки:"
node "$TMP/p.js" || { echo "✗ Откат: tar xzf $BK -C $ROOT"; rm -rf "$TMP"; exit 1; }
rm -rf "$TMP"

echo "→ Синтаксис:"
for f in tickers.js ui-fix.js ledger.js; do node --check "$f" && echo "  ✓ $f"; done

echo
echo "Готово. Бэкап: $BK"
if [ "${1:-}" = "--restart" ]; then systemctl restart gexabit && sleep 2 && systemctl is-active gexabit; fi