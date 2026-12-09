'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = process.cwd();
const FILE = 'public/index.html';
const p = path.join(ROOT, FILE);
if (!fs.existsSync(p)) {
  console.error('нет public/index.html — запусти из /opt/gexabit');
  process.exit(1);
}

const raw = fs.readFileSync(p, 'utf8');
let s = raw;

const edits = [
  {
    name: 'openOrders: пустое состояние с меткой',
    find: `if(!o.length)return'<p class="muted" style="min-height:42px;display:flex;align-items:center;margin:0">No open orders.</p>';`,
    repl: `if(!o.length)return'<p data-empty class="muted" style="min-height:42px;display:flex;align-items:center;margin:0">No open orders.</p>';`,
  },
  {
    name: 'openOrders: таблица-список',
    find: `return'<div class="market-scroll"><table class="assets-table gx-fixed-tbl" style="table-layout:fixed;width:100%">'+cg+'<thead><tr><th>Pair</th><th>Side</th><th>Type</th><th>Price</th><th>Qty</th><th>Total</th><th>Time</th><th></th></tr></thead><tbody>'+o.map(function(x){`,
    repl: `return'<div class="market-scroll"><table data-list class="assets-table gx-fixed-tbl" style="table-layout:fixed;width:100%">'+cg+'<thead><tr><th>Pair</th><th>Side</th><th>Type</th><th>Price</th><th>Qty</th><th>Total</th><th>Time</th><th></th></tr></thead><tbody>'+o.map(function(x){`,
  },
  {
    name: 'openOrders: ключ строки',
    find: `  return'<tr><td style="white-space:nowrap">'+ordCoinBadge(x.pair)+esc(String(x.pair||'').replace('USDT','/USDT'))+'</td><td class="'+(x.side==='buy'?'green':'red')+'">'+esc(x.side.toUpperCase())+'</td>`,
    repl: `  return'<tr data-k="'+esc(x.id)+'"><td style="white-space:nowrap">'+ordCoinBadge(x.pair)+esc(String(x.pair||'').replace('USDT','/USDT'))+'</td><td class="'+(x.side==='buy'?'green':'red')+'">'+esc(x.side.toUpperCase())+'</td>`,
  },
  {
    name: 'tradeHistory: пустое состояние с меткой',
    find: `if(!t.length)return'<p class="muted" style="min-height:42px;display:flex;align-items:center;margin:0">No orders yet.</p>';`,
    repl: `if(!t.length)return'<p data-empty class="muted" style="min-height:42px;display:flex;align-items:center;margin:0">No orders yet.</p>';`,
  },
  {
    name: 'tradeHistory: таблица-список',
    find: `return'<div class="market-scroll"><table class="assets-table gx-fixed-tbl" style="table-layout:fixed;width:100%">'+cg+'<thead><tr><th>Pair</th><th>Side</th><th>Type</th><th>Price</th><th>Qty</th><th>Total</th><th>Status</th><th>Time</th></tr></thead><tbody>'+t.map(function(x){`,
    repl: `return'<div class="market-scroll"><table data-list class="assets-table gx-fixed-tbl" style="table-layout:fixed;width:100%">'+cg+'<thead><tr><th>Pair</th><th>Side</th><th>Type</th><th>Price</th><th>Qty</th><th>Total</th><th>Status</th><th>Time</th></tr></thead><tbody>'+t.map(function(x){`,
  },
  {
    name: 'tradeHistory: ключ строки',
    find: `  return'<tr><td style="white-space:nowrap">'+ordCoinBadge(x.pair)+esc(String(x.pair||'').replace('USDT','/USDT'))+'</td><td class="'+(x.side==='buy'?'green':'red')+'">'+esc(String(x.side).toUpperCase())+'</td>`,
    repl: `  return'<tr data-k="'+esc(x.id||[tsOf(x),x.pair,x.side,x.type,x.price,x.qty].join('|'))+'"><td style="white-space:nowrap">'+ordCoinBadge(x.pair)+esc(String(x.pair||'').replace('USDT','/USDT'))+'</td><td class="'+(x.side==='buy'?'green':'red')+'">'+esc(String(x.side).toUpperCase())+'</td>`,
  },
  {
    name: 'paintBox: keyed-дифф вместо innerHTML',
    find: [
      'function paintBox(id,html){',
      ' var el=document.getElementById(id);if(!el)return;',
      ' if(el.dataset.h===html)return;',
      ' var sy=window.scrollY;',
      " var sc=el.querySelector('.market-scroll'),sl=sc?sc.scrollLeft:0;",
      ' el.innerHTML=html;el.dataset.h=html;',
      " sc=el.querySelector('.market-scroll');if(sc&&sl)sc.scrollLeft=sl;",
      ' if(window.scrollY!==sy)window.scrollTo(0,sy);',
      '}',
    ].join('\n'),
    repl: [
      'function paintBox(id,html){',
      ' var el=document.getElementById(id);if(!el)return;',
      ' if(el.dataset.h===html)return;',
      ' el.dataset.h=html;',
      ' var sy=window.scrollY;',
      ' var tpl=document.createElement("div");tpl.innerHTML=html;',
      ' var oldT=el.querySelector("table[data-list]"),newT=tpl.querySelector("table[data-list]");',
      ' var oldE=el.querySelector("p[data-empty]"),newE=tpl.querySelector("p[data-empty]");',
      ' if(!newT){',
      '  if(!oldT&&oldE&&newE){if(window.scrollY!==sy)window.scrollTo(0,sy);return}',
      '  el.innerHTML=html;if(window.scrollY!==sy)window.scrollTo(0,sy);return;',
      ' }',
      ' if(!oldT){el.innerHTML=html;if(window.scrollY!==sy)window.scrollTo(0,sy);return}',
      ' var sc=el.querySelector(".market-scroll"),sl=sc?sc.scrollLeft:0;',
      ' var ob=oldT.tBodies[0],nb=newT.tBodies[0],byKey={},i,r;',
      ' for(i=0;i<ob.rows.length;i++){r=ob.rows[i];if(r.dataset.k)byKey[r.dataset.k]=r}',
      ' var seen={};',
      ' for(i=0;i<nb.rows.length;i++){',
      '  var nr=nb.rows[i],k=nr.dataset.k,cur=byKey[k];',
      '  if(!cur){cur=document.createElement("tr");cur.dataset.k=k;ob.appendChild(cur)}',
      '  if(cur.dataset.h!==nr.innerHTML){cur.innerHTML=nr.innerHTML;cur.dataset.h=nr.innerHTML}',
      '  seen[k]=1;',
      '  if(ob.rows[i]!==cur)ob.insertBefore(cur,ob.rows[i]||null);',
      ' }',
      ' for(var k2 in byKey)if(!seen[k2]&&byKey[k2].parentNode)byKey[k2].parentNode.removeChild(byKey[k2]);',
      ' sc=el.querySelector(".market-scroll");if(sc&&sl)sc.scrollLeft=sl;',
      ' if(window.scrollY!==sy)window.scrollTo(0,sy);',
      '}',
    ].join('\n'),
  },
];

let changed = 0;
for (const e of edits) {
  if (!s.includes(e.find)) { console.log('  ~ не найдено: ' + e.name); continue; }
  s = s.split(e.find).join(e.repl);
  console.log('  + ' + e.name);
  changed++;
}

if (!changed) { console.log('Ничего не изменилось — fix2 применён?'); process.exit(0); }
if (!fs.existsSync(p + '.bak3')) fs.writeFileSync(p + '.bak3', raw);
fs.writeFileSync(p, s);

try {
  execFileSync('systemctl', ['restart', 'gexabit'], { stdio: 'inherit' });
  console.log('Сервис перезапущен. Ctrl+F5 в браузере.');
} catch (e) {
  console.log('Рестарт вручную: systemctl restart gexabit');
}