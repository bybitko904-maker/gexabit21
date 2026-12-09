(function () {
  const KEY = 'gx_state', API = '';
  const STATE = { users: {}, user: null, chats: {}, settings: {}, prices: {}, shift: {}, wallets: {}, broadcast: null };
  const base = {}, chatBase = {};
  let timer = 0, sock = null, sockId = '', flushing = false, token = null, fail = 0, guest = null, guestToken = null;
  const hooks = { user: [], prices: [], shift: [], broadcast: [], chat: [], settings: [], wallets: [], ready: [] };

  const j = (v) => JSON.stringify(v === undefined ? null : v);
  const norm = (e) => String(e || '').trim().toLowerCase();
  const fire = (k, a, b) => { for (const f of hooks[k] || []) { try { f(a, b); } catch (e) { console.error(e); } } };
  const admTok = () => localStorage.getItem('gx_admin') || '';
  const authHeaders = () => {
    const h = {};
    if (token) h.Authorization = 'Bearer ' + token;
    if (admTok()) h['X-Admin-Token'] = admTok();
    return h;
  };
  const ident = () => [token || '', guest || '', admTok()].join('|');
  const snap = (u) => j([u.name, u.supLang, !!u.cardWait, (u.notifs || []).filter((x) => x.read).map((x) => x.t), u.hist || []]);

  function cache() {
    try {
      localStorage.setItem(KEY, JSON.stringify({
        users: STATE.users, user: STATE.user, chats: STATE.chats, settings: STATE.settings,
        prices: STATE.prices, shift: STATE.shift, wallets: STATE.wallets, token, guest, guestToken,
      }));
    } catch (e) {}
  }

  function readCache() {
    try {
      const r = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!r) return;
      Object.assign(STATE, r);
      STATE.users = STATE.users || {}; STATE.chats = STATE.chats || {};
      STATE.shift = STATE.shift || {}; STATE.wallets = STATE.wallets || {};
      token = r.token || null; guest = r.guest || null; guestToken = r.guestToken || null;
      for (const em in STATE.users) base[em] = snap(STATE.users[em]);
      for (const k in STATE.chats) chatBase[k] = j(STATE.chats[k]);
    } catch (e) {}
  }

  function saveDb() { if (timer) return; timer = setTimeout(flush, 250); }

  function dropSock() { if (sock) { try { sock.disconnect(); } catch (e) {} sock = null; sockId = ''; } }

  async function flush() {
    timer = 0;
    if (flushing) { saveDb(); return; }
    flushing = true;
    let bad = false;
    try {
      if (token && STATE.user && STATE.users[STATE.user]) {
        const u = STATE.users[STATE.user];
        if (snap(u) !== base[STATE.user]) {
          const r = await fetch(API + '/api/user/' + encodeURIComponent(STATE.user), {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', ...authHeaders() },
            body: JSON.stringify({ name: u.name, supLang: u.supLang, cardWait: !!u.cardWait, notifs: u.notifs || [], hist: u.hist || [], clearNotifs: !!STATE._clearNotifs }),
          });
          if (r.ok) { STATE._clearNotifs = false; base[STATE.user] = snap(u); const d = await r.json(); if (d && d.data) mergeUser(d.data); }
          else if (r.status === 401) { token = null; STATE.user = null; cache(); dropSock(); if (window.gxAuthLost) window.gxAuthLost(); }
          else bad = true;
        }
      }
      for (const k in STATE.chats) {
        if (!k.startsWith('guest_') && k !== STATE.user) continue;
        const s = j(STATE.chats[k]);
        if (chatBase[k] === s) continue;
        const r = await fetch(API + '/api/chat/' + encodeURIComponent(k), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...authHeaders(), ...(k.startsWith('guest_') ? { 'x-guest-token': guestToken || '' } : {}) },
          body: s,
        });
        if (r.ok) chatBase[k] = s; else bad = true;
      }
      cache();
    } catch (e) { bad = true; }
    finally {
      flushing = false;
      if (bad) { fail = Math.min(fail + 1, 6); setTimeout(saveDb, 600 * fail * fail); } else fail = 0;
    }
  }

  function mergeUser(u) {
    if (!u || !u.email) return;
    STATE.users[u.email] = Object.assign({}, STATE.users[u.email] || {}, u);
    base[u.email] = snap(STATE.users[u.email]);
    cache();
    fire('user', STATE.users[u.email]);
  }

  window.db = () => STATE;
  window.saveDb = saveDb;
  window.getUser = () => (STATE.user ? STATE.users[STATE.user] || null : null);
  window.setUser = function (u) { if (!u || !u.email) return u; STATE.users[u.email] = u; STATE.user = u.email; cache(); fire('user', u); saveDb(); if (window.Sync) window.Sync.connect(); return u; };
  window.setUserRaw = window.setUser;

  window.Sync = {
    get me() { return STATE.user; },
    state: STATE,
    on(k, f) { (hooks[k] || (hooks[k] = [])).push(f); },

    async boot() {
      const ku = STATE.user, kt = token;
      readCache();
      if (ku) STATE.user = ku;
      if (kt) token = kt;
      try {
        const r = await fetch(API + '/api/state', { cache: 'no-store', headers: authHeaders() });
        if (r.ok) {
          const body = await r.json();
          const s = (body && body.data) || {};
          STATE.users = s.users || {}; STATE.chats = s.chats || {};
          STATE.settings = s.settings || {}; STATE.prices = s.prices || {};
          STATE.shift = s.shift || {}; STATE.wallets = s.wallets || {}; STATE.broadcast = s.broadcast || null;
          for (const em in STATE.users) base[em] = snap(STATE.users[em]);
          for (const k in STATE.chats) chatBase[k] = j(STATE.chats[k]);
          if (STATE.user && !STATE.users[STATE.user]) { STATE.user = null; token = null; }
          cache();
        }
      } catch (e) {}
      fire('prices', STATE.prices); fire('shift', STATE.shift); fire('settings', STATE.settings);
      fire('wallets', STATE.wallets); fire('ready');
      this.connect();
    },

    connect() {
      if (!window.io) return;
      if (sock) {
        if (sockId === ident()) return;
        sock.auth = { token, guest, guestToken, admin: admTok() };
        sockId = ident();
        try { sock.disconnect().connect(); } catch (e) {}
        return;
      }
      sock = window.io({ auth: { token, guest, guestToken, admin: admTok() } });
      sockId = ident();
      sock.on('connect', () => { if (STATE.user) sock.emit('sub', STATE.user); });
      sock.on('user', mergeUser);
      sock.on('chat', (k, c) => { k = norm(k); STATE.chats[k] = c; chatBase[k] = j(c); cache(); fire('chat', k, c); });
      sock.on('prices', (p) => { STATE.prices = p || {}; cache(); fire('prices', p); });
      sock.on('shift', (s) => { STATE.shift = s || {}; cache(); fire('shift', s); });
      sock.on('settings', (s) => { STATE.settings = s; cache(); fire('settings', s); });
      sock.on('wallets', (w) => { STATE.wallets = w || {}; cache(); fire('wallets', w); });
      sock.on('broadcast', (b) => { if (!STATE.user) return; STATE.broadcast = b; cache(); fire('broadcast', b); });
    },

    setMe(em) { STATE.user = em ? norm(em) : null; if (!em) token = null; cache(); if (em && window.io) this.connect(); },
    mergeUser,
    chat(em) { return STATE.chats[norm(em)] || null; },
    setToken(t) { token = t || null; cache(); },
    auth() { return authHeaders(); },

    async ensureGuest() {
      if (guest && guestToken) { this.connect(); return guest; }
      try {
        const r = await fetch(API + '/api/guest', { method: 'POST' });
        const body = await r.json();
        const d = body && body.data;
        if (d) { guest = d.key; guestToken = d.token; cache(); this.connect(); return guest; }
      } catch (e) {}
      return null;
    },

    async login(email, pw) {
      email = norm(email);
      const r = await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, pw }) });
      let out = {};
      try { out = await r.json(); } catch (e) {}
      if (!r.ok) {
        throw new Error({
          bad_credentials: 'Неверная почта или пароль',
          locked: 'Слишком много попыток — подождите',
          rate: 'Слишком часто, подождите',
        }[out.error] || 'Неверная почта или пароль');
      }
      token = out.data.token;
      await this.boot();
      this.setMe(out.data.email);
      this.connect();
      const u = STATE.users[norm(out.data.email)];
      if (!u) throw new Error('Аккаунт не найден');
      fire('user', u);
      return u;
    },

    async logout() {
      try { await fetch(API + '/api/auth/logout', { method: 'POST', headers: authHeaders() }); } catch (e) {}
      this.setMe(null);
      dropSock();
    },

    async op(name, body) {
      const r = await fetch(API + '/api/op/' + name, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(body || {}),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { const e = new Error(d.error || 'fail'); e.code = d.error; throw e; }
      if (d.data && d.data.user) mergeUser(d.data.user);
      return d.data;
    },

    adminLogin(t) {
      t = String(t || '').trim();
      return fetch(API + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: t }) })
        .then((r) => r.json())
        .then((d) => {
          if (d && d.ok) { localStorage.setItem('gx_admin', t); this.connect(); this.boot(); }
          else localStorage.removeItem('gx_admin');
          return d;
        });
    },
    admin(action, body) {
      return fetch(API + '/api/admin/' + action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(body || {}),
      }).then((r) => r.json());
    },
  };
})();