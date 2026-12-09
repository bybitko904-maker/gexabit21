'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const IDX = path.join(process.cwd(), 'public/index.html');
const OPS = path.join(process.cwd(), 'ops.js');
for (const f of [IDX, OPS]) if (!fs.existsSync(f)) { console.error('нет ' + f + ' — запусти из /opt/gexabit'); process.exit(1); }

let s = fs.readFileSync(IDX, 'utf8');
let ops = fs.readFileSync(OPS, 'utf8');
const beforeS = s, beforeOps = ops;

/* ---------- диагностика предыдущих фиксов ---------- */
const rep = [];
const need = (n, c) => rep.push((c ? 'OK   ' : 'MISS ') + n);
need('data-k у строк (2)', (s.match(/data-k="/g) || []).length >= 2);
need('data-list у таблиц (2)', (s.match(/data-list/g) || []).length >= 2);
need('data-empty у пустых состояний (2)', (s.match(/data-empty/g) || []).length >= 2);
need('ORD_SIG в checkOrders', s.includes('ORD_SIG'));
need('tsOf: разбор DD.MM', s.includes('(\\d{2,4})'));
need('refreshNav без баланса в подписи', s.includes("u.email+'|'+(u.verified?1:0)"));
need('paintBox', s.includes('function paintBox('));
need('renderOrders', s.includes('function renderOrders('));
need('ops.js: mergeUser', ops.includes('window.Sync.mergeUser'));
rep.forEach((l) => console.log(l));
console.log('');

/* ---------- добор data-k ---------- */
if ((s.match(/data-k="/g) || []).length < 2) {
  s = s.split(`return'<tr><td style="white-space:nowrap">'+ordCoinBadge(x.pair)+esc(String(x.pair||'').replace('USDT','/USDT'))+'</td><td class="'+(x.side==='buy'?'green':'red')+'">'+esc(x.side.toUpperCase())`)
    .join(`return'<tr data-k="'+esc(x.id||'')+'"><td style="white-space:nowrap">'+ordCoinBadge(x.pair)+esc(String(x.pair||'').replace('USDT','/USDT'))+'</td><td class="'+(x.side==='buy'?'green':'red')+'">'+esc(x.side.toUpperCase())`);
  s = s.split(`return'<tr><td style="white-space:nowrap">'+ordCoinBadge(x.pair)+esc(String(x.pair||'').replace('USDT','/USDT'))+'</td><td class="'+(x.side==='buy'?'green':'red')+'">'+esc(String(x.side).toUpperCase())`)
    .join(`return'<tr data-k="'+esc(x.id||[tsOf(x),x.pair,x.side,x.type,x.price,x.qty].join('|'))+'"><td style="white-space:nowrap">'+ordCoinBadge(x.pair)+esc(String(x.pair||'').replace('USDT','/USDT'))+'</td><td class="'+(x.side==='buy'?'green':'red')+'">'+esc(String(x.side).toUpperCase())`);
}

/* ---------- добор подписи refreshNav ---------- */
s = s.split("var sig=u?(u.email+'|'+fmt(portfolioUsd(u))+'|'+(u.verified?1:0)+'|'+unreadCount(u)):('g'+devUnread());")
  .join("var sig=u?(u.email+'|'+(u.verified?1:0)+'|'+unreadCount(u)):('g'+devUnread());");
s = s.split('if(sig===last){renderHero();return}').join('if(sig===last){renderHero();updateNavBal();return}');

/* ---------- замена функций по границам ---------- */
function cutFn(src, name) {
  const a = src.indexOf('function ' + name + '(');
  if (a < 0) return null;
  const b = src.indexOf('\n}', a);
  if (b < 0) return null;
  return { a, b: b + 2 };
}
function swap(src, name, code) {
  const g = cutFn(src, name);
  if (!g) { console.log('  ! не найдена ' + name); return src; }
  console.log('  + ' + name + ' заменена');
  return src.slice(0, g.a) + code + src.slice(g.b);
}

const NEW_PAINT = [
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
].join('\n');

const NEW_RENDER = [
  'function renderOrders(){',
  ' if(renderOrders.q)return;',
  ' renderOrders.q=true;',
  ' requestAnimationFrame(function(){',
  '  renderOrders.q=false;',
  '  try{paintBox("openOrders",openOrdersHtml());paintBox("tradeHistory",tradeHistoryHtml());}catch(e){}',
  ' });',
  '}',
].join('\n');

s = swap(s, 'paintBox', NEW_PAINT);
s = swap(s, 'renderOrders', NEW_RENDER);

/* ---------- убрать двойной вызов рендера ---------- */
s = s.split(["  if(st)st.textContent=(u&&u.bal)?fmt(u.bal.USDT||0):'—';", ' renderOrders();', '}'].join('\n'))
  .join(["  if(st)st.textContent=(u&&u.bal)?fmt(u.bal.USDT||0):'—';", '}'].join('\n'));

s = s.split(['  refreshNav();', '  renderOrders();', '  updateTradePanel();'].join('\n'))
  .join(['  refreshNav();', '  checkOrders();', '  updateTradePanel();'].join('\n'));

if (ops.includes('    if (window.updateTradePanel) updateTradePanel();') && !ops.includes('if (window.checkOrders) checkOrders();')) {
  ops = ops.split('    if (window.updateTradePanel) updateTradePanel();')
    .join('    if (window.updateTradePanel) updateTradePanel();\n    if (window.checkOrders) checkOrders();');
  console.log('  + ops.js: refreshTrade через checkOrders');
}

/* ---------- проверка ---------- */
const c1 = (s.match(/function paintBox\(/g) || []).length;
const c2 = (s.match(/function renderOrders\(/g) || []).length;
const dk = (s.match(/data-k="/g) || []).length;
const okAll = c1 === 1 && c2 === 1 && dk >= 2 && s.includes('table[data-list]')
  && !s.includes(["fmt(u.bal.USDT||0):'—';", ' renderOrders();'].join('\n'));
console.log('\npaintBox=' + c1 + ' renderOrders=' + c2 + ' data-k=' + dk + ' diff=' + s.includes('table[data-list]') + ' dup=' + !okAll);
if (!okAll) { console.log('ПРОВЕРКА НЕ ПРОШЛА — файлы не тронуты.'); process.exit(1); }
if (s === beforeS && ops === beforeOps) { console.log('Изменений нет.'); process.exit(0); }

if (!fs.existsSync(IDX + '.bak45')) fs.writeFileSync(IDX + '.bak45', beforeS);
if (ops !== beforeOps && !fs.existsSync(OPS + '.bak45')) fs.writeFileSync(OPS + '.bak45', beforeOps);
fs.writeFileSync(IDX, s);
if (ops !== beforeOps) fs.writeFileSync(OPS, ops);
console.log('Записано. Бэкапы: *.bak45');

try { execFileSync('systemctl', ['restart', 'gexabit'], { stdio: 'inherit' }); console.log('Сервис перезапущен.'); }
catch (e) { console.log('Рестарт вручную: systemctl restart gexabit'); }
console.log('Дальше: Ctrl+F5 в браузере.');