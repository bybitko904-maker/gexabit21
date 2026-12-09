'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = process.cwd();
const FILES = ['core.js', 'ledger.js', 'server.js', 'prices.js', 'sync.js', 'ops.js', 'public/index.html'];

function must(f) {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) {
    console.error('НЕТ ФАЙЛА: ' + f);
    console.error('Запусти из корня проекта: cd /opt/gexabit && node fix.js');
    process.exit(1);
  }
  return p;
}
FILES.forEach(must);

const results = [];

function patch(file, edits) {
  const p = path.join(ROOT, file);
  const raw = fs.readFileSync(p, 'utf8');
  const crlf = raw.indexOf('\r\n') >= 0;
  let s = raw.split('\r\n').join('\n');
  const log = [];
  let changed = 0;

  for (const e of edits) {
    const find = Array.isArray(e.find) ? e.find.join('\n') : e.find;
    const repl = Array.isArray(e.repl) ? e.repl.join('\n') : e.repl;
    if (!s.includes(find)) { log.push('  ~ не найдено: ' + e.name); continue; }
    s = s.split(find).join(repl);
    log.push('  + ' + e.name);
    changed++;
  }

  console.log(file + (changed ? '' : ' — без изменений'));
  log.forEach((l) => console.log(l));
  if (!changed) { results.push([file, false]); return; }

  const bak = p + '.bak';
  if (!fs.existsSync(bak)) fs.writeFileSync(bak, raw);
  fs.writeFileSync(p, crlf ? s.split('\n').join('\r\n') : s);

  if (!file.endsWith('.html')) {
    try {
      execFileSync(process.execPath, ['--check', p], { stdio: 'pipe' });
    } catch (err) {
      fs.writeFileSync(p, raw);
      console.log('  ! СИНТАКСИС СЛОМАН — откат ' + file);
      console.log(String(err.stderr || err.message));
      results.push([file, false]);
      return;
    }
  }
  results.push([file, true]);
}

/* ================= core.js ================= */
patch('core.js', [
  {
    name: 'pushHist: монотонная метка',
    find: [
      'function pushHist(u, msg) {',
      '  u.hist = u.hist || [];',
      "  u.hist.unshift({ t: now(), msg: str(msg, 400), src: 'srv' });",
    ],
    repl: [
      'function pushHist(u, msg) {',
      '  u.hist = u.hist || [];',
      '  const prev = (u.hist[0] && Number(u.hist[0].t)) || 0;',
      '  const t = Math.max(now(), prev + 1);',
      "  u.hist.unshift({ t, msg: str(msg, 400), src: 'srv' });",
    ],
  },
  {
    name: 'mergeHist: ключ t+msg вместо t',
    find: [
      '  const map = new Map();',
      '  for (const n of client || []) map.set(n.t, n);',
      '  for (const n of server || []) map.set(n.t, n);',
    ],
    repl: [
      '  const map = new Map();',
      "  const key = (n) => String(n.t) + '|' + String(n.msg || '');",
      '  for (const n of client || []) if (n) map.set(key(n), n);',
      '  for (const n of server || []) if (n) map.set(key(n), n);',
    ],
  },
]);

/* ================= ledger.js ================= */
patch('ledger.js', [
  {
    name: 'market trade: id',
    find: "    u.trades.unshift({ side, pair, amount, price: p, qty, type: 'MARKET', status: 'FILLED', createdAt: o.createdAt, filledAt: Date.now(), time: o.time });",
    repl: "    u.trades.unshift({ id: 't' + crypto.randomBytes(6).toString('hex'), side, pair, amount, price: p, qty, type: 'MARKET', status: 'FILLED', createdAt: o.createdAt, filledAt: Date.now(), time: o.time });",
  },
  {
    name: 'matchAll: список филлов',
    find: ['  const d = db.get();', '  let touched = false;'],
    repl: ['  const d = db.get();', '  const fills = [];'],
  },
  {
    name: 'matchAll: сделка с id + сбор филла',
    find: [
      '      o.filledAt = Date.now();',
      "      u.trades.unshift({ side: o.side, pair: o.pair, amount: round(fill * o.qty), price: fill, qty: o.qty, type: 'LIMIT', status: 'FILLED', createdAt: o.createdAt || o.t, filledAt: o.filledAt, time: new Date(o.filledAt).toISOString() });",
      '      if (u.trades.length > 200) u.trades.length = 200;',
      '      u.orders.splice(i, 1);',
      '      touched = true;',
    ],
    repl: [
      '      o.filledAt = Date.now();',
      "      const trade = { id: 't' + crypto.randomBytes(6).toString('hex'), side: o.side, pair: o.pair, amount: round(fill * o.qty), price: fill, qty: o.qty, type: 'LIMIT', status: 'FILLED', createdAt: o.createdAt || o.t, filledAt: o.filledAt, time: new Date(o.filledAt).toISOString() };",
      '      u.trades.unshift(trade);',
      '      if (u.trades.length > 200) u.trades.length = 200;',
      '      u.orders.splice(i, 1);',
      '      fills.push({ email: em, user: u, order: o, trade });',
    ],
  },
  {
    name: 'matchAll: возврат массива',
    find: ['  if (touched) db.save();', '  return touched;'],
    repl: ['  if (fills.length) db.save();', '  return fills;'],
  },
]);

/* ================= server.js ================= */
patch('server.js', [
  {
    name: 'order/cancel: история и уведомления',
    find: [
      "app.post('/api/op/order', auth, op((u, b) => ledger.placeOrder(u, b)));",
      "app.post('/api/op/cancel', auth, op((u, b) => ledger.cancel(u, String(b.id || ''))));",
    ],
    repl: [
      "app.post('/api/op/order', auth, op((u, b) => {",
      '  const o = ledger.placeOrder(u, b);',
      '  const coin = o.pair.slice(0, -4);',
      "  core.pushHist(u, `${o.type === 'limit' ? 'Limit' : 'Market'} ${o.side} ${o.qty} ${coin} @ ${o.price}`);",
      "  if (o.type === 'limit') core.notify(u, 'Limit order placed', `${o.side.toUpperCase()} ${o.qty} ${coin} @ ${o.price}`, 'info');",
      '  return o;',
      '}));',
      "app.post('/api/op/cancel', auth, op((u, b) => {",
      "  const id = String(b.id || '');",
      '  const o = (u.orders || []).find((x) => x.id === id) || null;',
      '  const r = ledger.cancel(u, id);',
      '  if (o) core.pushHist(u, `Limit order cancelled: ${o.qty} ${o.pair.slice(0, -4)} @ ${o.price}`);',
      '  return r;',
      '}));',
    ],
  },
  {
    name: 'интервал matchAll: рассылка филлов',
    find: "setInterval(() => { try { ledger.matchAll(); } catch (e) { console.error('[match]', e.message); } }, 2000).unref();",
    repl: [
      'setInterval(() => {',
      '  let fills = [];',
      "  try { fills = ledger.matchAll() || []; } catch (e) { console.error('[match]', e.message); }",
      '  for (const f of fills) {',
      '    const coin = f.order.pair.slice(0, -4);',
      '    core.pushHist(f.user, `Limit order filled: ${f.order.side} ${f.order.qty} ${coin} @ ${f.trade.price}`);',
      "    core.notify(f.user, 'Order filled', `${f.order.side.toUpperCase()} ${f.order.qty} ${coin} @ ${f.trade.price}`, 'money');",
      '    emitUser(f.user);',
      '  }',
      '}, 2000).unref();',
    ],
  },
]);

/* ================= prices.js ================= */
patch('prices.js', [
  {
    name: 'orderSyms()',
    find: 'function fresh() { return at > 0 && Date.now() - at < TTL; }',
    repl: [
      'function fresh() { return at > 0 && Date.now() - at < TTL; }',
      '',
      'function orderSyms() {',
      '  const out = new Set();',
      '  const d = db.get();',
      '  for (const em in d.users) for (const o of d.users[em].orders || []) if (o && o.pair) out.add(o.pair);',
      '  return [...out];',
      '}',
    ],
  },
  {
    name: 'tick(): цены по парам с ордерами',
    find: [
      'async function tick() {',
      "  const syms = COINS.map((c) => c + 'USDT');",
      '  try {',
      "    const r = await fetch(BASE + '?symbols=' + encodeURIComponent(JSON.stringify(syms)), { signal: AbortSignal.timeout(6000) });",
      '    if (!r.ok) return;',
      '    const arr = await r.json();',
      '    if (!Array.isArray(arr)) return;',
      '    for (const x of arr) {',
      '      const p = Number(x.price);',
      '      if (p > 0) cache.set(x.symbol, p);',
      '    }',
      '    at = Date.now();',
      '  } catch (e) {}',
      '}',
    ],
    repl: [
      'async function tick() {',
      "  const base = COINS.map((c) => c + 'USDT');",
      '  const extra = orderSyms().filter((s) => base.indexOf(s) < 0);',
      '  const all = base.concat(extra);',
      '  let ok = false;',
      '  for (let i = 0; i < all.length; i += 90) {',
      '    try {',
      "      const r = await fetch(BASE + '?symbols=' + encodeURIComponent(JSON.stringify(all.slice(i, i + 90))), { signal: AbortSignal.timeout(6000) });",
      '      if (!r.ok) continue;',
      '      const arr = await r.json();',
      '      if (!Array.isArray(arr)) continue;',
      '      for (const x of arr) { const p = Number(x.price); if (p > 0) cache.set(x.symbol, p); }',
      '      ok = true;',
      '    } catch (e) {}',
      '  }',
      '  if (ok) at = Date.now();',
      '  for (const k of [...cache.keys()]) if (all.indexOf(k) < 0) cache.delete(k);',
      '}',
    ],
  },
]);

/* ================= sync.js ================= */
patch('sync.js', [
  {
    name: 'экспорт mergeUser',
    find: '    chat(em) { return STATE.chats[norm(em)] || null; },',
    repl: ['    mergeUser,', '    chat(em) { return STATE.chats[norm(em)] || null; },'],
  },
]);

/* ================= ops.js ================= */
patch('ops.js', [
  {
    name: 'call(): мерж через mergeUser',
    find: '      window.Sync.state.users[u.email] = Object.assign({}, window.Sync.state.users[u.email] || {}, u);',
    repl: [
      '      if (window.Sync.mergeUser) window.Sync.mergeUser(u);',
      '      else window.Sync.state.users[u.email] = Object.assign({}, window.Sync.state.users[u.email] || {}, u);',
    ],
  },
]);

/* ================= public/index.html ================= */
patch('public/index.html', [
  {
    name: 'record(): монотонная метка + time',
    find: "function record(u,msg){u.hist=u.hist||[];u.hist.unshift({t:Date.now(),msg:msg});if(u.hist.length>200)u.hist.length=200}",
    repl: "function record(u,msg){u.hist=u.hist||[];var t=Math.max(Date.now(),((u.hist[0]&&u.hist[0].t)||0)+1);u.hist.unshift({t:t,msg:msg,time:new Date(t).toISOString()});if(u.hist.length>200)u.hist.length=200}",
  },
  {
    name: 'checkOrders(): без локального филла',
    find: [
      'function checkOrders(){',
      ' var u=getUser();',
      ' if(!u||!u.orders||!u.orders.length)return;',
      ' u.bal=u.bal||{};',
      ' var changed=false;',
      ' for(var i=u.orders.length-1;i>=0;i--){',
      '  var o=u.orders[i],p=Number((tickers[o.pair]||{}).lastPrice)||0;',
      '  if(!p)continue;',
      "  var hit=(o.side==='buy'&&p<=o.price)||(o.side==='sell'&&p>=o.price);",
      '  if(!hit)continue;',
      '  var coin=o.pair.slice(0,-4);',
      "  if(o.side==='buy')u.bal[coin]=(u.bal[coin]||0)+o.qty;",
      '  else u.bal.USDT=(u.bal.USDT||0)+o.price*o.qty;',
      '  u.trades=u.trades||[];',
      "  u.trades.unshift({side:o.side,pair:o.pair,amount:o.price*o.qty,price:o.price,qty:o.qty,type:'LIMIT',status:'FILLED',time:new Date().toLocaleString()});",
      '  if(u.trades.length>100)u.trades.length=100;',
      "  record(u,'Limit order filled: '+fmtCoin(o.qty)+' @ '+fmtP(o.price));",
      "  notify(u,'Order filled',o.side.toUpperCase()+' '+fmtCoin(o.qty)+' '+o.pair+' @ '+fmtP(o.price),'money');",
      '  u.orders.splice(i,1);',
      '  changed=true;',
      ' }',
      ' if(!changed)return;',
      ' setUserRaw(u);refreshNav();updateTradePanel();renderOrders();',
      '}',
    ],
    repl: [
      "var ORD_SIG='';",
      'function checkOrders(){',
      ' var u=getUser();',
      ' if(!u)return;',
      ' var o=u.orders||[],t=u.trades||[];',
      " var sig=o.length+'|'+t.length+'|'+(t[0]?tsOf(t[0]):0)+'|'+(o[0]?o[0].id:'');",
      ' if(sig===ORD_SIG)return;',
      ' ORD_SIG=sig;',
      ' renderOrders();',
      '}',
    ],
  },
  {
    name: 'renderPage(): сброс ORD_SIG',
    find: " var root=document.getElementById('pageContent'),title=document.getElementById('pageTitle'),badge=document.getElementById('workbadge'),u=getUser(),html='';",
    repl: " var root=document.getElementById('pageContent'),title=document.getElementById('pageTitle'),badge=document.getElementById('workbadge'),u=getUser(),html='';ORD_SIG='';",
  },
  {
    name: 'tsOf(): разбор локальных дат',
    find: "  if(x.time){var d=new Date(x.time);if(!isNaN(d.getTime()))return d.getTime()}",
    repl: [
      "  var s=String(x.time||'');",
      '  if(!s)return 0;',
      '  var d=new Date(s);',
      '  if(!isNaN(d.getTime()))return d.getTime();',
      "  var m=s.match(/^(\\d{1,2})\\.(\\d{1,2})\\.(\\d{2,4})[,\\s]+(\\d{1,2}):(\\d{2})(?::(\\d{2}))?/);",
      '  if(m){var y=Number(m[3]);if(y<100)y+=2000;var dd=new Date(y,Number(m[2])-1,Number(m[1]),Number(m[4]),Number(m[5]),Number(m[6]||0));if(!isNaN(dd.getTime()))return dd.getTime()}',
    ],
  },
  {
    name: 'tradeHistoryHtml(): дедуп по id',
    find: ' var u=getUser(),t=((u&&u.trades)||[]).slice().sort(function(a,b){return tsOf(b)-tsOf(a)});',
    repl: [
      ' var u=getUser(),seen={};',
      ' var t=((u&&u.trades)||[]).filter(function(x){',
      '  if(!x)return false;',
      "  var k=x.id||[tsOf(x),x.pair,x.side,x.type,x.price,x.qty].join('|');",
      '  if(seen[k])return false;',
      '  seen[k]=1;return true;',
      ' }).sort(function(a,b){return tsOf(b)-tsOf(a)});',
    ],
  },
  {
    name: 'таблицы: защита от пустого pair',
    find: "esc(x.pair.replace('USDT','/USDT'))",
    repl: "esc(String(x.pair||'').replace('USDT','/USDT'))",
  },
  {
    name: 'activityHtml(): безопасное время',
    find: "'+new Date(x.t).toLocaleString()+'</span></div>'",
    repl: "'+(tsOf(x)?new Date(tsOf(x)).toLocaleString():'—')+'</span></div>'",
  },
  {
    name: 'ordCoinBadge: удаление мёртвого дубля',
    find: [
      'function ordCoinBadge(pair){',
      " var base=String(pair||'').replace(/USDT$/i,'');",
      " var src=(window.GX_ICON&&window.GX_ICON[base])||('https://bin.'+'https://bnbstatic.com');",
      ' return\'<span class="gx-ic gx-colored" data-gx-sym="\'+esc(base)+\'" style="width:20px;height:20px;min-width:20px;margin-right:7px;vertical-align:middle"><img class="gx-real-img" src="\'+esc(src)+\'" alt="" onerror="this.style.display=\\\'none\\\'"></span>\';',
      '}',
    ],
    repl: '',
  },
]);

/* ================= итог ================= */
const ok = results.filter((r) => r[1]).map((r) => r[0]);
console.log('\n=== ИТОГ ===');
if (!ok.length) {
  console.log('Ничего не изменилось — вероятно, уже пропатчено.');
} else {
  console.log('Пропатчено: ' + ok.join(', '));
  console.log('Бэкапы лежат рядом с файлами (*.bak).');
  try {
    execFileSync('systemctl', ['restart', 'gexabit'], { stdio: 'inherit' });
    console.log('Сервис gexabit перезапущен.');
  } catch (e) {
    console.log('Авторестарт не сработал — выполни: systemctl restart gexabit');
  }
}
console.log('\nДальше: Ctrl+F5 в браузере. Проверь лимитку на BTC и на любом альте.');