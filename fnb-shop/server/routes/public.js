'use strict';
const express = require('express');
const QRCode = require('qrcode');
const { getSetting } = require('../db');
const banks = require('../banks');
const { buildVietQRPayload, buildTransferContent } = require('../vietqr');
const { getPublicMenu, createOrder, getOrderByCode, addOrderEvent, priceCart } = require('../services');
const { db } = require('../db');
const { HttpError } = require('../util');
const { notifyOrder, emitOrderStatus, bus } = require('../notify');

const originOf = (req) => `${req.protocol}://${req.get('host')}`;

const router = express.Router();

function publicStore() {
  const s = getSetting('store');
  return {
    name: s.name,
    logo: s.logo,
    phone: s.phone,
    address: s.address,
    opening_hours: s.opening_hours,
    notice: s.notice,
    accepting_orders: s.accepting_orders !== false,
    fulfillment: s.fulfillment,
    allow_schedule: s.allow_schedule !== false,
    takeaway_lead_minutes: Number(s.takeaway_lead_minutes) || 0,
    delivery_lead_minutes: Number(s.delivery_lead_minutes) || 0,
    schedule_days: Math.max(1, Number(s.schedule_days) || 1),
    delivery_note: s.delivery_note || '',
    server_time: new Date().toISOString(), // để tính giờ hẹn đúng dù đồng hồ điện thoại lệch
  };
}

router.get('/store', (req, res) => res.json(publicStore()));

router.get('/menu', (req, res) => {
  res.json({ store: publicStore(), ...getPublicMenu() });
});

// Báo giá giỏ hàng (để hiển thị đúng giá server trước khi đặt)
router.post('/cart/quote', (req, res) => {
  const { lines, total } = priceCart(req.body?.items);
  res.json({ lines: lines.map((l) => ({ product_id: l.product_id, line_total: l.line_total })), total });
});

// Simple rate limit cho tạo đơn: 20 đơn / 10 phút / IP
const hits = new Map();
function rateLimit(req, res, next) {
  const now = Date.now();
  const key = req.ip;
  const arr = (hits.get(key) || []).filter((t) => now - t < 10 * 60 * 1000);
  if (arr.length >= 20) return res.status(429).json({ error: 'Bạn đặt quá nhiều đơn, vui lòng thử lại sau ít phút' });
  arr.push(now);
  hits.set(key, arr);
  next();
}

router.post('/orders', rateLimit, (req, res) => {
  const store = getSetting('store');
  if (store.accepting_orders === false) throw new HttpError(403, 'Cửa hàng tạm ngưng nhận đơn online');
  const b = req.body || {};
  // Chỉ lấy các trường cho phép; mọi giá tiền được tính lại ở server
  const order = createOrder({
    customer_name: b.customer_name,
    phone: b.phone,
    fulfillment: b.fulfillment,
    address: b.address,
    ward: b.ward,
    address_note: b.address_note,
    geo: b.geo,
    recipient_name: b.recipient_name,
    recipient_phone: b.recipient_phone,
    scheduled_at: b.scheduled_at,
    note: b.note,
    table_no: b.table_no,
    source: b.source === 'qr' ? 'qr' : 'link', // khách không được tự gắn nguồn "tại quầy"
    items: (Array.isArray(b.items) ? b.items : []).map((i) => ({
      product_id: i.product_id,
      qty: i.qty,
      option_ids: i.option_ids,
      note: i.note,
    })),
  });
  res.status(201).json(publicOrder(order));
  // Đổ chuông "Tiểu nhị..." cho chủ quán & nhân viên (không làm chậm phản hồi cho khách)
  setImmediate(() => Promise.resolve(notifyOrder(order, 'new_order', { baseUrl: originOf(req) })).catch((e) => console.error('notify', e)));
});

function maskPhone(p) {
  return p.length > 6 ? `${p.slice(0, 3)}****${p.slice(-3)}` : p;
}

function publicOrder(o) {
  return {
    code: o.code,
    status: o.status,
    status_label: o.status_label,
    payment_status: o.payment_status,
    payment_label: o.payment_label,
    fulfillment: o.fulfillment,
    fulfillment_label: o.fulfillment_label,
    table_no: o.table_no,
    customer_name: o.customer_name,
    phone: maskPhone(o.phone),
    address: o.address,
    ward: o.ward,
    full_address: o.full_address,
    address_note: o.address_note,
    recipient_name: o.recipient_name,
    recipient_phone: o.recipient_phone ? maskPhone(o.recipient_phone) : '',
    scheduled_at: o.scheduled_at,
    note: o.note,
    subtotal: o.subtotal,
    total: o.total,
    created_at: o.created_at,
    items: o.items.map((i) => ({
      name: i.name,
      qty: i.qty,
      unit_price: i.unit_price,
      options_price: i.options_price,
      line_total: i.line_total,
      note: i.note,
      options: i.options.map((op) => ({ group_name: op.group_name, option_name: op.option_name, price: op.price })),
    })),
  };
}

function findOrder(code) {
  const o = getOrderByCode(code);
  if (!o) throw new HttpError(404, 'Không tìm thấy đơn hàng');
  return o;
}

router.get('/orders/:code', (req, res) => res.json(publicOrder(findOrder(req.params.code))));

// Thông tin thanh toán + QR VietQR (số tiền & nội dung CK lấy từ đơn trong DB)
router.get('/orders/:code/payment', async (req, res) => {
  const o = findOrder(req.params.code);
  const pay = getSetting('payment');
  const bank = banks.find((b) => b.bin === pay.bank_bin);
  const content = buildTransferContent(pay.transfer_template, o);
  let qr_payload = '';
  let qr_image = '';
  let qr_error = '';
  try {
    qr_payload = buildVietQRPayload({ bin: pay.bank_bin, accountNo: pay.account_no, amount: o.total, content });
    qr_image = await QRCode.toDataURL(qr_payload, { errorCorrectionLevel: 'M', margin: 2, width: 600 });
  } catch (e) {
    qr_error = e.message;
  }
  res.json({
    order: publicOrder(o),
    amount: o.total,
    content,
    bank_bin: pay.bank_bin,
    bank_name: pay.bank_name || bank?.short || '',
    bank_full_name: bank?.name || '',
    account_no: pay.account_no,
    account_name: pay.account_name,
    qr_payload,
    qr_image,
    qr_error,
    static_qr_image: pay.show_static_qr ? pay.static_qr_image : '',
  });
});

// Khách bấm "Tôi đã chuyển khoản"
router.post('/orders/:code/paid', (req, res) => {
  const o = findOrder(req.params.code);
  if (o.status === 'cancelled') throw new HttpError(409, 'Đơn đã bị hủy');
  if (o.payment_status === 'unpaid') {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE orders SET payment_status = 'reported', payment_reported_at = ?, updated_at = ?,
        status = CASE WHEN status = 'new' THEN 'pending_payment' ELSE status END
       WHERE id = ?`
    ).run(now, now, o.id);
    addOrderEvent(o.id, 'payment_reported', 'Khách báo đã chuyển khoản', now);
    const updated = getOrderByCode(o.code);
    emitOrderStatus(updated);
    setImmediate(() => Promise.resolve(notifyOrder(updated, 'payment_reported', { baseUrl: originOf(req) })).catch((e) => console.error('notify', e)));
  }
  res.json(publicOrder(getOrderByCode(o.code)));
});

// Trang theo dõi đơn của khách nhận cập nhật trạng thái tức thì (Server-Sent Events).
// Chỉ gửi trạng thái, không gửi thông tin cá nhân. Trình duyệt tự kết nối lại khi mất mạng.
let customerStreams = 0;
router.get('/orders/:code/events', (req, res) => {
  const o = findOrder(req.params.code);
  if (customerStreams >= 2000) throw new HttpError(503, 'Máy chủ bận');
  customerStreams++;
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write(`retry: 5000\nevent: status\ndata: ${JSON.stringify({ code: o.code, status: o.status, payment_status: o.payment_status })}\n\n`);
  const name = `status:${o.code}`;
  const onStatus = (s) => res.write(`event: status\ndata: ${JSON.stringify(s)}\n\n`);
  bus.on(name, onStatus);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  // Đóng sau 2 giờ để không giữ kết nối mãi (trình duyệt sẽ tự nối lại nếu khách vẫn mở trang)
  const maxAge = setTimeout(() => res.end(), 2 * 3600 * 1000);
  req.on('close', () => {
    customerStreams--;
    clearInterval(ping);
    clearTimeout(maxAge);
    bus.off(name, onStatus);
  });
});

module.exports = router;
