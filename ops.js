(function () {
  const A = () => (window.Sync && Sync.auth ? Sync.auth() : {});
  const RU = {
    insufficient: 'Недостаточно средств', bad_amount: 'Неверная сумма', no_price: 'Нет цены по паре',
    stale_price: 'Цены устарели — повторите', price_moved: 'Цена сдвинулась — повторите',
    price_out_of_range: 'Цена вне допустимого диапазона', min_swap: 'Минимум 1 USDT',
    min_wd: 'Сумма меньше минимальной', not_verified: 'Подтвердите почту',
    frozen: 'Аккаунт заморожен', no_order: 'Ордер не найден', no_stake: 'Нет стейка',
    bad_addr: 'Неверный адрес', bad_pair: 'Неверная пара', rate: 'Слишком часто',
    bad_domain: 'Почта не принимает письма', verify_stale: 'Подтвердите почту заново',
    no_auth: 'Войдите в аккаунт', no_user: 'Аккаунт не найден', bad_kyc: 'Заполните все поля',
    no_selfie: 'Нужно селфи с документом', bad_credentials: 'Неверная почта или пароль',
    locked: 'Слишком много попыток — подождите', verify_first: 'Сначала подтвердите код из письма',
    no_admin: 'Админка выключена', bad_token: 'Неверный токен', no_apr: 'Стейкинг недоступен',
    bad_net: 'Выберите сеть', already: 'Уже обработано', no_request: 'Заявка не найдена',
bad_domain: 'Почта не принимает письма', verify_stale: 'Подтвердите почту заново',
    disposable: 'Одноразовая почта — укажите постоянный адрес',
    wrong_mode: 'Код от другого действия — запросите новый',
  };
  const RU2 = {
    bad_qty: 'Слишком маленькая сумма — увеличьте', bad_price: 'Укажите цену',
    price_above_market: 'Цена выше рынка — сдвиньте вниз', price_below_market: 'Цена ниже рынка — сдвиньте вверх',
    bad_origin: 'Домен не разрешён (откройте сайт по домену)', bad_json: 'Кривой запрос', too_large: 'Слишком большой запрос',
    min_stake: 'Сумма меньше минимума', no_order: 'Ордер не найден', already: 'Уже обработано',
    no_price: 'Нет цены по паре — подождите', stale_price: 'Цены устарели — повторите', price_moved: 'Цена сдвинулась — повторяю',
  };
  Object.keys(RU2).forEach((k) => { if (!RU[k]) RU[k] = RU2[k]; });
  const err = (e) => {
    const code = (e && e.message) || 'fail';
    const m = RU[code] || 'Ошибка';
    if (window.toast) toast(m + ' [' + code + ']'); else console.warn(code, e);
  };

  async function call(name, body) {
    const r = await fetch('/api/op/' + name, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...A() },
      body: JSON.stringify(body || {}),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'fail');
    if (d.data && d.data.user && window.Sync) {
      const u = d.data.user;
      if (window.Sync.mergeUser) window.Sync.mergeUser(u);
      else window.Sync.state.users[u.email] = Object.assign({}, window.Sync.state.users[u.email] || {}, u);
      window.Sync.setMe(u.email);
    }
    return d.data && d.data.result;
  }

  const refreshPage = () => { if (window.refreshNav) refreshNav(); if (window.currentPage) renderPage(); };
  const refreshTrade = () => {
    if (window.refreshNav) refreshNav();
    if (window.updateTradePanel) updateTradePanel();
    if (window.checkOrders) checkOrders();
  };

  window.placeOrder = async function () {
    const u = getUser(); if (!u) return openModal('register');
    if (u.frozen) return toast('Нужна верификация.');
    const amount = Number(document.getElementById('tradeAmount').value);
    const type = document.getElementById('ordType').value === 'limit' ? 'limit' : 'market';
    const price = Number((document.getElementById('ordPrice') || {}).value);
    if (!amount || amount <= 0) return toast('Введите сумму.');
    const sym = String(currentPair || '').slice(0, -4);
    const seenNow = () => Number((tickers[currentPair] || {}).lastPrice) || Number(((window.RAW_T || {})[sym] || {}).last) || 0;
    const send = () => call('order', { pair: currentPair, side, type, price, amount, seen: seenNow() });
    try {
      await send();
      toast(type === 'limit' ? 'Лимитный ордер выставлен.' : 'Ордер исполнен.');
      refreshTrade();
    } catch (e) {
      const code = e && e.message;
      if (code === 'price_moved' || code === 'no_price' || code === 'stale_price') {
        try { if (window.fetchTickers) await fetchTickers(); } catch (x) {}
        await new Promise((r) => setTimeout(r, 900));
        try { await send(); toast('Ордер исполнен.'); refreshTrade(); return; } catch (e2) { err(e2); return; }
      }
      err(e);
    }
  };

  window.cancelOrder = async function (id) {
    try { await call('cancel', { id }); toast('Ордер отменён.'); refreshTrade(); } catch (e) { err(e); }
  };

  window.doWithdraw = async function () {
    const u = getUser(); if (!u) return openModal('register');
    const net = document.getElementById('wdCoin').value;
    const addr = document.getElementById('wdAddr').value.trim();
    const amt = Number(document.getElementById('wdAmt').value);
    try { await call('withdraw', { net, addr, amt }); toast('Заявка отправлена.'); refreshPage(); } catch (e) { err(e); }
  };

  window.doSwap = async function () {
    const a = Number(document.getElementById('swapAmount').value);
    const f = document.getElementById('swapFrom').value, t = document.getElementById('swapTo').value;
    if (!a || a <= 0) return toast('Введите сумму.');
    if (f === t) return toast('Выберите разные активы.');
    if (!confirm('Подтвердить обмен ' + fmtCoin(a) + ' ' + f + ' → ' + t + '?')) return;
    try { await call('swap', { from: f, to: t, amount: a }); toast('Обмен выполнен.'); refreshPage(); } catch (e) { err(e); }
  };

  window.stake = async function (coin) {
    const el = document.getElementById('st' + coin); if (!el) return;
    const a = Number(el.value); if (!a || a <= 0) return toast('Введите сумму.');
    try { await call('stake', { coin, amount: a }); toast('Застейкано.'); refreshPage(); } catch (e) { err(e); }
  };

  window.unstake = async function (coin) {
    try { await call('unstake', { coin }); toast('Выведено из стейкинга.'); refreshPage(); } catch (e) { err(e); }
  };

  window.kycNext = function () {
    const g = (id) => (document.getElementById(id) || {}).value || '';
    const fname = g('kycFirst').trim(), lname = g('kycLast').trim();
    const dob = g('kycDob'), country = g('kycCountry');
    if (!fname || !lname) return toast('Enter your first and last name.');
    if (!dob) return toast('Enter your date of birth.');
    const d = new Date(dob);
    if (isNaN(d.getTime()) || d > new Date()) return toast('Enter a valid date of birth.');
    if ((Date.now() - d.getTime()) / (365.25 * 24 * 3600 * 1000) < 18) return toast('You must be 18 or older.');
    if (!country) return toast('Choose your country.');
    window.KYC_DRAFT = { fname, lname, dob, country };
    window.KYC_STEP = 2;
    window.KYC_REJECT = 0;
    renderPage();
  };

  window.kycBack = function () {
    window.KYC_STEP = 1;
    renderPage();
  };

  window.kycSubmit = async function () {
    const g = (id) => (document.getElementById(id) || {}).value || '';
    const d0 = window.KYC_DRAFT || {};
    const fname = (d0.fname || g('kycFirst')).trim(), lname = (d0.lname || g('kycLast')).trim();
    const dob = d0.dob || g('kycDob'), country = d0.country || g('kycCountry');
    if (!KYC_IMG.selfie) return toast('Upload a selfie with the document and the date sheet.');
    try {
      await call('kyc', { fname, lname, dob, country, doc: KYC_IMG.doc || '', selfie: KYC_IMG.selfie });
      window.KYC_STEP = 3;
      window.KYC_DRAFT = null;
      window.KYC_REJECT = 0;
      toast('Sent for review — usually a few minutes.');
      renderPage();
    } catch (e) { err(e); }
  };

  window.clearNotifs = function () {
    const u = getUser();
    if (!u) { deviceClear(); renderNotifs(); updateBadge(); return; }
    u.notifs = [];
    if (window.Sync) window.Sync.state._clearNotifs = true;
    setUserRaw(u); renderNotifs(); updateBadge();
  };

  window.chatId = function () { const u = getUser(); return u ? u.email : (Sync.state.guest || null); };
  window.postSupport = function (key, text, name, email) {
    const h = { 'Content-Type': 'application/json', ...(window.Sync && Sync.auth ? Sync.auth() : {}) };
    if (String(key).startsWith('guest_') && window.Sync && Sync.state.guestToken) h['x-guest-token'] = Sync.state.guestToken;
    try {
      fetch('/api/support/notify', { method: 'POST', headers: h, body: JSON.stringify({ key, text, name, email }) }).catch(() => {});
    } catch (e) {}
  };
  const origToggle = window.toggleSupport;
  window.toggleSupport = function () {
    if (!getUser() && !Sync.state.guest) { Sync.ensureGuest().then(() => { supRender(); origToggle(); }); return; }
    origToggle();
  };
  if (window.Sync) Sync.ensureGuest();

  const esc2 = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  window.depositHistHtml = function () {
    const u = getUser(), d = (u && u.deposits) || [];
    if (!d.length) return '<p class="muted">No deposits yet.</p>';
    return d.map((x) => '<div class="hist-item"><span>⬇ Deposit <b>' + fmtCoin(x.amt) + ' ' + esc2(x.coin) + '</b><br><span class="muted" style="font-size:11px">' + esc2(x.time) + '</span></span><span class="st done">' + esc2(String(x.status || 'completed').toUpperCase()) + '</span></div>').join('');
  };
  window.wdHistHtml = function () {
    const u = getUser(), w = (u && u.wd) || [];
    if (!w.length) return '<p class="muted">No withdrawal requests yet.</p>';
    return w.map((x) => '<div class="hist-item"><span>⬆ Withdraw <b>' + fmtCoin(x.amt) + ' ' + esc2(String(x.coin).split(' | ')[0]) + '</b> → ' + esc2(String(x.addr).slice(0, 10)) + '…' + esc2(String(x.addr).slice(-5)) + '<br><span class="muted" style="font-size:11px">' + esc2(x.time) + '</span></span><span class="st ' + (x.status === 'completed' ? 'done' : x.status === 'rejected' ? 'rej' : 'proc') + '">' + esc2(String(x.status).toUpperCase()) + '</span></div>').join('');
  };

  window.resetPrice = function (pair) {
    pair = String(pair || currentPair).toUpperCase();
    if (pair.slice(-4) !== 'USDT') pair += 'USDT';
    delete PRICE_OVERRIDE[pair]; delete SHIFT[pair]; delete MARKUP_OFF[pair]; saveMarkupOff();
    fetch('/api/price/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol: pair }) })
      .then((r) => r.json())
      .then((d) => { if (d.ok) { toast('Цена возвращена'); Sync.boot(); } else toast('Только для админа'); })
      .catch(() => {});
  };

})();