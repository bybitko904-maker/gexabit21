'use strict';
require('dotenv').config();
const mail = require('../mail');

const to = String(process.argv[2] || '').trim().toLowerCase();
if (!to) {
  console.error('usage: node tools/test-mail.js you@example.com');
  process.exit(1);
}

mail.send(to, 'register')
  .then(() => console.log('код отправлен →', to))
  .catch((e) => {
    console.error('ошибка:', e.code || e.message);
    process.exit(1);
  });