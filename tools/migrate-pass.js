'use strict';
const db = require('../db');
const core = require('../core');
db.load();
let n = 0;
const d = db.get();
for (const em in d.users) {
  const u = d.users[em];
  if (u.pass && !String(u.pass).startsWith('scrypt$')) { u.pass = core.hashPass(u.pass); n++; }
  delete u.token;
  delete u.tokenAt;
}
db.save();
db.flush().then(() => { console.log('пароли перехэшированы:', n, '· все сессии сброшены'); process.exit(0); });
