(function () {
  var API = '/api/bx';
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
    try { u = new URL(url, location.origin); } catch (e) { return orig(input, init); }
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
