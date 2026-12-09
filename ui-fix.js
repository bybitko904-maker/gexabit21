(function () {
  var CSS = ''
    + '.gx-tw{width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch}'
    + 'table.gx-tb{width:100%;min-width:520px;border-collapse:collapse;table-layout:auto}'
    + 'table.gx-tb th,table.gx-tb td{padding:9px 10px;border-bottom:1px solid #1e2126;white-space:nowrap;vertical-align:middle;font-size:13px;text-align:right;font-variant-numeric:tabular-nums}'
    + 'table.gx-tb th{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#7c828b;font-weight:600}'
    + 'table.gx-tb th:first-child,table.gx-tb td:first-child{text-align:left;font-variant-numeric:normal}'
    + 'table.gx-tb tbody tr:last-child td{border-bottom:0}'
    + 'table.gx-tb tbody tr:hover td{background:rgba(255,255,255,.02)}'
    + 'table.screener-table td:first-child{width:44px;color:#7c828b}'
    + '.gx-ic{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;margin-right:6px;border-radius:50%;background:#22262b;color:#9aa1a9;font-size:9px;font-weight:700;line-height:1;vertical-align:-4px;overflow:hidden;text-transform:uppercase;flex:0 0 auto}'
    + '.gx-ic img{width:18px;height:18px;object-fit:cover;display:block}'
    + 'td.gx-has-ic,th.gx-has-ic{display:table-cell}'
    + 'a.gx-has-ic,span.gx-has-ic,div.gx-has-ic{display:inline-flex;align-items:center}'
    + '#openOrders,#tradeHistory{min-height:104px}'
    + '#openOrders .assets-table,#tradeHistory .assets-table{min-height:64px}'
    ;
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

  var HOST = '/api/icon/';
  var SKIP = { USDT: 1, USDC: 1, PRICE: 1, CHANGE: 1, VOLUME: 1, PAIR: 1, ACTION: 1, BUY: 1, SELL: 1, TIME: 1, STATUS: 1, AMOUNT: 1, TOTAL: 1, ORDER: 1, ORDERS: 1, MARKET: 1, LIMIT: 1, SWAP: 1, DATA: 1, MORE: 1, ALL: 1, SIDE: 1, TYPE: 1, QTY: 1 };

  var SEL = 'table.gx-tb td:first-child, .assets-table td:first-child, [data-sym], [data-symbol]';
  var HAS_ICON = '.gx-ic, .coinicon, .coinname, .screener-coin, img, svg';

  var LOADED = {};

  function badge(sym) {
    var d = document.createElement('span');
    d.className = 'gx-ic';
    var src = LOADED[sym];
    if (src) {
      var im0 = new Image();
      im0.src = src;
      im0.alt = '';
      d.appendChild(im0);
      return d;
    }
    d.textContent = sym.slice(0, 2);
    var cg = window.GX_ICON && window.GX_ICON[sym];
    var alt = HOST + sym + '.png';
    var img = new Image();
    img.alt = '';
    img.loading = 'lazy';
    img.onload = function () { LOADED[sym] = img.src; d.textContent = ''; d.appendChild(img); };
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
      if (el.querySelector(HAS_ICON)) continue;
      if (el.children.length > 2) continue;
      var txt = String(el.textContent || '').trim().toUpperCase();
      if (!txt || txt.length > 16) continue;
      if (/^\d+$/.test(txt)) continue;
      var base = txt.replace(/[\s/|]*(USDT|USDC|BUSD)$/, '').replace(/[^A-Z0-9]/g, '');
      if (base.length < 2 || base.length > 10 || SKIP[base]) continue;
      el.insertBefore(badge(base), el.firstChild);
      el.classList.add('gx-has-ic');
    }
  }

  var q = 0;
  function scan() {
    q = 0;
    if (document.hidden) return;
    var l = document.querySelectorAll('table');
    for (var i = 0; i < l.length; i++) norm(l[i]);
    paint();
  }
  function queue() { if (!q) q = setTimeout(scan, 60); }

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
