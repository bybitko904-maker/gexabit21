#!/usr/bin/env node
/* GexaBit — проверка после fix-all.js. Запуск: node fix-check.js */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const ok = (m) => console.log('✓ ' + m);
const bad = (m) => { console.log('✗ ' + m); fails++; };
let fails = 0;

/* ---------- 1. служба жива? ---------- */
const act = String(spawnSync('systemctl', ['is-active', 'gexabit'], { encoding: 'utf8' }).stdout || '').trim();
if (act !== 'active') {
  console.log('✗ служба gexabit: ' + (act || 'unknown') + '\n');
  console.log(String(spawnSync('journalctl', ['-u', 'gexabit', '-n', '40', '--no-pager'], { encoding: 'utf8' }).stdout || ''));
  process.exit(1);
}
ok('служба gexabit активна');

/* ---------- 2. найти порт ---------- */
const cand = [];
const push = (p) => { p = Number(p); if (p > 0 && p < 65536 && cand.indexOf(p) < 0) cand.push(p); };
push(process.env.PORT);
try {
  const m = fs.readFileSync(path.join(__dirname, '.env'), 'utf8').match(/^\s*PORT\s*=\s*(\d+)/m);
  if (m) push(m[1]);
} catch (e) {}
try {
  const u = execFileSync('systemctl', ['show', 'gexabit', '-p', 'ExecStart', '--value'], { encoding: 'utf8' });
  const m = u.match(/PORT=(\d+)/);
  if (m) push(m[1]);
} catch (e) {}
try {
  const ss = execFileSync('bash', ['-lc', "ss -ltnpH 2>/dev/null | grep -o '127.0.0.1:[0-9]*' | cut -d: -f2"], { encoding: 'utf8' });
  ss.split(/\s+/).forEach(push);
} catch (e) {}
[8080, 3000].forEach(push);

const out = path.join(os.tmpdir(), 'gxcheck.body');
function curl(url) {
  const r = spawnSync('curl', ['-sS', '--max-time', '20', '--retry', '2', '--retry-connrefused', '-o', out, '-w', '%{http_code} %{content_type}', url], { encoding: 'utf8' });
  const body = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '';
  try { fs.unlinkSync(out); } catch (e) {}
  const w = String(r.stdout || '').trim().split(' ');
  return { code: Number(w[0]) || 0, ct: w[1] || '', body, err: String(r.stderr || '').trim() };
}

let base = '';
for (const p of cand) {
  const r = curl('http://127.0.0.1:' + p + '/health');
  if (r.code === 200 && /"ok"\s*:\s*true/.test(r.body)) { base = 'http://127.0.0.1:' + p; break; }
}
if (!base) {
  console.log('✗ ни один порт из [' + cand.join(', ') + '] не ответил на /health');
  console.log(String(spawnSync('bash', ['-lc', 'ss -ltnp | grep node'], { encoding: 'utf8' }).stdout || ''));
  console.log(String(spawnSync('journalctl', ['-u', 'gexabit', '-n', '30', '--no-pager'], { encoding: 'utf8' }).stdout || ''));
  process.exit(1);
}
ok('порт: ' + base.split(':').pop());

/* ---------- 3. свечи: OHLC и порядок ---------- */
for (const sym of ['BTCUSDT', 'KASUSDT']) {
  const r = curl(base + '/api/bx/klines?symbol=' + sym + '&interval=1h&limit=6');
  if (r.code !== 200) { bad('свечи ' + sym + ': HTTP ' + r.code + ' ' + r.err); continue; }
  let j;
  try { j = JSON.parse(r.body); } catch (e) { bad('свечи ' + sym + ': не JSON'); continue; }
  if (!Array.isArray(j) || !j.length) { bad('свечи ' + sym + ': пусто'); continue; }
  let broken = 0, prev = 0;
  for (const k of j) {
    const [o, h, l, c] = k.slice(1, 5).map(Number);
    if (!(o > 0 && h > 0 && l > 0 && c > 0)) broken++;
    else if (h < Math.max(o, c) - 1e-12 || l > Math.min(o, c) + 1e-12) broken++;
    if (Number(k[0]) <= prev) broken++;
    prev = Number(k[0]);
  }
  if (broken) bad('свечи ' + sym + ': ' + broken + ' битых бар(ов) из ' + j.length);
  else ok('свечи ' + sym + ': ' + j.length + ' бар(ов), OHLC и порядок ок');
}

/* ---------- 4. иконки ---------- */
for (const sym of ['BTC', 'KAS']) {
  const r = curl(base + '/api/icon/' + sym);
  if (r.code === 200 && /^image\//.test(r.ct) && r.body.length > 120) ok('иконка ' + sym + ': ' + r.ct + ', ' + r.body.length + ' Б');
  else bad('иконка ' + sym + ': HTTP ' + r.code + ' ' + (r.ct || 'без типа'));
}

/* ---------- 5. тикеры (фолбэки) ---------- */
{
  const r = curl(base + '/api/bx/ticker/24hr?symbols=' + encodeURIComponent('["BTCUSDT","KASUSDT","GRAMUSDT","ETHUSDT"]'));
  if (r.code !== 200) bad('тикеры: HTTP ' + r.code);
  else {
    let j = [];
    try { j = JSON.parse(r.body); } catch (e) {}
    const good = (Array.isArray(j) ? j : []).filter((x) => Number(x.lastPrice) > 0);
    if (good.length >= 3) ok('тикеры: ' + good.length + '/4 с ценой');
    else bad('тикеры: с ценой только ' + good.length + '/4');
  }
}

/* ---------- 6. страница ---------- */
{
  const r = curl(base + '/');
  if (r.code !== 200) bad('страница: HTTP ' + r.code);
  else if (!/gexa-fix\.js/.test(r.body)) bad('страница: нет /gexa-fix.js');
  else if (!/\/lwc\.js/.test(r.body)) bad('страница: нет /lwc.js');
  else if (!/token-icons\.js\?v=4/.test(r.body)) bad('страница: иконки не v4');
  else ok('страница: фикс, локальный график и иконки v4 подключены');
}

/* ---------- 7. локальная библиотека ---------- */
{
  const r = curl(base + '/lwc.js');
  if (r.code === 200 && /LightweightCharts/.test(r.body)) ok('/lwc.js отдаётся (' + Math.round(r.body.length / 1024) + ' КБ)');
  else bad('/lwc.js: HTTP ' + r.code);
}

console.log('');
console.log(fails ? '⚠ провалов: ' + fails : 'Всё зелёное. На сайте Ctrl+F5.');
process.exitCode = fails ? 1 : 0;