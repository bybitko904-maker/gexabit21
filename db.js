'use strict';
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, 'db.json');
const EMPTY = { users: {}, pendingReg: {}, prices: {}, chats: {}, settings: {}, wallets: {}, shift: {}, broadcast: null, guestContacts: {} };

let data = null;

function load() {
  try {
    data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (e) {
    data = JSON.parse(JSON.stringify(EMPTY));
  }
  for (const k in EMPTY) if (data[k] == null) data[k] = JSON.parse(JSON.stringify(EMPTY[k]));
  return data;
}

function get() {
  if (!data) load();
  return data;
}

function save() {
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(get()));
  fs.renameSync(tmp, FILE);
}

module.exports = { load, get, save };