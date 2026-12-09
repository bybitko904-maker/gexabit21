'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = process.cwd();
const FILES = ['public/index.html', 'ui-fix.js'];
for (const f of FILES) {
  if (!fs.existsSync(path.join(ROOT, f))) {
    console.error('НЕТ ФАЙЛА: ' + f + '\nЗапусти: cd /opt/gexabit && node fix2.js');
    process.exit(1);
  }
}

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

  const bak = p + '.bak2';
  if (!fs.existsSync(bak)) fs.writeFileSync(bak, raw);
  fs.writeFileSync(p, crlf ? s.split('\n').join('\r\n') : s);

  if (file.endsWith('.js')) {
    try { execFileSync(process.execPath, ['--check', p], { stdio: 'pipe' }); }
    catch (err) {
      fs.writeFileSync(p, raw);
      console.log('  ! СИНТАКСИС СЛОМАН — откат ' + file + '\n' + String(err.stderr || err.message));
      results.push([file, false]);
      return;
    }
  }
  results.push([file, true]);
}

/* ---------- index.html: без реflow-качелей и с сохранением скролла ---------- */
patch('public/index.html', [
  {
    name: 'paintBox + renderOrders: rAF-коалесценция, скролл на месте',
    find: [
      'function paintBox(id,html){',
      ' var el=document.getElementById(id);if(!el)return;',
      ' if(el.dataset.h===html)return;',
      ' var prevH=el.offsetHeight;',
      " if(prevH>0)el.style.minHeight=prevH+'px';",
      " var sc=el.querySelector('.market-scroll'),sl=sc?sc.scrollLeft:0;",
      ' el.innerHTML=html;el.dataset.h=html;',
      " sc=el.querySelector('.market-scroll');if(sc&&sl)sc.scrollLeft=sl;",
      " requestAnimationFrame(function(){el.style.minHeight='';});",
      '}',
      'function renderOrders(){',
      " paintBox('openOrders',openOrdersHtml());",
      " paintBox('tradeHistory',tradeHistoryHtml());",
      '}',
    ],
    repl: [
      'function paintBox(id,html){',
      ' var el=document.getElementById(id);if(!el)return;',
      ' if(el.dataset.h===html)return;',
      ' var sy=window.scrollY;',
      " var sc=el.querySelector('.market-scroll'),sl=sc?sc.scrollLeft:0;",
      ' el.innerHTML=html;el.dataset.h=html;',
      " sc=el.querySelector('.market-scroll');if(sc&&sl)sc.scrollLeft=sl;",
      ' if(window.scrollY!==sy)window.scrollTo(0,sy);',
      '}',
      'var RO_PENDING=false;',
      'function renderOrders(){',
      ' if(RO_PENDING)return;',
      ' RO_PENDING=true;',
      ' requestAnimationFrame(function(){',
      '  RO_PENDING=false;',
      "  try{paintBox('openOrders',openOrdersHtml());paintBox('tradeHistory',tradeHistoryHtml());}catch(e){}",
      ' });',
      '}',
    ],
  },
  {
    name: 'шапка: баланс вне подписи пересборки',
    find: [
      "  var sig=u?(u.email+'|'+fmt(portfolioUsd(u))+'|'+(u.verified?1:0)+'|'+unreadCount(u)):('g'+devUnread());",
      '  if(sig===last){renderHero();return}',
      '  last=sig;orig();',
    ],
    repl: [
      "  var sig=u?(u.email+'|'+(u.verified?1:0)+'|'+unreadCount(u)):('g'+devUnread());",
      '  if(sig===last){renderHero();updateNavBal();return}',
      '  last=sig;orig();',
    ],
  },
]);

/* ---------- ui-fix.js: стабильная высота блоков ордеров ---------- */
patch('ui-fix.js', [
  {
    name: 'min-height для #openOrders / #tradeHistory',
    find: "    + 'a.gx-has-ic,span.gx-has-ic,div.gx-has-ic{display:inline-flex;align-items:center}';",
    repl: [
      "    + 'a.gx-has-ic,span.gx-has-ic,div.gx-has-ic{display:inline-flex;align-items:center}'",
      "    + '#openOrders,#tradeHistory{min-height:104px}'",
      "    + '#openOrders .assets-table,#tradeHistory .assets-table{min-height:64px}'",
      '    ;',
    ],
  },
]);

const ok = results.filter((r) => r[1]).map((r) => r[0]);
console.log('\n=== ИТОГ ===');
if (!ok.length) console.log('Ничего не изменилось — уже пропатчено?');
else {
  console.log('Пропатчено: ' + ok.join(', '));
  try {
    execFileSync('systemctl', ['restart', 'gexabit'], { stdio: 'inherit' });
    console.log('Сервис перезапущен.');
  } catch (e) { console.log('Рестарт вручную: systemctl restart gexabit'); }
}