(() => {
  const S = window.SHOP, CATS = window.CATEGORIES, MENU = window.MENU, OG = window.OPTION_GROUPS;
  const $ = (s, r = document) => r.querySelector(s);
  const money = n => n.toLocaleString("vi-VN") + "đ";
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const params = new URLSearchParams(location.search);
  const TABLE = (params.get("ban") || "").replace(/[^\w-]/g, "").slice(0, 8);
  const CART_KEY = "goicuon_cart", INFO_KEY = "goicuon_customer";

  let cart = load(CART_KEY, []);
  function load(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }
  function save() { localStorage.setItem(CART_KEY, JSON.stringify(cart)); renderCartBar(); renderMenu(); }

  /* ---------- Header ---------- */
  $("#shopName").textContent = S.name;
  $("#slogan").textContent = S.slogan;
  document.title = S.name + " · Đặt món online";
  $("#meta").innerHTML = `
    <span class="chip">🕘 ${esc(S.hours)}</span>
    <a class="chip" href="tel:${esc(S.phone)}">📞 ${esc(S.phone)}</a>
    ${S.freeShipFrom ? `<span class="chip">🛵 Freeship đơn từ ${money(S.freeShipFrom)}</span>` : ""}`;
  if (TABLE) $("#tableBadge").innerHTML = `<span class="table-badge">🍽️ Bạn đang gọi món tại BÀN ${esc(TABLE)}</span>`;
  $("#footer").innerHTML = `${esc(S.name)} · ${esc(S.address)}<br>Đặt món xong, đơn sẽ được gửi tới quán qua Messenger / Zalo.`;

  /* ---------- Tabs & menu ---------- */
  $("#tabs").innerHTML = CATS.map(c => `<button class="tab" data-cat="${c.id}">${c.icon} ${esc(c.name)}</button>`).join("");
  $("#tabs").addEventListener("click", e => {
    const b = e.target.closest(".tab"); if (!b) return;
    const sec = document.getElementById("sec-" + b.dataset.cat);
    if (sec) window.scrollTo({ top: sec.offsetTop - 64, behavior: "smooth" });
  });

  let query = "";
  $("#search").addEventListener("input", e => { query = e.target.value.trim().toLowerCase(); renderMenu(); });
  const norm = s => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d");

  function thumb(it, cls = "thumb") {
    return `<div class="${cls}">${it.img ? `<img src="img/${esc(it.img)}" alt="${esc(it.name)}" loading="lazy" onerror="this.replaceWith(document.createTextNode('${it.emoji || "🥢"}'))">` : (it.emoji || "🥢")}</div>`;
  }
  const tagHtml = t => `<span class="tag ${/cay|bán chạy|mới/i.test(t) ? "hot" : ""}">${esc(t)}</span>`;

  function renderMenu() {
    const q = norm(query);
    const inCart = {};
    cart.forEach(l => inCart[l.id] = (inCart[l.id] || 0) + l.qty);
    $("#menu").innerHTML = CATS.map(c => {
      const items = MENU.filter(i => i.cat === c.id && (!q || norm(i.name + " " + i.desc + " " + (i.tags || []).join(" ")).includes(q)));
      if (!items.length) return "";
      return `<section id="sec-${c.id}"><h2>${c.icon} ${esc(c.name)}</h2><div class="grid">${items.map(it => `
        <button class="item" data-id="${it.id}">
          ${thumb(it)}
          <div class="info">
            <h3>${esc(it.name)}${inCart[it.id] ? `<span class="qty-in-cart">${inCart[it.id]}</span>` : ""}</h3>
            ${it.tags?.length ? `<div class="tags">${it.tags.map(tagHtml).join("")}</div>` : ""}
            <p class="d">${esc(it.desc)}</p>
            <div class="row"><span class="price">${money(it.price)}</span><span class="add">+</span></div>
          </div>
        </button>`).join("")}</div></section>`;
    }).join("") || `<p class="muted" style="text-align:center;margin-top:30px">Không tìm thấy món phù hợp.</p>`;
  }
  $("#menu").addEventListener("click", e => { const b = e.target.closest(".item"); if (b) openItem(b.dataset.id); });

  /* ---------- Sheet helpers ---------- */
  const overlay = $("#overlay"), sheet = $("#sheet");
  function openSheet(html) { sheet.innerHTML = `<button class="close" data-close aria-label="Đóng">✕</button>` + html; overlay.hidden = false; sheet.scrollTop = 0; document.body.style.overflow = "hidden"; }
  function closeSheet() { overlay.hidden = true; document.body.style.overflow = ""; }
  overlay.addEventListener("click", e => { if (e.target === overlay || e.target.closest("[data-close]")) closeSheet(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeSheet(); });
  function toast(msg) { document.querySelectorAll(".toast").forEach(x => x.remove()); const t = document.createElement("div"); t.className = "toast"; t.textContent = msg; document.body.append(t); setTimeout(() => t.remove(), 2200); }

  const choicePrice = (c, it) => c.price === "x2" ? it.price : (c.price || 0);

  /* ---------- Item detail ---------- */
  function openItem(id) {
    const it = MENU.find(i => i.id === id); if (!it) return;
    const groups = (it.options || []).map(k => [k, OG[k]]).filter(([, g]) => g);
    openSheet(`
      ${thumb(it, "pic")}
      <div class="body">
        <h2>${esc(it.name)}</h2>
        ${it.tags?.length ? `<div class="tags">${it.tags.map(tagHtml).join("")}</div>` : ""}
        <p>${esc(it.desc)}</p>
        ${it.ingredients ? `<p class="muted"><b>Thành phần:</b> ${esc(it.ingredients)}</p>` : ""}
        <form id="itemForm">
          ${groups.map(([k, g]) => `
            <div class="grp"><h4>${esc(g.title)} <small>${g.type === "one" ? (g.required ? "Bắt buộc" : "Chọn 1") : "Tuỳ chọn"}</small></h4>
            ${g.choices.map((c, i) => `
              <label class="opt"><input type="${g.type === "one" ? "radio" : "checkbox"}" name="${k}" value="${i}" ${g.type === "one" && i === 0 ? "checked" : ""}>
              <span>${esc(c.name)}</span><b>${choicePrice(c, it) ? "+" + money(choicePrice(c, it)) : ""}</b></label>`).join("")}
            </div>`).join("")}
          <div class="grp"><h4>Ghi chú cho quán</h4><textarea name="note" placeholder="VD: không hành, cuốn chặt tay..."></textarea></div>
        </form>
      </div>
      <div class="foot">
        <div class="stepper"><button type="button" id="minus">−</button><b id="q">1</b><button type="button" id="plus">+</button></div>
        <button class="btn" id="addBtn"></button>
      </div>`);
    let qty = 1;
    const form = $("#itemForm");
    const calc = () => {
      let unit = it.price; const picked = [];
      groups.forEach(([k, g]) => form.querySelectorAll(`[name="${k}"]:checked`).forEach(inp => {
        const c = g.choices[+inp.value]; unit += choicePrice(c, it); picked.push(c.name);
      }));
      return { unit, picked };
    };
    const refresh = () => { $("#q").textContent = qty; $("#addBtn").textContent = `Thêm vào giỏ · ${money(calc().unit * qty)}`; };
    form.addEventListener("change", refresh);
    $("#minus").onclick = () => { qty = Math.max(1, qty - 1); refresh(); };
    $("#plus").onclick = () => { qty = Math.min(99, qty + 1); refresh(); };
    $("#addBtn").onclick = () => {
      const { unit, picked } = calc(); const note = form.note.value.trim();
      const key = [it.id, picked.join("|"), note].join("#");
      const ex = cart.find(l => l.key === key);
      ex ? ex.qty += qty : cart.push({ key, id: it.id, name: it.name, unit, qty, opts: picked, note });
      save(); closeSheet(); toast(`Đã thêm ${qty} × ${it.name}`);
    };
    refresh();
  }

  /* ---------- Cart ---------- */
  const subtotal = () => cart.reduce((s, l) => s + l.unit * l.qty, 0);
  const shipFor = (mode, sub) => mode !== "ship" ? 0 : (S.freeShipFrom && sub >= S.freeShipFrom ? 0 : S.shipFee);
  function renderCartBar() {
    const n = cart.reduce((s, l) => s + l.qty, 0);
    $("#cartbar").hidden = !n;
    $("#cartCount").textContent = `🛒 Giỏ hàng · ${n} món`;
    $("#cartTotal").textContent = money(subtotal());
  }
  $("#openCart").onclick = openCart;

  function openCart() {
    if (!cart.length) return closeSheet();
    const info = load(INFO_KEY, {});
    const defMode = TABLE ? "table" : (info.mode && info.mode !== "table" ? info.mode : "ship");
    openSheet(`<div class="body">
      <h2>Giỏ hàng của bạn</h2>
      <div id="lines">${cart.map((l, i) => `
        <div class="line"><div class="n"><b>${esc(l.name)}</b>
          ${l.opts.length ? `<div class="opts">${l.opts.map(esc).join(" · ")}</div>` : ""}
          ${l.note ? `<div class="opts">📝 ${esc(l.note)}</div>` : ""}
          <div class="price">${money(l.unit * l.qty)}</div></div>
          <div class="stepper"><button data-dec="${i}">−</button><b>${l.qty}</b><button data-inc="${i}">+</button></div></div>`).join("")}
      </div>
      <form id="checkout" novalidate>
        <div class="field"><label>Hình thức nhận</label><div class="seg">
          ${TABLE ? `<label><input type="radio" name="mode" value="table" ${defMode === "table" ? "checked" : ""}>🍽️ Tại bàn ${esc(TABLE)}</label>` : ""}
          <label><input type="radio" name="mode" value="ship" ${defMode === "ship" ? "checked" : ""}>🛵 Giao hàng</label>
          <label><input type="radio" name="mode" value="pickup" ${defMode === "pickup" ? "checked" : ""}>🏃 Tự đến lấy</label>
        </div></div>
        <div class="field" data-for="ship pickup"><label>Họ tên *</label><input type="text" name="name" value="${esc(info.name)}" autocomplete="name"></div>
        <div class="field" data-for="ship pickup"><label>Số điện thoại *</label><input type="tel" name="phone" value="${esc(info.phone)}" autocomplete="tel" inputmode="tel"></div>
        <div class="field" data-for="ship"><label>Địa chỉ giao hàng *</label><textarea name="address" autocomplete="street-address" placeholder="Số nhà, đường, phường, quận">${esc(info.address)}</textarea></div>
        <div class="field" data-for="ship pickup"><label>Thời gian nhận</label><select name="when">
          <option>Càng sớm càng tốt</option>${slots().map(t => `<option>${t}</option>`).join("")}</select></div>
        <div class="field"><label>Thanh toán</label><div class="seg">
          <label><input type="radio" name="pay" value="cash" checked>💵 Tiền mặt</label>
          <label><input type="radio" name="pay" value="bank">🏦 Chuyển khoản</label></div></div>
        <div class="field"><label>Ghi chú đơn hàng</label><textarea name="note" placeholder="VD: gọi trước khi giao, lấy thêm đũa..."></textarea></div>
        <div class="sum" id="sum"></div>
        <div class="err" id="err"></div>
      </form>
    </div>
    <div class="foot"><button class="btn" id="placeBtn">Đặt món</button></div>`);

    const form = $("#checkout");
    const update = () => {
      const mode = form.mode.value, sub = subtotal(), ship = shipFor(mode, sub);
      form.querySelectorAll("[data-for]").forEach(f => f.hidden = !f.dataset.for.split(" ").includes(mode));
      $("#sum").innerHTML = `<div><span>Tạm tính</span><span>${money(sub)}</span></div>
        ${mode === "ship" ? `<div><span>Phí giao hàng</span><span>${ship ? money(ship) : "Miễn phí"}</span></div>` : ""}
        ${mode === "ship" && S.freeShipFrom && sub < S.freeShipFrom ? `<div class="muted" style="font-size:13px">Mua thêm ${money(S.freeShipFrom - sub)} để được freeship</div>` : ""}
        <div class="total"><span>Tổng cộng</span><span>${money(sub + ship)}</span></div>`;
    };
    form.addEventListener("change", update); update();
    $("#lines").onclick = e => {
      const inc = e.target.dataset.inc, dec = e.target.dataset.dec;
      if (inc != null) cart[inc].qty++;
      else if (dec != null) { cart[dec].qty--; if (!cart[dec].qty) cart.splice(dec, 1); }
      else return;
      save(); openCart();
    };
    $("#placeBtn").onclick = () => placeOrder(form);
  }

  function slots() {
    const [open, close] = (S.hours.match(/\d{1,2}:\d{2}/g) || ["9:00", "21:00"]).map(t => +t.split(":")[0]);
    const out = [], now = new Date(), start = Math.max(open, now.getHours() + 1);
    for (let h = start; h < close; h++) out.push(`${h}:00`, `${h}:30`);
    return out;
  }

  /* ---------- Place order ---------- */
  function placeOrder(form) {
    const f = Object.fromEntries(new FormData(form));
    const err = msg => { $("#err").textContent = msg; return false; };
    const sub = subtotal();
    if (f.mode !== "table") {
      if (!f.name.trim()) return err("Vui lòng nhập họ tên.");
      if (!/^(\+?84|0)\d{9,10}$/.test(f.phone.replace(/[\s.-]/g, ""))) return err("Số điện thoại chưa đúng.");
    }
    if (f.mode === "ship" && !f.address.trim()) return err("Vui lòng nhập địa chỉ giao hàng.");
    if (f.mode === "ship" && S.minOrder && sub < S.minOrder) return err(`Đơn giao hàng tối thiểu ${money(S.minOrder)}.`);
    if (f.mode !== "table") localStorage.setItem(INFO_KEY, JSON.stringify({ name: f.name, phone: f.phone, address: f.address, mode: f.mode }));

    const ship = shipFor(f.mode, sub), total = sub + ship;
    const d = new Date();
    const code = "GC" + String(d.getDate()).padStart(2, "0") + String(d.getHours()).padStart(2, "0") + String(d.getMinutes()).padStart(2, "0") + Math.floor(Math.random() * 90 + 10);
    const modeTxt = { ship: "Giao hàng", pickup: "Tự đến lấy", table: "Tại bàn " + TABLE }[f.mode];
    const text = [
      `🧾 ĐƠN HÀNG ${code} – ${S.name}`,
      `Hình thức: ${modeTxt}`,
      ...(f.mode !== "table" ? [`Khách: ${f.name} – ${f.phone}`] : []),
      ...(f.mode === "ship" ? [`Địa chỉ: ${f.address.replace(/\n/g, " ")}`] : []),
      ...(f.mode !== "table" ? [`Thời gian: ${f.when}`] : []),
      "------------------",
      ...cart.map(l => `• ${l.qty} × ${l.name} = ${money(l.unit * l.qty)}` + (l.opts.length ? `\n   (${l.opts.join(", ")})` : "") + (l.note ? `\n   Ghi chú: ${l.note}` : "")),
      "------------------",
      `Tạm tính: ${money(sub)}`,
      ...(f.mode === "ship" ? [`Phí ship: ${ship ? money(ship) : "Miễn phí"}`] : []),
      `TỔNG: ${money(total)}`,
      `Thanh toán: ${f.pay === "bank" ? "Chuyển khoản (ND: " + code + ")" : "Tiền mặt"}`,
      ...(f.note.trim() ? [`Ghi chú: ${f.note.trim()}`] : [])
    ].join("\n");

    const orders = load("goicuon_orders", []); orders.unshift({ code, total, at: d.toISOString(), text });
    localStorage.setItem("goicuon_orders", JSON.stringify(orders.slice(0, 20)));
    showDone(code, total, text, f.pay === "bank");
  }

  function showDone(code, total, text, bank) {
    const msgr = `https://m.me/${encodeURIComponent(S.messenger)}?text=${encodeURIComponent(text)}`;
    const zalo = `https://zalo.me/${encodeURIComponent(S.zalo)}`;
    const qr = `https://img.vietqr.io/image/${S.bank.code}-${S.bank.account}-compact2.png?amount=${total}&addInfo=${encodeURIComponent(code)}&accountName=${encodeURIComponent(S.bank.owner)}`;
    openSheet(`<div class="done">
      <div class="big">✅</div>
      <h2>Bước cuối: gửi đơn cho quán</h2>
      <p class="muted">Mã đơn <b>${code}</b> · Tổng <b>${money(total)}</b></p>
      <div class="note">Nội dung đơn đã được <b>tự động sao chép</b>. Bấm Messenger hoặc Zalo, rồi <b>dán (Paste) và gửi</b> là xong. Quán sẽ xác nhận ngay!</div>
      <div class="actions">
        <a class="btn blue" href="${msgr}" target="_blank" rel="noopener" data-copy>💬 Gửi qua Messenger</a>
        <a class="btn zalo" href="${zalo}" target="_blank" rel="noopener" data-copy>💙 Gửi qua Zalo</a>
        <a class="btn alt" href="tel:${esc(S.phone)}">📞 Gọi quán ${esc(S.phone)}</a>
        <button class="btn alt" id="copyBtn">📋 Sao chép lại nội dung đơn</button>
      </div>
      ${bank ? `<div class="qrpay"><h3>Quét mã để chuyển khoản</h3><img src="${qr}" alt="Mã QR chuyển khoản">
        <p class="muted">${esc(S.bank.owner)} · ${esc(S.bank.code)} ${esc(S.bank.account)}<br>Nội dung: <b>${code}</b></p></div>` : ""}
      <details style="text-align:left;margin-top:16px"><summary>Xem nội dung đơn</summary><pre style="white-space:pre-wrap;font-size:13px">${esc(text)}</pre></details>
      <button class="btn alt" id="newOrder" style="margin-top:16px">Đặt đơn mới</button>
    </div>`);
    const copy = () => navigator.clipboard?.writeText(text).then(() => toast("Đã sao chép đơn hàng"), () => {});
    copy();
    sheet.querySelectorAll("[data-copy]").forEach(a => a.addEventListener("click", copy));
    $("#copyBtn").onclick = copy;
    $("#newOrder").onclick = () => { cart = []; save(); closeSheet(); };
  }

  renderMenu(); renderCartBar();
})();
