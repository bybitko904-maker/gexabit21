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

const NEW_PANEL = [
  'function updateTradePanel(){',
  " var u=getUser(),st=document.getElementById('statUSDT');",
  " if(st)st.textContent=(u&&u.bal)?fmt(u.bal.USDT||0):'—';",
  '}',
].join('\n');

s = swap(s, 'paintBox', NEW_PAINT);
s = swap(s, 'renderOrders', NEW_RENDER);
s = swap(s, 'updateTradePanel', NEW_PANEL);

/* хендлер user: checkOrders вместо прямого renderOrders, отступы сохраняем */
s = s.replace(/(\n[ \t]*)refreshNav\(\);[ \t]*\r?\n[ \t]*renderOrders\(\);[ \t]*\r?\n([ \t]*)updateTradePanel\(\);/,
  (m, a, b) => a + 'refreshNav();\n' + b + 'checkOrders();\n' + b + 'updateTradePanel();');
console.log('  + хендлер user: checkOrders');

if (ops.includes('if (window.updateTradePanel) updateTradePanel();') && !ops.includes('if (window.checkOrders) checkOrders();')) {
  ops = ops.replace('    if (window.updateTradePanel) updateTradePanel();',
    '    if (window.updateTradePanel) updateTradePanel();\n    if (window.checkOrders) checkOrders();');
  console.log('  + ops.js: refreshTrade через checkOrders');
}

/* ---------- проверка ---------- */
const cnt = (re) => (s.match(re) || []).length;
const gp = cutFn(s, 'updateTradePanel');
const panelTxt = gp ? s.slice(gp.a, gp.b) : '';
const chk = {
  paintBox: cnt(/function paintBox\(/g) === 1,
  renderOrders: cnt(/function renderOrders\(/g) === 1,
  dataK: cnt(/data-k="/g) >= 2,
  diff: s.includes('table[data-list]'),
  panel: !!panelTxt && !panelTxt.includes('renderOrders()'),
  handler: /refreshNav\(\);\s*\n\s*checkOrders\(\);\s*\n\s*updateTradePanel\(\);/.test(s),
  ops: ops.includes('if (window.checkOrders) checkOrders();'),
};
Object.keys(chk).forEach((k) => console.log((chk[k] ? 'OK   ' : 'MISS ') + k));

if (!Object.values(chk).every(Boolean)) { console.log('\nПРОВЕРКА НЕ ПРОШЛА — файлы не тронуты.'); process.exit(1); }
if (s === beforeS && ops === beforeOps) { console.log('Изменений нет.'); process.exit(0); }

if (!fs.existsSync(IDX + '.bak46')) fs.writeFileSync(IDX + '.bak46', beforeS);
if (ops !== beforeOps && !fs.existsSync(OPS + '.bak46')) fs.writeFileSync(OPS + '.bak46', beforeOps);
fs.writeFileSync(IDX, s);
if (ops !== beforeOps) fs.writeFileSync(OPS, ops);
console.log('Записано. Бэкапы: *.bak46');

try { execFileSync('systemctl', ['restart', 'gexabit'], { stdio: 'inherit' }); console.log('Сервис перезапущен.'); }
catch (e) { console.log('Рестарт вручную: systemctl restart gexabit'); }
console.log('Дальше: Ctrl+F5 в браузере.');