'use strict';
/** Nghiệp vụ dùng chung: menu, tính giá đơn ở server, ca làm việc, báo cáo. */
const { db, getSetting, transaction, makeCostResolver } = require('./db');
const { vnParts, hhmmToMinutes, randomCode, HttpError, toInt, addDays, parseOpeningHours, withinHours } = require('./util');

const STATUS_LABELS = {
  new: 'Mới',
  pending_payment: 'Chờ thanh toán',
  confirmed: 'Đã xác nhận / Đã thu tiền',
  preparing: 'Đang làm',
  completed: 'Hoàn thành',
  cancelled: 'Hủy',
};
const PAYMENT_LABELS = { unpaid: 'Chưa thanh toán', reported: 'Khách báo đã CK', paid: 'Đã thu tiền' };
const FULFILLMENT_LABELS = { dine_in: 'Tại quán', takeaway: 'Mang về', delivery: 'Giao hàng' };
// Đơn được tính vào doanh thu khi đã thu tiền / đang làm / hoàn thành
const REVENUE_STATUSES = ['confirmed', 'preparing', 'completed'];

// ---------------- Menu ----------------

/** Các nhóm tùy chọn áp dụng cho 1 món = gán trực tiếp ∪ gán qua danh mục. */
function groupIdsForProduct(product) {
  const ids = new Set(
    db
      .prepare('SELECT group_id FROM product_modifier_groups WHERE product_id = ?')
      .all(product.id)
      .map((r) => r.group_id)
  );
  if (product.category_id) {
    for (const r of db
      .prepare('SELECT group_id FROM category_modifier_groups WHERE category_id = ?')
      .all(product.category_id))
      ids.add(r.group_id);
  }
  return [...ids];
}

function loadGroups({ onlyActive = true } = {}) {
  const groups = db
    .prepare(
      `SELECT * FROM modifier_groups ${onlyActive ? 'WHERE active = 1' : ''} ORDER BY sort_order, id`
    )
    .all();
  const options = db.prepare('SELECT * FROM modifier_options ORDER BY sort_order, id').all();
  const byGroup = new Map(groups.map((g) => [g.id, { ...g, options: [] }]));
  for (const o of options) byGroup.get(o.group_id)?.options.push(o);
  return byGroup;
}

function getPublicMenu() {
  const categories = db
    .prepare('SELECT id, name, sort_order FROM categories WHERE active = 1 ORDER BY sort_order, id')
    .all();
  const catIds = new Set(categories.map((c) => c.id));
  const products = db
    .prepare(
      `SELECT id, category_id, name, description, price, image, available, sort_order
       FROM products WHERE active = 1 AND deleted = 0 ORDER BY sort_order, id`
    )
    .all()
    .filter((p) => p.category_id == null || catIds.has(p.category_id));
  const groups = loadGroups();
  const usedGroups = {};
  for (const p of products) {
    p.group_ids = groupIdsForProduct(p)
      .filter((id) => groups.has(id))
      .sort((a, b) => groups.get(a).sort_order - groups.get(b).sort_order || a - b);
    for (const id of p.group_ids) {
      const g = groups.get(id);
      usedGroups[id] = {
        id: g.id,
        name: g.name,
        type: g.type,
        required: !!g.required,
        max_select: g.max_select,
        options: g.options.map((o) => ({
          id: o.id,
          name: o.name,
          price: o.price,
          available: !!o.available,
          is_default: !!o.is_default,
        })),
      };
    }
    p.available = !!p.available;
  }
  return { categories, products, groups: usedGroups };
}

// ---------------- Ca làm việc ----------------

function getOpenShift() {
  return db.prepare('SELECT * FROM shifts WHERE closed_at IS NULL ORDER BY id DESC LIMIT 1').get() || null;
}

/** Tên ca theo khung giờ cấu hình (dùng khi không có ca nào đang mở). */
function shiftNameByTime(date = new Date()) {
  const { minutes } = vnParts(date);
  const templates = getSetting('shifts').templates || [];
  for (const t of templates) {
    const s = hhmmToMinutes(t.start);
    const e = hhmmToMinutes(t.end);
    const inRange = s <= e ? minutes >= s && minutes < e : minutes >= s || minutes < e;
    if (inRange) return t.name;
  }
  return 'Ngoài ca';
}

function resolveShiftForNow(now = new Date()) {
  const open = getOpenShift();
  if (open) return { shift_id: open.id, shift_name: open.name };
  return { shift_id: null, shift_name: shiftNameByTime(now) };
}

// ---------------- Đặt hàng (tính giá phía server) ----------------

/**
 * Kiểm tra & tính giá các món trong giỏ. KHÔNG tin bất kỳ giá/tổng tiền nào từ client.
 * @param {Array<{product_id:number, qty:number, option_ids:number[], note?:string}>} items
 */
function priceCart(items) {
  if (!Array.isArray(items) || items.length === 0) throw new HttpError(400, 'Giỏ hàng trống');
  if (items.length > 50) throw new HttpError(400, 'Giỏ hàng quá nhiều dòng');
  const groups = loadGroups();
  const productStmt = db.prepare(
    `SELECT p.*, c.active AS cat_active FROM products p LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.id = ?`
  );
  const lines = [];
  for (const raw of items) {
    const qty = toInt(raw?.qty);
    if (qty < 1 || qty > 99) throw new HttpError(400, 'Số lượng không hợp lệ (1-99)');
    const p = productStmt.get(toInt(raw?.product_id));
    if (!p || p.deleted || !p.active || p.cat_active === 0) throw new HttpError(400, 'Món không tồn tại hoặc đã ngừng bán');
    if (!p.available) throw new HttpError(409, `Món "${p.name}" đã hết hàng`);

    const allowed = groupIdsForProduct(p)
      .filter((id) => groups.has(id))
      .sort((a, b) => groups.get(a).sort_order - groups.get(b).sort_order || a - b);
    const optionIds = [...new Set((Array.isArray(raw.option_ids) ? raw.option_ids : []).map((x) => toInt(x)))];
    const chosenByGroup = new Map();
    for (const oid of optionIds) {
      let found = null;
      for (const gid of allowed) {
        const o = groups.get(gid).options.find((x) => x.id === oid);
        if (o) found = { group: groups.get(gid), option: o };
      }
      if (!found) throw new HttpError(400, `Tùy chọn không hợp lệ cho món "${p.name}"`);
      if (!found.option.available) throw new HttpError(409, `Tùy chọn "${found.option.name}" đã hết`);
      const list = chosenByGroup.get(found.group.id) || [];
      list.push(found.option);
      chosenByGroup.set(found.group.id, list);
    }
    for (const gid of allowed) {
      const g = groups.get(gid);
      const chosen = chosenByGroup.get(gid) || [];
      if (g.required && chosen.length === 0) throw new HttpError(400, `Vui lòng chọn "${g.name}" cho món "${p.name}"`);
      if (g.type === 'single' && chosen.length > 1) throw new HttpError(400, `"${g.name}" chỉ được chọn 1`);
      if (g.type === 'multiple' && g.max_select > 0 && chosen.length > g.max_select)
        throw new HttpError(400, `"${g.name}" chọn tối đa ${g.max_select}`);
    }
    const options = [];
    for (const gid of allowed) {
      for (const o of chosenByGroup.get(gid) || [])
        options.push({ option_id: o.id, group_name: groups.get(gid).name, option_name: o.name, price: o.price });
    }
    const optionsPrice = options.reduce((s, o) => s + o.price, 0);
    lines.push({
      product_id: p.id,
      name: p.name,
      unit_price: p.price,
      options_price: optionsPrice,
      qty,
      line_total: (p.price + optionsPrice) * qty,
      note: String(raw.note || '').slice(0, 200),
      options,
    });
  }
  const subtotal = lines.reduce((s, l) => s + l.line_total, 0);
  return { lines, subtotal, total: subtotal };
}

function generateOrderCode() {
  const exists = db.prepare('SELECT 1 FROM orders WHERE code = ?');
  for (let i = 0; i < 20; i++) {
    const code = `DH${randomCode(6)}`;
    if (!exists.get(code)) return code;
  }
  throw new Error('Không sinh được mã đơn');
}

/**
 * Kiểm tra giờ hẹn lấy món / giao hàng. Trả về ISO string hoặc null (= sớm nhất có thể).
 * Quầy (admin) được hẹn tự do, chỉ không được ở quá khứ.
 */
function resolveSchedule(value, fulfillment, store, now, byAdmin) {
  if (!value || fulfillment === 'dine_in') return null;
  const t = new Date(value);
  if (Number.isNaN(t.getTime())) throw new HttpError(400, 'Giờ hẹn không hợp lệ');
  if (byAdmin) {
    if (t.getTime() < now.getTime() - 10 * 60000) throw new HttpError(400, 'Giờ hẹn đã qua');
    return t.toISOString();
  }
  if (store.allow_schedule === false) throw new HttpError(400, 'Cửa hàng chưa nhận đặt hẹn giờ');
  const lead = Number(fulfillment === 'delivery' ? store.delivery_lead_minutes : store.takeaway_lead_minutes) || 0;
  const earliest = now.getTime() + (lead - 5) * 60000; // cho phép lệch 5 phút do khách điền form chậm
  if (t.getTime() < earliest) {
    throw new HttpError(400, `Giờ hẹn quá sớm. Sớm nhất khoảng ${vnParts(new Date(now.getTime() + lead * 60000)).time}`);
  }
  const days = Math.max(1, Number(store.schedule_days) || 1);
  const lastDay = addDays(vnParts(now).date, days - 1);
  if (vnParts(t).date > lastDay) throw new HttpError(400, `Chỉ nhận hẹn trước tối đa ${days} ngày`);
  if (!withinHours(parseOpeningHours(store.opening_hours), vnParts(t).minutes))
    throw new HttpError(400, `Giờ hẹn ngoài giờ mở cửa (${store.opening_hours})`);
  return t.toISOString();
}

/** Địa chỉ giao đầy đủ để hiển thị / gửi shipper */
function fullAddress(o) {
  return o.fulfillment === 'delivery' ? [o.address, o.ward].filter(Boolean).join(', ') : '';
}

/** Tạo đơn. `at` cho phép seed dữ liệu quá khứ. */
function createOrder(input, { at = new Date(), shift = null, status = 'new', payment_status = 'unpaid' } = {}) {
  const store = getSetting('store');
  const customer_name = String(input.customer_name || '').trim().slice(0, 80);
  const phone = String(input.phone || '').replace(/[^\d+]/g, '').slice(0, 15);
  const fulfillment = input.fulfillment;
  const address = String(input.address || '').trim().slice(0, 250);
  if (!customer_name) throw new HttpError(400, 'Vui lòng nhập tên');
  if (!/^(\+?84|0)\d{8,10}$/.test(phone)) throw new HttpError(400, 'Số điện thoại không hợp lệ');
  if (!FULFILLMENT_LABELS[fulfillment]) throw new HttpError(400, 'Hình thức nhận không hợp lệ');
  if (store.fulfillment && store.fulfillment[fulfillment] === false)
    throw new HttpError(400, 'Cửa hàng chưa hỗ trợ hình thức nhận này');
  if (fulfillment === 'delivery' && address.length < 5) throw new HttpError(400, 'Vui lòng nhập địa chỉ giao hàng');
  const scheduled_at = resolveSchedule(input.scheduled_at, fulfillment, store, at, input.source === 'admin');
  const delivery = fulfillment === 'delivery';
  const recipient_phone = delivery ? String(input.recipient_phone || '').replace(/[^\d+]/g, '').slice(0, 15) : '';
  if (recipient_phone && !/^(\+?84|0)\d{8,10}$/.test(recipient_phone)) throw new HttpError(400, 'Số điện thoại người nhận không hợp lệ');
  const geo = delivery && /^-?\d{1,2}\.\d{3,8},-?\d{1,3}\.\d{3,8}$/.test(String(input.geo || '')) ? String(input.geo) : '';
  const extra = {
    scheduled_at,
    ward: delivery ? String(input.ward || '').trim().slice(0, 80) : '',
    address_note: delivery ? String(input.address_note || '').trim().slice(0, 200) : '',
    geo,
    recipient_name: delivery ? String(input.recipient_name || '').trim().slice(0, 80) : '',
    recipient_phone,
  };

  const { lines, subtotal, total } = priceCart(input.items);
  const { date } = vnParts(at);
  const sh = shift || resolveShiftForNow(at);
  const nowIso = at.toISOString();
  const source = ['qr', 'link', 'admin'].includes(input.source) ? input.source : 'link';

  return transaction(() => {
    const code = generateOrderCode();
    const r = db
      .prepare(
        `INSERT INTO orders (code, source, table_no, customer_name, phone, fulfillment, address, note,
          subtotal, total, status, payment_status, paid_at, shift_id, shift_name, business_date, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        code,
        source,
        String(input.table_no || '').slice(0, 20),
        customer_name,
        phone,
        fulfillment,
        fulfillment === 'delivery' ? address : '',
        String(input.note || '').slice(0, 300),
        subtotal,
        total,
        status,
        payment_status,
        payment_status === 'paid' ? nowIso : null,
        sh.shift_id,
        sh.shift_name,
        date,
        nowIso,
        nowIso
      );
    const orderId = Number(r.lastInsertRowid);
    db.prepare(
      'UPDATE orders SET scheduled_at = ?, ward = ?, address_note = ?, geo = ?, recipient_name = ?, recipient_phone = ? WHERE id = ?'
    ).run(extra.scheduled_at, extra.ward, extra.address_note, extra.geo, extra.recipient_name, extra.recipient_phone, orderId);
    const itemStmt = db.prepare(
      `INSERT INTO order_items (order_id, product_id, name, unit_price, options_price, qty, line_total, note)
       VALUES (?,?,?,?,?,?,?,?)`
    );
    const optStmt = db.prepare(
      'INSERT INTO order_item_options (order_item_id, option_id, group_name, option_name, price) VALUES (?,?,?,?,?)'
    );
    for (const l of lines) {
      const ir = itemStmt.run(orderId, l.product_id, l.name, l.unit_price, l.options_price, l.qty, l.line_total, l.note);
      for (const o of l.options)
        optStmt.run(Number(ir.lastInsertRowid), o.option_id, o.group_name, o.option_name, o.price);
    }
    addOrderEvent(orderId, 'created', 'Khách đặt hàng', nowIso);
    return getOrderById(orderId);
  });
}

function addOrderEvent(orderId, type, detail = '', at = new Date().toISOString()) {
  db.prepare('INSERT INTO order_events (order_id, type, detail, created_at) VALUES (?,?,?,?)').run(
    orderId,
    type,
    detail,
    at
  );
}

function hydrateOrders(orders) {
  if (!orders.length) return orders;
  const ids = orders.map((o) => o.id);
  const ph = ids.map(() => '?').join(',');
  const items = db.prepare(`SELECT * FROM order_items WHERE order_id IN (${ph}) ORDER BY id`).all(...ids);
  const itemIds = items.map((i) => i.id);
  const opts = itemIds.length
    ? db
        .prepare(
          `SELECT * FROM order_item_options WHERE order_item_id IN (${itemIds.map(() => '?').join(',')}) ORDER BY id`
        )
        .all(...itemIds)
    : [];
  const optMap = new Map();
  for (const o of opts) {
    if (!optMap.has(o.order_item_id)) optMap.set(o.order_item_id, []);
    optMap.get(o.order_item_id).push(o);
  }
  const itemMap = new Map();
  for (const i of items) {
    i.options = optMap.get(i.id) || [];
    if (!itemMap.has(i.order_id)) itemMap.set(i.order_id, []);
    itemMap.get(i.order_id).push(i);
  }
  for (const o of orders) {
    o.items = itemMap.get(o.id) || [];
    o.status_label = STATUS_LABELS[o.status];
    o.payment_label = PAYMENT_LABELS[o.payment_status];
    o.fulfillment_label = FULFILLMENT_LABELS[o.fulfillment];
    o.full_address = fullAddress(o);
  }
  return orders;
}

function getOrderById(id) {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  return o ? hydrateOrders([o])[0] : null;
}

function getOrderByCode(code) {
  const o = db.prepare('SELECT * FROM orders WHERE code = ?').get(String(code || '').toUpperCase());
  return o ? hydrateOrders([o])[0] : null;
}

// ---------------- Báo cáo ----------------

/**
 * Báo cáo doanh thu – chi phí vốn – lợi nhuận.
 * Giá vốn mỗi dòng = SL × (giá vốn món + Σ giá vốn phụ kiện) áp dụng tại NGÀY của đơn (lịch sử giá vốn).
 */
function buildReport({ from, to, groupBy = 'day', shiftName = '', shiftId = null }) {
  const where = ['o.business_date >= ?', 'o.business_date <= ?'];
  const params = [from, to];
  if (shiftName) {
    where.push('o.shift_name = ?');
    params.push(shiftName);
  }
  if (shiftId) {
    where.push('o.shift_id = ?');
    params.push(shiftId);
  }
  const orders = db
    .prepare(`SELECT o.* FROM orders o WHERE ${where.join(' AND ')} ORDER BY o.created_at`)
    .all(...params);
  hydrateOrders(orders);
  const cost = makeCostResolver();

  const summary = {
    orders_total: orders.length,
    orders_completed: 0,
    orders_cancelled: 0,
    orders_in_progress: 0,
    orders_revenue: 0,
    revenue: 0,
    cost: 0,
    profit: 0,
    cost_ratio: 0,
    avg_order_value: 0,
  };
  const series = new Map();
  const shifts = new Map();
  const items = new Map();
  const keyOf = (o) => {
    if (groupBy === 'month') return o.business_date.slice(0, 7);
    if (groupBy === 'shift') return `${o.business_date} · ${o.shift_name || 'Không rõ ca'}`;
    return o.business_date;
  };
  const bucket = (map, key, extra = {}) => {
    if (!map.has(key)) map.set(key, { label: key, orders: 0, revenue: 0, cost: 0, profit: 0, ...extra });
    return map.get(key);
  };

  for (const o of orders) {
    if (o.status === 'completed') summary.orders_completed++;
    else if (o.status === 'cancelled') summary.orders_cancelled++;
    else summary.orders_in_progress++;
    if (!REVENUE_STATUSES.includes(o.status)) continue;

    summary.orders_revenue++;
    let oCost = 0;
    for (const it of o.items) {
      const unitCost =
        cost('product', it.product_id, o.business_date) +
        it.options.reduce((s, op) => s + cost('option', op.option_id, o.business_date), 0);
      const lineCost = unitCost * it.qty;
      oCost += lineCost;
      const k = it.product_id ?? `x:${it.name}`;
      const row =
        items.get(k) ||
        items.set(k, { product_id: it.product_id, name: it.name, qty: 0, revenue: 0, cost: 0, profit: 0 }).get(k);
      row.qty += it.qty;
      row.revenue += it.line_total;
      row.cost += lineCost;
    }
    const rev = o.items.reduce((s, it) => s + it.line_total, 0);
    summary.revenue += rev;
    summary.cost += oCost;
    for (const b of [bucket(series, keyOf(o)), bucket(shifts, o.shift_name || 'Không rõ ca')]) {
      b.orders++;
      b.revenue += rev;
      b.cost += oCost;
    }
  }
  const finish = (r) => {
    r.profit = r.revenue - r.cost;
    r.cost_ratio = r.revenue ? Math.round((r.cost / r.revenue) * 1000) / 10 : 0;
    return r;
  };
  finish(summary);
  summary.avg_order_value = summary.orders_revenue ? Math.round(summary.revenue / summary.orders_revenue) : 0;

  // Điền đủ các ngày/tháng trống để biểu đồ liên tục
  if (groupBy === 'day') {
    for (let d = from; d <= to; d = addDays(d, 1)) bucket(series, d);
  } else if (groupBy === 'month') {
    for (let d = from; d <= to; d = addDays(d, 1)) bucket(series, d.slice(0, 7));
  }
  const itemRows = [...items.values()].map((r) => {
    finish(r);
    r.avg_price = r.qty ? Math.round(r.revenue / r.qty) : 0;
    r.avg_cost = r.qty ? Math.round(r.cost / r.qty) : 0;
    return r;
  });
  itemRows.sort((a, b) => b.revenue - a.revenue);

  return {
    filter: { from, to, group_by: groupBy, shift_name: shiftName, shift_id: shiftId },
    summary,
    series: [...series.values()].map(finish).sort((a, b) => a.label.localeCompare(b.label)),
    by_shift: [...shifts.values()].map(finish).sort((a, b) => b.revenue - a.revenue),
    items: itemRows,
  };
}

module.exports = {
  STATUS_LABELS,
  fullAddress,
  resolveSchedule,
  PAYMENT_LABELS,
  FULFILLMENT_LABELS,
  REVENUE_STATUSES,
  getPublicMenu,
  groupIdsForProduct,
  loadGroups,
  getOpenShift,
  shiftNameByTime,
  resolveShiftForNow,
  priceCart,
  createOrder,
  addOrderEvent,
  hydrateOrders,
  getOrderById,
  getOrderByCode,
  buildReport,
};
