/* Trang quản trị cửa hàng */
(function () {
  'use strict';
  const C = window.Common;
  const { vnd, esc, toast, copyText, fmtDateTime, fmtTime, todayVN, compressImage, downloadBlob, loadImage } = C;

  const $root = document.getElementById('root');
  const $modalRoot = document.getElementById('modal-root');
  const PLACEHOLDER = 'data:image/svg+xml,' + encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 4 3'><rect width='4' height='3' fill='#eef0f3'/><text x='2' y='1.9' font-size='1.1' text-anchor='middle'>📷</text></svg>"
  );
  const STATUS = {
    new: { label: 'Mới', cls: 'danger' },
    pending_payment: { label: 'Chờ thanh toán', cls: 'warn' },
    confirmed: { label: 'Đã xác nhận / Đã thu tiền', cls: 'info' },
    preparing: { label: 'Đang làm', cls: 'brand' },
    completed: { label: 'Hoàn thành', cls: 'ok' },
    cancelled: { label: 'Hủy', cls: '' },
  };
  const NEXT = {
    new: ['pending_payment', 'Chuyển chờ thanh toán'],
    pending_payment: ['confirmed', '✅ Xác nhận đã thu tiền'],
    confirmed: ['preparing', '👨‍🍳 Bắt đầu làm'],
    preparing: ['completed', '🎉 Hoàn thành'],
  };
  const PAY = { unpaid: ['Chưa thanh toán', 'danger'], reported: ['Khách báo đã CK', 'warn'], paid: ['Đã thu tiền', 'ok'] };
  const FUL = { dine_in: '🍽️ Tại quán', takeaway: '🥡 Mang về', delivery: '🛵 Giao hàng' };

  const NAV = [
    ['orders', '🧾', 'Đơn hàng'],
    ['shifts', '⏱️', 'Ca làm việc'],
    ['menu', '🍜', 'Thực đơn'],
    ['modifiers', '🧂', 'Gia vị & Phụ kiện'],
    ['costs', '💰', 'Giá vốn'],
    ['reports', '📊', 'Báo cáo'],
    ['qr', '🔳', 'QR & Link menu'],
    ['notify', '🔔', 'Chuông báo đơn'],
    ['users', '👥', 'Nhân viên'],
    ['settings', '⚙️', 'Cài đặt'],
  ];
  // Quyền "Tiểu nhị": chỉ đơn hàng, ca làm việc và chuông báo của mình
  const STAFF_VIEWS = ['orders', 'shifts', 'notify'];
  const navItems = () => NAV.filter((n) => S.me?.role === 'owner' || STAFF_VIEWS.includes(n[0]));

  const S = {
    token: localStorage.getItem('fnb_admin_token') || '',
    username: localStorage.getItem('fnb_admin_user') || '',
    store: null,
    view: 'orders',
    timers: [],
    lastOrderId: Number(localStorage.getItem('fnb_last_order_id') || 0),
    awaiting: 0,
    rung: new Set(),
    me: null,
  };

  async function api(path, opts = {}) {
    try {
      return await C.api(`/api/admin${path}`, { ...opts, token: S.token });
    } catch (e) {
      if (e.status === 401 && path !== '/login') {
        logout(false);
        toast(e.message, 'error');
      }
      throw e;
    }
  }
  const safe = (fn) => async (...a) => {
    try {
      return await fn(...a);
    } catch (e) {
      if (e.status !== 401) toast(e.message, 'error');
    }
  };

  function logout(clear = true) {
    S.token = '';
    localStorage.removeItem('fnb_admin_token');
    S.timers.forEach(clearInterval);
    S.timers = [];
    S.es?.close();
    S.sseOk = false;
    if (clear) location.hash = '';
    renderLogin();
  }

  // ================= Đăng nhập =================
  function renderLogin() {
    $root.innerHTML = `<div class="login-wrap"><form class="card login-card stack" id="login">
      <div style="text-align:center;font-size:2.5rem">🏪</div>
      <h1 style="text-align:center;font-size:1.3rem">Đăng nhập quản trị</h1>
      <label class="field"><span>Tài khoản</span><input class="input" name="username" autocomplete="username" required value="${esc(S.username)}"></label>
      <label class="field"><span>Mật khẩu</span><input class="input" type="password" name="password" autocomplete="current-password" required></label>
      <button class="btn btn-primary btn-lg btn-block">Đăng nhập</button>
      <a href="/" class="small" style="text-align:center;display:block">← Về trang menu khách</a>
    </form></div>`;
    const f = $root.querySelector('#login');
    (S.username ? f.password : f.username).focus();
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = f.querySelector('button');
      btn.disabled = true;
      try {
        const r = await C.api('/api/admin/login', { method: 'POST', body: { username: f.username.value, password: f.password.value } });
        Ringer.unlock();
        S.token = r.token;
        S.username = r.username;
        localStorage.setItem('fnb_admin_token', r.token);
        localStorage.setItem('fnb_admin_user', r.username);
        start();
      } catch (err) {
        toast(err.message, 'error');
        btn.disabled = false;
      }
    });
  }

  // ================= Khung trang =================
  async function start() {
    try {
      await loadMe();
    } catch {
      return renderLogin();
    }
    if (!S.started) {
      window.addEventListener('hashchange', () => S.token && route());
      navigator.serviceWorker?.addEventListener('message', (e) => {
        if (e.data?.type === 'open-orders') location.hash = '#/orders';
        // Đơn đến qua Web Push khi kết nối trực tiếp đang mất → vẫn đổ chuông
        if (e.data?.type === 'push-order' && !S.sseOk) Ringer.ring({ id: `push-${e.data.data.code}`, code: e.data.data.code, title: e.data.data.title, short: e.data.data.body, created_at: new Date().toISOString() });
      });
      Ringer.onAck = (go) => { if (go) { if (location.hash !== '#/orders') location.hash = '#/orders'; else S.refreshOrders?.(true); } };
      Ringer.onChange = drawSoundBanner;
    }
    S.started = true;
    connectEvents();
    registerSW();
    // Dự phòng: kiểm tra đơn mới định kỳ (nếu kết nối trực tiếp bị chặn)
    pollNewOrders();
    S.timers.push(setInterval(pollNewOrders, 10000));
    route();
  }

  async function loadMe() {
    S.me = await api('/me');
    S.store = S.me.store;
    S.username = S.me.username;
    Ringer.configure(S.me.ring);
  }

  // ---------- Kết nối thời gian thực (SSE): đơn mới → đổ chuông ngay ----------
  function connectEvents() {
    S.es?.close();
    if (!window.EventSource) return;
    const es = new EventSource(`/api/admin/events?token=${encodeURIComponent(S.token)}`);
    S.es = es;
    es.onopen = () => { S.sseOk = true; drawLive(); };
    es.onerror = () => {
      S.sseOk = false;
      drawLive();
      if (!S.token) es.close();
    };
    es.addEventListener('order', (e) => {
      const o = JSON.parse(e.data);
      if (o.id) S.rung.add(o.id);
      Ringer.ring(o);
      toast(o.title, 'success');
      if (S.view === 'orders') S.refreshOrders?.(true);
      pollNewOrders();
    });
  }
  function drawLive() {
    document.querySelectorAll('[data-live]').forEach((el) => {
      el.classList.toggle('on', !!S.sseOk);
      el.title = S.sseOk ? 'Đang kết nối trực tiếp – chuông báo tức thì' : 'Mất kết nối trực tiếp – đang kiểm tra 10 giây/lần';
    });
  }
  function drawSoundBanner() {
    const el = document.getElementById('sound-banner');
    if (el) el.classList.toggle('hidden', Ringer.unlocked);
  }

  async function registerSW() {
    if (!('serviceWorker' in navigator)) return null;
    try {
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/admin' });
      const sub = await reg.pushManager?.getSubscription();
      Ringer.pushActive = !!sub;
      if (sub) api('/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } }).catch(() => {});
      return reg;
    } catch {
      return null;
    }
  }

  function layout() {
    const nav = navItems().map(([k, i, l]) => `<a href="#/${k}" data-nav="${k}" class="${S.view === k ? 'active' : ''}"><span>${i}</span>${l}${k === 'orders' ? '<span class="dot-count hidden" data-badge></span>' : ''}</a>`).join('');
    $root.innerHTML = `<div class="layout">
      <aside class="sidebar">
        <div class="brand">${S.store.logo ? `<img src="${esc(S.store.logo)}" alt="">` : '<span class="lf">🏪</span>'}<span>${esc(S.store.name)}</span></div>
        <nav class="nav">${nav}</nav>
        <div class="foot"><span class="live-dot" data-live></span> 👤 ${esc(S.me.display_name || S.username)} · <b>${S.me.role === 'owner' ? 'Chủ quán' : 'Tiểu nhị'}</b><br><a href="/" target="_blank" rel="noopener">Mở menu khách ↗</a> · <a href="#" id="logout">Đăng xuất</a></div>
      </aside>
      <div class="main">
        <nav class="mobile-nav">${nav}<a href="#" id="logout-m">🚪 Thoát</a></nav>
        <div class="sound-banner ${Ringer.unlocked ? 'hidden' : ''}" id="sound-banner" role="button">🔕 Chuông báo đơn đang tắt trên máy này (trình duyệt yêu cầu chạm 1 lần).<button class="btn btn-sm btn-primary">🔔 Bật chuông</button></div>
        <header class="topbar"><h1 id="page-title"></h1><div class="grow"></div><div id="page-actions" class="row wrap"></div></header>
        <section class="content" id="view"></section>
      </div>
    </div>`;
    $root.querySelector('#sound-banner').addEventListener('click', () => { Ringer.unlock(); toast('Đã bật chuông báo đơn trên máy này', 'success'); });
    drawLive();
    $root.querySelectorAll('#logout, #logout-m').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); logout(); }));
    updateBadge();
  }

  function route() {
    const v = location.hash.replace(/^#\/?/, '').split('?')[0] || 'orders';
    S.view = navItems().some((n) => n[0] === v) ? v : 'orders';
    S.viewTimers?.forEach(clearInterval);
    S.viewTimers = [];
    closeModal();
    layout();
    const title = NAV.find((n) => n[0] === S.view)[2];
    document.getElementById('page-title').textContent = title;
    const views = { orders: viewOrders, shifts: viewShifts, menu: viewMenu, modifiers: viewModifiers, costs: viewCosts, reports: viewReports, qr: viewQR, notify: viewNotify, users: viewUsers, settings: viewSettings };
    const $v = document.getElementById('view');
    $v.innerHTML = '<div class="spinner"></div>';
    safe(views[S.view])($v);
  }
  const setActions = (html) => (document.getElementById('page-actions').innerHTML = html);

  function updateBadge() {
    document.querySelectorAll('[data-badge]').forEach((b) => {
      b.textContent = S.awaiting;
      b.classList.toggle('hidden', !S.awaiting);
    });
    document.title = `${S.awaiting ? `(${S.awaiting}) ` : ''}Quản trị – ${S.store?.name || ''}`;
  }

  async function pollNewOrders() {
    try {
      const r = await api('/orders?status=active&limit=1');
      const prevAwait = S.awaiting;
      S.awaiting = (r.today_counts.new || 0) + r.awaiting_payment_confirm;
      if (r.latest_id > S.lastOrderId) {
        if (S.lastOrderId && !S.rung.has(r.latest_id)) {
          // Không nhận được qua kết nối trực tiếp → vẫn đổ chuông
          S.rung.add(r.latest_id);
          Ringer.ring({ id: r.latest_id, event: 'new_order', title: 'Tiểu nhị ơi! Có đơn hàng mới', short: 'Mở danh sách đơn để xem', created_at: new Date().toISOString() });
          if (S.view === 'orders') S.refreshOrders?.(true);
        }
        S.lastOrderId = r.latest_id;
        localStorage.setItem('fnb_last_order_id', r.latest_id);
      } else if (S.awaiting > prevAwait && S.view === 'orders') {
        S.refreshOrders?.();
      }
      updateBadge();
    } catch {
      /* bỏ qua */
    }
  }

  // ================= Modal =================
  function openModal({ title, body, foot = '', wide = false, onOpen }) {
    $modalRoot.innerHTML = `<div class="modal-backdrop"><div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" data-close aria-label="Đóng">✕</button></div>
      <div class="modal-body">${body}</div>${foot ? `<div class="modal-foot">${foot}</div>` : ''}</div></div>`;
    const m = $modalRoot.querySelector('.modal');
    $modalRoot.querySelector('.modal-backdrop').addEventListener('mousedown', (e) => e.target === e.currentTarget && closeModal());
    m.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeModal));
    onOpen?.(m);
    m.querySelector('input:not([type=hidden]):not([type=file]), textarea, select')?.focus();
    return m;
  }
  function closeModal() {
    $modalRoot.innerHTML = '';
  }
  document.addEventListener('keydown', (e) => e.key === 'Escape' && closeModal());

  const sw = (name, checked, label = '', attrs = '') =>
    `<label class="switch"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''} ${attrs}><span class="track"></span>${label ? `<span>${label}</span>` : ''}</label>`;

  /** Ô chọn ảnh: nén ở trình duyệt → upload → trả URL; có xem trước, thay, xóa. */
  function imagePicker(name, url, { square = false, hint = 'JPG/PNG/WEBP, tự động nén' } = {}) {
    return `<div class="img-drop ${square ? 'square' : ''}" data-picker="${name}">
      <img src="${esc(url || PLACEHOLDER)}" alt="Xem trước">
      <div class="stack grow" style="min-width:0">
        <input type="hidden" name="${name}" value="${esc(url || '')}">
        <div class="row wrap">
          <label class="btn btn-sm">📷 ${url ? 'Thay ảnh' : 'Chọn ảnh'}<input type="file" accept="image/*" hidden></label>
          <button type="button" class="btn btn-sm btn-danger ${url ? '' : 'hidden'}" data-remove>Xóa ảnh</button>
        </div>
        <div class="small muted" data-info>${hint}</div>
      </div></div>`;
  }
  function bindImagePickers(scope, opts = {}) {
    scope.querySelectorAll('[data-picker]').forEach((box) => {
      const hidden = box.querySelector('input[type=hidden]');
      const img = box.querySelector('img');
      const info = box.querySelector('[data-info]');
      const rm = box.querySelector('[data-remove]');
      box.querySelector('input[type=file]').addEventListener('change', async (e) => {
        const file = e.target.files[0];
        e.target.value = '';
        if (!file) return;
        try {
          info.textContent = 'Đang nén ảnh...';
          const small = await compressImage(file, opts);
          const fd = new FormData();
          fd.append('image', small);
          info.textContent = 'Đang tải lên...';
          const r = await api('/uploads', { method: 'POST', form: fd });
          hidden.value = r.url;
          img.src = r.url;
          rm.classList.remove('hidden');
          info.textContent = `✅ Đã tải lên (${Math.round(file.size / 1024)}KB → ${Math.round(r.size / 1024)}KB). Nhớ bấm Lưu.`;
        } catch (err) {
          info.textContent = `❌ ${err.message}`;
        }
      });
      rm.addEventListener('click', () => {
        hidden.value = '';
        img.src = PLACEHOLDER;
        rm.classList.add('hidden');
        info.textContent = 'Đã gỡ ảnh. Nhớ bấm Lưu.';
      });
    });
  }

  // ======================================================
  // ĐƠN HÀNG
  // ======================================================
  async function viewOrders($v) {
    const f = { status: 'active', from: todayVN(), to: todayVN(), q: '' };
    setActions(`<button class="btn btn-sm" id="new-order">➕ Tạo đơn tại quầy</button>`);
    $v.innerHTML = `
      <div class="filters">
        <label class="field"><span>Từ ngày</span><input type="date" class="input" id="f-from" value="${f.from}"></label>
        <label class="field"><span>Đến ngày</span><input type="date" class="input" id="f-to" value="${f.to}"></label>
        <label class="field grow"><span>Tìm kiếm</span><input class="input" id="f-q" placeholder="Mã đơn, tên, SĐT, số bàn..."></label>
        <button class="btn" id="f-refresh">🔄 Làm mới</button>
      </div>
      <div class="status-tabs" id="tabs"></div>
      <div id="shift-info" class="small muted" style="margin:8px 0 12px"></div>
      <div class="grid grid-auto" id="orders"></div>`;
    const known = new Set();
    let first = true;

    async function load(flashNew = false) {
      const qs = new URLSearchParams({ from: f.from, to: f.to, q: f.q, limit: 200 });
      const r = await api(`/orders?${qs}`);
      const all = r.orders;
      const counts = { active: 0, all: all.length };
      for (const o of all) {
        counts[o.status] = (counts[o.status] || 0) + 1;
        if (!['completed', 'cancelled'].includes(o.status)) counts.active++;
      }
      const tabs = [['active', 'Đang xử lý'], ['new', 'Mới'], ['pending_payment', 'Chờ thanh toán'], ['confirmed', 'Đã thu tiền'], ['preparing', 'Đang làm'], ['completed', 'Hoàn thành'], ['cancelled', 'Hủy'], ['all', 'Tất cả']];
      $v.querySelector('#tabs').innerHTML = tabs
        .map(([k, l]) => `<button class="chip ${f.status === k ? 'active' : ''}" data-st="${k}">${l}<span class="n">${counts[k] || 0}</span></button>`)
        .join('');
      const list = all.filter((o) => f.status === 'all' || (f.status === 'active' ? !['completed', 'cancelled'].includes(o.status) : o.status === f.status));
      // Đơn khách báo đã CK lên đầu
      list.sort((a, b) => (b.payment_status === 'reported') - (a.payment_status === 'reported') || b.id - a.id);
      $v.querySelector('#orders').innerHTML = list.length
        ? list.map((o) => orderCard(o, flashNew && !first && !known.has(o.id))).join('')
        : '<div class="empty card">Không có đơn nào phù hợp.</div>';
      all.forEach((o) => known.add(o.id));
      first = false;
    }
    S.refreshOrders = safe(load);

    $v.querySelector('#tabs').addEventListener('click', (e) => {
      const b = e.target.closest('[data-st]');
      if (!b) return;
      f.status = b.dataset.st;
      S.refreshOrders();
    });
    $v.querySelector('#f-from').addEventListener('change', (e) => { f.from = e.target.value; if (f.to < f.from) { f.to = f.from; $v.querySelector('#f-to').value = f.to; } S.refreshOrders(); });
    $v.querySelector('#f-to').addEventListener('change', (e) => { f.to = e.target.value; S.refreshOrders(); });
    $v.querySelector('#f-q').addEventListener('input', C.debounce((e) => { f.q = e.target.value; S.refreshOrders(); }, 300));
    $v.querySelector('#f-refresh').addEventListener('click', () => S.refreshOrders());
    document.getElementById('new-order').addEventListener('click', () => counterOrderModal(() => S.refreshOrders(true)));

    $v.querySelector('#orders').addEventListener('click', safe(async (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const id = Number(b.closest('[data-order]').dataset.order);
      const act = b.dataset.act;
      if (act === 'detail') return orderDetail(id);
      if (act === 'print') return printOrder(id);
      if (act === 'shipcopy' || act === 'shipshare') {
        const text = shipText(await api(`/orders/${id}`));
        if (act === 'shipshare') return navigator.share({ title: 'Đơn giao hàng', text }).catch(() => {});
        return copyText(text, 'Đã sao chép thông tin ship – dán vào Zalo / app giao hàng');
      }
      let body;
      if (act === 'status') body = { status: b.dataset.to };
      if (act === 'paid') body = { payment_status: 'paid' };
      if (act === 'cancel') {
        if (!confirm('Hủy đơn này?')) return;
        body = { status: 'cancelled' };
      }
      b.disabled = true;
      await api(`/orders/${id}`, { method: 'PATCH', body });
      toast('Đã cập nhật đơn', 'success');
      await load();
      pollNewOrders();
    }));
    $v.querySelector('#orders').addEventListener('change', safe(async (e) => {
      const sel = e.target.closest('select[data-set-status]');
      if (!sel || !sel.value) return;
      const id = Number(sel.closest('[data-order]').dataset.order);
      await api(`/orders/${id}`, { method: 'PATCH', body: { status: sel.value } });
      toast('Đã cập nhật trạng thái', 'success');
      await load();
      pollNewOrders();
    }));
    api('/shifts?limit=1').then((sh) => {
      const el = $v.querySelector('#shift-info');
      if (!el) return;
      el.innerHTML = sh.open
        ? `⏱️ Ca đang mở: <b>${esc(sh.open.name)}</b> từ ${fmtTime(sh.open.opened_at)} · ${sh.open.summary.orders} đơn · ${vnd(sh.open.summary.revenue)}`
        : `⏱️ Chưa mở ca – đơn mới tự gắn theo khung giờ: <b>${esc(sh.current.shift_name)}</b>. <a href="#/shifts">Mở ca</a>`;
    }).catch(() => {});
    await load();
    S.viewTimers.push(setInterval(() => S.refreshOrders(true), 15000));
  }

  // ---------- Hẹn giờ & giao hàng ----------
  const pad2 = (n) => String(n).padStart(2, '0');
  const vnWall = (ms) => new Date(ms + 7 * 3600 * 1000);
  function whenText(iso) {
    const t = vnWall(Date.parse(iso));
    const key = (w) => w.toISOString().slice(0, 10);
    const today = key(vnWall(Date.now()));
    const tomorrow = key(vnWall(Date.now() + 86400000));
    const day = key(t) === today ? 'hôm nay' : key(t) === tomorrow ? 'ngày mai' : `${pad2(t.getUTCDate())}/${pad2(t.getUTCMonth() + 1)}`;
    return `${pad2(t.getUTCHours())}:${pad2(t.getUTCMinutes())} ${day}`;
  }
  /** Còn bao nhiêu phút tới giờ hẹn (âm = trễ) */
  const minutesLeft = (iso) => Math.round((Date.parse(iso) - Date.now()) / 60000);
  const fullAddr = (o) => o.full_address || [o.address, o.ward].filter(Boolean).join(', ');
  const mapsPlace = (o) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(o.geo || fullAddr(o))}`;
  const mapsRoute = (o) =>
    `https://www.google.com/maps/dir/?api=1${S.store?.address ? `&origin=${encodeURIComponent(S.store.address)}` : ''}&destination=${encodeURIComponent(o.geo || fullAddr(o))}&travelmode=driving`;
  const codAmount = (o) => (o.payment_status === 'paid' ? 0 : o.total);

  function whenBadge(o) {
    if (o.fulfillment === 'dine_in') return '';
    const verb = o.fulfillment === 'delivery' ? 'Giao' : 'Khách lấy';
    if (!o.scheduled_at) return `<span class="when-badge">⚡ ${verb} sớm nhất</span>`;
    const left = minutesLeft(o.scheduled_at);
    const active = !['completed', 'cancelled'].includes(o.status);
    const cls = active && left <= 30 ? (left < 0 ? 'late' : 'soon') : '';
    const extra = active ? (left < 0 ? ` · trễ ${-left} phút` : left <= 120 ? ` · còn ${left} phút` : '') : '';
    return `<span class="when-badge ${cls}">⏰ ${verb} lúc <b>${esc(whenText(o.scheduled_at))}</b>${extra}</span>`;
  }

  function shipBlock(o, withActions = true) {
    if (o.fulfillment !== 'delivery') return '';
    const cod = codAmount(o);
    return `<div class="ship-box">
      <div>📍 <b>${esc(fullAddr(o))}</b>${o.geo ? ' <span class="badge ok" title="Khách đã gắn vị trí GPS">GPS</span>' : ''}</div>
      ${o.address_note ? `<div>📝 ${esc(o.address_note)}</div>` : ''}
      ${o.recipient_name || o.recipient_phone ? `<div>👤 Người nhận: <b>${esc(o.recipient_name || o.customer_name)}</b>${o.recipient_phone ? ` · <a href="tel:${esc(o.recipient_phone)}">${esc(o.recipient_phone)}</a>` : ''}</div>` : ''}
      <div>💵 ${cod ? `Thu hộ (COD): <b>${vnd(cod)}</b>` : '<b>Đã thanh toán</b> – shipper không thu tiền'}</div>
      ${withActions ? `<div class="row wrap" style="gap:6px;margin-top:6px">
        <a class="btn btn-sm" href="${mapsRoute(o)}" target="_blank" rel="noopener">🗺️ Chỉ đường</a>
        <button class="btn btn-sm" data-act="shipcopy">📋 Sao chép thông tin ship</button>
        ${navigator.share ? '<button class="btn btn-sm" data-act="shipshare">📤 Gửi shipper</button>' : ''}
      </div>` : ''}
    </div>`;
  }

  /** Nội dung gửi shipper / dán vào app giao hàng */
  function shipText(o) {
    const st = S.store || {};
    const cod = codAmount(o);
    const items = o.items.map((i) => `${i.qty}× ${i.name}`).join(', ');
    return [
      `🛵 ĐƠN GIAO #${o.code} – ${st.name || ''}`,
      `📦 Lấy hàng: ${[st.name, st.address, st.phone].filter(Boolean).join(' – ')}`,
      `📍 Giao đến: ${fullAddr(o)}`,
      o.address_note ? `📝 Ghi chú: ${o.address_note}` : '',
      o.geo ? `🗺️ Vị trí khách: https://maps.google.com/?q=${o.geo}` : `🗺️ Bản đồ: ${mapsPlace(o)}`,
      `👤 Người nhận: ${o.recipient_name || o.customer_name} – ${o.recipient_phone || o.phone}`,
      `⏰ Giờ giao: ${o.scheduled_at ? whenText(o.scheduled_at) : 'Sớm nhất có thể'}`,
      `🍱 Hàng: ${items}`,
      cod ? `💵 THU HỘ (COD): ${vnd(cod)}` : '💵 Đã thanh toán – KHÔNG thu tiền khách',
    ].filter(Boolean).join('\n');
  }

  function orderCard(o, flash) {
    const st = STATUS[o.status];
    const [payL, payC] = PAY[o.payment_status];
    const next = NEXT[o.status];
    return `<article class="order-card st-${o.status} ${flash ? 'flash' : ''}" data-order="${o.id}">
      <div class="row between wrap">
        <span class="code">#${o.code}</span>
        <span class="row" style="gap:6px"><span class="badge ${st.cls}">${st.label}</span><span class="badge ${payC}">${payL}</span></span>
      </div>
      <div class="small"><b>${FUL[o.fulfillment]}</b>${o.table_no ? ` · <b>Bàn ${esc(o.table_no)}</b>` : ''} · ${fmtDateTime(o.created_at)} · ${esc(o.shift_name)}${o.source === 'qr' ? ' · QR' : o.source === 'admin' ? ' · Tại quầy' : ' · Link'}</div>
      <div class="small">👤 <b>${esc(o.customer_name)}</b> · <a href="tel:${esc(o.phone)}">${esc(o.phone)}</a></div>
      ${whenBadge(o)}
      ${shipBlock(o)}
      <div class="order-items">
        ${o.items.map((i) => `<div class="it"><div class="row between"><b>${i.qty} × ${esc(i.name)}</b><span>${vnd(i.line_total)}</span></div>
          ${i.options.map((op) => `<div class="op">+ ${esc(op.group_name)}: ${esc(op.option_name)}${op.price ? ` (${vnd(op.price)})` : ''}</div>`).join('')}
          ${i.note ? `<div class="nt">📝 ${esc(i.note)}</div>` : ''}</div>`).join('')}
      </div>
      ${o.note ? `<div class="small" style="background:var(--warn-soft);padding:8px;border-radius:8px">📝 <b>Ghi chú:</b> ${esc(o.note)}</div>` : ''}
      <div class="row between"><span class="muted small">Tổng</span><b style="font-size:1.2rem">${vnd(o.total)}</b></div>
      <div class="row wrap" style="gap:6px">
        ${o.payment_status !== 'paid' && o.status !== 'cancelled' && o.status !== 'pending_payment' ? '<button class="btn btn-sm btn-ok" data-act="paid">💵 Đã thu tiền</button>' : ''}
        ${next ? `<button class="btn btn-sm btn-primary" data-act="status" data-to="${next[0]}">${next[1]}</button>` : ''}
        <select class="input btn-sm" data-set-status style="width:auto;min-height:36px;padding:4px 8px" aria-label="Đổi trạng thái">
          <option value="">Đổi trạng thái…</option>
          ${Object.entries(STATUS).filter(([k]) => k !== o.status).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}
        </select>
        <button class="btn btn-sm btn-ghost" data-act="detail">Chi tiết</button>
        <button class="btn btn-sm btn-ghost" data-act="print">🖨️</button>
        ${!['cancelled', 'completed'].includes(o.status) ? '<button class="btn btn-sm btn-ghost" style="color:var(--danger)" data-act="cancel">Hủy</button>' : ''}
      </div>
    </article>`;
  }

  async function orderDetail(id) {
    const o = await api(`/orders/${id}`);
    openModal({
      title: `Đơn #${o.code}`,
      body: `<div class="stack">
        <div class="row wrap"><span class="badge ${STATUS[o.status].cls}">${STATUS[o.status].label}</span><span class="badge ${PAY[o.payment_status][1]}">${PAY[o.payment_status][0]}</span></div>
        <div>${FUL[o.fulfillment]}${o.table_no ? ` · Bàn ${esc(o.table_no)}` : ''} · Ca: ${esc(o.shift_name)} · Ngày ${o.business_date}</div>
        <div>👤 ${esc(o.customer_name)} · ${esc(o.phone)}</div>
        ${whenBadge(o)}
        ${shipBlock(o, false)}
        ${o.fulfillment === 'delivery' ? `<div class="row wrap" style="gap:6px"><a class="btn btn-sm" href="${mapsRoute(o)}" target="_blank" rel="noopener">🗺️ Chỉ đường từ quán</a><button class="btn btn-sm" id="d-shipcopy">📋 Sao chép thông tin ship</button></div>` : ''}
        <div class="order-items">${o.items.map((i) => `<div class="it"><div class="row between"><b>${i.qty} × ${esc(i.name)}</b><span>${vnd(i.line_total)}</span></div>
          <div class="op">Giá món ${vnd(i.unit_price)} + phụ kiện ${vnd(i.options_price)} = ${vnd(i.unit_price + i.options_price)} / phần</div>
          ${i.options.map((op) => `<div class="op">+ ${esc(op.group_name)}: ${esc(op.option_name)} (${vnd(op.price)})</div>`).join('')}
          ${i.note ? `<div class="nt">📝 ${esc(i.note)}</div>` : ''}</div>`).join('')}</div>
        ${o.note ? `<div>📝 ${esc(o.note)}</div>` : ''}
        <div class="total-row"><span>Tổng cộng</span><strong>${vnd(o.total)}</strong></div>
        <h4 style="margin:8px 0 0">Lịch sử</h4>
        <ul class="small" style="margin:0;padding-left:18px">${o.events.map((e) => `<li>${fmtDateTime(e.created_at)} – ${esc(e.detail)}</li>`).join('')}</ul>
        <div class="small muted">Link khách xem đơn: <a href="/#/order/${o.code}" target="_blank">/#/order/${o.code}</a></div>
      </div>`,
    });
    document.getElementById('d-shipcopy')?.addEventListener('click', () => copyText(shipText(o), 'Đã sao chép thông tin ship'));
  }

  async function printOrder(id) {
    const o = await api(`/orders/${id}`);
    const w = window.open('', '_blank', 'width=380,height=640');
    if (!w) return toast('Trình duyệt chặn cửa sổ in', 'error');
    w.document.write(`<html><head><title>${o.code}</title><style>body{font:14px monospace;padding:8px;width:280px}h2,p{margin:4px 0}hr{border:0;border-top:1px dashed #000}.r{display:flex;justify-content:space-between}</style></head><body>
      <h2 style="text-align:center">${esc(S.store.name)}</h2><p style="text-align:center">${esc(S.store.phone)}</p><hr>
      <p><b>#${o.code}</b> ${fmtDateTime(o.created_at)}</p><p>${FUL[o.fulfillment]}${o.table_no ? ` - Bàn ${esc(o.table_no)}` : ''}</p>
      <p>${esc(o.customer_name)} - ${esc(o.phone)}</p>
      ${o.scheduled_at ? `<p><b>${o.fulfillment === 'delivery' ? 'GIAO' : 'LẤY'} LÚC: ${esc(whenText(o.scheduled_at))}</b></p>` : ''}
      ${o.fulfillment === 'delivery' ? `<p><b>Giao đến:</b> ${esc(fullAddr(o))}</p>${o.address_note ? `<p>(${esc(o.address_note)})</p>` : ''}${o.recipient_name || o.recipient_phone ? `<p>Người nhận: ${esc(o.recipient_name || o.customer_name)} ${esc(o.recipient_phone)}</p>` : ''}<p><b>${codAmount(o) ? `THU HỘ: ${vnd(codAmount(o))}` : 'ĐÃ THANH TOÁN'}</b></p>` : ''}<hr>
      ${o.items.map((i) => `<div class="r"><b>${i.qty}x ${esc(i.name)}</b><span>${vnd(i.line_total)}</span></div>${i.options.map((op) => `<div>&nbsp; + ${esc(op.option_name)}</div>`).join('')}${i.note ? `<div>&nbsp; * ${esc(i.note)}</div>` : ''}`).join('')}
      <hr>${o.note ? `<p>Ghi chú: ${esc(o.note)}</p><hr>` : ''}<div class="r"><b>TỔNG</b><b>${vnd(o.total)}</b></div><p>${PAY[o.payment_status][0]}</p>
      <script>window.onload=()=>{window.print();}<\/script></body></html>`);
    w.document.close();
  }

  async function counterOrderModal(done) {
    const menu = await C.api('/api/menu');
    const cart = [];
    const m = openModal({
      title: 'Tạo đơn tại quầy',
      wide: true,
      body: `<div class="grid grid-2">
        <div class="stack">
          <label class="field"><span>Chọn món</span><select class="input" id="co-prod">${menu.products.filter((p) => p.available).map((p) => `<option value="${p.id}">${esc(p.name)} – ${vnd(p.price)}</option>`).join('')}</select></label>
          <div id="co-groups"></div>
          <div class="row"><label class="field" style="width:100px"><span>SL</span><input class="input" type="number" id="co-qty" value="1" min="1" max="99"></label>
          <label class="field grow"><span>Ghi chú món</span><input class="input" id="co-note"></label></div>
          <button class="btn" id="co-add" type="button">➕ Thêm vào đơn</button>
        </div>
        <form class="stack" id="co-form">
          <div id="co-lines" class="order-items"><div class="muted small">Chưa có món</div></div>
          <label class="field"><span>Hình thức</span><select class="input" name="fulfillment"><option value="dine_in">Tại quán</option><option value="takeaway">Mang về</option><option value="delivery">Giao hàng</option></select></label>
          <div class="row"><label class="field grow"><span>Tên khách</span><input class="input" name="customer_name" value="Khách tại quầy"></label>
          <label class="field grow"><span>SĐT</span><input class="input" name="phone" value="0900000000"></label></div>
          <div class="row"><label class="field grow"><span>Bàn</span><input class="input" name="table_no"></label>
          <label class="field grow"><span>Hẹn giờ lấy / giao (bỏ trống = sớm nhất)</span><input class="input" type="datetime-local" name="scheduled"></label></div>
          <div class="row"><label class="field grow"><span>Địa chỉ (nếu giao)</span><input class="input" name="address" placeholder="Số nhà, đường"></label>
          <label class="field grow"><span>Phường / Xã</span><input class="input" name="ward"></label></div>
          <label class="field"><span>Hướng dẫn cho shipper</span><input class="input" name="address_note" placeholder="Tòa nhà, tầng, cổng..."></label>
          <label class="check"><input type="checkbox" name="paid" checked> Đã thu tiền mặt</label>
        </form></div>`,
      foot: '<button class="btn" data-close>Đóng</button><button class="btn btn-primary" id="co-save">Tạo đơn</button>',
    });
    const prodSel = m.querySelector('#co-prod');
    const drawGroups = () => {
      const p = menu.products.find((x) => x.id === Number(prodSel.value));
      m.querySelector('#co-groups').innerHTML = (p?.group_ids || []).map((gid) => {
        const g = menu.groups[gid];
        return `<div class="field"><span>${esc(g.name)}${g.required ? ' <span class="req">*</span>' : ''}</span><div class="check-grid">${g.options.filter((o) => o.available).map((o) => `<label class="check"><input type="${g.type === 'single' ? 'radio' : 'checkbox'}" name="cg${g.id}" value="${o.id}" ${o.is_default ? 'checked' : ''}>${esc(o.name)}${o.price ? ` +${vnd(o.price)}` : ''}</label>`).join('')}</div></div>`;
      }).join('');
    };
    const drawLines = () => {
      m.querySelector('#co-lines').innerHTML = cart.length ? cart.map((l, i) => `<div class="it row between"><span>${l.qty} × ${esc(l.label)}</span><button class="btn btn-sm btn-ghost" data-rm="${i}">✕</button></div>`).join('') : '<div class="muted small">Chưa có món</div>';
    };
    prodSel.addEventListener('change', drawGroups);
    drawGroups();
    m.querySelector('#co-lines').addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) { cart.splice(Number(b.dataset.rm), 1); drawLines(); } });
    m.querySelector('#co-add').addEventListener('click', () => {
      const p = menu.products.find((x) => x.id === Number(prodSel.value));
      const option_ids = [...m.querySelectorAll('#co-groups input:checked')].map((i) => Number(i.value));
      const names = option_ids.map((id) => Object.values(menu.groups).flatMap((g) => g.options).find((o) => o.id === id)?.name).filter(Boolean);
      cart.push({ product_id: p.id, qty: Number(m.querySelector('#co-qty').value) || 1, option_ids, note: m.querySelector('#co-note').value, label: `${p.name}${names.length ? ` (${names.join(', ')})` : ''}` });
      drawLines();
    });
    m.querySelector('#co-save').addEventListener('click', safe(async () => {
      const f = m.querySelector('#co-form');
      if (!cart.length) return toast('Chưa có món', 'error');
      // datetime-local là giờ của máy quầy (ở Việt Nam) → đổi sang ISO theo giờ VN
      const sched = f.scheduled.value ? new Date(Date.parse(`${f.scheduled.value}:00Z`) - 7 * 3600 * 1000).toISOString() : null;
      const o = await api('/orders', {
        method: 'POST',
        body: {
          customer_name: f.customer_name.value, phone: f.phone.value, fulfillment: f.fulfillment.value, table_no: f.table_no.value,
          address: f.address.value, ward: f.ward.value, address_note: f.address_note.value, scheduled_at: sched, items: cart,
        },
      });
      if (f.paid.checked) await api(`/orders/${o.id}`, { method: 'PATCH', body: { payment_status: 'paid' } });
      toast(`Đã tạo đơn ${o.code}`, 'success');
      closeModal();
      done?.();
    }));
  }

  // ======================================================
  // CA LÀM VIỆC
  // ======================================================
  async function viewShifts($v) {
    const r = await api('/shifts?limit=60');
    setActions('');
    const tplRows = (r.templates || []).map((t, i) => tplRow(t, i)).join('');
    $v.innerHTML = `<div class="grid grid-2">
      <div class="card stack">
        <h2 style="font-size:1.1rem">Ca hiện tại</h2>
        ${r.open
          ? `<div class="status-banner ok">🟢 Đang mở: ${esc(r.open.name)} (từ ${fmtDateTime(r.open.opened_at)} bởi ${esc(r.open.opened_by)})</div>
             <div class="grid grid-3">
              <div class="kpi card"><div class="k">Số đơn</div><div class="v">${r.open.summary.orders}</div></div>
              <div class="kpi card"><div class="k">Hoàn thành / Hủy</div><div class="v">${r.open.summary.completed}/${r.open.summary.cancelled}</div></div>
              <div class="kpi card rev"><div class="k">Doanh thu</div><div class="v">${vnd(r.open.summary.revenue)}</div></div>
             </div>
             <label class="field"><span>Ghi chú đóng ca (tiền mặt, bàn giao...)</span><textarea class="input" id="close-note"></textarea></label>
             <button class="btn btn-danger btn-lg" id="close-shift">🔒 Đóng ca</button>`
          : `<div class="status-banner info">Chưa mở ca. Đơn sẽ tự gắn theo khung giờ: <b>${esc(r.current.shift_name)}</b></div>
             <label class="field"><span>Chọn ca để mở</span><select class="input" id="open-name">
               ${r.templates.map((t) => `<option ${t.name === r.current.shift_name ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
               <option value="__custom">Ca khác (tự nhập)…</option></select></label>
             <input class="input hidden" id="open-custom" placeholder="Tên ca, ví dụ: Ca đêm">
             <label class="field"><span>Ghi chú mở ca</span><input class="input" id="open-note" placeholder="Tiền đầu ca, nhân viên..."></label>
             <button class="btn btn-ok btn-lg" id="open-shift">▶️ Mở ca</button>`}
        <p class="small muted" style="margin:0">Khi có ca đang mở, mọi đơn mới gắn vào ca đó. Khi không mở ca, hệ thống tự gắn đơn theo khung giờ cấu hình bên cạnh.</p>
      </div>
      <form class="card stack" id="tpl-form">
        <h2 style="font-size:1.1rem">Khung giờ ca (tự động)</h2>
        <div id="tpl-rows" class="stack">${tplRows}</div>
        <div class="row"><button type="button" class="btn btn-sm" id="tpl-add">➕ Thêm ca</button><div class="grow"></div><button class="btn btn-primary">Lưu khung giờ</button></div>
      </form>
    </div>
    <div class="section-title" style="margin-top:20px"><h2>Lịch sử ca</h2></div>
    <div class="table-wrap"><table class="tbl"><thead><tr><th>Ngày</th><th>Ca</th><th>Mở</th><th>Đóng</th><th class="num">Đơn</th><th class="num">Hoàn thành</th><th class="num">Hủy</th><th class="num">Doanh thu</th><th>Ghi chú</th><th></th></tr></thead>
    <tbody>${r.list.map((s) => `<tr><td>${s.business_date}</td><td><b>${esc(s.name)}</b></td><td>${fmtTime(s.opened_at)} <span class="muted small">${esc(s.opened_by)}</span></td>
      <td>${s.closed_at ? fmtTime(s.closed_at) : '<span class="badge ok">Đang mở</span>'}</td><td class="num">${s.summary.orders}</td><td class="num">${s.summary.completed}</td><td class="num">${s.summary.cancelled}</td>
      <td class="num"><b>${vnd(s.summary.revenue)}</b></td><td class="small">${esc([s.opening_note, s.closing_note].filter(Boolean).join(' / '))}</td>
      <td><a class="btn btn-sm" href="#/reports" data-shift-report="${s.id}" data-date="${s.business_date}" data-name="${esc(s.name)}">Báo cáo</a></td></tr>`).join('') || '<tr><td colspan="10" class="empty">Chưa có ca nào</td></tr>'}</tbody></table></div>`;

    $v.querySelector('#open-name')?.addEventListener('change', (e) => $v.querySelector('#open-custom').classList.toggle('hidden', e.target.value !== '__custom'));
    $v.querySelector('#open-shift')?.addEventListener('click', safe(async () => {
      let name = $v.querySelector('#open-name').value;
      if (name === '__custom') name = $v.querySelector('#open-custom').value.trim();
      await api('/shifts/open', { method: 'POST', body: { name, note: $v.querySelector('#open-note').value } });
      toast(`Đã mở ${name}`, 'success');
      route();
    }));
    $v.querySelector('#close-shift')?.addEventListener('click', safe(async () => {
      if (!confirm('Đóng ca hiện tại?')) return;
      const s = await api(`/shifts/${r.open.id}/close`, { method: 'POST', body: { note: $v.querySelector('#close-note').value } });
      alert(`Đã đóng ${s.name}\nSố đơn: ${s.summary.orders} (hoàn thành ${s.summary.completed}, hủy ${s.summary.cancelled})\nDoanh thu: ${vnd(s.summary.revenue)}`);
      route();
    }));
    $v.querySelector('#tpl-add').addEventListener('click', () => $v.querySelector('#tpl-rows').insertAdjacentHTML('beforeend', tplRow({ name: '', start: '', end: '' })));
    $v.querySelector('#tpl-rows').addEventListener('click', (e) => e.target.closest('[data-rm-tpl]')?.closest('.row').remove());
    $v.querySelector('#tpl-form').addEventListener('submit', safe(async (e) => {
      e.preventDefault();
      const templates = [...$v.querySelectorAll('#tpl-rows .row')].map((row) => ({ name: row.querySelector('[name=tn]').value, start: row.querySelector('[name=ts]').value, end: row.querySelector('[name=te]').value }));
      await api('/settings/shifts', { method: 'PUT', body: { templates } });
      toast('Đã lưu khung giờ ca', 'success');
    }));
    $v.querySelectorAll('[data-shift-report]').forEach((a) => a.addEventListener('click', () => {
      sessionStorage.setItem('fnb_report_preset', JSON.stringify({ mode: 'shift', from: a.dataset.date, to: a.dataset.date, shift_id: a.dataset.shiftReport, label: `${a.dataset.name} ${a.dataset.date}` }));
    }));
    if (S.me.role !== 'owner') {
      $v.querySelector('#tpl-form')?.remove();
      $v.querySelectorAll('[data-shift-report]').forEach((a) => a.remove());
    }
  }
  const tplRow = (t) => `<div class="row"><input class="input grow" name="tn" placeholder="Tên ca" value="${esc(t.name)}"><input class="input" type="time" name="ts" value="${esc(t.start)}" style="width:130px" aria-label="Bắt đầu"><span>→</span><input class="input" type="time" name="te" value="${esc(t.end)}" style="width:130px" aria-label="Kết thúc"><button type="button" class="icon-btn" data-rm-tpl aria-label="Xóa">🗑</button></div>`;

  // ======================================================
  // THỰC ĐƠN (Danh mục + Món)
  // ======================================================
  async function viewMenu($v) {
    const [cats, prods, groups] = await Promise.all([api('/categories'), api('/products'), api('/modifier-groups')]);
    let catFilter = sessionStorage.getItem('fnb_cat_filter') || 'all';
    setActions('<button class="btn btn-sm" id="add-cat">➕ Danh mục</button><button class="btn btn-sm btn-primary" id="add-prod">➕ Thêm món</button>');
    const catName = (id) => cats.find((c) => c.id === id)?.name || 'Chưa phân loại';

    const draw = () => {
      const list = prods.filter((p) => catFilter === 'all' || String(p.category_id) === catFilter);
      $v.innerHTML = `
        <div class="section-title"><h2>Danh mục</h2><span class="small muted">Kéo thứ tự bằng nút ↑ ↓ · Gán nhóm gia vị/phụ kiện cho cả danh mục</span></div>
        <div class="table-wrap" style="margin-bottom:22px"><table class="tbl"><thead><tr><th style="width:90px">Thứ tự</th><th>Tên danh mục</th><th>Nhóm tùy chọn áp dụng</th><th class="num">Số món</th><th>Hiển thị</th><th></th></tr></thead><tbody>
          ${cats.map((c, i) => `<tr data-cat="${c.id}"><td style="white-space:nowrap"><button class="btn btn-sm btn-ghost" data-move="-1" ${i === 0 ? 'disabled' : ''} aria-label="Lên">↑</button><button class="btn btn-sm btn-ghost" data-move="1" ${i === cats.length - 1 ? 'disabled' : ''} aria-label="Xuống">↓</button></td>
            <td><b>${esc(c.name)}</b></td><td class="small">${c.group_ids.map((g) => esc(groups.find((x) => x.id === g)?.name)).join(', ') || '<span class="muted">—</span>'}</td>
            <td class="num">${c.product_count}</td><td>${sw('active', c.active, '', 'data-cat-active')}</td>
            <td class="num"><button class="btn btn-sm" data-edit-cat>Sửa</button> <button class="btn btn-sm btn-danger" data-del-cat>Xóa</button></td></tr>`).join('') || '<tr><td colspan="6" class="empty">Chưa có danh mục</td></tr>'}
        </tbody></table></div>
        <div class="section-title"><h2>Món ăn (${list.length})</h2>
          <select class="input" id="cat-filter" style="width:auto"><option value="all">Tất cả danh mục</option>${cats.map((c) => `<option value="${c.id}" ${String(c.id) === catFilter ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
        <div class="table-wrap"><table class="tbl"><thead><tr><th style="width:90px">Thứ tự</th><th>Ảnh</th><th>Tên món</th><th>Danh mục</th><th class="num">Giá bán</th><th class="num">Giá vốn hôm nay</th><th>Còn hàng</th><th>Hiện trên menu</th><th></th></tr></thead><tbody>
          ${list.map((p, i) => `<tr data-prod="${p.id}"><td style="white-space:nowrap"><button class="btn btn-sm btn-ghost" data-pmove="-1" ${list[i - 1]?.category_id !== p.category_id ? 'disabled' : ''} aria-label="Lên">↑</button><button class="btn btn-sm btn-ghost" data-pmove="1" ${list[i + 1]?.category_id !== p.category_id ? 'disabled' : ''} aria-label="Xuống">↓</button></td>
            <td><img class="thumb" src="${esc(p.image || PLACEHOLDER)}" alt="" loading="lazy"></td>
            <td><b>${esc(p.name)}</b><div class="small muted">${esc(p.description).slice(0, 70)}</div></td><td class="small">${esc(catName(p.category_id))}</td>
            <td class="num"><b>${vnd(p.price)}</b></td><td class="num">${vnd(p.cost)} <span class="small muted">(${p.price ? Math.round((p.cost / p.price) * 100) : 0}%)</span></td>
            <td>${sw('available', p.available, p.available ? 'Còn' : 'Hết', 'data-p-toggle="available"')}</td>
            <td>${sw('active', p.active, '', 'data-p-toggle="active"')}</td>
            <td class="num" style="white-space:nowrap"><button class="btn btn-sm" data-edit-prod>Sửa</button> <button class="btn btn-sm btn-danger" data-del-prod>Xóa</button></td></tr>`).join('') || '<tr><td colspan="9" class="empty">Chưa có món</td></tr>'}
        </tbody></table></div>`;
    };
    draw();
    const reload = () => route();

    document.getElementById('add-cat').onclick = () => categoryModal(null, groups, reload);
    document.getElementById('add-prod').onclick = () => productModal(null, cats, groups, reload);
    $v.addEventListener('change', safe(async (e) => {
      if (e.target.id === 'cat-filter') {
        catFilter = e.target.value;
        sessionStorage.setItem('fnb_cat_filter', catFilter);
        return draw();
      }
      const catRow = e.target.closest('[data-cat]');
      if (e.target.matches('[data-cat-active]')) {
        await api(`/categories/${catRow.dataset.cat}`, { method: 'PUT', body: { active: e.target.checked } });
        cats.find((c) => c.id === Number(catRow.dataset.cat)).active = e.target.checked ? 1 : 0;
        toast('Đã cập nhật danh mục', 'success');
      }
      if (e.target.matches('[data-p-toggle]')) {
        const id = Number(e.target.closest('[data-prod]').dataset.prod);
        const key = e.target.dataset.pToggle;
        await api(`/products/${id}`, { method: 'PUT', body: { [key]: e.target.checked } });
        prods.find((p) => p.id === id)[key] = e.target.checked ? 1 : 0;
        toast(key === 'available' ? (e.target.checked ? 'Đã bật: còn hàng' : 'Đã đánh dấu hết hàng') : 'Đã cập nhật hiển thị', 'success');
        draw();
      }
    }));
    $v.addEventListener('click', safe(async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const catRow = b.closest('[data-cat]');
      const prodRow = b.closest('[data-prod]');
      if (b.dataset.move && catRow) {
        const i = cats.findIndex((c) => c.id === Number(catRow.dataset.cat));
        const j = i + Number(b.dataset.move);
        [cats[i], cats[j]] = [cats[j], cats[i]];
        await api('/categories/reorder', { method: 'POST', body: { ids: cats.map((c) => c.id) } });
        draw();
      } else if (b.dataset.pmove && prodRow) {
        const list = prods.filter((p) => catFilter === 'all' || String(p.category_id) === catFilter);
        const i = list.findIndex((p) => p.id === Number(prodRow.dataset.prod));
        const a = list[i];
        const c = list[i + Number(b.dataset.pmove)];
        const ai = prods.indexOf(a);
        const ci = prods.indexOf(c);
        [prods[ai], prods[ci]] = [prods[ci], prods[ai]];
        await api('/products/reorder', { method: 'POST', body: { ids: prods.map((p) => p.id) } });
        draw();
      } else if (b.hasAttribute('data-edit-cat')) {
        categoryModal(cats.find((c) => c.id === Number(catRow.dataset.cat)), groups, reload);
      } else if (b.hasAttribute('data-del-cat')) {
        if (!confirm('Xóa danh mục này?')) return;
        await api(`/categories/${catRow.dataset.cat}`, { method: 'DELETE' });
        toast('Đã xóa danh mục', 'success');
        reload();
      } else if (b.hasAttribute('data-edit-prod')) {
        productModal(prods.find((p) => p.id === Number(prodRow.dataset.prod)), cats, groups, reload);
      } else if (b.hasAttribute('data-del-prod')) {
        if (!confirm('Xóa món này? (Báo cáo cũ vẫn giữ nguyên số liệu)')) return;
        await api(`/products/${prodRow.dataset.prod}`, { method: 'DELETE' });
        toast('Đã xóa món', 'success');
        reload();
      }
    }));
  }

  function groupChecks(groups, selected, inherited = []) {
    if (!groups.length) return '<div class="muted small">Chưa có nhóm tùy chọn. Tạo ở mục "Gia vị & Phụ kiện".</div>';
    return `<div class="check-grid">${groups.map((g) => {
      const inh = inherited.includes(g.id) && !selected.includes(g.id);
      return `<label class="check ${inh ? 'inherited' : ''}"><input type="checkbox" name="group_ids" value="${g.id}" ${selected.includes(g.id) ? 'checked' : ''}>
        <span>${esc(g.name)} <span class="small muted">${g.type === 'single' ? '(1 lựa chọn)' : '(nhiều)'}${g.required ? ' · bắt buộc' : ''}${inh ? ' · đã áp dụng qua danh mục' : ''}${g.active ? '' : ' · đang tắt'}</span></span></label>`;
    }).join('')}</div>`;
  }

  function categoryModal(cat, groups, done) {
    const m = openModal({
      title: cat ? 'Sửa danh mục' : 'Thêm danh mục',
      body: `<form class="stack" id="f"><label class="field"><span>Tên danh mục <span class="req">*</span></span><input class="input" name="name" required value="${esc(cat?.name || '')}"></label>
        ${sw('active', cat ? cat.active : true, 'Hiển thị trên menu')}
        <div class="field"><span>Nhóm gia vị / phụ kiện áp dụng cho TẤT CẢ món trong danh mục</span>${groupChecks(groups, cat?.group_ids || [])}</div></form>`,
      foot: '<button class="btn" data-close>Hủy</button><button class="btn btn-primary" id="save">Lưu</button>',
    });
    m.querySelector('#save').onclick = safe(async () => {
      const f = m.querySelector('#f');
      const body = { name: f.name.value, active: f.active.checked, group_ids: [...f.querySelectorAll('[name=group_ids]:checked')].map((i) => Number(i.value)) };
      await api(cat ? `/categories/${cat.id}` : '/categories', { method: cat ? 'PUT' : 'POST', body });
      toast('Đã lưu danh mục', 'success');
      closeModal();
      done();
    });
  }

  function productModal(p, cats, groups, done) {
    const catGroups = (cid) => cats.find((c) => c.id === Number(cid))?.group_ids || [];
    const m = openModal({
      title: p ? `Sửa món: ${p.name}` : 'Thêm món mới',
      wide: true,
      body: `<form class="stack" id="f">
        <div class="field"><span>Ảnh món</span>${imagePicker('image', p?.image)}</div>
        <div class="grid grid-2">
          <label class="field"><span>Tên món <span class="req">*</span></span><input class="input" name="name" required maxlength="100" value="${esc(p?.name || '')}"></label>
          <label class="field"><span>Danh mục</span><select class="input" name="category_id"><option value="">— Chưa phân loại —</option>${cats.map((c) => `<option value="${c.id}" ${p?.category_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
          <label class="field"><span>Giá bán (đ) <span class="req">*</span></span><input class="input" name="price" inputmode="numeric" value="${p?.price ?? ''}" placeholder="45000"></label>
          <label class="field"><span>Giá vốn áp dụng từ hôm nay (đ)</span><input class="input" name="cost" inputmode="numeric" value="${p?.cost ?? ''}" placeholder="20000"><span class="small muted" style="font-weight:400">Đổi giá vốn theo tháng / ngày khác tại mục "Giá vốn".</span></label>
        </div>
        <label class="field"><span>Mô tả ngắn</span><textarea class="input" name="description" maxlength="300">${esc(p?.description || '')}</textarea></label>
        <div class="row wrap" style="gap:20px">${sw('available', p ? p.available : true, 'Còn hàng')}${sw('active', p ? p.active : true, 'Hiển thị trên menu')}</div>
        <div class="field"><span>Nhóm gia vị / phụ kiện riêng cho món này</span><div id="gchecks">${groupChecks(groups, p?.group_ids || [], catGroups(p?.category_id))}</div></div>
      </form>`,
      foot: '<button class="btn" data-close>Hủy</button><button class="btn btn-primary" id="save">Lưu món</button>',
      onOpen: (mm) => bindImagePickers(mm, { maxSize: 1000 }),
    });
    const f = m.querySelector('#f');
    f.category_id.addEventListener('change', () => {
      const sel = [...f.querySelectorAll('[name=group_ids]:checked')].map((i) => Number(i.value));
      m.querySelector('#gchecks').innerHTML = groupChecks(groups, sel, catGroups(f.category_id.value));
    });
    m.querySelector('#save').onclick = safe(async () => {
      if (!f.name.value.trim()) return toast('Nhập tên món', 'error');
      const body = {
        name: f.name.value, category_id: f.category_id.value || null, price: f.price.value, cost: f.cost.value === '' ? undefined : f.cost.value,
        description: f.description.value, image: f.image.value, available: f.available.checked, active: f.active.checked,
        group_ids: [...f.querySelectorAll('[name=group_ids]:checked')].map((i) => Number(i.value)),
      };
      await api(p ? `/products/${p.id}` : '/products', { method: p ? 'PUT' : 'POST', body });
      toast('Đã lưu món', 'success');
      closeModal();
      done();
    });
  }

  // ======================================================
  // GIA VỊ & PHỤ KIỆN
  // ======================================================
  async function viewModifiers($v) {
    const [groups, prods, cats] = await Promise.all([api('/modifier-groups'), api('/products'), api('/categories')]);
    setActions('<button class="btn btn-sm btn-primary" id="add-group">➕ Thêm nhóm tùy chọn</button>');
    const reload = () => route();
    const nameOf = (list, id) => list.find((x) => x.id === id)?.name;
    $v.innerHTML = `<p class="muted small" style="margin-top:0">Nhóm <b>1 lựa chọn</b> hiển thị dạng nút tròn (radio), nhóm <b>nhiều lựa chọn</b> dạng ô tick. Giá cộng thêm 0đ = miễn phí. Giá vốn phụ kiện dùng để tính lợi nhuận.</p>
      <div class="grid" style="gap:18px">${groups.map((g, gi) => `
      <div class="group-card ${g.active ? '' : 'inactive'}" data-group="${g.id}">
        <div class="gh">
          <div class="row" style="gap:2px"><button class="btn btn-sm btn-ghost" data-gmove="-1" ${gi === 0 ? 'disabled' : ''} aria-label="Lên">↑</button><button class="btn btn-sm btn-ghost" data-gmove="1" ${gi === groups.length - 1 ? 'disabled' : ''} aria-label="Xuống">↓</button></div>
          <h3>${esc(g.name)}</h3>
          <span class="badge info">${g.type === 'single' ? '1 lựa chọn' : `Nhiều lựa chọn${g.max_select ? ` (tối đa ${g.max_select})` : ''}`}</span>
          ${g.required ? '<span class="badge brand">Bắt buộc</span>' : '<span class="badge">Không bắt buộc</span>'}
          <div class="grow"></div>
          ${sw('gactive', g.active, g.active ? 'Đang bật' : 'Đang tắt', 'data-gactive')}
          <button class="btn btn-sm" data-edit-group>Sửa nhóm & gán món</button>
          <button class="btn btn-sm btn-danger" data-del-group>Xóa</button>
        </div>
        <div style="padding:8px 16px" class="small muted">Áp dụng cho: ${[
          ...g.category_ids.map((id) => `📁 ${esc(nameOf(cats, id))}`),
          ...g.product_ids.map((id) => esc(nameOf(prods, id))).filter(Boolean),
        ].join(', ') || '<b style="color:var(--danger)">Chưa gán món nào</b>'}</div>
        <div style="overflow-x:auto"><table class="tbl"><thead><tr><th style="width:80px"></th><th>Lựa chọn</th><th class="num">Giá cộng thêm (đ)</th><th class="num">Giá vốn (đ)</th><th>Mặc định</th><th>Còn</th><th></th></tr></thead><tbody>
          ${g.options.map((o, oi) => `<tr data-opt="${o.id}">
            <td style="white-space:nowrap"><button class="btn btn-sm btn-ghost" data-omove="-1" ${oi === 0 ? 'disabled' : ''} aria-label="Lên">↑</button><button class="btn btn-sm btn-ghost" data-omove="1" ${oi === g.options.length - 1 ? 'disabled' : ''} aria-label="Xuống">↓</button></td>
            <td><input class="input" data-f="name" value="${esc(o.name)}" style="min-width:160px"></td>
            <td class="num"><input class="input cost-input" data-f="price" inputmode="numeric" value="${o.price}"></td>
            <td class="num"><input class="input cost-input" data-f="cost" inputmode="numeric" value="${o.cost}"></td>
            <td><input type="checkbox" data-f="is_default" ${o.is_default ? 'checked' : ''} style="width:20px;height:20px" aria-label="Mặc định"></td>
            <td>${sw('available', o.available, '', 'data-f="available"')}</td>
            <td class="num" style="white-space:nowrap"><button class="btn btn-sm btn-ok hidden" data-save-opt>Lưu</button> <button class="btn btn-sm btn-ghost" style="color:var(--danger)" data-del-opt aria-label="Xóa">🗑</button></td></tr>`).join('')}
          <tr class="add-row"><td></td><td><input class="input" data-new="name" placeholder="+ Lựa chọn mới" style="min-width:160px"></td>
            <td class="num"><input class="input cost-input" data-new="price" inputmode="numeric" placeholder="0"></td>
            <td class="num"><input class="input cost-input" data-new="cost" inputmode="numeric" placeholder="0"></td><td></td><td></td>
            <td class="num"><button class="btn btn-sm btn-primary" data-add-opt>Thêm</button></td></tr>
        </tbody></table></div>
      </div>`).join('') || '<div class="empty card">Chưa có nhóm tùy chọn nào.</div>'}</div>`;

    document.getElementById('add-group').onclick = () => groupModal(null, prods, cats, reload);
    $v.addEventListener('input', (e) => {
      const row = e.target.closest('[data-opt]');
      if (row && e.target.dataset.f && e.target.dataset.f !== 'available') row.querySelector('[data-save-opt]').classList.remove('hidden');
    });
    $v.addEventListener('change', safe(async (e) => {
      const t = e.target;
      const gEl = t.closest('[data-group]');
      if (t.matches('[data-gactive]')) {
        await api(`/modifier-groups/${gEl.dataset.group}`, { method: 'PUT', body: { active: t.checked } });
        toast(t.checked ? 'Đã bật nhóm' : 'Đã tắt nhóm (ẩn khỏi menu)', 'success');
        return reload();
      }
      const row = t.closest('[data-opt]');
      if (row && (t.dataset.f === 'available' || t.dataset.f === 'is_default')) {
        await api(`/modifier-options/${row.dataset.opt}`, { method: 'PUT', body: { [t.dataset.f]: t.checked } });
        toast('Đã cập nhật lựa chọn', 'success');
      }
    }));
    $v.addEventListener('click', safe(async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const gEl = b.closest('[data-group]');
      const gid = gEl && Number(gEl.dataset.group);
      const g = groups.find((x) => x.id === gid);
      const row = b.closest('[data-opt]');
      if (b.dataset.gmove) {
        const i = groups.indexOf(g);
        const j = i + Number(b.dataset.gmove);
        [groups[i], groups[j]] = [groups[j], groups[i]];
        await api('/modifier-groups/reorder', { method: 'POST', body: { ids: groups.map((x) => x.id) } });
        reload();
      } else if (b.dataset.omove) {
        const ids = g.options.map((o) => o.id);
        const i = ids.indexOf(Number(row.dataset.opt));
        const j = i + Number(b.dataset.omove);
        [ids[i], ids[j]] = [ids[j], ids[i]];
        await api('/modifier-options/reorder', { method: 'POST', body: { ids } });
        reload();
      } else if (b.hasAttribute('data-edit-group')) {
        groupModal(g, prods, cats, reload);
      } else if (b.hasAttribute('data-del-group')) {
        if (!confirm(`Xóa nhóm "${g.name}" và toàn bộ lựa chọn?`)) return;
        await api(`/modifier-groups/${gid}`, { method: 'DELETE' });
        toast('Đã xóa nhóm', 'success');
        reload();
      } else if (b.hasAttribute('data-save-opt')) {
        const v = (f) => row.querySelector(`[data-f="${f}"]`);
        await api(`/modifier-options/${row.dataset.opt}`, { method: 'PUT', body: { name: v('name').value, price: v('price').value, cost: v('cost').value } });
        b.classList.add('hidden');
        toast('Đã lưu lựa chọn', 'success');
      } else if (b.hasAttribute('data-del-opt')) {
        if (!confirm('Xóa lựa chọn này?')) return;
        await api(`/modifier-options/${row.dataset.opt}`, { method: 'DELETE' });
        row.remove();
        toast('Đã xóa', 'success');
      } else if (b.hasAttribute('data-add-opt')) {
        const add = b.closest('.add-row');
        const v = (f) => add.querySelector(`[data-new="${f}"]`).value;
        if (!v('name').trim()) return toast('Nhập tên lựa chọn', 'error');
        await api(`/modifier-groups/${gid}/options`, { method: 'POST', body: { name: v('name'), price: v('price'), cost: v('cost') } });
        toast('Đã thêm lựa chọn', 'success');
        reload();
      }
    }));
  }

  function groupModal(g, prods, cats, done) {
    const byCat = cats.map((c) => ({ c, items: prods.filter((p) => p.category_id === c.id) }));
    const orphan = prods.filter((p) => !cats.some((c) => c.id === p.category_id));
    const m = openModal({
      title: g ? `Sửa nhóm: ${g.name}` : 'Thêm nhóm tùy chọn',
      wide: true,
      body: `<form class="stack" id="f">
        <div class="grid grid-2">
          <label class="field"><span>Tên nhóm <span class="req">*</span></span><input class="input" name="name" value="${esc(g?.name || '')}" placeholder="Ví dụ: Mức độ cay, Topping"></label>
          <label class="field"><span>Kiểu chọn</span><select class="input" name="type"><option value="single" ${g?.type !== 'multiple' ? 'selected' : ''}>1 lựa chọn (radio)</option><option value="multiple" ${g?.type === 'multiple' ? 'selected' : ''}>Nhiều lựa chọn (checkbox)</option></select></label>
          <label class="field"><span>Số lựa chọn tối đa (nhiều lựa chọn, 0 = không giới hạn)</span><input class="input" name="max_select" type="number" min="0" value="${g?.max_select || 0}"></label>
          <div class="row wrap" style="gap:18px;align-items:end">${sw('required', g?.required, 'Bắt buộc chọn')}${sw('active', g ? g.active : true, 'Đang bật')}</div>
        </div>
        ${g ? '' : `<label class="field"><span>Các lựa chọn ban đầu (mỗi dòng: Tên | giá cộng thêm | giá vốn)</span><textarea class="input" name="options" rows="4" placeholder="Ít cay | 0\nThêm trứng | 7000 | 3000"></textarea></label>`}
        <div class="field"><span>Gán cho cả danh mục</span><div class="check-grid">${cats.map((c) => `<label class="check"><input type="checkbox" name="category_ids" value="${c.id}" ${g?.category_ids.includes(c.id) ? 'checked' : ''}>📁 ${esc(c.name)}</label>`).join('')}</div></div>
        <div class="field"><span>Gán cho từng món cụ thể</span>
          ${[...byCat, { c: { name: 'Chưa phân loại' }, items: orphan }].filter((x) => x.items.length).map(({ c, items }) => `<div class="small muted" style="margin:8px 0 4px;font-weight:700">${esc(c.name)}</div>
            <div class="check-grid">${items.map((p) => `<label class="check"><input type="checkbox" name="product_ids" value="${p.id}" ${g?.product_ids.includes(p.id) ? 'checked' : ''}>${esc(p.name)}</label>`).join('')}</div>`).join('')}
        </div></form>`,
      foot: '<button class="btn" data-close>Hủy</button><button class="btn btn-primary" id="save">Lưu nhóm</button>',
    });
    m.querySelector('#save').onclick = safe(async () => {
      const f = m.querySelector('#f');
      const vals = (n) => [...f.querySelectorAll(`[name=${n}]:checked`)].map((i) => Number(i.value));
      const body = { name: f.name.value, type: f.type.value, max_select: f.max_select.value, required: f.required.checked, active: f.active.checked, category_ids: vals('category_ids'), product_ids: vals('product_ids') };
      if (!g && f.options) body.options = f.options.value.split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((x) => x[0]).map(([name, price, cost]) => ({ name, price: price || 0, cost: cost || '' }));
      await api(g ? `/modifier-groups/${g.id}` : '/modifier-groups', { method: g ? 'PUT' : 'POST', body });
      toast('Đã lưu nhóm', 'success');
      closeModal();
      done();
    });
  }

  // ======================================================
  // GIÁ VỐN
  // ======================================================
  async function viewCosts($v) {
    let mode = 'day';
    let date = todayVN();
    let month = todayVN().slice(0, 7);
    setActions('');
    $v.innerHTML = `
      <div class="card stack" style="margin-bottom:16px">
        <div class="filters" style="margin:0">
          <div class="field"><span>Kiểu cập nhật</span><div class="seg" style="min-width:280px">
            <label><input type="radio" name="mode" value="day" checked><span style="min-height:44px">Theo ngày</span></label>
            <label><input type="radio" name="mode" value="month"><span style="min-height:44px">Theo tháng</span></label></div></div>
          <label class="field" id="w-date"><span>Áp dụng từ ngày</span><input type="date" class="input" id="c-date" value="${date}"></label>
          <label class="field hidden" id="w-month"><span>Áp dụng từ tháng</span><input type="month" class="input" id="c-month" value="${month}"></label>
          <label class="field grow"><span>Ghi chú (tùy chọn)</span><input class="input" id="c-note" placeholder="Ví dụ: giá thịt tăng"></label>
        </div>
        <div class="small muted">💡 Giá vốn mới chỉ áp dụng <b>từ ngày/tháng đã chọn trở đi</b>; báo cáo các ngày trước vẫn dùng giá vốn cũ nên không bị sai lệch. Sửa nhiều ô rồi bấm <b>Lưu tất cả</b>.</div>
      </div>
      <div class="section-title"><h2 id="c-title"></h2><div class="row wrap"><input class="input" id="c-search" placeholder="Lọc món..." style="width:200px"><button class="btn btn-primary" id="c-save" disabled>💾 Lưu tất cả thay đổi (0)</button></div></div>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>Món / Phụ kiện</th><th class="num">Giá bán</th><th class="num">Giá vốn đang áp dụng</th><th>Hiệu lực từ</th><th class="num">Giá vốn mới (đ)</th><th class="num">% Cost</th><th></th></tr></thead><tbody id="c-body"></tbody></table></div>`;
    let rows = [];
    const changed = new Map();
    const effDate = () => (mode === 'month' ? `${month}-01` : date);

    async function load() {
      const r = await api(`/costs?date=${effDate()}`);
      rows = r.rows;
      changed.clear();
      $v.querySelector('#c-title').textContent = mode === 'month' ? `Giá vốn áp dụng từ tháng ${month.split('-').reverse().join('/')}` : `Giá vốn áp dụng từ ngày ${date.split('-').reverse().join('/')}`;
      draw();
    }
    function draw() {
      const q = C.normalizeVN($v.querySelector('#c-search').value);
      let lastGroup = '';
      const html = [];
      for (const r of rows) {
        if (q && !C.normalizeVN(`${r.name} ${r.group}`).includes(q)) continue;
        if (r.group !== lastGroup) {
          html.push(`<tr class="group-row"><td colspan="7">${esc(r.group)}</td></tr>`);
          lastGroup = r.group;
        }
        const key = `${r.item_type}:${r.item_id}`;
        const val = changed.has(key) ? changed.get(key) : r.cost;
        const pct = r.price ? Math.round((val / r.price) * 1000) / 10 : 0;
        html.push(`<tr data-key="${key}" class="${changed.has(key) ? 'changed' : ''}"><td><b>${esc(r.name)}</b></td><td class="num">${vnd(r.price)}</td>
          <td class="num">${vnd(r.cost)}</td><td class="small">${r.effective_from ? `${r.effective_from.split('-').reverse().join('/')} <span class="badge">${r.period === 'month' ? 'tháng' : 'ngày'}</span>` : '<span class="muted">chưa có</span>'}</td>
          <td class="num"><input class="input cost-input" inputmode="numeric" data-cost value="${val}"></td>
          <td class="num"><span class="badge ${pct > 45 ? 'danger' : pct > 35 ? 'warn' : 'ok'}" data-pct>${r.price ? `${pct}%` : '—'}</span></td>
          <td style="white-space:nowrap"><button class="btn btn-sm btn-ghost" data-hist>Lịch sử (${r.history_count})</button></td></tr>`);
      }
      $v.querySelector('#c-body').innerHTML = html.join('') || '<tr><td colspan="7" class="empty">Không có dữ liệu</td></tr>';
      updateSaveBtn();
    }
    function updateSaveBtn() {
      const b = $v.querySelector('#c-save');
      b.disabled = !changed.size;
      b.textContent = `💾 Lưu tất cả thay đổi (${changed.size})`;
    }
    $v.querySelectorAll('[name=mode]').forEach((r) => r.addEventListener('change', () => {
      mode = $v.querySelector('[name=mode]:checked').value;
      $v.querySelector('#w-date').classList.toggle('hidden', mode !== 'day');
      $v.querySelector('#w-month').classList.toggle('hidden', mode !== 'month');
      safe(load)();
    }));
    $v.querySelector('#c-date').addEventListener('change', (e) => { date = e.target.value || todayVN(); safe(load)(); });
    $v.querySelector('#c-month').addEventListener('change', (e) => { month = e.target.value || todayVN().slice(0, 7); safe(load)(); });
    $v.querySelector('#c-search').addEventListener('input', C.debounce(draw, 200));
    $v.querySelector('#c-body').addEventListener('input', (e) => {
      if (!e.target.matches('[data-cost]')) return;
      const tr = e.target.closest('tr');
      const key = tr.dataset.key;
      const r = rows.find((x) => `${x.item_type}:${x.item_id}` === key);
      const val = Math.max(0, Math.round(Number(e.target.value.replace(/[^\d]/g, '')) || 0));
      if (val === r.cost && e.target.value !== '') changed.delete(key);
      else changed.set(key, val);
      tr.classList.toggle('changed', changed.has(key));
      const pct = r.price ? Math.round((val / r.price) * 1000) / 10 : 0;
      const pe = tr.querySelector('[data-pct]');
      if (r.price) { pe.textContent = `${pct}%`; pe.className = `badge ${pct > 45 ? 'danger' : pct > 35 ? 'warn' : 'ok'}`; }
      updateSaveBtn();
    });
    // Enter để nhảy xuống ô tiếp theo (nhập nhanh)
    $v.querySelector('#c-body').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !e.target.matches('[data-cost]')) return;
      e.preventDefault();
      const all = [...$v.querySelectorAll('[data-cost]')];
      const next = all[all.indexOf(e.target) + 1];
      if (next) { next.focus(); next.select(); }
    });
    $v.querySelector('#c-body').addEventListener('click', safe(async (e) => {
      const b = e.target.closest('[data-hist]');
      if (!b) return;
      const [type, id] = b.closest('tr').dataset.key.split(':');
      const r = rows.find((x) => x.item_type === type && String(x.item_id) === id);
      costHistoryModal(r, load);
    }));
    $v.querySelector('#c-save').addEventListener('click', safe(async () => {
      const items = [...changed.entries()].map(([k, cost]) => { const [item_type, item_id] = k.split(':'); return { item_type, item_id: Number(item_id), cost }; });
      const r = await api('/costs', { method: 'POST', body: { period: mode, effective_from: mode === 'month' ? month : date, items, note: $v.querySelector('#c-note').value } });
      toast(`Đã lưu ${r.saved} giá vốn, hiệu lực từ ${r.effective_from.split('-').reverse().join('/')}`, 'success');
      load();
    }));
    window.onbeforeunload = () => (changed.size ? true : undefined);
    await load();
  }

  async function costHistoryModal(r, done) {
    const hist = await api(`/costs/history?item_type=${r.item_type}&item_id=${r.item_id}`);
    const m = openModal({
      title: `Lịch sử giá vốn: ${r.name}`,
      body: `<div class="table-wrap"><table class="tbl"><thead><tr><th>Hiệu lực từ</th><th>Kiểu</th><th class="num">Giá vốn</th><th>Ghi chú</th><th></th></tr></thead><tbody>
        ${hist.map((h) => `<tr><td>${h.effective_from.split('-').reverse().join('/')}</td><td>${h.period === 'month' ? 'Theo tháng' : 'Theo ngày'}</td><td class="num"><b>${vnd(h.cost)}</b></td><td class="small">${esc(h.note)}</td>
          <td><button class="btn btn-sm btn-ghost" style="color:var(--danger)" data-del-h="${h.id}">Xóa</button></td></tr>`).join('') || '<tr><td colspan="5" class="empty">Chưa có lịch sử</td></tr>'}
      </tbody></table></div><p class="small muted">Giá vốn của một ngày = bản ghi có "hiệu lực từ" gần nhất trước hoặc bằng ngày đó.</p>`,
    });
    m.addEventListener('click', safe(async (e) => {
      const b = e.target.closest('[data-del-h]');
      if (!b || !confirm('Xóa bản ghi giá vốn này? Báo cáo các ngày liên quan sẽ tính lại.')) return;
      await api(`/costs/history/${b.dataset.delH}`, { method: 'DELETE' });
      b.closest('tr').remove();
      toast('Đã xóa', 'success');
      done();
    }));
  }

  // ======================================================
  // BÁO CÁO
  // ======================================================
  async function viewReports($v) {
    const preset = JSON.parse(sessionStorage.getItem('fnb_report_preset') || 'null');
    sessionStorage.removeItem('fnb_report_preset');
    const f = { mode: 'day', from: todayVN(-6), to: todayVN(), month: todayVN().slice(0, 7), shift_name: '', shift_id: '', label: '' };
    if (preset) Object.assign(f, preset);
    setActions('<button class="btn btn-sm" id="exp-sum">⬇️ Xuất CSV tổng hợp</button><button class="btn btn-sm" id="exp-items">⬇️ Xuất CSV chi tiết món</button>');
    $v.innerHTML = `
      <div class="card" style="margin-bottom:16px">
        <div class="status-tabs" id="r-modes" style="margin-bottom:12px">
          <button class="chip" data-mode="day">📅 Theo ngày</button>
          <button class="chip" data-mode="month">🗓️ Theo tháng</button>
          <button class="chip" data-mode="shift">⏱️ Theo ca làm việc</button>
        </div>
        <div class="filters" style="margin:0" id="r-filters"></div>
      </div>
      <div id="r-out"><div class="spinner"></div></div>`;
    let last = null;

    function drawFilters() {
      $v.querySelectorAll('#r-modes .chip').forEach((c) => c.classList.toggle('active', c.dataset.mode === f.mode));
      const quick = `<div class="row wrap" style="gap:6px;align-self:end">
        <button class="btn btn-sm" data-q="today">Hôm nay</button><button class="btn btn-sm" data-q="yesterday">Hôm qua</button>
        <button class="btn btn-sm" data-q="7">7 ngày</button><button class="btn btn-sm" data-q="30">30 ngày</button></div>`;
      const range = `<label class="field"><span>Từ ngày</span><input type="date" class="input" name="from" value="${f.from}"></label>
        <label class="field"><span>Đến ngày</span><input type="date" class="input" name="to" value="${f.to}"></label>`;
      let html = '';
      if (f.mode === 'day') html = range + quick;
      if (f.mode === 'month')
        html = `<label class="field"><span>Tháng</span><input type="month" class="input" name="month" value="${f.month}"></label>
          <label class="field"><span>Hoặc so sánh nhiều tháng: từ</span><input type="month" class="input" name="mfrom" value="${f.mfrom || ''}"></label>
          <label class="field"><span>đến</span><input type="month" class="input" name="mto" value="${f.mto || ''}"></label>`;
      if (f.mode === 'shift')
        html = `${range}<label class="field"><span>Ca</span><select class="input" name="shift_name"><option value="">Tất cả ca</option>${(last?.shift_names || []).map((n) => `<option ${n === f.shift_name ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
          ${f.shift_id ? `<span class="badge info" style="align-self:center">Phiên ca: ${esc(f.label)} <button class="btn btn-sm btn-ghost" data-clear-shift>✕</button></span>` : ''}${quick}`;
      $v.querySelector('#r-filters').innerHTML = html;
    }
    function params() {
      const p = new URLSearchParams();
      if (f.mode === 'month') {
        if (f.mfrom && f.mto) {
          p.set('from', `${f.mfrom}-01`);
          const [y, m] = f.mto.split('-').map(Number);
          p.set('to', new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10));
        } else p.set('month', f.month);
        p.set('group_by', f.mfrom && f.mto ? 'month' : 'day');
      } else {
        p.set('from', f.from);
        p.set('to', f.to);
        p.set('group_by', f.mode === 'shift' ? 'shift' : 'day');
        if (f.mode === 'shift') {
          if (f.shift_name) p.set('shift_name', f.shift_name);
          if (f.shift_id) p.set('shift_id', f.shift_id);
        }
      }
      return p;
    }
    async function load() {
      last = await api(`/reports?${params()}`);
      if (f.mode === 'shift' && !$v.querySelector('[name=shift_name] option:nth-child(2)')) drawFilters();
      drawReport(last);
    }
    function drawReport(r) {
      const s = r.summary;
      const fromTo = r.filter.from === r.filter.to ? r.filter.from.split('-').reverse().join('/') : `${r.filter.from.split('-').reverse().join('/')} → ${r.filter.to.split('-').reverse().join('/')}`;
      $v.querySelector('#r-out').innerHTML = `
        <p class="muted small" style="margin-top:0">Kỳ báo cáo: <b>${fromTo}</b>${r.filter.shift_name ? ` · Ca: <b>${esc(r.filter.shift_name)}</b>` : ''}. Doanh thu tính trên đơn <b>Đã thu tiền / Đang làm / Hoàn thành</b>. Giá vốn lấy theo lịch sử tại ngày bán.</p>
        <div class="grid grid-4">
          <div class="card kpi"><div class="k">Tổng số đơn</div><div class="v">${s.orders_total}</div><div class="sub">✅ ${s.orders_completed} hoàn thành · ❌ ${s.orders_cancelled} hủy · ⏳ ${s.orders_in_progress} đang xử lý</div></div>
          <div class="card kpi rev"><div class="k">Tổng doanh thu</div><div class="v">${vnd(s.revenue)}</div><div class="sub">${s.orders_revenue} đơn · TB ${vnd(s.avg_order_value)}/đơn</div></div>
          <div class="card kpi cost"><div class="k">Tổng chi phí vốn</div><div class="v">${vnd(s.cost)}</div><div class="sub">Tỷ lệ cost: <b>${s.cost_ratio}%</b></div></div>
          <div class="card kpi profit"><div class="k">Lợi nhuận gộp ước tính</div><div class="v">${vnd(s.profit)}</div><div class="sub">Biên LN: ${s.revenue ? Math.round((s.profit / s.revenue) * 1000) / 10 : 0}%</div></div>
        </div>
        <div class="card" style="margin-top:16px">
          <div class="section-title"><h2>Doanh thu vs Chi phí ${r.filter.group_by === 'month' ? 'theo tháng' : r.filter.group_by === 'shift' ? 'theo ca' : 'theo ngày'}</h2>
            <div class="legend"><span><i style="background:#1c5fd1"></i>Doanh thu</span><span><i style="background:#f08c00"></i>Chi phí vốn</span><span><i style="background:#157f3c;height:3px"></i>Lợi nhuận</span></div></div>
          ${chartSvg(r.series)}
        </div>
        <div class="grid grid-2" style="margin-top:16px;align-items:start">
          <div><div class="section-title"><h2>Theo ca làm việc</h2></div>${simpleTable(r.by_shift, 'Ca')}</div>
          <div><div class="section-title"><h2>${r.filter.group_by === 'month' ? 'Theo tháng' : r.filter.group_by === 'shift' ? 'Theo ngày · ca' : 'Theo ngày'}</h2></div>${simpleTable(r.series.filter((x) => x.orders), r.filter.group_by === 'month' ? 'Tháng' : 'Kỳ', true)}</div>
        </div>
        <div class="section-title" style="margin-top:20px"><h2>Chi tiết theo món</h2></div>
        <div class="table-wrap"><table class="tbl"><thead><tr><th>Món</th><th class="num">SL bán</th><th class="num">Đơn giá bán TB</th><th class="num">Giá vốn TB</th><th class="num">Doanh thu</th><th class="num">Tổng chi phí</th><th class="num">Lợi nhuận</th><th class="num">% Cost</th></tr></thead>
          <tbody>${r.items.map((i) => `<tr><td><b>${esc(i.name)}</b></td><td class="num">${i.qty}</td><td class="num">${vnd(i.avg_price)}</td><td class="num">${vnd(i.avg_cost)}</td><td class="num">${vnd(i.revenue)}</td><td class="num">${vnd(i.cost)}</td><td class="num" style="color:var(--ok);font-weight:700">${vnd(i.profit)}</td><td class="num">${i.cost_ratio}%</td></tr>`).join('') || '<tr><td colspan="8" class="empty">Không có dữ liệu bán hàng trong kỳ</td></tr>'}</tbody>
          ${r.items.length ? `<tfoot><tr><td>Tổng</td><td class="num">${r.items.reduce((a, i) => a + i.qty, 0)}</td><td></td><td></td><td class="num">${vnd(s.revenue)}</td><td class="num">${vnd(s.cost)}</td><td class="num">${vnd(s.profit)}</td><td class="num">${s.cost_ratio}%</td></tr></tfoot>` : ''}
        </table></div>`;
      bindChart();
    }
    function simpleTable(rows, label, dateLabel = false) {
      const fmtL = (l) => (dateLabel && /^\d{4}-\d{2}-\d{2}/.test(l) ? l.replace(/^(\d{4})-(\d{2})-(\d{2})/, '$3/$2/$1') : dateLabel && /^\d{4}-\d{2}$/.test(l) ? l.split('-').reverse().join('/') : l);
      return `<div class="table-wrap" style="max-height:420px;overflow:auto"><table class="tbl"><thead><tr><th>${label}</th><th class="num">Đơn</th><th class="num">Doanh thu</th><th class="num">Chi phí</th><th class="num">Lợi nhuận</th><th class="num">%Cost</th></tr></thead><tbody>
        ${rows.map((x) => `<tr><td><b>${esc(fmtL(x.label))}</b></td><td class="num">${x.orders}</td><td class="num">${vnd(x.revenue)}</td><td class="num">${vnd(x.cost)}</td><td class="num">${vnd(x.profit)}</td><td class="num">${x.cost_ratio}%</td></tr>`).join('') || '<tr><td colspan="6" class="empty">Không có dữ liệu</td></tr>'}
      </tbody></table></div>`;
    }

    $v.querySelector('#r-modes').addEventListener('click', (e) => {
      const b = e.target.closest('[data-mode]');
      if (!b) return;
      f.mode = b.dataset.mode;
      drawFilters();
      safe(load)();
    });
    $v.querySelector('#r-filters').addEventListener('change', (e) => {
      const n = e.target.name;
      if (!n) return;
      f[n] = e.target.value;
      if (n === 'from' && f.to < f.from) f.to = f.from;
      if (n === 'month') { f.mfrom = ''; f.mto = ''; }
      drawFilters();
      safe(load)();
    });
    $v.querySelector('#r-filters').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-clear-shift')) { f.shift_id = ''; f.label = ''; }
      const q = b.dataset.q;
      if (q === 'today') { f.from = f.to = todayVN(); }
      if (q === 'yesterday') { f.from = f.to = todayVN(-1); }
      if (q === '7') { f.from = todayVN(-6); f.to = todayVN(); }
      if (q === '30') { f.from = todayVN(-29); f.to = todayVN(); }
      drawFilters();
      safe(load)();
    });
    const exp = (type) => safe(async () => {
      const p = params();
      p.set('type', type);
      const res = await C.api(`/api/admin/reports/export?${p}`, { token: S.token, raw: true });
      const name = (res.headers.get('Content-Disposition') || '').match(/filename="(.+)"/)?.[1] || `bao-cao-${type}.csv`;
      downloadBlob(await res.blob(), name);
      toast('Đã xuất file CSV (mở được bằng Excel)', 'success');
    });
    document.getElementById('exp-sum').onclick = exp('summary');
    document.getElementById('exp-items').onclick = exp('items');
    drawFilters();
    await load();
  }

  // Biểu đồ cột (doanh thu, chi phí) + đường lợi nhuận – SVG thuần, không cần thư viện
  function chartSvg(series) {
    if (!series.length) return '<div class="empty">Không có dữ liệu</div>';
    const W = 900;
    const H = 300;
    const pad = { l: 64, r: 12, t: 12, b: 54 };
    const iw = W - pad.l - pad.r;
    const ih = H - pad.t - pad.b;
    const max = Math.max(1, ...series.map((s) => Math.max(s.revenue, s.cost)));
    const nice = (() => { const p = 10 ** Math.floor(Math.log10(max)); return Math.ceil(max / p) * p; })();
    const y = (v) => pad.t + ih - (Math.max(0, v) / nice) * ih;
    const bw = iw / series.length;
    const bar = Math.max(2, Math.min(28, bw * 0.34));
    const short = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(v % 1e6 ? 1 : 0)}tr` : v >= 1e3 ? `${Math.round(v / 1e3)}k` : String(v));
    const lbl = (l) => (/^\d{4}-\d{2}-\d{2}$/.test(l) ? `${l.slice(8)}/${l.slice(5, 7)}` : /^\d{4}-\d{2}$/.test(l) ? `${l.slice(5)}/${l.slice(0, 4)}` : l.replace(/^\d{4}-(\d{2})-(\d{2}) · /, '$2/$1 '));
    const every = Math.ceil(series.length / 16);
    let g = '';
    for (let i = 0; i <= 4; i++) {
      const v = (nice / 4) * i;
      g += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}" stroke="#e4e6eb"/><text x="${pad.l - 8}" y="${y(v) + 4}" text-anchor="end" font-size="12" fill="#6b7180">${short(v)}</text>`;
    }
    const pts = [];
    series.forEach((s, i) => {
      const cx = pad.l + bw * i + bw / 2;
      g += `<g data-i="${i}" class="cbar"><rect x="${pad.l + bw * i}" y="${pad.t}" width="${bw}" height="${ih}" fill="transparent"/>
        <rect x="${cx - bar - 1}" y="${y(s.revenue)}" width="${bar}" height="${pad.t + ih - y(s.revenue)}" fill="#1c5fd1" rx="2"/>
        <rect x="${cx + 1}" y="${y(s.cost)}" width="${bar}" height="${pad.t + ih - y(s.cost)}" fill="#f08c00" rx="2"/></g>`;
      if (i % every === 0) g += `<text x="${cx}" y="${H - pad.b + 18}" text-anchor="middle" font-size="11.5" fill="#454a55">${esc(lbl(s.label))}</text>`;
      pts.push(`${cx},${y(s.profit)}`);
    });
    g += `<polyline points="${pts.join(' ')}" fill="none" stroke="#157f3c" stroke-width="2.5" stroke-linejoin="round"/>`;
    series.forEach((s, i) => { g += `<circle cx="${pad.l + bw * i + bw / 2}" cy="${y(s.profit)}" r="3" fill="#157f3c"/>`; });
    chartSvg.data = series;
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Biểu đồ doanh thu và chi phí">${g}</svg>`;
  }
  function bindChart() {
    const tip = document.getElementById('chart-tip');
    document.querySelectorAll('.cbar').forEach((el) => {
      el.addEventListener('mousemove', (e) => {
        const s = chartSvg.data[Number(el.dataset.i)];
        tip.innerHTML = `<b>${esc(s.label)}</b><br>Doanh thu: ${vnd(s.revenue)}<br>Chi phí: ${vnd(s.cost)}<br>Lợi nhuận: ${vnd(s.profit)}<br>${s.orders} đơn · cost ${s.cost_ratio}%`;
        tip.style.display = 'block';
        tip.style.left = `${Math.min(e.clientX + 14, innerWidth - 200)}px`;
        tip.style.top = `${e.clientY + 14}px`;
      });
      el.addEventListener('mouseleave', () => (tip.style.display = 'none'));
    });
  }

  // ======================================================
  // QR & LINK MENU
  // ======================================================
  function baseUrl() {
    return (S.store.public_base_url || location.origin).replace(/\/+$/, '');
  }
  async function makeQr(text) {
    return (await api('/qr', { method: 'POST', body: { text } })).image;
  }
  /** Ảnh QR có nhãn (tên quán + bàn) để in/dán lên bàn */
  async function labeledQr(dataUrl, title, sub) {
    const img = await loadImage(dataUrl);
    const c = document.createElement('canvas');
    c.width = 800;
    c.height = 1000;
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, 800, 1000);
    g.fillStyle = '#d9480f';
    g.fillRect(0, 0, 800, 120);
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.font = 'bold 46px system-ui, sans-serif';
    g.fillText(S.store.name, 400, 78);
    g.drawImage(img, 100, 150, 600, 600);
    g.fillStyle = '#16181d';
    g.font = 'bold 64px system-ui, sans-serif';
    g.fillText(title, 400, 840);
    g.font = '32px system-ui, sans-serif';
    g.fillStyle = '#454a55';
    g.fillText(sub, 400, 900);
    return new Promise((r) => c.toBlob(r, 'image/png'));
  }

  async function viewQR($v) {
    const base = baseUrl();
    const links = {
      general: `${base}/?source=qr`,
      share: `${base}/?source=link`,
    };
    setActions('');
    $v.innerHTML = `
      ${S.store.public_base_url ? '' : `<div class="status-banner warn" style="margin-bottom:14px">⚠️ Link đang dùng địa chỉ hiện tại <b>${esc(location.origin)}</b>. Nếu khách truy cập bằng tên miền/IP khác, hãy đặt "Địa chỉ công khai" trong <a href="#/settings">Cài đặt</a>.</div>`}
      <div class="grid grid-2">
        <div class="card stack">
          <h2 style="font-size:1.1rem">🔗 Link menu gửi khách (Zalo / SMS / Facebook)</h2>
          <div class="row"><input class="input grow" readonly value="${esc(links.share)}" id="share-link"><button class="btn btn-primary" data-copy="${esc(links.share)}">Copy link</button></div>
          <div class="row wrap">
            <a class="btn btn-sm" target="_blank" rel="noopener" href="https://zalo.me/share?u=${encodeURIComponent(links.share)}">Chia sẻ Zalo</a>
            <a class="btn btn-sm" href="sms:?&body=${encodeURIComponent(`Đặt món tại ${S.store.name}: ${links.share}`)}">Gửi SMS</a>
            <a class="btn btn-sm" target="_blank" href="${esc(links.share)}">Mở thử ↗</a>
          </div>
          <p class="small muted" style="margin:0">Đơn đặt qua link được đánh dấu nguồn "Link" để phân biệt với khách quét QR tại quán.</p>
        </div>
        <div class="card qr-card stack">
          <h2 style="font-size:1.1rem">🔳 QR menu chung</h2>
          <img id="qr-general" alt="QR menu chung">
          <div class="small muted" style="word-break:break-all">${esc(links.general)}</div>
          <div class="row" style="justify-content:center"><button class="btn btn-primary" id="dl-general">⬇️ Tải QR (PNG)</button><button class="btn" data-copy="${esc(links.general)}">Copy link</button></div>
        </div>
      </div>
      <div class="card stack" style="margin-top:16px">
        <h2 style="font-size:1.1rem">🪑 QR theo bàn / kênh</h2>
        <div class="filters" style="margin:0">
          <label class="field"><span>Từ bàn số</span><input class="input" type="number" id="t-from" value="1" min="1"></label>
          <label class="field"><span>Đến bàn số</span><input class="input" type="number" id="t-to" value="6" min="1"></label>
          <label class="field"><span>Hoặc tên bàn/kênh (cách nhau dấu phẩy)</span><input class="input" id="t-names" placeholder="VIP1, Sân vườn, Quầy"></label>
          <button class="btn btn-primary" id="t-gen">Tạo QR</button>
          <button class="btn" id="t-print">🖨️ In tất cả</button>
        </div>
        <div class="grid grid-auto qr-print-grid" id="t-grid" style="grid-template-columns:repeat(auto-fill,minmax(200px,1fr))"></div>
      </div>`;
    $v.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => copyText(b.dataset.copy, 'Đã copy link')));
    const gImg = await makeQr(links.general);
    $v.querySelector('#qr-general').src = gImg;
    $v.querySelector('#dl-general').onclick = async () => downloadBlob(await labeledQr(gImg, 'Quét để đặt món', 'Không cần cài app · Thanh toán VietQR'), 'qr-menu.png');

    $v.querySelector('#t-gen').onclick = safe(async () => {
      let names = $v.querySelector('#t-names').value.split(',').map((x) => x.trim()).filter(Boolean);
      if (!names.length) {
        const a = Number($v.querySelector('#t-from').value) || 1;
        const b = Math.min(a + 99, Number($v.querySelector('#t-to').value) || a);
        names = Array.from({ length: b - a + 1 }, (_, i) => String(a + i));
      }
      const grid = $v.querySelector('#t-grid');
      grid.innerHTML = '<div class="spinner"></div>';
      const cards = await Promise.all(names.map(async (n) => {
        const url = `${base}/?table=${encodeURIComponent(n)}&source=qr`;
        return { n, url, img: await makeQr(url) };
      }));
      grid.innerHTML = cards.map((c, i) => `<div class="card qr-card"><b style="font-size:1.2rem">Bàn ${esc(c.n)}</b><img src="${c.img}" alt="QR bàn ${esc(c.n)}"><div class="small muted" style="word-break:break-all">${esc(c.url)}</div>
        <div class="row no-print" style="justify-content:center"><button class="btn btn-sm" data-dl="${i}">⬇️ Tải</button><button class="btn btn-sm" data-cp="${i}">Copy</button></div></div>`).join('');
      grid.onclick = async (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        const c = cards[Number(b.dataset.dl ?? b.dataset.cp)];
        if (b.dataset.dl !== undefined) downloadBlob(await labeledQr(c.img, `Bàn ${c.n}`, 'Quét mã để gọi món'), `qr-ban-${c.n}.png`);
        else copyText(c.url, 'Đã copy link');
      };
    });
    $v.querySelector('#t-print').onclick = () => window.print();
    $v.querySelector('#t-gen').click();
  }

  // ======================================================
  // CÀI ĐẶT
  // ======================================================
  async function viewSettings($v) {
    const [st, banks] = await Promise.all([api('/settings'), api('/banks')]);
    const s = st.store;
    const p = st.payment;
    const knownBank = banks.some((b) => b.bin === p.bank_bin);
    setActions('');
    $v.innerHTML = `<div class="grid grid-2" style="align-items:start">
      <form class="card stack" id="f-store">
        <h2 style="font-size:1.1rem">🏪 Thông tin cửa hàng</h2>
        <label class="field"><span>Tên cửa hàng <span class="req">*</span></span><input class="input" name="name" value="${esc(s.name)}" maxlength="80"></label>
        <div class="field"><span>Logo</span>${imagePicker('logo', s.logo, { square: true })}</div>
        <div class="grid grid-2">
          <label class="field"><span>Số điện thoại</span><input class="input" name="phone" value="${esc(s.phone)}"></label>
          <label class="field"><span>Giờ mở cửa</span><input class="input" name="opening_hours" value="${esc(s.opening_hours)}" placeholder="07:00 - 22:00"></label>
        </div>
        <label class="field"><span>Địa chỉ</span><input class="input" name="address" value="${esc(s.address)}"></label>
        <label class="field"><span>Thông báo ngắn trên menu</span><textarea class="input" name="notice" maxlength="300">${esc(s.notice)}</textarea></label>
        <div class="field"><span>Hình thức nhận món cho phép</span><div class="row wrap" style="gap:18px">
          ${sw('f_dine_in', s.fulfillment?.dine_in !== false, 'Tại quán')}${sw('f_takeaway', s.fulfillment?.takeaway !== false, 'Mang về')}${sw('f_delivery', s.fulfillment?.delivery !== false, 'Giao hàng')}</div></div>
        ${sw('accepting_orders', s.accepting_orders !== false, 'Đang nhận đơn online')}
        <div class="field"><span>⏰ Hẹn giờ lấy món / giao hàng</span>
          ${sw('allow_schedule', s.allow_schedule !== false, 'Cho khách chọn giờ (ngoài "Sớm nhất")')}</div>
        <div class="grid grid-3">
          <label class="field"><span>Chuẩn bị món mang về (phút)</span><input class="input" type="number" min="0" max="600" name="takeaway_lead_minutes" value="${s.takeaway_lead_minutes ?? 15}"></label>
          <label class="field"><span>Chuẩn bị + giao hàng (phút)</span><input class="input" type="number" min="0" max="600" name="delivery_lead_minutes" value="${s.delivery_lead_minutes ?? 40}"></label>
          <label class="field"><span>Nhận hẹn trước tối đa</span><select class="input" name="schedule_days">${[1, 2, 3, 7].map((d) => `<option value="${d}" ${Number(s.schedule_days ?? 2) === d ? 'selected' : ''}>${d === 1 ? 'Chỉ hôm nay' : d === 2 ? 'Đến ngày mai' : `${d} ngày`}</option>`).join('')}</select></label>
        </div>
        <span class="small muted" style="margin-top:-6px">Giờ hẹn khách chọn được nằm trong <b>Giờ mở cửa</b> ở trên (vd "07:00 - 22:00") và cách hiện tại ít nhất số phút chuẩn bị.</span>
        <label class="field"><span>🛵 Lưu ý giao hàng hiện cho khách</span><input class="input" name="delivery_note" maxlength="200" value="${esc(s.delivery_note || '')}" placeholder="Vd: Miễn phí ship dưới 3km, xa hơn quán báo phí khi xác nhận"></label>
        <label class="field"><span>Địa chỉ công khai (để tạo link/QR)</span><input class="input" name="public_base_url" value="${esc(s.public_base_url || '')}" placeholder="https://order.tenquan.vn (để trống = địa chỉ hiện tại)"></label>
        <button class="btn btn-primary btn-lg">💾 Lưu thông tin cửa hàng</button>
      </form>
      <div class="stack">
        <form class="card stack" id="f-pay">
          <h2 style="font-size:1.1rem">🏦 Tài khoản nhận tiền (VietQR)</h2>
          <label class="field"><span>Ngân hàng</span><select class="input" name="bank_select">
            ${banks.map((b) => `<option value="${b.bin}" ${b.bin === p.bank_bin ? 'selected' : ''}>${esc(b.short)} – ${esc(b.name)} (${b.bin})</option>`).join('')}
            <option value="custom" ${knownBank ? '' : 'selected'}>Khác – tự nhập mã BIN…</option></select></label>
          <div class="grid grid-2">
            <label class="field"><span>Mã BIN (6 số)</span><input class="input" name="bank_bin" value="${esc(p.bank_bin)}" inputmode="numeric" maxlength="6" ${knownBank ? 'readonly' : ''}></label>
            <label class="field"><span>Tên ngân hàng hiển thị</span><input class="input" name="bank_name" value="${esc(p.bank_name)}"></label>
            <label class="field"><span>Số tài khoản <span class="req">*</span></span><input class="input" name="account_no" value="${esc(p.account_no)}" inputmode="numeric"></label>
            <label class="field"><span>Tên chủ tài khoản</span><input class="input" name="account_name" value="${esc(p.account_name)}" style="text-transform:uppercase" placeholder="NGUYEN VAN A"></label>
          </div>
          <label class="field"><span>Mẫu nội dung chuyển khoản</span><input class="input" name="transfer_template" value="${esc(p.transfer_template)}" maxlength="40">
            <span class="small muted" style="font-weight:400">Bắt buộc có <code>{code}</code> = mã đơn. Có thể dùng <code>{table}</code>, <code>{phone}</code>. Tự bỏ dấu, tối đa 25 ký tự.</span></label>
          <div class="field"><span>Ảnh QR tĩnh dự phòng (tùy chọn)</span>${imagePicker('static_qr_image', p.static_qr_image, { square: true, hint: 'Ảnh QR in sẵn từ app ngân hàng' })}</div>
          ${sw('show_static_qr', p.show_static_qr, 'Hiển thị QR dự phòng cho khách')}
          <div class="row wrap"><button class="btn btn-primary btn-lg">💾 Lưu tài khoản ngân hàng</button><button type="button" class="btn" id="test-qr">🔍 Xem thử QR 10.000đ</button></div>
          <div id="test-out"></div>
        </form>
        <form class="card stack" id="f-pass">
          <h2 style="font-size:1.1rem">🔐 Đổi tài khoản / mật khẩu</h2>
          <label class="field"><span>Tên đăng nhập</span><input class="input" name="new_username" value="${esc(S.username)}" autocomplete="username"></label>
          <label class="field"><span>Mật khẩu hiện tại</span><input class="input" type="password" name="current_password" autocomplete="current-password" required></label>
          <label class="field"><span>Mật khẩu mới (≥ 6 ký tự)</span><input class="input" type="password" name="new_password" autocomplete="new-password" required minlength="6"></label>
          <label class="field"><span>Nhập lại mật khẩu mới</span><input class="input" type="password" name="confirm" autocomplete="new-password" required></label>
          <button class="btn btn-primary">Đổi mật khẩu</button>
        </form>
      </div></div>`;
    bindImagePickers($v, { maxSize: 800 });
    const fs = $v.querySelector('#f-store');
    fs.addEventListener('submit', safe(async (e) => {
      e.preventDefault();
      const body = {
        name: fs.name.value, logo: fs.logo.value, phone: fs.phone.value, address: fs.address.value, opening_hours: fs.opening_hours.value, notice: fs.notice.value,
        accepting_orders: fs.accepting_orders.checked, public_base_url: fs.public_base_url.value,
        allow_schedule: fs.allow_schedule.checked, takeaway_lead_minutes: fs.takeaway_lead_minutes.value,
        delivery_lead_minutes: fs.delivery_lead_minutes.value, schedule_days: fs.schedule_days.value, delivery_note: fs.delivery_note.value,
        fulfillment: { dine_in: fs.f_dine_in.checked, takeaway: fs.f_takeaway.checked, delivery: fs.f_delivery.checked },
      };
      await api('/settings/store', { method: 'PUT', body });
      await loadMe();
      toast('Đã lưu thông tin cửa hàng', 'success');
      route();
    }));
    const fp = $v.querySelector('#f-pay');
    fp.bank_select.addEventListener('change', () => {
      const v = fp.bank_select.value;
      if (v === 'custom') { fp.bank_bin.readOnly = false; fp.bank_bin.focus(); return; }
      fp.bank_bin.readOnly = true;
      fp.bank_bin.value = v;
      fp.bank_name.value = banks.find((b) => b.bin === v)?.short || '';
    });
    fp.account_name.addEventListener('input', () => { fp.account_name.value = fp.account_name.value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'D').toUpperCase(); });
    fp.addEventListener('submit', safe(async (e) => {
      e.preventDefault();
      await api('/settings/payment', {
        method: 'PUT',
        body: { bank_bin: fp.bank_bin.value, bank_name: fp.bank_name.value, account_no: fp.account_no.value, account_name: fp.account_name.value, transfer_template: fp.transfer_template.value, static_qr_image: fp.static_qr_image.value, show_static_qr: fp.show_static_qr.checked },
      });
      toast('Đã lưu tài khoản ngân hàng', 'success');
    }));
    $v.querySelector('#test-qr').onclick = safe(async () => {
      const r = await api('/payment/test-qr', { method: 'POST', body: { bank_bin: fp.bank_bin.value, account_no: fp.account_no.value, transfer_template: fp.transfer_template.value } });
      $v.querySelector('#test-out').innerHTML = `<div class="qr-card"><img src="${r.image}" alt="QR thử" style="max-width:220px"><div class="small">Quét bằng app ngân hàng để kiểm tra: số tiền <b>10.000đ</b>, nội dung <b>${esc(r.content)}</b> (không cần chuyển thật).</div></div>`;
    });
    const fw = $v.querySelector('#f-pass');
    fw.addEventListener('submit', safe(async (e) => {
      e.preventDefault();
      if (fw.new_password.value !== fw.confirm.value) return toast('Mật khẩu nhập lại không khớp', 'error');
      const r = await api('/change-password', { method: 'POST', body: { current_password: fw.current_password.value, new_password: fw.new_password.value, new_username: fw.new_username.value } });
      localStorage.setItem('fnb_admin_user', fw.new_username.value);
      S.username = fw.new_username.value;
      toast(r.message, 'success');
      setTimeout(() => logout(), 1200);
    }));
  }

  // ======================================================
  // CHUÔNG BÁO ĐƠN "TIỂU NHỊ"
  // ======================================================
  function urlB64ToUint8(b64) {
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
  }
  async function enablePush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      const ios = /iPhone|iPad/.test(navigator.userAgent);
      throw new Error(ios ? 'Trên iPhone/iPad: bấm Chia sẻ → "Thêm vào MH chính", mở app từ màn hình chính rồi bật lại (iOS 16.4+).' : 'Trình duyệt này không hỗ trợ thông báo đẩy. Hãy dùng Chrome / Edge / Firefox / Safari mới.');
    }
    if (!window.isSecureContext) throw new Error('Thông báo đẩy cần HTTPS (hoặc localhost). Hãy truy cập bằng tên miền có https.');
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Bạn chưa cho phép thông báo. Vào cài đặt trình duyệt để cho phép trang này gửi thông báo.');
    const reg = (await registerSW()) || (await navigator.serviceWorker.ready);
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(S.me.vapid_public_key) });
    await api('/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
    Ringer.pushActive = true;
  }
  async function disablePush() {
    const reg = await navigator.serviceWorker?.getRegistration('/admin');
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } });
      await sub.unsubscribe();
    }
    Ringer.pushActive = false;
  }

  async function viewNotify($v) {
    await loadMe();
    const me = S.me;
    const owner = me.role === 'owner';
    const n = owner ? await api('/settings/notify') : null;
    const reg = await navigator.serviceWorker?.getRegistration('/admin').catch(() => null);
    const pushOn = !!(await reg?.pushManager?.getSubscription().catch(() => null));
    setActions('<button class="btn btn-sm btn-primary" id="ring-test">🔔 Thử chuông trên máy này</button>');
    const secretPh = (k) => (n.secrets_set[k] ? '•••••• (đã lưu – để trống nếu không đổi)' : '');
    const chNote = (k) => (me.channels[k] ? '' : ' <span class="badge">chủ quán chưa bật kênh</span>');

    $v.innerHTML = `
      <div class="status-banner info" style="margin-bottom:16px"><span style="font-size:1.4rem">🔔</span><span>Khi khách bấm <b>Xác nhận đặt hàng</b>, phần mềm đổ chuông <b>"Tiểu nhị... tiểu nhị... tiểu nhị"</b> cho chủ quán và tất cả nhân viên đang hoạt động, qua các kênh mỗi người bật dưới đây.</span></div>
      <div class="grid grid-2" style="align-items:start">
        <form class="card stack" id="f-me">
          <h2 style="font-size:1.1rem">👤 Kênh nhận chuông của tôi</h2>
          <div class="grid grid-2">
            <label class="field"><span>Tên hiển thị</span><input class="input" name="display_name" value="${esc(me.display_name)}" placeholder="Ví dụ: Tiểu nhị Lan"></label>
            <label class="field"><span>Số điện thoại (nhận cuộc gọi)</span><input class="input" name="phone" inputmode="tel" value="${esc(me.phone)}" placeholder="09xx xxx xxx"></label>
          </div>
          <div class="channel-card stack">
            <div class="row between wrap"><h3>📱 App trên máy (chuông + thông báo đẩy)</h3>${sw('notify_app', me.notify_app, 'Nhận')}</div>
            <div class="small">Thiết bị này: ${pushOn ? '<span class="badge ok">Đã bật thông báo đẩy</span>' : '<span class="badge warn">Chưa bật thông báo đẩy</span>'} · Đã đăng ký ${me.push_devices} thiết bị
              · Giọng đọc tiếng Việt: ${Ringer.hasVietnameseVoice ? '<span class="badge ok">có</span>' : '<span class="badge">không có – dùng âm chuông</span>'}</div>
            <div class="row wrap">
              ${pushOn ? '<button type="button" class="btn btn-sm" id="push-off">Tắt thông báo trên máy này</button>' : '<button type="button" class="btn btn-sm btn-primary" id="push-on">📲 Bật thông báo trên máy này</button>'}
              <button type="button" class="btn btn-sm" data-test="app">Gửi thử</button>
            </div>
            <div class="guide">Để điện thoại reo cả khi đã khóa màn hình / đóng trình duyệt:
              <ol><li>Mở trang quản trị bằng <b>Chrome</b> (Android) hoặc <b>Safari</b> (iPhone) qua địa chỉ <b>https</b>.</li>
              <li>Chọn <b>Thêm vào màn hình chính</b> / <b>Cài đặt ứng dụng</b> → app "Tiểu nhị".</li>
              <li>Mở app, vào mục này, bấm <b>Bật thông báo trên máy này</b> và cho phép.</li></ol>
              Khi app đang mở: màn hình đỏ + đọc "Tiểu nhị..." lặp lại đến khi bấm <b>Đã nhận</b>.</div>
          </div>
          <div class="channel-card stack">
            <div class="row between wrap"><h3>💬 Zalo${chNote('zalo')}</h3>${sw('notify_zalo', me.notify_zalo, 'Nhận')}</div>
            <label class="field"><span>Zalo user ID (theo OA của quán)</span><input class="input" name="zalo_user_id" value="${esc(me.zalo_user_id)}" placeholder="Ví dụ: 2512523625412515"></label>
            <div class="row"><button type="button" class="btn btn-sm" data-test="zalo">Gửi thử</button></div>
          </div>
          <div class="channel-card stack">
            <div class="row between wrap"><h3>✈️ Telegram${chNote('telegram')}</h3>${sw('notify_telegram', me.notify_telegram, 'Nhận')}</div>
            <label class="field"><span>Telegram chat ID</span><input class="input" name="telegram_chat_id" value="${esc(me.telegram_chat_id)}" placeholder="Ví dụ: 123456789"></label>
            <div class="row"><button type="button" class="btn btn-sm" data-test="telegram">Gửi thử</button></div>
          </div>
          <div class="channel-card stack">
            <div class="row between wrap"><h3>📞 Gọi điện đọc "Tiểu nhị..."${chNote('call')}</h3>${sw('notify_call', me.notify_call, 'Nhận')}</div>
            <div class="small muted">Gọi tới số điện thoại ở trên. Có phí theo nhà cung cấp tổng đài.</div>
            <div class="row"><button type="button" class="btn btn-sm" data-test="call">Gọi thử</button></div>
          </div>
          <button class="btn btn-primary btn-lg">💾 Lưu kênh nhận chuông của tôi</button>
        </form>
        ${owner ? ownerNotifyHtml(n, secretPh) : '<div class="card small muted">Chủ quán cấu hình âm chuông và các kênh Zalo / Telegram / gọi điện.</div>'}
      </div>
      ${owner ? '<div class="section-title" style="margin-top:20px"><h2>Nhật ký gửi thông báo</h2><button class="btn btn-sm" id="logs-refresh">🔄</button></div><div id="logs"></div>' : ''}`;

    document.getElementById('ring-test').onclick = () => {
      Ringer.unlock();
      Ringer.ring({ id: `test-${Date.now()}`, event: 'test', title: 'Thử chuông: Đơn #DHTEST01', short: 'Bàn 5 · 2 món · 99.000đ', total: 99000, created_at: new Date().toISOString() });
    };
    const fm = $v.querySelector('#f-me');
    const saveMe = async () => {
      const g = (k) => fm[k].value;
      const c = (k) => fm[k].checked;
      await api('/me/notify', { method: 'PUT', body: { display_name: g('display_name'), phone: g('phone'), zalo_user_id: g('zalo_user_id'), telegram_chat_id: g('telegram_chat_id'), notify_app: c('notify_app'), notify_zalo: c('notify_zalo'), notify_telegram: c('notify_telegram'), notify_call: c('notify_call') } });
    };
    fm.addEventListener('submit', safe(async (e) => {
      e.preventDefault();
      await saveMe();
      toast('Đã lưu kênh nhận chuông', 'success');
      route();
    }));
    $v.querySelector('#push-on')?.addEventListener('click', safe(async () => {
      await enablePush();
      toast('Đã bật thông báo đẩy trên máy này', 'success');
      route();
    }));
    $v.querySelector('#push-off')?.addEventListener('click', safe(async () => {
      await disablePush();
      toast('Đã tắt thông báo đẩy trên máy này', 'success');
      route();
    }));
    $v.addEventListener('click', safe(async (e) => {
      const b = e.target.closest('[data-test]');
      if (!b) return;
      b.disabled = true;
      try {
        if (b.closest('#f-me')) await saveMe();
        else if (owner) await saveOwner(true);
        const r = await api('/notify/test', { method: 'POST', body: { channel: b.dataset.test } });
        toast(`✅ ${r.detail}`, 'success');
      } finally {
        b.disabled = false;
        if (owner) loadLogs();
      }
    }));
    if (!owner) return;

    const fo = $v.querySelector('#f-owner');
    const audioBox = fo.querySelector('[data-audio]');
    const setAudio = (url) => {
      fo.ring_audio.value = url;
      audioBox.innerHTML = url ? `<audio controls src="${esc(url)}" style="width:100%"></audio><button type="button" class="btn btn-sm btn-danger" data-audio-rm>Xóa file, dùng giọng đọc tự động</button>` : '<span class="small muted">Đang dùng giọng đọc tự động (Web Speech tiếng Việt).</span>';
    };
    setAudio(n.ring_audio);
    audioBox.addEventListener('click', (e) => e.target.closest('[data-audio-rm]') && setAudio(''));
    const uploadAudio = async (file) => {
      const fd = new FormData();
      const type = (file.type || 'audio/mpeg').split(';')[0];
      fd.append('audio', new File([file], file.name || `tieu-nhi.${type.includes('mp4') ? 'm4a' : type.split('/')[1]}`, { type }));
      const r = await api('/uploads/audio', { method: 'POST', form: fd });
      setAudio(r.url);
      toast('Đã tải âm thanh lên. Nhớ bấm Lưu.', 'success');
    };
    fo.querySelector('[name=audio_file]').addEventListener('change', safe(async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (f) await uploadAudio(f);
    }));
    // Ghi âm trực tiếp giọng "Tiểu nhị... tiểu nhị... tiểu nhị"
    let rec = null;
    fo.querySelector('#rec').addEventListener('click', safe(async (e) => {
      const b = e.currentTarget;
      if (rec) {
        rec.stop();
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('Trình duyệt không hỗ trợ ghi âm, hãy tải file lên.');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks = [];
      rec = new MediaRecorder(stream);
      rec.ondataavailable = (ev) => chunks.push(ev.data);
      rec.onstop = safe(async () => {
        stream.getTracks().forEach((t) => t.stop());
        const mime = rec.mimeType || 'audio/webm';
        rec = null;
        b.textContent = '🎙️ Ghi âm giọng của quán';
        await uploadAudio(new Blob(chunks, { type: mime }));
      });
      rec.start();
      b.textContent = '⏹️ Dừng ghi âm';
      setTimeout(() => rec?.state === 'recording' && rec.stop(), 10000);
    }));
    fo.querySelector('#preview').addEventListener('click', () => {
      Ringer.unlock();
      Ringer.configure({ text: fo.ring_text.value, audio: fo.ring_audio.value });
      Ringer.preview();
    });
    fo.call_provider.addEventListener('change', () => {
      fo.querySelectorAll('[data-provider]').forEach((el) => el.classList.toggle('hidden', el.dataset.provider !== fo.call_provider.value));
    });
    async function saveOwner(silent = false) {
      const g = (k) => fo[k].value;
      const c = (k) => fo[k].checked;
      await api('/settings/notify', {
        method: 'PUT',
        body: {
          ring_text: g('ring_text'), ring_audio: g('ring_audio'), ring_repeat_seconds: g('ring_repeat_seconds'),
          on_new_order: c('on_new_order'), on_payment_reported: c('on_payment_reported'),
          telegram: { enabled: c('tg_enabled'), bot_token: g('tg_bot_token') },
          zalo: { enabled: c('zl_enabled'), app_id: g('zl_app_id'), secret_key: g('zl_secret_key'), access_token: g('zl_access_token'), refresh_token: g('zl_refresh_token') },
          call: {
            enabled: c('call_enabled'), provider: g('call_provider'), delay_minutes: g('call_delay'),
            stringee: { api_key_sid: g('st_sid'), api_key_secret: g('st_secret'), from_number: g('st_from') },
            twilio: { account_sid: g('tw_sid'), auth_token: g('tw_token'), from_number: g('tw_from') },
          },
          webhook: { enabled: c('wh_enabled'), url: g('wh_url') },
        },
      });
      await loadMe();
      if (!silent) toast('Đã lưu cấu hình chuông báo', 'success');
    }
    fo.addEventListener('submit', safe(async (e) => {
      e.preventDefault();
      await saveOwner();
      route();
    }));
    async function loadLogs() {
      const logs = await api('/notify/logs?limit=80');
      const CH = { screen: '🖥️ Màn hình', app: '📱 App', zalo: '💬 Zalo', telegram: '✈️ Telegram', call: '📞 Gọi điện', webhook: '🔗 Webhook' };
      $v.querySelector('#logs').innerHTML = `<div class="table-wrap" style="max-height:420px;overflow:auto"><table class="tbl"><thead><tr><th>Thời gian</th><th>Đơn</th><th>Sự kiện</th><th>Kênh</th><th>Người nhận</th><th>Kết quả</th></tr></thead><tbody>
        ${logs.map((l) => `<tr><td class="small">${fmtDateTime(l.created_at)}</td><td>${esc(l.order_code)}</td><td class="small">${{ new_order: 'Đơn mới', payment_reported: 'Khách báo CK', test: 'Gửi thử' }[l.event] || esc(l.event)}</td>
          <td>${CH[l.channel] || esc(l.channel)}</td><td class="small">${esc(l.recipient)}</td><td class="small">${l.ok ? '<span class="badge ok">OK</span>' : '<span class="badge danger">Lỗi</span>'} ${esc(l.detail)}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">Chưa có thông báo nào</td></tr>'}
      </tbody></table></div>`;
    }
    $v.querySelector('#logs-refresh').onclick = safe(loadLogs);
    await loadLogs();
  }

  function ownerNotifyHtml(n, ph) {
    const c = n.call;
    return `<form class="card stack" id="f-owner">
      <h2 style="font-size:1.1rem">⚙️ Cấu hình chuông & kênh (chủ quán)</h2>
      <label class="field"><span>Câu đọc khi có đơn</span><input class="input" name="ring_text" value="${esc(n.ring_text)}" maxlength="120"></label>
      <div class="field"><span>Âm thanh chuông</span>
        <input type="hidden" name="ring_audio" value="${esc(n.ring_audio)}">
        <div data-audio class="stack" style="margin-bottom:8px"></div>
        <div class="row wrap">
          <button type="button" class="btn btn-sm" id="rec">🎙️ Ghi âm giọng của quán</button>
          <label class="btn btn-sm">📁 Tải file MP3/M4A<input type="file" name="audio_file" accept="audio/*" hidden></label>
          <button type="button" class="btn btn-sm" id="preview">▶️ Nghe thử</button>
        </div>
        <span class="small muted" style="font-weight:400">Ví dụ ghi âm: "Tiểu nhị... tiểu nhị... tiểu nhị... có khách đặt món!" (tối đa 10 giây).</span></div>
      <div class="grid grid-2">
        <label class="field"><span>Lặp lại chuông mỗi (giây)</span><input class="input" type="number" min="3" max="60" name="ring_repeat_seconds" value="${n.ring_repeat_seconds}"></label>
        <div class="stack">${sw('on_new_order', n.on_new_order, 'Báo khi khách đặt đơn mới')}${sw('on_payment_reported', n.on_payment_reported, 'Báo khi khách bấm "Đã chuyển khoản"')}</div>
      </div>

      <div class="channel-card stack">
        <div class="row between wrap"><h3>💬 Zalo OA</h3>${sw('zl_enabled', n.zalo.enabled, 'Bật')}</div>
        <div class="grid grid-2">
          <label class="field"><span>App ID</span><input class="input" name="zl_app_id" value="${esc(n.zalo.app_id)}"></label>
          <label class="field"><span>Secret key</span><input class="input" type="password" name="zl_secret_key" placeholder="${ph('zalo.secret_key')}" autocomplete="off"></label>
          <label class="field"><span>Access token</span><input class="input" type="password" name="zl_access_token" placeholder="${ph('zalo.access_token')}" autocomplete="off"></label>
          <label class="field"><span>Refresh token (tự làm mới)</span><input class="input" type="password" name="zl_refresh_token" placeholder="${ph('zalo.refresh_token')}" autocomplete="off"></label>
        </div>
        <div class="guide"><ol>
          <li>Tạo <b>Zalo Official Account</b> cho quán và ứng dụng tại <b>developers.zalo.me</b>, liên kết OA với ứng dụng.</li>
          <li>Lấy <b>App ID, Secret key</b> và cấp quyền OA để có <b>Access token + Refresh token</b> (phần mềm tự làm mới token).</li>
          <li>Chủ quán & tiểu nhị <b>quan tâm (follow) OA</b> và nhắn 1 tin cho OA; lấy <b>user ID</b> trong mục Tin nhắn của OA → nhập ở "Kênh nhận chuông của tôi".</li>
          <li>Lưu ý chính sách Zalo: OA chỉ gửi tin tư vấn miễn phí cho người đã tương tác với OA gần đây – nhân viên nên nhắn OA định kỳ.</li></ol></div>
      </div>

      <div class="channel-card stack">
        <div class="row between wrap"><h3>✈️ Telegram (miễn phí, dễ cài)</h3>${sw('tg_enabled', n.telegram.enabled, 'Bật')}</div>
        <label class="field"><span>Bot token</span><input class="input" type="password" name="tg_bot_token" placeholder="${ph('telegram.bot_token')}" autocomplete="off"></label>
        <div class="guide"><ol><li>Chat với <b>@BotFather</b> → /newbot → nhận <b>bot token</b>.</li><li>Mỗi người nhắn /start cho bot, lấy <b>chat ID</b> (vd qua @userinfobot) → nhập ở "Kênh nhận chuông của tôi".</li></ol></div>
      </div>

      <div class="channel-card stack">
        <div class="row between wrap"><h3>📞 Gọi điện đọc "Tiểu nhị..."</h3>${sw('call_enabled', c.enabled, 'Bật')}</div>
        <div class="grid grid-2">
          <label class="field"><span>Nhà cung cấp tổng đài</span><select class="input" name="call_provider"><option value="stringee" ${c.provider !== 'twilio' ? 'selected' : ''}>Stringee (Việt Nam)</option><option value="twilio" ${c.provider === 'twilio' ? 'selected' : ''}>Twilio (quốc tế)</option></select></label>
          <label class="field"><span>Chỉ gọi nếu sau (phút) đơn chưa được xử lý</span><input class="input" type="number" min="0" max="30" name="call_delay" value="${c.delay_minutes}"><span class="small muted" style="font-weight:400">0 = gọi ngay khi có đơn</span></label>
        </div>
        <div data-provider="stringee" class="grid grid-2 ${c.provider === 'twilio' ? 'hidden' : ''}">
          <label class="field"><span>API Key SID</span><input class="input" name="st_sid" value="${esc(c.stringee.api_key_sid)}"></label>
          <label class="field"><span>API Key Secret</span><input class="input" type="password" name="st_secret" placeholder="${ph('call.stringee.api_key_secret')}" autocomplete="off"></label>
          <label class="field"><span>Số gọi đi (đầu số đã mua)</span><input class="input" name="st_from" value="${esc(c.stringee.from_number)}" placeholder="84xxxxxxxxx"></label>
        </div>
        <div data-provider="twilio" class="grid grid-2 ${c.provider === 'twilio' ? '' : 'hidden'}">
          <label class="field"><span>Account SID</span><input class="input" name="tw_sid" value="${esc(c.twilio.account_sid)}"></label>
          <label class="field"><span>Auth token</span><input class="input" type="password" name="tw_token" placeholder="${ph('call.twilio.auth_token')}" autocomplete="off"></label>
          <label class="field"><span>Số gọi đi</span><input class="input" name="tw_from" value="${esc(c.twilio.from_number)}" placeholder="+1xxxxxxxxxx"></label>
        </div>
        <div class="guide">Hệ thống gọi tới số của từng người bật "Gọi điện", đọc: <i>"Tiểu nhị. Tiểu nhị. Tiểu nhị. … có đơn hàng mới, bàn …, … món, tổng … đồng."</i> Đăng ký tài khoản & mua đầu số tại nhà cung cấp; cước gọi tính theo phút.</div>
      </div>

      <div class="channel-card stack">
        <div class="row between wrap"><h3>🔗 Webhook (n8n / Make / Zapier…)</h3>${sw('wh_enabled', n.webhook.enabled, 'Bật')}</div>
        <label class="field"><span>URL nhận POST JSON</span><input class="input" name="wh_url" value="${esc(n.webhook.url)}" placeholder="https://..."></label>
        <div class="row"><button type="button" class="btn btn-sm" data-test="webhook">Gửi thử</button></div>
        <div class="small muted">Dùng để nối thêm kênh khác (Zalo cá nhân qua dịch vụ trung gian, SMS, loa thông báo…).</div>
      </div>
      <button class="btn btn-primary btn-lg">💾 Lưu cấu hình chuông</button>
    </form>`;
  }

  // ======================================================
  // NHÂN VIÊN & PHÂN QUYỀN
  // ======================================================
  async function viewUsers($v) {
    const users = await api('/users');
    setActions('<button class="btn btn-sm btn-primary" id="add-user">➕ Thêm nhân viên</button>');
    const yes = (b) => (b ? '✅' : '—');
    $v.innerHTML = `<p class="muted small" style="margin-top:0"><b>Chủ quán</b>: toàn quyền. <b>Tiểu nhị</b>: chỉ xem & xử lý đơn hàng, mở/đóng ca, nhận chuông báo đơn. Tất cả tài khoản đang hoạt động đều nhận chuông theo kênh đã bật.</p>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>Tài khoản</th><th>Quyền</th><th>SĐT</th><th>App</th><th>Zalo</th><th>Telegram</th><th>Gọi điện</th><th>Trạng thái</th><th></th></tr></thead><tbody>
      ${users.map((u) => `<tr data-user="${u.id}"><td><b>${esc(u.display_name || u.username)}</b><div class="small muted">${esc(u.username)}${u.id === S.me.id ? ' (bạn)' : ''}</div></td>
        <td><span class="badge ${u.role === 'owner' ? 'brand' : 'info'}">${u.role === 'owner' ? 'Chủ quán' : 'Tiểu nhị'}</span></td><td>${esc(u.phone) || '—'}</td>
        <td>${yes(u.notify_app)} <span class="small muted">${u.push_devices} máy</span></td><td>${yes(u.notify_zalo)}</td><td>${yes(u.notify_telegram)}</td><td>${yes(u.notify_call)}</td>
        <td>${u.active ? '<span class="badge ok">Hoạt động</span>' : '<span class="badge">Đã khóa</span>'}</td>
        <td class="num" style="white-space:nowrap"><button class="btn btn-sm" data-edit>Sửa</button> ${u.id === S.me.id ? '' : '<button class="btn btn-sm btn-danger" data-del>Xóa</button>'}</td></tr>`).join('')}
      </tbody></table></div>`;
    document.getElementById('add-user').onclick = () => userModal(null);
    $v.addEventListener('click', safe(async (e) => {
      const b = e.target.closest('button');
      const row = b?.closest('[data-user]');
      if (!row) return;
      const u = users.find((x) => x.id === Number(row.dataset.user));
      if (b.hasAttribute('data-edit')) userModal(u);
      if (b.hasAttribute('data-del')) {
        if (!confirm(`Xóa tài khoản "${u.username}"?`)) return;
        await api(`/users/${u.id}`, { method: 'DELETE' });
        toast('Đã xóa', 'success');
        route();
      }
    }));
  }

  function userModal(u) {
    const m = openModal({
      title: u ? `Sửa: ${u.display_name || u.username}` : 'Thêm nhân viên',
      wide: true,
      body: `<form class="stack" id="f"><div class="grid grid-2">
        <label class="field"><span>Tên đăng nhập <span class="req">*</span></span><input class="input" name="username" value="${esc(u?.username || '')}" autocomplete="off"></label>
        <label class="field"><span>${u ? 'Mật khẩu mới (để trống nếu không đổi)' : 'Mật khẩu <span class="req">*</span>'}</span><input class="input" type="password" name="password" autocomplete="new-password" minlength="6"></label>
        <label class="field"><span>Tên hiển thị</span><input class="input" name="display_name" value="${esc(u?.display_name || '')}" placeholder="Tiểu nhị Minh"></label>
        <label class="field"><span>Quyền</span><select class="input" name="role"><option value="staff" ${u?.role !== 'owner' ? 'selected' : ''}>Tiểu nhị (nhân viên)</option><option value="owner" ${u?.role === 'owner' ? 'selected' : ''}>Chủ quán (toàn quyền)</option></select></label>
        <label class="field"><span>Số điện thoại (nhận cuộc gọi)</span><input class="input" name="phone" value="${esc(u?.phone || '')}"></label>
        <label class="field"><span>Zalo user ID</span><input class="input" name="zalo_user_id" value="${esc(u?.zalo_user_id || '')}"></label>
        <label class="field"><span>Telegram chat ID</span><input class="input" name="telegram_chat_id" value="${esc(u?.telegram_chat_id || '')}"></label>
      </div>
      <div class="field"><span>Nhận chuông "Tiểu nhị" qua</span><div class="row wrap" style="gap:18px">
        ${sw('notify_app', u ? u.notify_app : true, '📱 App')}${sw('notify_zalo', u?.notify_zalo, '💬 Zalo')}${sw('notify_telegram', u?.notify_telegram, '✈️ Telegram')}${sw('notify_call', u?.notify_call, '📞 Gọi điện')}</div></div>
      ${sw('active', u ? u.active : true, 'Tài khoản đang hoạt động')}
      </form>`,
      foot: `${u ? '<button class="btn" data-test-user="app">🔔 Gửi chuông thử</button>' : ''}<button class="btn" data-close>Hủy</button><button class="btn btn-primary" id="save">Lưu</button>`,
    });
    const f = m.querySelector('#f');
    const body = () => ({
      username: f.username.value, password: f.password.value, display_name: f.display_name.value, role: f.role.value, phone: f.phone.value,
      zalo_user_id: f.zalo_user_id.value, telegram_chat_id: f.telegram_chat_id.value, notify_app: f.notify_app.checked, notify_zalo: f.notify_zalo.checked,
      notify_telegram: f.notify_telegram.checked, notify_call: f.notify_call.checked, active: f.active.checked,
    });
    m.querySelector('#save').onclick = safe(async () => {
      await api(u ? `/users/${u.id}` : '/users', { method: u ? 'PUT' : 'POST', body: body() });
      toast('Đã lưu tài khoản', 'success');
      closeModal();
      route();
    });
    m.querySelector('[data-test-user]')?.addEventListener('click', safe(async () => {
      const r = await api('/notify/test', { method: 'POST', body: { channel: 'app', user_id: u.id } });
      toast(r.detail, 'success');
    }));
  }

  // ================= Khởi động =================
  if (S.token) start();
  else renderLogin();
})();
