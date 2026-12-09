#!/usr/bin/env node
/* GexaBit — добавить топ-100 монет Bybit во все списки. Запуск: node add-top100.js   Откат: --revert */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync, spawnSync } = require('child_process');

const R = __dirname;
const IDX = path.join(R, 'public', 'index.html');
const BAK = IDX + '.bak-top100';
const REV = process.argv.includes('--revert');
const ok = (m) => console.log('✓ ' + m);
const warn = (m) => console.log('… ' + m);
const die = (m) => { console.error('✗ ' + m); process.exit(1); };

if (!fs.existsSync(IDX)) die('нет public/index.html — запускай из /opt/gexabit');

if (REV) {
  if (!fs.existsSync(BAK)) die('бэкап не найден');
  fs.copyFileSync(BAK, IDX);
  try { execFileSync('systemctl', ['restart', 'gexabit'], { stdio: 'inherit' }); } catch (e) {}
  console.log('↩ откат. Ctrl+F5.');
  process.exit(0);
}

/* ---------- запасной список, если Bybit недоступен ---------- */
const FALLBACK = [
  ['LINK', 'Chainlink'], ['UNI', 'Uniswap'], ['STX', 'Stacks'], ['ONDO', 'Ondo'], ['POL', 'Polygon'],
  ['TON', 'Toncoin'], ['AERO', 'Aerodrome'], ['JTO', 'Jito'], ['RAY', 'Raydium'], ['W', 'Wormhole'],
  ['ZETA', 'ZetaChain'], ['ARK', 'Arkham'], ['NOT', 'Notcoin'], ['TNSR', 'Tensor'], ['SAGA', 'Saga'],
  ['OMNI', 'Omni'], ['REZ', 'Renzo'], ['BB', 'BounceBit'], ['TAO', 'Bittensor'], ['AKT', 'Akash'],
  ['AR', 'Arweave'], ['KAS', 'Kaspa'], ['CFX', 'Conflux'], ['MINA', 'Mina'], ['DYDX', 'dYdX'],
  ['GMX', 'GMX'], ['PENDLE', 'Pendle'], ['ETHFI', 'ether.fi'], ['EIGEN', 'EigenLayer'], ['JUP', 'Jupiter'],
  ['PYTH', 'Pyth'], ['WIF', 'dogwifhat'], ['POPCAT', 'Popcat'], ['MEW', 'cat in a dogs world'], ['BOME', 'BOOK OF MEME'],
  ['BRETT', 'Brett'], ['MOG', 'Mog Coin'], ['NEIRO', 'Neiro'], ['PNUT', 'Peanut'], ['ACT', 'Act I'],
  ['GOAT', 'Goatseus Maximus'], ['MOODENG', 'Moo Deng'], ['TRUMP', 'Official Trump'], ['MELANIA', 'Melania Meme'],
  ['BERA', 'Berachain'], ['KAITO', 'Kaito'], ['IP', 'Story'], ['PLUME', 'Plume'], ['MOVE', 'Movement'],
  ['USUAL', 'Usual'], ['PENGU', 'Pudgy Penguins'], ['HMSTR', 'Hamster'], ['CATI', 'Catizen'], ['DOGS', 'DOGS'],
  ['TURBO', 'Turbo'], ['ORDI', 'Ordinals'], ['1000SATS', 'SATS'], ['MEME', 'Memecoin'], ['FLOKI', 'Floki'],
  ['BONK', 'Bonk'], ['PEPE', 'Pepe'], ['SHIB', 'Shiba Inu'], ['BLUR', 'Blur'], ['ID', 'SPACE ID'],
  ['ALT', 'AltLayer'], ['PIXEL', 'Pixels'], ['PORTAL', 'Portal'], ['MANTA', 'Manta'], ['DYM', 'Dymension'],
  ['STRK', 'Starknet'], ['ZK', 'zkSync'], ['LISTA', 'Lista'], ['IO', 'io.net'], ['ZRO', 'LayerZero'],
  ['BLAST', 'Blast'], ['TAIKO', 'Taiko'], ['ENS', 'ENS'], ['LDO', 'Lido'], ['CRV', 'Curve'],
  ['MKR', 'Maker'], ['SNX', 'Synthetix'], ['COMP', 'Compound'], ['GRT', 'The Graph'], ['FET', 'Fetch.ai'],
  ['TIA', 'Celestia'], ['SEI', 'Sei'], ['INJ', 'Injective'], ['SUI', 'Sui'], ['APT', 'Aptos'],
  ['ARB', 'Arbitrum'], ['OP', 'Optimism'], ['AVAX', 'Avalanche'], ['NEAR', 'NEAR'], ['ATOM', 'Cosmos'],
  ['DOT', 'Polkadot'], ['FIL', 'Filecoin'], ['HBAR', 'Hedera'], ['ICP', 'Internet Computer'], ['RENDER', 'Render'],
];

/* ---------- живой топ Bybit ---------- */
let live = [];
try {
  const r = spawnSync('curl', ['-sS', '--max-time', '20', 'https://api.bybit.com/v5/market/tickers?category=spot'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const d = JSON.parse(r.stdout || '{}');
  const list = (d && d.result && d.result.list) || [];
  live = list
    .filter((x) => x && /^[A-Z0-9]{2,12}USDT$/.test(x.symbol) && !/(3L|3S|5L|5S)USDT$/.test(x.symbol))
    .sort((a, b) => Number(b.turnover24h) - Number(a.turnover24h))
    .map((x) => [x.symbol.slice(0, -4), x.symbol.slice(0, -4)]);
  if (live.length) ok('Bybit: получено ' + live.length + ' пар по объёму');
} catch (e) {}
if (!live.length) warn('Bybit недоступен — беру запасной список');

/* ---------- сборка: живые + запасные, без дублей ---------- */
const names = {};
FALLBACK.forEach(([s, n]) => { names[s] = n; });
const seen = new Set();
const list = [];
for (const [sym, nm] of live.concat(FALLBACK)) {
  if (!/^[A-Z0-9]{2,12}$/.test(sym) || seen.has(sym)) continue;
  seen.add(sym);
  list.push([sym, names[sym] || nm || sym]);
  if (list.length >= 100) break;
}
if (list.length < 50) die('собралось только ' + list.length + ' монет');

const arr = JSON.stringify(list);
const block = '/* GX-TOP100 */\n' +
  'var GX_TOP=' + arr + ';\n' +
  'GX_TOP.forEach(function(c){if(!c||!c[0])return;var p=c[0]+"USDT";' +
  'if(symbols.some(function(s){return s[2]===p}))return;' +
  'symbols.push([c[0],c[1]||c[0],p,c[0].slice(0,1)])});\n' +
  '/* /GX-TOP100 */';

/* ---------- проверка блока в песочнице ---------- */
try {
  const ctx = { symbols: [['BTC', 'Bitcoin', 'BTCUSDT', 'B'], ['ETH', 'Ethereum', 'ETHUSDT', 'E']] };
  vm.runInNewContext(block, ctx);
  if (ctx.symbols.length !== 102) die('блок добавляет ' + (ctx.symbols.length - 2) + ' вместо 100');
  const bad = ctx.symbols.filter((s) => !Array.isArray(s) || !/^[A-Z0-9]{2,12}USDT$/.test(s[2]));
  if (bad.length) die('битые пары: ' + JSON.stringify(bad.slice(0, 3)));
  ok('блок проверен: +100 пар, дублей нет');
} catch (e) { die('проверка блока: ' + e.message); }

/* ---------- запись ---------- */
let html = fs.readFileSync(IDX, 'utf8');
if (!fs.existsSync(BAK)) fs.copyFileSync(IDX, BAK);

const RE = /\/\* GX-TOP100 \*\/[\s\S]*?\/\* \/GX-TOP100 \*\//;
if (RE.test(html)) { html = html.replace(RE, block); ok('блок GX-TOP100 обновлён'); }
else {
  const anchor = 'COINS_EXTRA.forEach(function(c){symbols.push([c[0],c[1],c[0]+"USDT",c[0].slice(0,1)])});';
  const a = html.indexOf(anchor);
  if (a < 0) die('не найден якорь COINS_EXTRA.forEach в index.html');
  html = html.slice(0, a + anchor.length) + '\n' + block + html.slice(a + anchor.length);
  ok('блок GX-TOP100 вставлен после COINS_EXTRA');
}
fs.writeFileSync(IDX, html);

/* ---------- рестарт и тест ---------- */
try { execFileSync('systemctl', ['restart', 'gexabit'], { stdio: 'inherit' }); ok('служба перезапущена'); }
catch (e) { warn('рестарт вручную: systemctl restart gexabit'); }

setTimeout(() => {
  const PORT = (() => {
    try { const m = fs.readFileSync(path.join(R, '.env'), 'utf8').match(/^\s*PORT\s*=\s*(\d+)/m); if (m) return m[1]; } catch (e) {}
    return process.env.PORT || 8080;
  })();
  const probe = list.slice(0, 5).map((x) => x[0] + 'USDT');
  const url = 'http://127.0.0.1:' + PORT + '/api/bx/ticker/24hr?symbols=' + encodeURIComponent(JSON.stringify(probe));
  const r = spawnSync('curl', ['-sS', '--max-time', '25', url], { encoding: 'utf8' });
  let j = [];
  try { j = JSON.parse(r.stdout || '[]'); } catch (e) {}
  const withPrice = (Array.isArray(j) ? j : []).filter((x) => Number(x.lastPrice) > 0);
  console.log('Цены по новым парам: ' + withPrice.length + '/' + probe.length + ' (' + probe.join(', ') + ')');
  if (withPrice.length) ok('новые монеты торгуются');
  else console.error('✗ ни одной цены — смотри journalctl -u gexabit -n 40');
  console.log('\nГотово. Ctrl+F5. Откат: node add-top100.js --revert');
}, 2200);