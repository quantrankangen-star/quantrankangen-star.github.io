/* Trang khách hàng: Menu → Giỏ hàng → Xác nhận → Thanh toán VietQR → Theo dõi đơn */
(function () {
  'use strict';
  const { vnd, esc, api, toast, copyText, fmtDateTime, normalizeVN, debounce, loadImage } = window.Common;

  const $app = document.getElementById('app');
  const $sheetRoot = document.getElementById('sheet-root');
  const PLACEHOLDER = 'data:image/svg+xml,' + encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 4 3'><rect width='4' height='3' fill='#eef0f3'/><text x='2' y='1.9' font-size='1.2' text-anchor='middle'>🍽️</text></svg>"
  );
  const FULFILL = {
    dine_in: { label: 'Tại quán', icon: '🍽️' },
    takeaway: { label: 'Mang về', icon: '🥡' },
    delivery: { label: 'Giao hàng', icon: '🛵' },
  };

  // ---------- Tham số URL: ?table=5&source=qr ----------
  const params = new URLSearchParams(location.search);
  if (params.has('table')) sessionStorage.setItem('fnb_table', params.get('table').slice(0, 20));
  if (params.has('source')) sessionStorage.setItem('fnb_source', params.get('source') === 'qr' ? 'qr' : 'link');
  const ctx = {
    table: sessionStorage.getItem('fnb_table') || '',
    source: sessionStorage.getItem('fnb_source') || (params.has('table') ? 'qr' : 'link'),
  };

  // ---------- Trạng thái ----------
  const state = {
    store: null,
    categories: [],
    products: [],
    groups: {},
    productMap: new Map(),
    search: '',
    activeCat: 'all',
    cart: loadCart(),
  };

  function loadCart() {
    try {
      const c = JSON.parse(localStorage.getItem('fnb_cart') || '[]');
      return Array.isArray(c) ? c : [];
    } catch {
      return [];
    }
  }
  function saveCart() {
    localStorage.setItem('fnb_cart', JSON.stringify(state.cart));
  }
  function myOrders() {
    try {
      return JSON.parse(localStorage.getItem('fnb_orders') || '[]');
    } catch {
      return [];
    }
  }
  function rememberOrder(code) {
    const list = myOrders().filter((c) => c !== code);
    list.unshift(code);
    localStorage.setItem('fnb_orders', JSON.stringify(list.slice(0, 10)));
  }

  /** Giá 1 dòng giỏ hàng (hiển thị). Server sẽ tính lại khi đặt hàng. */
  function linePrice(line) {
    const p = state.productMap.get(line.product_id);
    if (!p) return { unit: 0, total: 0, valid: false };
    let opt = 0;
    for (const oid of line.option_ids) {
      for (const gid of p.group_ids) {
        const o = state.groups[gid]?.options.find((x) => x.id === oid);
        if (o) opt += o.price;
      }
    }
    const unit = p.price + opt;
    return { unit, total: unit * line.qty, valid: p.available };
  }
  function optionLabels(line) {
    const p = state.productMap.get(line.product_id);
    if (!p) return [];
    const out = [];
    for (const gid of p.group_ids) {
      const g = state.groups[gid];
      const names = g.options.filter((o) => line.option_ids.includes(o.id)).map((o) => o.name + (o.price ? ` (+${vnd(o.price)})` : ''));
      if (names.length) out.push(`${g.name}: ${names.join(', ')}`);
    }
    return out;
  }
  const cartCount = () => state.cart.reduce((s, l) => s + l.qty, 0);
  const cartTotal = () => state.cart.reduce((s, l) => s + linePrice(l).total, 0);

  // ---------- Router ----------
  function route() {
    closeSheet(true);
    const h = location.hash.replace(/^#\/?/, '');
    if (h.startsWith('order/')) return renderOrder(decodeURIComponent(h.slice(6)));
    if (h === 'cart') return renderCart();
    if (h === 'orders') return renderMyOrders();
    return renderMenu();
  }
  window.addEventListener('hashchange', route);

  async function boot() {
    try {
      const data = await api('/api/menu');
      state.store = data.store;
      if (data.store.server_time) state.clockSkew = Date.parse(data.store.server_time) - Date.now();
      state.categories = data.categories;
      state.products = data.products;
      state.groups = data.groups;
      state.productMap = new Map(data.products.map((p) => [p.id, p]));
      // Loại món không còn tồn tại khỏi giỏ
      state.cart = state.cart.filter((l) => state.productMap.has(l.product_id));
      saveCart();
      document.title = `${data.store.name} – Đặt món online`;
      route();
    } catch (e) {
      $app.innerHTML = `<div class="empty"><p>Không tải được thực đơn.</p><p class="small">${esc(e.message)}</p>
        <button class="btn btn-primary" onclick="location.reload()">Thử lại</button></div>`;
    }
  }

  // ================== MENU ==================
  function renderMenu() {
    const s = state.store;
    const orders = myOrders();
    $app.innerHTML = `
      <header class="store-head">
        <div class="row">
          ${s.logo ? `<img class="logo" src="${esc(s.logo)}" alt="Logo ${esc(s.name)}">` : '<div class="logo-fallback" aria-hidden="true">🍜</div>'}
          <div class="grow">
            <h1>${esc(s.name)}</h1>
            <div class="meta">${s.opening_hours ? `🕒 ${esc(s.opening_hours)}` : ''}${s.phone ? ` · 📞 <a style="color:#fff" href="tel:${esc(s.phone.replace(/\s/g, ''))}">${esc(s.phone)}</a>` : ''}</div>
            ${s.address ? `<div class="meta">📍 ${esc(s.address)}</div>` : ''}
          </div>
          ${ctx.table ? `<span class="table-pill">Bàn ${esc(ctx.table)}</span>` : ''}
        </div>
        ${s.notice ? `<div class="notice">📢 ${esc(s.notice)}</div>` : ''}
        ${!s.accepting_orders ? '<div class="notice" style="background:#fff;color:#c92a2a;font-weight:700">⛔ Cửa hàng đang tạm ngưng nhận đơn online.</div>' : ''}
        ${orders.length ? `<div style="margin-top:10px"><a href="#/orders" style="color:#fff;font-weight:700">🧾 Đơn của tôi (${orders.length}) →</a></div>` : ''}
      </header>
      <div class="sticky-tools">
        <label class="search"><span class="hidden">Tìm món</span>
          <input id="q" class="input" type="search" placeholder="Tìm món ăn, đồ uống..." value="${esc(state.search)}" autocomplete="off">
        </label>
        <nav class="chips" id="chips" aria-label="Danh mục">
          <button class="chip ${state.activeCat === 'all' ? 'active' : ''}" data-cat="all">Tất cả</button>
          ${state.categories.map((c) => `<button class="chip ${state.activeCat === c.id ? 'active' : ''}" data-cat="${c.id}">${esc(c.name)}</button>`).join('')}
        </nav>
      </div>
      <div id="menu-list"></div>
      <div id="cart-bar-slot"></div>`;
    $app.querySelector('#q').addEventListener('input', debounce((e) => {
      state.search = e.target.value;
      renderMenuList();
    }, 150));
    $app.querySelector('#chips').addEventListener('click', (e) => {
      const b = e.target.closest('.chip');
      if (!b) return;
      state.activeCat = b.dataset.cat === 'all' ? 'all' : Number(b.dataset.cat);
      $app.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === b));
      b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
      renderMenuList();
    });
    renderMenuList();
    renderCartBar();
  }

  function renderMenuList() {
    const q = normalizeVN(state.search.trim());
    const list = $app.querySelector('#menu-list');
    const sections = [];
    const cats = [...state.categories, { id: null, name: 'Món khác' }];
    for (const c of cats) {
      if (state.activeCat !== 'all' && state.activeCat !== c.id) continue;
      const items = state.products.filter(
        (p) => p.category_id === c.id && (!q || normalizeVN(`${p.name} ${p.description}`).includes(q))
      );
      if (!items.length) continue;
      sections.push(`<section class="menu-section"><h2>${esc(c.name)}</h2>${items.map(productCard).join('')}</section>`);
    }
    list.innerHTML = sections.join('') || `<div class="empty">😕 Không tìm thấy món phù hợp${q ? ` với “${esc(state.search)}”` : ''}.</div>`;
    list.onclick = (e) => {
      const card = e.target.closest('.product');
      if (!card || card.classList.contains('soldout')) return;
      openProduct(Number(card.dataset.id));
    };
  }

  function productCard(p) {
    const inCart = state.cart.filter((l) => l.product_id === p.id).reduce((s, l) => s + l.qty, 0);
    return `<button class="product ${p.available ? '' : 'soldout'}" data-id="${p.id}" ${p.available ? '' : 'aria-disabled="true"'}>
      <img class="thumb" src="${esc(p.image || PLACEHOLDER)}" alt="" loading="lazy" decoding="async">
      <div class="info">
        <div class="name">${esc(p.name)}</div>
        ${p.description ? `<div class="desc">${esc(p.description)}</div>` : ''}
        <div class="bottom">
          <span class="price">${vnd(p.price)}</span>
          ${p.available
            ? `<span class="add ${inCart ? 'in-cart' : ''}" aria-label="Thêm ${esc(p.name)}">${inCart ? `×${inCart}` : '+'}</span>`
            : '<span class="badge danger">Hết hàng</span>'}
        </div>
      </div>
    </button>`;
  }

  function renderCartBar() {
    const slot = document.getElementById('cart-bar-slot');
    if (!slot) return;
    const n = cartCount();
    slot.innerHTML = n
      ? `<button class="cart-bar" onclick="location.hash='#/cart'">
           <span class="count">${n}</span><span><b>${vnd(cartTotal())}</b><br><span class="small" style="opacity:.8">Tạm tính</span></span>
           <span class="go">Xem giỏ hàng →</span></button>`
      : '';
  }

  // ================== Ngăn kéo chọn món ==================
  let sheetState = null;

  function openProduct(productId, editIndex = null) {
    const p = state.productMap.get(productId);
    if (!p) return;
    const editing = editIndex != null ? state.cart[editIndex] : null;
    const selected = new Set(editing ? editing.option_ids : []);
    if (!editing) {
      // chọn sẵn lựa chọn mặc định của nhóm 1 lựa chọn
      for (const gid of p.group_ids) {
        const g = state.groups[gid];
        if (g.type === 'single') {
          const d = g.options.find((o) => o.is_default && o.available);
          if (d) selected.add(d.id);
        }
      }
    }
    sheetState = { p, selected, qty: editing ? editing.qty : 1, note: editing ? editing.note : '', editIndex };

    $sheetRoot.innerHTML = `
      <div class="sheet-backdrop" data-close></div>
      <div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(p.name)}">
        <button class="icon-btn sheet-close" data-close aria-label="Đóng">✕</button>
        <div class="sheet-body">
          <img class="sheet-hero" src="${esc(p.image || PLACEHOLDER)}" alt="">
          <div class="sheet-section">
            <h2 style="font-size:1.3rem">${esc(p.name)}</h2>
            ${p.description ? `<p class="muted" style="margin:6px 0 0">${esc(p.description)}</p>` : ''}
            <div class="price" style="font-size:1.2rem;margin-top:8px">${vnd(p.price)}</div>
          </div>
          ${p.group_ids.map((gid) => groupHtml(state.groups[gid])).join('')}
          <div class="sheet-section">
            <label class="field"><span>Ghi chú cho món này</span>
              <textarea class="input" id="item-note" maxlength="200" placeholder="Ví dụ: để riêng nước dùng, không lấy muỗng...">${esc(sheetState.note)}</textarea>
            </label>
          </div>
        </div>
        <div class="sheet-foot">
          <div class="stepper">
            <button class="icon-btn" data-qty="-1" aria-label="Giảm">−</button>
            <span class="qty" id="sheet-qty">${sheetState.qty}</span>
            <button class="icon-btn" data-qty="1" aria-label="Tăng">+</button>
          </div>
          <button class="btn btn-primary btn-lg grow" id="sheet-add"></button>
        </div>
      </div>`;
    const sheet = $sheetRoot.querySelector('.sheet');
    requestAnimationFrame(() => {
      $sheetRoot.querySelector('.sheet-backdrop').classList.add('show');
      sheet.classList.add('show');
    });
    document.body.style.overflow = 'hidden';
    $sheetRoot.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', () => closeSheet()));
    $sheetRoot.querySelectorAll('[data-qty]').forEach((b) =>
      b.addEventListener('click', () => {
        sheetState.qty = Math.max(1, Math.min(99, sheetState.qty + Number(b.dataset.qty)));
        $sheetRoot.querySelector('#sheet-qty').textContent = sheetState.qty;
        updateSheetPrice();
      })
    );
    sheet.addEventListener('change', (e) => {
      const input = e.target;
      if (!input.matches('input[data-opt]')) return;
      const gid = Number(input.dataset.group);
      const g = state.groups[gid];
      const oid = Number(input.dataset.opt);
      if (g.type === 'single') {
        g.options.forEach((o) => sheetState.selected.delete(o.id));
        sheetState.selected.add(oid);
      } else if (input.checked) {
        const count = g.options.filter((o) => sheetState.selected.has(o.id)).length;
        if (g.max_select && count >= g.max_select) {
          input.checked = false;
          toast(`"${g.name}" chọn tối đa ${g.max_select}`, 'error');
          return;
        }
        sheetState.selected.add(oid);
      } else sheetState.selected.delete(oid);
      const err = sheet.querySelector(`[data-err="${gid}"]`);
      if (err) err.textContent = '';
      updateSheetPrice();
    });
    // Cho phép bỏ chọn radio không bắt buộc bằng cách bấm lại
    sheet.addEventListener('click', (e) => {
      const input = e.target.closest('input[type=radio][data-opt]');
      if (!input) return;
      const g = state.groups[Number(input.dataset.group)];
      if (!g.required && input.dataset.wasChecked === '1') {
        input.checked = false;
        sheetState.selected.delete(Number(input.dataset.opt));
        updateSheetPrice();
      }
      sheet.querySelectorAll(`input[data-group="${g.id}"]`).forEach((x) => (x.dataset.wasChecked = x.checked ? '1' : '0'));
    });
    sheet.querySelector('#sheet-add').addEventListener('click', addFromSheet);
    updateSheetPrice();
  }

  function groupHtml(g) {
    const hint = g.type === 'single' ? 'Chọn 1' : g.max_select ? `Chọn tối đa ${g.max_select}` : 'Chọn nhiều';
    return `<div class="sheet-section" data-group-box="${g.id}">
      <div class="group-head">
        <h3>${esc(g.name)}</h3>
        <span class="row" style="gap:6px"><span class="small muted">${hint}</span>
        ${g.required ? '<span class="badge brand">Bắt buộc</span>' : '<span class="badge">Tùy chọn</span>'}</span>
      </div>
      <div class="group-error" data-err="${g.id}"></div>
      ${g.options
        .map((o) => {
          const checked = sheetState.selected.has(o.id);
          return `<label class="opt ${o.available ? '' : 'disabled'}">
            <input type="${g.type === 'single' ? 'radio' : 'checkbox'}" name="g${g.id}" data-group="${g.id}" data-opt="${o.id}"
              ${checked ? 'checked data-was-checked="1"' : ''} ${o.available ? '' : 'disabled'}>
            <span class="opt-name">${esc(o.name)}${o.available ? '' : ' <span class="badge danger">Hết</span>'}</span>
            <span class="${o.price ? 'price' : 'muted small'}">${o.price ? `+${vnd(o.price)}` : '0đ'}</span>
          </label>`;
        })
        .join('')}
    </div>`;
  }

  function updateSheetPrice() {
    const { p, selected, qty } = sheetState;
    const line = { product_id: p.id, option_ids: [...selected], qty };
    const { total } = linePrice(line);
    const btn = $sheetRoot.querySelector('#sheet-add');
    btn.textContent = `${sheetState.editIndex != null ? 'Cập nhật' : 'Thêm vào giỏ'} · ${vnd(total)}`;
  }

  function addFromSheet() {
    const { p, selected, qty, editIndex } = sheetState;
    // Kiểm tra nhóm bắt buộc
    let firstErr = null;
    for (const gid of p.group_ids) {
      const g = state.groups[gid];
      const chosen = g.options.filter((o) => selected.has(o.id)).length;
      if (g.required && !chosen) {
        const el = $sheetRoot.querySelector(`[data-err="${gid}"]`);
        el.textContent = `Vui lòng chọn ${g.name.toLowerCase()}`;
        firstErr = firstErr || $sheetRoot.querySelector(`[data-group-box="${gid}"]`);
      }
    }
    if (firstErr) {
      firstErr.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    // Sắp xếp option theo thứ tự nhóm để gộp dòng trùng
    const option_ids = [];
    for (const gid of p.group_ids) for (const o of state.groups[gid].options) if (selected.has(o.id)) option_ids.push(o.id);
    const note = $sheetRoot.querySelector('#item-note').value.trim().slice(0, 200);
    const line = { product_id: p.id, option_ids, qty, note };
    if (editIndex != null) {
      state.cart[editIndex] = line;
    } else {
      const same = state.cart.find((l) => l.product_id === p.id && l.note === note && l.option_ids.join(',') === option_ids.join(','));
      if (same) same.qty = Math.min(99, same.qty + qty);
      else state.cart.push(line);
    }
    saveCart();
    closeSheet();
    toast(editIndex != null ? 'Đã cập nhật món' : `Đã thêm ${qty} × ${p.name}`, 'success');
    if (location.hash === '#/cart') renderCart();
    else {
      renderMenuList();
      renderCartBar();
    }
  }

  function closeSheet(immediate = false) {
    const sheet = $sheetRoot.querySelector('.sheet');
    document.body.style.overflow = '';
    if (!sheet) return;
    if (immediate) {
      $sheetRoot.innerHTML = '';
      return;
    }
    sheet.classList.remove('show');
    $sheetRoot.querySelector('.sheet-backdrop')?.classList.remove('show');
    setTimeout(() => ($sheetRoot.innerHTML = ''), 220);
  }
  document.addEventListener('keydown', (e) => e.key === 'Escape' && closeSheet());

  // ================== GIỎ HÀNG & XÁC NHẬN ==================
  function renderCart() {
    const s = state.store;
    const saved = JSON.parse(localStorage.getItem('fnb_customer') || '{}');
    const enabled = Object.keys(FULFILL).filter((k) => s.fulfillment?.[k] !== false);
    let fulfillment = ctx.table && enabled.includes('dine_in') ? 'dine_in' : saved.fulfillment && enabled.includes(saved.fulfillment) ? saved.fulfillment : enabled[0];

    if (!state.cart.length) {
      $app.innerHTML = `${pageHead('Giỏ hàng', '#/')}
        <div class="empty"><div style="font-size:3rem">🛒</div><p>Giỏ hàng đang trống.</p>
        <a class="btn btn-primary" href="#/">Xem thực đơn</a></div>`;
      return;
    }
    $app.innerHTML = `${pageHead('Giỏ hàng & Xác nhận', '#/')}
      <div class="page stack">
        <div class="card">
          <div class="row between"><h2 style="font-size:1.05rem">Món đã chọn (${cartCount()})</h2><a href="#/" class="small" style="font-weight:700">+ Thêm món</a></div>
          <div id="lines">${state.cart.map(lineHtml).join('')}</div>
        </div>
        <form id="checkout" class="card stack" novalidate>
          <h2 style="font-size:1.05rem">Thông tin nhận món</h2>
          <div class="seg" role="radiogroup" aria-label="Hình thức nhận">
            ${enabled.map((k) => `<label><input type="radio" name="fulfillment" value="${k}" ${k === fulfillment ? 'checked' : ''}><span><i>${FULFILL[k].icon}</i>${FULFILL[k].label}</span></label>`).join('')}
          </div>
          <label class="field" id="f-table"><span>Số bàn</span>
            <input class="input" name="table_no" value="${esc(ctx.table)}" maxlength="20" placeholder="Ví dụ: 5" inputmode="numeric"></label>
          <label class="field"><span>Tên của bạn <span class="req">*</span></span>
            <input class="input" name="customer_name" required maxlength="80" autocomplete="name" value="${esc(saved.customer_name || '')}" placeholder="Nguyễn Văn A"></label>
          <label class="field"><span>Số điện thoại <span class="req">*</span></span>
            <input class="input" name="phone" required type="tel" inputmode="tel" autocomplete="tel" maxlength="15" value="${esc(saved.phone || '')}" placeholder="09xx xxx xxx"></label>
          <div class="field" id="f-when"><span id="when-label">Thời gian nhận</span>
            <div class="seg seg-sm" role="radiogroup">
              <label><input type="radio" name="when" value="asap" ${saved.when === 'later' ? '' : 'checked'}><span id="asap-label">⚡ Sớm nhất</span></label>
              ${s.allow_schedule ? `<label><input type="radio" name="when" value="later" ${saved.when === 'later' ? 'checked' : ''}><span>🕐 Hẹn giờ</span></label>` : ''}
            </div>
            <div class="row when-pick hidden" id="when-pick">
              <select class="input" name="sched_day" aria-label="Ngày"></select>
              <select class="input" name="sched_time" aria-label="Giờ"></select>
            </div>
          </div>
          <div class="stack hidden" id="f-delivery">
            <label class="field"><span>Địa chỉ giao hàng <span class="req">*</span></span>
              <input class="input" name="address" maxlength="250" autocomplete="street-address" value="${esc(saved.address || '')}" placeholder="Số nhà, tên đường (vd: 12 Lê Lợi)"></label>
            <label class="field"><span>Phường / Xã</span>
              <input class="input" name="ward" maxlength="80" value="${esc(saved.ward || '')}" placeholder="Vd: Phường Bến Thành"></label>
            <div class="geo-row">
              <button type="button" class="btn btn-sm" id="geo-btn">📍 Dùng vị trí hiện tại</button>
              <span class="small muted" id="geo-status">${saved.geo ? '✓ Đã gắn vị trí lần trước' : 'Giúp shipper tìm đúng nhà'}</span>
            </div>
            <label class="field"><span>Hướng dẫn cho shipper</span>
              <input class="input" name="address_note" maxlength="200" value="${esc(saved.address_note || '')}" placeholder="Tòa nhà, tầng, cổng, hẻm, gửi bảo vệ..."></label>
            <label class="check"><input type="checkbox" id="other-recipient" ${saved.recipient_name || saved.recipient_phone ? 'checked' : ''}><span>Người nhận khác người đặt</span></label>
            <div class="stack hidden" id="f-recipient">
              <label class="field"><span>Tên người nhận</span>
                <input class="input" name="recipient_name" maxlength="80" value="${esc(saved.recipient_name || '')}" placeholder="Vd: Anh Minh"></label>
              <label class="field"><span>SĐT người nhận</span>
                <input class="input" name="recipient_phone" type="tel" inputmode="tel" maxlength="15" value="${esc(saved.recipient_phone || '')}" placeholder="09xx xxx xxx"></label>
            </div>
            ${s.delivery_note ? `<div class="hint">🛵 ${esc(s.delivery_note)}</div>` : ''}
          </div>
          <label class="field"><span>Ghi chú chung cho đơn</span>
            <textarea class="input" name="note" maxlength="300" placeholder="Ví dụ: giao giờ hành chính, gọi trước khi đến..."></textarea></label>
        </form>
        <div style="height:90px"></div>
      </div>
      <div class="sticky-foot">
        <div class="total-row" style="margin-bottom:10px"><span>Tổng thanh toán</span><strong id="cart-total">${vnd(cartTotal())}</strong></div>
        <button class="btn btn-primary btn-lg btn-block" id="place" ${s.accepting_orders ? '' : 'disabled'}>${s.accepting_orders ? 'Xác nhận đặt hàng' : 'Cửa hàng tạm ngưng nhận đơn'}</button>
      </div>`;

    const form = $app.querySelector('#checkout');
    form.dataset.geo = saved.geo || '';
    const toggle = () => {
      fulfillment = form.fulfillment.value;
      const delivery = fulfillment === 'delivery';
      $app.querySelector('#f-table').classList.toggle('hidden', fulfillment !== 'dine_in');
      $app.querySelector('#f-delivery').classList.toggle('hidden', !delivery);
      $app.querySelector('#f-when').classList.toggle('hidden', fulfillment === 'dine_in');
      $app.querySelector('#f-recipient').classList.toggle('hidden', !$app.querySelector('#other-recipient').checked);
      const lead = leadMinutes(fulfillment);
      $app.querySelector('#when-label').textContent = delivery ? 'Thời gian giao hàng' : 'Thời gian đến lấy món';
      const { open, close } = parseHours(state.store.opening_hours);
      const w = vnWall(serverNow());
      const nowMin = w.getUTCHours() * 60 + w.getUTCMinutes();
      const isOpen = nowMin >= open && nowMin <= close;
      $app.querySelector('#asap-label').textContent = isOpen ? `⚡ Sớm nhất${lead ? ` (~${lead} phút)` : ''}` : '⚡ Khi quán mở cửa';
      const later = form.when.value === 'later';
      $app.querySelector('#when-pick').classList.toggle('hidden', !later);
      if (later) fillSlots(form, fulfillment);
    };
    form.addEventListener('change', (e) => {
      if (e.target.name === 'sched_day') return fillSlots(form, fulfillment, true);
      if (['fulfillment', 'when'].includes(e.target.name) || e.target.id === 'other-recipient') toggle();
    });
    form.address.addEventListener('input', () => {
      // Đổi địa chỉ thì bỏ vị trí đã gắn trước đó
      if (form.dataset.geo) {
        form.dataset.geo = '';
        $app.querySelector('#geo-status').textContent = 'Giúp shipper tìm đúng nhà';
      }
    });
    $app.querySelector('#geo-btn').addEventListener('click', () => locate(form));
    toggle();

    $app.querySelector('#lines').addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const i = Number(b.dataset.i);
      const act = b.dataset.act;
      if (act === 'inc') state.cart[i].qty = Math.min(99, state.cart[i].qty + 1);
      if (act === 'dec') {
        if (state.cart[i].qty > 1) state.cart[i].qty--;
        else if (confirm('Xóa món này khỏi giỏ?')) state.cart.splice(i, 1);
      }
      if (act === 'del') state.cart.splice(i, 1);
      if (act === 'edit') return openProduct(state.cart[i].product_id, i);
      saveCart();
      renderCart();
    });
    $app.querySelector('#place').addEventListener('click', () => placeOrder(form));
  }

  // ---------- Giờ hẹn lấy món / giao hàng ----------
  const DOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const leadMinutes = (f) => Number(f === 'delivery' ? state.store.delivery_lead_minutes : state.store.takeaway_lead_minutes) || 0;
  function parseHours(text) {
    const m = String(text || '').match(/(\d{1,2})[:hg.](\d{2})?\s*[-–—~đến]+\s*(\d{1,2})[:hg.](\d{2})?/i);
    if (!m) return { open: 0, close: 24 * 60 - 1 };
    const open = Number(m[1]) * 60 + Number(m[2] || 0);
    let close = Number(m[3]) * 60 + Number(m[4] || 0);
    if (close === 0 || close > 24 * 60) close = 24 * 60 - 1;
    return close > open ? { open, close } : { open, close: 24 * 60 - 1 }; // mở qua đêm: hẹn tới cuối ngày
  }
  /** Giờ "bây giờ" theo đồng hồ máy chủ (điện thoại khách có thể chạy lệch giờ) */
  const serverNow = () => Date.now() + (state.clockSkew || 0);
  const vnWall = (ms) => new Date(ms + 7 * 3600 * 1000); // đọc bằng getUTC* = giờ Việt Nam
  const pad = (n) => String(n).padStart(2, '0');
  /** Ngày + giờ (giờ VN) → ISO */
  const vnIso = (dateStr, minutes) => new Date(Date.parse(`${dateStr}T00:00:00Z`) + (minutes - 7 * 60) * 60000).toISOString();

  function scheduleDays(fulfillment) {
    const s = state.store;
    const { open, close } = parseHours(s.opening_hours);
    const step = 15;
    const earliest = serverNow() + leadMinutes(fulfillment) * 60000;
    const days = [];
    for (let d = 0; d < Math.max(1, s.schedule_days || 1); d++) {
      const w = vnWall(serverNow() + d * 86400000);
      const date = `${w.getUTCFullYear()}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}`;
      const slots = [];
      for (let m = Math.ceil(open / step) * step; m <= close; m += step) {
        if (Date.parse(vnIso(date, m)) >= earliest) slots.push(m);
      }
      if (!slots.length) continue;
      const label = d === 0 ? 'Hôm nay' : d === 1 ? 'Ngày mai' : `${DOW[w.getUTCDay()]} ${pad(w.getUTCDate())}/${pad(w.getUTCMonth() + 1)}`;
      days.push({ date, label, slots });
    }
    return days;
  }

  function fillSlots(form, fulfillment, keepDay = false) {
    const days = scheduleDays(fulfillment);
    const daySel = form.sched_day;
    const timeSel = form.sched_time;
    const prevDay = keepDay ? daySel.value : daySel.value || '';
    const prevTime = timeSel.value;
    if (!days.length) {
      daySel.innerHTML = '<option value="">Hết giờ nhận hẹn</option>';
      timeSel.innerHTML = '';
      return;
    }
    daySel.innerHTML = days.map((d) => `<option value="${d.date}">${d.label}</option>`).join('');
    if (days.some((d) => d.date === prevDay)) daySel.value = prevDay;
    const day = days.find((d) => d.date === daySel.value) || days[0];
    timeSel.innerHTML = day.slots.map((m) => `<option value="${m}">${pad(Math.floor(m / 60))}:${pad(m % 60)}</option>`).join('');
    if (day.slots.includes(Number(prevTime))) timeSel.value = prevTime;
  }

  /** "11:30 hôm nay" / "08:00 ngày mai" / "08:00 T5 25/12" */
  function whenText(iso) {
    const t = vnWall(Date.parse(iso));
    const today = vnWall(serverNow());
    const key = (w) => `${w.getUTCFullYear()}-${w.getUTCMonth()}-${w.getUTCDate()}`;
    const tomorrow = vnWall(serverNow() + 86400000);
    const day = key(t) === key(today) ? 'hôm nay' : key(t) === key(tomorrow) ? 'ngày mai' : `${DOW[t.getUTCDay()]} ${pad(t.getUTCDate())}/${pad(t.getUTCMonth() + 1)}`;
    return `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())} ${day}`;
  }

  /** Lấy vị trí GPS của khách để shipper mở bản đồ chỉ đường */
  function locate(form) {
    const st = $app.querySelector('#geo-status');
    if (!navigator.geolocation) return (st.textContent = 'Trình duyệt không hỗ trợ định vị');
    st.textContent = 'Đang lấy vị trí...';
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        form.dataset.geo = `${latitude.toFixed(6)},${longitude.toFixed(6)}`;
        st.textContent = `✓ Đã gắn vị trí (sai số ~${Math.round(accuracy)}m)`;
        st.style.color = 'var(--ok, #15803d)';
      },
      (err) => {
        st.textContent = err.code === 1 ? 'Bạn chưa cho phép truy cập vị trí – vẫn có thể nhập địa chỉ' : 'Chưa lấy được vị trí, thử lại sau';
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
  }

  function lineHtml(l, i) {
    const p = state.productMap.get(l.product_id);
    const { unit, total, valid } = linePrice(l);
    return `<div class="line">
      <img class="thumb" src="${esc(p.image || PLACEHOLDER)}" alt="">
      <div class="grow">
        <div class="row between" style="align-items:flex-start"><b>${esc(p.name)}</b><span class="price">${vnd(total)}</span></div>
        ${optionLabels(l).map((t) => `<div class="opts">• ${esc(t)}</div>`).join('')}
        ${l.note ? `<div class="note">“${esc(l.note)}”</div>` : ''}
        ${valid ? '' : '<div class="badge danger">Món đã hết – vui lòng xóa</div>'}
        <div class="small muted">${vnd(unit)} × ${l.qty}</div>
        <div class="row between" style="margin-top:6px">
          <div class="stepper sm">
            <button class="icon-btn" data-act="dec" data-i="${i}" aria-label="Giảm">−</button>
            <span class="qty">${l.qty}</span>
            <button class="icon-btn" data-act="inc" data-i="${i}" aria-label="Tăng">+</button>
          </div>
          <div class="row" style="gap:4px">
            <button class="btn btn-sm btn-ghost" data-act="edit" data-i="${i}">✏️ Sửa</button>
            <button class="btn btn-sm btn-ghost" style="color:var(--danger)" data-act="del" data-i="${i}">🗑 Xóa</button>
          </div>
        </div>
      </div>
    </div>`;
  }

  function pageHead(title, back) {
    return `<header class="page-head"><a class="icon-btn" href="${back}" aria-label="Quay lại" style="text-decoration:none;color:inherit">←</a><h1>${esc(title)}</h1></header>`;
  }

  async function placeOrder(form) {
    const f = Object.fromEntries(new FormData(form));
    const errs = [];
    if (!f.customer_name?.trim()) errs.push(['customer_name', 'Vui lòng nhập tên']);
    const phone = (f.phone || '').replace(/[\s.-]/g, '');
    if (!/^(\+?84|0)\d{8,10}$/.test(phone)) errs.push(['phone', 'Số điện thoại chưa đúng']);
    const delivery = f.fulfillment === 'delivery';
    if (delivery && (f.address || '').trim().length < 5) errs.push(['address', 'Vui lòng nhập địa chỉ giao hàng']);
    const otherRecipient = delivery && $app.querySelector('#other-recipient')?.checked;
    const rPhone = otherRecipient ? (f.recipient_phone || '').replace(/[\s.-]/g, '') : '';
    if (rPhone && !/^(\+?84|0)\d{8,10}$/.test(rPhone)) errs.push(['recipient_phone', 'SĐT người nhận chưa đúng']);
    let scheduled_at = null;
    if (f.fulfillment !== 'dine_in' && f.when === 'later') {
      if (!f.sched_day || f.sched_time === undefined || f.sched_time === '') errs.push(['sched_day', 'Hôm nay đã hết giờ nhận hẹn, vui lòng chọn ngày khác']);
      else scheduled_at = vnIso(f.sched_day, Number(f.sched_time));
    }
    form.querySelectorAll('.input').forEach((i) => (i.style.borderColor = ''));
    if (errs.length) {
      errs.forEach(([n]) => (form[n].style.borderColor = 'var(--danger)'));
      form[errs[0][0]].focus();
      toast(errs[0][1], 'error');
      return;
    }
    localStorage.setItem(
      'fnb_customer',
      JSON.stringify({
        customer_name: f.customer_name.trim(),
        phone,
        fulfillment: f.fulfillment,
        when: f.when,
        address: f.address || '',
        ward: f.ward || '',
        address_note: f.address_note || '',
        geo: form.dataset.geo || '',
        recipient_name: otherRecipient ? f.recipient_name || '' : '',
        recipient_phone: rPhone,
      })
    );
    const btn = $app.querySelector('#place');
    btn.disabled = true;
    btn.textContent = 'Đang gửi đơn...';
    try {
      const order = await api('/api/orders', {
        method: 'POST',
        body: {
          customer_name: f.customer_name.trim(),
          phone,
          fulfillment: f.fulfillment,
          address: f.address,
          ward: f.ward,
          address_note: f.address_note,
          geo: delivery ? form.dataset.geo || '' : '',
          recipient_name: otherRecipient ? f.recipient_name : '',
          recipient_phone: rPhone,
          scheduled_at,
          note: f.note,
          table_no: f.fulfillment === 'dine_in' ? f.table_no : '',
          source: ctx.source,
          items: state.cart.map((l) => ({ product_id: l.product_id, qty: l.qty, option_ids: l.option_ids, note: l.note })),
        },
      });
      state.cart = [];
      saveCart();
      rememberOrder(order.code);
      location.hash = `#/order/${order.code}`;
    } catch (e) {
      toast(e.message, 'error');
      btn.disabled = false;
      btn.textContent = 'Xác nhận đặt hàng';
      if (e.status === 409) boot(); // món vừa hết hàng → tải lại menu
    }
  }

  // ================== THANH TOÁN & THEO DÕI ĐƠN ==================
  let pollTimer = null;
  let orderStream = null;
  let onVisible = null;

  function stopOrderWatch() {
    clearInterval(pollTimer);
    orderStream?.close();
    orderStream = null;
    if (onVisible) document.removeEventListener('visibilitychange', onVisible);
    onVisible = null;
  }

  async function renderOrder(code) {
    stopOrderWatch();
    $app.innerHTML = `${pageHead(`Đơn ${code}`, '#/')}<div class="spinner"></div>`;
    let pay;
    try {
      pay = await api(`/api/orders/${encodeURIComponent(code)}/payment`);
    } catch (e) {
      $app.innerHTML = `${pageHead('Đơn hàng', '#/')}<div class="empty"><p>${esc(e.message)}</p><a class="btn" href="#/">Về thực đơn</a></div>`;
      return;
    }
    rememberOrder(pay.order.code);
    drawOrder(pay);

    // Lấy trạng thái mới nhất; vẽ lại + rung nhẹ khi quán vừa cập nhật đơn
    let busy = false;
    const refresh = async () => {
      if (!location.hash.includes(code)) return stopOrderWatch();
      if (busy) return;
      busy = true;
      try {
        const o = await api(`/api/orders/${encodeURIComponent(code)}`);
        if (o.status !== pay.order.status || o.payment_status !== pay.order.payment_status) {
          pay.order = o;
          drawOrder(pay);
          // Quán vừa cập nhật: cuộn lên thanh trạng thái + thông báo nổi + rung nhẹ
          const [type, icon, text] = statusBanner(o);
          toast(`${icon} ${text}`, type === 'danger' ? 'error' : 'success');
          window.scrollTo({ top: 0, behavior: 'smooth' });
          if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
        }
      } catch {
        /* bỏ qua lỗi mạng tạm thời */
      } finally {
        busy = false;
      }
    };
    // 1) Kết nối trực tiếp: quán bấm xác nhận → trang khách đổi ngay
    if (window.EventSource) {
      orderStream = new EventSource(`/api/orders/${encodeURIComponent(code)}/events`);
      orderStream.addEventListener('status', (e) => {
        const s = JSON.parse(e.data);
        if (s.status !== pay.order.status || s.payment_status !== pay.order.payment_status) refresh();
      });
    }
    // 2) Dự phòng khi mạng chặn kết nối trực tiếp: kiểm tra định kỳ
    pollTimer = setInterval(refresh, 15000);
    // 3) Khách tắt màn hình / chuyển app rồi quay lại → cập nhật ngay
    onVisible = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVisible);
  }

  function statusBanner(o) {
    if (o.status === 'cancelled') return ['danger', '❌', 'Đơn hàng đã bị hủy. Vui lòng liên hệ cửa hàng nếu cần hỗ trợ.'];
    if (o.status === 'completed') return ['ok', '🎉', 'Đơn hàng đã hoàn thành. Cảm ơn quý khách!'];
    if (o.status === 'preparing') return ['info', '👨‍🍳', 'Cửa hàng đang chuẩn bị món cho bạn.'];
    if (o.payment_status === 'paid') return ['ok', '✅', 'Đã xác nhận thanh toán. Món sẽ được chuẩn bị ngay!'];
    if (o.payment_status === 'reported') return ['warn', '⏳', 'Đã gửi thông báo chuyển khoản. Vui lòng chờ cửa hàng xác nhận.'];
    return ['info', '💳', 'Đặt hàng thành công! Vui lòng chuyển khoản theo thông tin bên dưới.'];
  }

  function stepsHtml(o) {
    const steps = [
      ['Đặt hàng', true],
      ['Thanh toán', o.payment_status !== 'unpaid'],
      ['Xác nhận', o.payment_status === 'paid' || ['confirmed', 'preparing', 'completed'].includes(o.status)],
      ['Đang làm', ['preparing', 'completed'].includes(o.status)],
      ['Hoàn thành', o.status === 'completed'],
    ];
    const cur = steps.findIndex((s) => !s[1]);
    return `<div class="steps">${steps
      .map(([l, d], i) => `<div class="step ${d ? 'done' : i === cur ? 'current' : ''}"><div class="dot">${d ? '✓' : i + 1}</div>${l}</div>`)
      .join('')}</div>`;
  }

  function drawOrder(pay) {
    const o = pay.order;
    const [cls, icon, msg] = statusBanner(o);
    const needPay = o.payment_status !== 'paid' && o.status !== 'cancelled' && o.status !== 'completed';
    $app.innerHTML = `${pageHead(`Đơn ${o.code}`, '#/')}
      <div class="page stack">
        <div class="status-banner ${cls}"><span style="font-size:1.5rem">${icon}</span><span>${msg}</span></div>
        <div class="card">${stepsHtml(o)}</div>
        ${needPay ? paymentHtml(pay) : ''}
        <div class="card">
          <div class="row between"><h2 style="font-size:1.05rem">Chi tiết đơn</h2><span class="badge ${o.status === 'cancelled' ? 'danger' : 'brand'}">${esc(o.status_label)}</span></div>
          <div class="small muted" style="margin-top:4px">${fmtDateTime(o.created_at, { year: 'numeric' })} · ${esc(o.fulfillment_label)}${o.table_no ? ` · Bàn ${esc(o.table_no)}` : ''}</div>
          <div class="small muted">${esc(o.customer_name)} · ${esc(o.phone)}</div>
          ${o.fulfillment !== 'dine_in' ? `<div class="deliv-info">
            <div>⏰ <b>${o.fulfillment === 'delivery' ? 'Giao' : 'Đến lấy'}:</b> ${o.scheduled_at ? `lúc <b>${esc(whenText(o.scheduled_at))}</b>` : 'sớm nhất có thể'}</div>
            ${o.full_address ? `<div>📍 <b>Giao đến:</b> ${esc(o.full_address)}</div>` : ''}
            ${o.address_note ? `<div>📝 ${esc(o.address_note)}</div>` : ''}
            ${o.recipient_name || o.recipient_phone ? `<div>👤 <b>Người nhận:</b> ${esc([o.recipient_name, o.recipient_phone].filter(Boolean).join(' · '))}</div>` : ''}
          </div>` : ''}
          ${o.items
            .map(
              (i) => `<div class="line"><div class="grow">
                <div class="row between" style="align-items:flex-start"><b>${i.qty} × ${esc(i.name)}</b><span class="price">${vnd(i.line_total)}</span></div>
                ${i.options.map((op) => `<div class="opts">• ${esc(op.group_name)}: ${esc(op.option_name)}${op.price ? ` (+${vnd(op.price)})` : ''}</div>`).join('')}
                ${i.note ? `<div class="note">“${esc(i.note)}”</div>` : ''}
              </div></div>`
            )
            .join('')}
          ${o.note ? `<p class="small"><b>Ghi chú:</b> ${esc(o.note)}</p>` : ''}
          <div class="total-row" style="margin-top:10px"><span>Tổng cộng</span><strong>${vnd(o.total)}</strong></div>
        </div>
        <a class="btn btn-block" href="#/">🍽️ Đặt thêm món</a>
        ${state.store?.phone ? `<a class="btn btn-block btn-ghost" href="tel:${esc(state.store.phone.replace(/\s/g, ''))}">📞 Gọi cửa hàng ${esc(state.store.phone)}</a>` : ''}
      </div>`;
    bindPayment(pay);
  }

  function paymentHtml(pay) {
    const o = pay.order;
    return `<div class="card stack" id="pay-card">
      <div class="pay-amount">
        <div class="muted small">Số tiền cần chuyển</div>
        <div class="amt">${vnd(pay.amount)}</div>
      </div>
      ${pay.qr_image
        ? `<div class="qr-box"><img id="qr-img" src="${pay.qr_image}" alt="Mã VietQR thanh toán ${vnd(pay.amount)}"></div>
           <p class="small muted" style="text-align:center;margin:0">Mở app ngân hàng → <b>Quét QR</b>. Số tiền & nội dung đã được điền sẵn.</p>`
        : `<div class="status-banner warn">⚠️ Chưa cấu hình được QR ngân hàng (${esc(pay.qr_error)}). Vui lòng chuyển khoản thủ công.</div>`}
      <div>
        <div class="kv"><div class="grow"><div class="k">Ngân hàng</div><div class="v">${esc(pay.bank_name)}</div>${pay.bank_full_name ? `<div class="small muted">${esc(pay.bank_full_name)}</div>` : ''}</div></div>
        <div class="kv"><div class="grow"><div class="k">Số tài khoản</div><div class="v">${esc(pay.account_no)}</div></div><button class="copy-btn" data-copy="${esc(pay.account_no)}" data-label="Số tài khoản">Sao chép</button></div>
        <div class="kv"><div class="grow"><div class="k">Chủ tài khoản</div><div class="v">${esc(pay.account_name)}</div></div></div>
        <div class="kv"><div class="grow"><div class="k">Số tiền</div><div class="v">${vnd(pay.amount)}</div></div><button class="copy-btn" data-copy="${pay.amount}" data-label="Số tiền">Sao chép</button></div>
        <div class="kv"><div class="grow"><div class="k">Nội dung chuyển khoản</div><div class="v" style="color:var(--brand-dark)">${esc(pay.content)}</div></div><button class="copy-btn" data-copy="${esc(pay.content)}" data-label="Nội dung">Sao chép</button></div>
      </div>
      ${pay.qr_image ? '<button class="btn btn-block" id="dl-qr">⬇️ Tải ảnh QR về máy</button>' : ''}
      ${pay.static_qr_image ? `<details><summary style="cursor:pointer;font-weight:600;min-height:40px;display:flex;align-items:center">Mã QR dự phòng của cửa hàng</summary>
          <div class="qr-box"><img src="${esc(pay.static_qr_image)}" alt="QR dự phòng"></div>
          <p class="small muted" style="text-align:center">Khi dùng QR này, vui lòng nhập đúng số tiền <b>${vnd(pay.amount)}</b> và nội dung <b>${esc(pay.content)}</b>.</p></details>` : ''}
      ${o.payment_status === 'unpaid'
        ? '<button class="btn btn-ok btn-lg btn-block" id="paid-btn">✅ Tôi đã chuyển khoản</button>'
        : '<div class="status-banner warn" style="justify-content:center">⏳ Đang chờ cửa hàng xác nhận thanh toán...</div>'}
      <p class="small muted" style="margin:0;text-align:center">Chuyển trên cùng điện thoại: tải ảnh QR → mở app ngân hàng → Quét QR → chọn ảnh từ thư viện.<br>Trang tự cập nhật trạng thái. Bạn có thể lưu link này để xem lại đơn.</p>
    </div>`;
  }

  function bindPayment(pay) {
    $app.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => copyText(b.dataset.copy, `Đã sao chép ${b.dataset.label.toLowerCase()}`)));
    const paid = $app.querySelector('#paid-btn');
    if (paid)
      paid.addEventListener('click', async () => {
        paid.disabled = true;
        try {
          pay.order = await api(`/api/orders/${pay.order.code}/paid`, { method: 'POST' });
          toast('Đã gửi thông báo tới cửa hàng', 'success');
          drawOrder(pay);
        } catch (e) {
          toast(e.message, 'error');
          paid.disabled = false;
        }
      });
    const dl = $app.querySelector('#dl-qr');
    if (dl) dl.addEventListener('click', () => downloadQr(pay));
  }

  /** Ghép ảnh QR + số tiền + nội dung thành 1 ảnh PNG để khách lưu và mở bằng app ngân hàng. */
  async function downloadQr(pay) {
    try {
      const qr = await loadImage(pay.qr_image);
      const W = 720;
      const H = 1060;
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, W, H);
      g.fillStyle = '#d9480f';
      g.fillRect(0, 0, W, 110);
      g.fillStyle = '#fff';
      g.textAlign = 'center';
      g.font = 'bold 40px system-ui, sans-serif';
      g.fillText(state.store?.name || 'Thanh toán', W / 2, 70);
      g.drawImage(qr, 80, 140, 560, 560);
      g.fillStyle = '#16181d';
      g.font = 'bold 54px system-ui, sans-serif';
      g.fillText(vnd(pay.amount), W / 2, 780);
      g.font = '30px system-ui, sans-serif';
      g.fillStyle = '#454a55';
      g.fillText(`ND: ${pay.content}`, W / 2, 835);
      g.fillText(`${pay.bank_name} · ${pay.account_no}`, W / 2, 885);
      g.fillText(pay.account_name, W / 2, 930);
      g.font = '24px system-ui, sans-serif';
      g.fillStyle = '#6b7180';
      g.fillText(`Mã đơn ${pay.order.code} · VietQR`, W / 2, 1000);
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
      const file = new File([blob], `QR-${pay.order.code}.png`, { type: 'image/png' });
      // Trên điện thoại: ưu tiên menu chia sẻ (Lưu ảnh) nếu hỗ trợ
      if (navigator.canShare && navigator.canShare({ files: [file] }) && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
        try {
          await navigator.share({ files: [file], title: `QR thanh toán ${pay.order.code}` });
          return;
        } catch (e) {
          if (e.name === 'AbortError') return;
        }
      }
      window.Common.downloadBlob(blob, file.name);
      toast('Đã tải ảnh QR. Mở app ngân hàng → Quét QR → chọn ảnh từ thư viện.', 'success');
    } catch {
      toast('Không tạo được ảnh. Hãy nhấn giữ vào mã QR để lưu.', 'error');
    }
  }

  // ================== ĐƠN CỦA TÔI ==================
  async function renderMyOrders() {
    stopOrderWatch();
    const codes = myOrders();
    $app.innerHTML = `${pageHead('Đơn của tôi', '#/')}<div class="page stack" id="mo"><div class="spinner"></div></div>`;
    const results = await Promise.all(codes.map((c) => api(`/api/orders/${c}`).catch(() => null)));
    const list = results.filter(Boolean);
    document.getElementById('mo').innerHTML = list.length
      ? list
          .map(
            (o) => `<a class="card" href="#/order/${o.code}" style="display:block;text-decoration:none;color:inherit">
              <div class="row between"><b>${o.code}</b><span class="badge ${o.status === 'cancelled' ? 'danger' : o.status === 'completed' ? 'ok' : 'brand'}">${esc(o.status_label)}</span></div>
              <div class="small muted">${fmtDateTime(o.created_at)} · ${o.items.reduce((s, i) => s + i.qty, 0)} món · ${esc(o.payment_label)}</div>
              <div class="price" style="margin-top:4px">${vnd(o.total)}</div></a>`
          )
          .join('')
      : '<div class="empty">Chưa có đơn nào.</div>';
  }

  boot();
})();
