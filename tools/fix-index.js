'use strict';
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'public', 'index.html');
const TAG = '<script src="/sync.js"></script>';

let s;
try { s = fs.readFileSync(file, 'utf8'); }
catch (e) { console.error('нет ' + file); process.exit(1); }

if (!s.includes(TAG)) {
  console.error('не найден тег ' + TAG);
  process.exit(1);
}
if (new RegExp(TAG.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\n?\\s*<script>').test(s)) {
  console.log('index: уже исправлен');
  process.exit(0);
}

s = s.replace(TAG, TAG + '\n<script>');
fs.writeFileSync(file, s);
console.log('index: добавлен открывающий <script>');