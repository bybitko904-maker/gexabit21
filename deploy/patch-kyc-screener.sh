#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd)

[ -f server.js ] && [ -f public/index.html ] || { echo "✗ Запускай из корня проекта (/opt/gexabit)"; exit 1; }

TS=$(date +%F-%H%M%S)
BK="/root/gexabit-patch-$TS.tgz"
tar czf "$BK" -C "$ROOT" --exclude node_modules . 2>/dev/null || true
echo "→ Бэкап: $BK"

# ---------- новые файлы ----------
cat > tickers.js <<'GXEOF'
(function () {
  var API = 'https://api.binance.com/api/v3';
  var KEY = 'gx_sym_ok';
  var TTL = 6 * 3600000;
  var cache = null, at = 0, inflight = null;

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
    inflight = fetch(API + '/exchangeInfo')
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

  var STABLE = { USDT: 1, USDC: 1, DAI: 1, PYUSD: 1, USDE: 1, USDS: 1, USD1: 1, USDG: 1, RLUSD: 1, OUSD: 1, USDF: 1, U: 1, USYC: 1, BUIDL: 1, USDY: 1 };

  var orig = window.fetch.bind(window);
  function mk(arr) {
    return new Response(JSON.stringify(arr), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  function fake(sym) {
    var p = String(STABLE[sym.slice(0, -4)]);
    return {
      symbol: sym, lastPrice: p, priceChangePercent: '0', priceChange: '0',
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
    var list = ok ? want.filter(function (s) { return ok.has(s); }) : want;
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

    var have = new Set(out.map(function (x) { return x.symbol; }));
    for (var k = 0; k < list.length; k++) if (!have.has(list[k]) && STABLE[list[k].slice(0, -4)]) out.push(fake(list[k]));

    return mk(out);
  };

  setTimeout(function () { try { if (window.fetchTickers) window.fetchTickers(); } catch (e) {} }, 400);
})();
GXEOF
echo "  ✓ tickers.js"

cat > ui-fix.js <<'GXEOF'
(function () {
  var CSS = ''
    + '.gx-tw{width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch;border:1px solid #23272c;border-radius:12px;margin:0 0 14px}'
    + 'table.gx-tb{width:100%;min-width:600px;border-collapse:collapse;table-layout:auto;font-variant-numeric:tabular-nums}'
    + 'table.gx-tb th,table.gx-tb td{padding:10px 12px;border-bottom:1px solid #1e2126;white-space:nowrap;vertical-align:middle;text-align:right;font-size:13px}'
    + 'table.gx-tb th{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#7c828b;font-weight:600;background:#121417;position:sticky;top:0;z-index:1}'
    + 'table.gx-tb th:first-child,table.gx-tb td:first-child{text-align:left;position:sticky;left:0;background:#101214;z-index:2}'
    + 'table.gx-tb th:first-child{background:#121417;z-index:3}'
    + 'table.gx-tb tbody tr:last-child td{border-bottom:0}'
    + 'table.gx-tb tbody tr:hover td{background:#14171a}';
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

  var q = 0;
  function scan() { q = 0; var l = document.querySelectorAll('table'); for (var i = 0; i < l.length; i++) norm(l[i]); }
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

# ---------- правки существующих файлов ----------
TMP=$(mktemp -d)
cat > "$TMP/patch.js" <<'GXEOF'
const fs = require('fs');
const path = require('path');
let bad = 0;

const ok = (m) => console.log('  ✓ ' + m);
const skip = (m) => console.log('  · ' + m + ' — уже пропатчено');
const fail = (m) => { console.error('  ✗ ' + m); bad++; };
const rd = (f) => fs.readFileSync(path.join(process.cwd(), f), 'utf8');
const wr = (f, s) => fs.writeFileSync(path.join(process.cwd(), f), s);

function apply(file, label, from, to) {
  let s = rd(file);
  if (s.includes(to)) return skip(label);
  if (!s.includes(from)) return fail(label + ' — маркер не найден');
  s = s.replace(from, to);
  wr(file, s);
  ok(label);
}

// server.js — подключение скриптов
apply('server.js', 'server.js: подключение скриптов',
  "  .replace('</body>', '<script src=\"/ops.js\"></script>\\n</body>');",
  "  .replace('</body>', '<script src=\"/tickers.js\"></script>\\n<script src=\"/ui-fix.js\"></script>\\n<script src=\"/ops.js\"></script>\\n</body>');");

// server.js — роуты
apply('server.js', 'server.js: роуты статики',
  "app.get('/sync.js', (_q, s) => s.sendFile(path.join(__dirname, 'sync.js')));",
  "app.get('/sync.js', (_q, s) => s.sendFile(path.join(__dirname, 'sync.js')));\napp.get('/tickers.js', (_q, s) => s.sendFile(path.join(__dirname, 'tickers.js')));\napp.get('/ui-fix.js', (_q, s) => s.sendFile(path.join(__dirname, 'ui-fix.js')));");

// server.js — плоские поля KYC
apply('server.js', 'server.js: плоские поля KYC',
  "  u.kycReq = true;\n",
  "  u.kycReq = true;\n  u.kycFname = kd.fname; u.kycLname = kd.lname; u.kycDob = kd.dob; u.kycCountry = kd.country;\n  u.kycDoc = kd.doc || ''; u.kycSelfie = kd.selfie || '';\n");

// core.js — поля в view
apply('core.js', 'core.js: поля KYC в view',
  "    refCode: u.refCode, refCount: u.refCount, createdAt: u.createdAt, refBy: u.refBy || '',\n  };",
  "    refCode: u.refCode, refCount: u.refCount, createdAt: u.createdAt, refBy: u.refBy || '',\n    kycFname: u.kycFname || '', kycLname: u.kycLname || '', kycDob: u.kycDob || '', kycCountry: u.kycCountry || '',\n  };");

// core.js — отказ чистит данные
apply('core.js', 'core.js: отказ чистит KYC',
  "    u.frozen = true; u.kyc = false; u.kycReq = false; u.aml = null;\n    pushHist(u, 'Verification rejected');",
  "    u.frozen = true; u.kyc = false; u.kycReq = false; u.aml = null;\n    u.kycData = null; u.kycDoc = ''; u.kycSelfie = '';\n    pushHist(u, 'Verification rejected');");

// ops.js — пошаговый KYC
(function patchOps() {
  const f = 'ops.js';
  let s = rd(f);
  if (s.includes('window.kycNext = function ()')) return skip('ops.js: пошаговый KYC');
  const start = s.indexOf('  window.kycSubmit = async function () {');
  if (start < 0) return fail('ops.js: kycSubmit — маркер не найден');
  const close = s.indexOf('\n  };\n', start);
  if (close < 0) return fail('ops.js: kycSubmit — не найден конец функции');
  const NEW = [
    "  window.kycNext = function () {",
    "    const g = (id) => (document.getElementById(id) || {}).value || '';",
    "    const fname = g('kycFirst').trim(), lname = g('kycLast').trim();",
    "    const dob = g('kycDob'), country = g('kycCountry');",
    "    if (!fname || !lname) return toast('Enter your first and last name.');",
    "    if (!dob) return toast('Enter your date of birth.');",
    "    const d = new Date(dob);",
    "    if (isNaN(d.getTime()) || d > new Date()) return toast('Enter a valid date of birth.');",
    "    if ((Date.now() - d.getTime()) / (365.25 * 24 * 3600 * 1000) < 18) return toast('You must be 18 or older.');",
    "    if (!country) return toast('Choose your country.');",
    "    window.KYC_DRAFT = { fname, lname, dob, country };",
    "    window.KYC_STEP = 2;",
    "    window.KYC_REJECT = 0;",
    "    renderPage();",
    "  };",
    "",
    "  window.kycBack = function () {",
    "    window.KYC_STEP = 1;",
    "    renderPage();",
    "  };",
    "",
    "  window.kycSubmit = async function () {",
    "    const g = (id) => (document.getElementById(id) || {}).value || '';",
    "    const d0 = window.KYC_DRAFT || {};",
    "    const fname = (d0.fname || g('kycFirst')).trim(), lname = (d0.lname || g('kycLast')).trim();",
    "    const dob = d0.dob || g('kycDob'), country = d0.country || g('kycCountry');",
    "    if (!KYC_IMG.selfie) return toast('Upload a selfie with the document and the date sheet.');",
    "    try {",
    "      await call('kyc', { fname, lname, dob, country, doc: KYC_IMG.doc || '', selfie: KYC_IMG.selfie });",
    "      window.KYC_STEP = 3;",
    "      window.KYC_DRAFT = null;",
    "      window.KYC_REJECT = 0;",
    "      toast('Sent for review — usually a few minutes.');",
    "      renderPage();",
    "    } catch (e) { err(e); }",
    "  };",
  ].join('\n');
  s = s.slice(0, start) + NEW + s.slice(close + 5);
  wr(f, s);
  ok('ops.js: пошаговый KYC');
})();

// index.html — ветка верификации
(function patchIndex() {
  const f = 'public/index.html';
  let s = rd(f);
  if (s.includes('onclick="kycNext()"')) return skip('index.html: ветка верификации');
  const start = s.indexOf("else if(currentPage==='verify'){");
  if (start < 0) return fail('index.html: начало ветки не найдено');
  const tail = "Photos are compressed and stored on the server. Review usually takes a few minutes.</p></div></div>';";
  const ti = s.indexOf(tail, start);
  if (ti < 0) return fail('index.html: конец ветки не найден');
  const close = s.indexOf('\n }', ti);
  if (close < 0) return fail('index.html: закрывающая скобка не найдена');

  const NEW = String.raw`else if(currentPage==='verify'){
  title.textContent='Verification';badge.textContent='GEXABIT VERIFY · v2';
  if(!u){root.innerHTML='<div class="panel"><h3>Log in to verify</h3><button class="actionbtn buy" onclick="openModal(\'login\')">Log In</button></div>';return}
  if(u.kyc&&!KYC_EDIT){
   html='<div class="pagegrid"><div class="panel" style="grid-column:1/-1"><div class="panel-title">Identity verification</div><div class="notice ok"><strong>✓ Identity verified</strong>Limits are raised and withdrawals are unlocked.</div>'+kycSummary(u)+'</div><div class="panel" style="grid-column:1/-1"><div class="panel-title">Email</div>'+(u.verified?'<div class="notice ok"><strong>✓ Email confirmed</strong>'+esc(u.email)+'</div>':'<div class="notice"><strong>📧 Email not confirmed</strong>Withdrawals stay locked until you confirm your email.</div><button class="actionbtn buy" onclick="startVerify()">Send code</button>')+'</div></div>';
   root.innerHTML=html;return;
  }
  var kd=u.kycData||{};
  if(u.kycReq)window.KYC_STEP=3;
  var step=window.KYC_STEP||1;
  if(step===3&&!u.kycReq){window.KYC_STEP=1;step=1}
  var dd=new Date();
  var dateStr=('0'+dd.getDate()).slice(-2)+'.'+('0'+(dd.getMonth()+1)).slice(-2)+'.'+dd.getFullYear();
  var bars='<div class="kyc-steps">'
   +'<span class="kyc-step'+(step>=1?' on':'')+'">1. Data</span>'
   +'<span class="kyc-step'+(step>=2?' on':'')+'">2. Photo</span>'
   +'<span class="kyc-step'+(step>=3?' on':'')+'">3. Review</span></div>';

  if(step===3){
   html='<div class="pagegrid"><div class="panel" style="grid-column:1/-1"><div class="panel-title">Review</div>'+bars
    +'<div class="notice"><strong>⏳ Under review</strong>Documents received. Usually a few minutes — you can close this page, we will notify you.</div>'
    +kycSummary(u)+'</div></div>';
   root.innerHTML=html;return;
  }

  if(step===1){
   var d0=window.KYC_DRAFT||{};
   html='<div class="pagegrid"><div class="panel" style="grid-column:1/-1"><div class="panel-title">Personal data</div>'+bars
    +(window.KYC_REJECT?'<div class="notice" style="border-color:#7a2a2e;background:#2a1416"><strong>✗ Data was not accepted</strong>The operator rejected the previous submission. Check the data and photos, then submit again.</div>':'')
    +'<div class="kyc-grid"><div class="field"><label>First name</label><input id="kycFirst" value="'+esc(d0.fname||kd.fname||'')+'" placeholder="Ivan"></div><div class="field"><label>Last name</label><input id="kycLast" value="'+esc(d0.lname||kd.lname||'')+'" placeholder="Petrov"></div></div>'
    +'<div class="two"><div class="field"><label>Date of birth</label><input id="kycDob" type="date" value="'+esc(d0.dob||kd.dob||'')+'"></div><div class="field"><label>Country</label><select id="kycCountry">'+countryOptions(d0.country||kd.country)+'</select></div></div>'
    +'<p class="muted" style="font-size:12px;margin:0">Fill in exactly as in the document — a mismatch is the most common reason for rejection.</p>'
    +'<button class="actionbtn buy" onclick="kycNext()">Continue</button></div></div>';
   root.innerHTML=html;return;
  }

  html='<div class="pagegrid"><div class="panel"><div class="panel-title">Photo with document</div>'+bars
   +'<div class="notice"><strong>📝 Write today’s date on a blank sheet</strong>By hand, on the paper: <span class="kyc-datechip">'+dateStr+'</span><br>Then take a selfie so that your <b>face, the open document and the sheet with the date</b> are in one frame. Everything must be readable — no glare, no filters.</div>'
   +'<div class="field"><label>1. Document — front side</label><div class="kyc-drop'+(KYC_IMG.doc?' has':'')+'" id="dropDoc" onclick="document.getElementById(\'fileDoc\').click()">'+dropInner(KYC_IMG.doc,'Passport or ID card · JPG / PNG')+'</div><input type="file" accept="image/*" id="fileDoc" hidden onchange="kycPick(this,\'doc\')"></div>'
   +'<div class="field"><label>2. Selfie with document and date sheet</label><div class="kyc-drop'+(KYC_IMG.selfie?' has':'')+'" id="dropSelfie" onclick="document.getElementById(\'fileSelfie\').click()">'+dropInner(KYC_IMG.selfie,'Face + document + paper with the date')+'</div><input type="file" accept="image/*" id="fileSelfie" hidden onchange="kycPick(this,\'selfie\')"></div>'
   +'<div class="two"><button class="secondary" onclick="kycBack()">Back</button><button class="actionbtn buy" onclick="kycSubmit()">Submit for verification</button></div>'
   +'<p class="muted" style="font-size:11px">Photos are compressed and stored on the server. Review usually takes a few minutes.</p></div></div>';
  root.innerHTML=html;
 }`;

  s = s.slice(0, start) + NEW + s.slice(close + 3);
  wr(f, s);
  ok('index.html: ветка верификации');
})();

process.exit(bad ? 1 : 0);
GXEOF

echo "→ Правки:"
node "$TMP/patch.js" || { echo "✗ Не все правки применились — восстанови из $BK"; rm -rf "$TMP"; exit 1; }
rm -rf "$TMP"

# ---------- проверка синтаксиса ----------
echo "→ Проверка синтаксиса:"
for f in server.js core.js ops.js tickers.js ui-fix.js; do
  node --check "$f" && echo "  ✓ $f"
done

node -e "
const fs=require('fs');
const s=fs.readFileSync('public/index.html','utf8');
if(!s.includes('onclick=\"kycNext()\"')) { console.error('  ✗ index.html: правка не на месте'); process.exit(1); }
if(!/else if\(currentPage==='verify'\)\{/.test(s)) { console.error('  ✗ index.html: ветка потеряна'); process.exit(1); }
console.log('  ✓ index.html');
"

echo
echo "Готово. Бэкап: $BK"
echo "Откат: tar xzf $BK -C $ROOT && systemctl restart gexabit"
echo "Дальше: systemctl restart gexabit"
if [ "${1:-}" = "--restart" ]; then
  systemctl restart gexabit && sleep 2 && systemctl is-active gexabit
fi