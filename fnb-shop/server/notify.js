'use strict';
/**
 * Chuông báo đơn mới "Tiểu nhị... tiểu nhị... tiểu nhị"
 *  - Trong phần mềm: phát sự kiện thời gian thực (SSE) → trang quản trị đổ chuông ngay
 *  - App trên điện thoại: Web Push (PWA) – nhận thông báo cả khi đã đóng app
 *  - Zalo OA, Telegram, gọi điện đọc giọng nói (Stringee / Twilio), Webhook (n8n, Make, Zapier…)
 * Gửi cho tất cả tài khoản đang hoạt động (chủ quán + tiểu nhị) theo kênh mỗi người bật.
 */
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const webpush = require('web-push');
const { db, getSetting, setSetting } = require('./db');
const { formatVND, vnParts, addDays } = require('./util');

const bus = new EventEmitter();
bus.setMaxListeners(0); // mỗi màn hình quản trị / mỗi khách đang xem đơn là 1 listener

/** Báo cho trang theo dõi đơn của khách: đơn vừa đổi trạng thái (cập nhật tức thì) */
function emitOrderStatus(order) {
  if (order?.code) bus.emit(`status:${order.code}`, { code: order.code, status: order.status, payment_status: order.payment_status });
}

const FUL = { dine_in: 'Tại quán', takeaway: 'Mang về', delivery: 'Giao hàng' };
const TIMEOUT = 12000;

// ---------------- Nhật ký ----------------
function log(order_code, event, channel, recipient, ok, detail = '') {
  db.prepare(
    'INSERT INTO notification_logs (order_code, event, channel, recipient, ok, detail) VALUES (?,?,?,?,?,?)'
  ).run(order_code || '', event, channel, String(recipient || ''), ok ? 1 : 0, String(detail || '').slice(0, 500));
  db.prepare('DELETE FROM notification_logs WHERE id <= (SELECT MAX(id) - 2000 FROM notification_logs)').run();
}

// ---------------- Nội dung ----------------
function buildMessage(order, event, baseUrl = '') {
  const s = getSetting('notify');
  const store = getSetting('store').name;
  const items = order.items.reduce((n, i) => n + i.qty, 0);
  const where = order.table_no ? `Bàn ${order.table_no}` : FUL[order.fulfillment];
  const when = order.scheduled_at ? `${order.fulfillment === 'delivery' ? 'Giao' : 'Lấy'} lúc ${whenText(order.scheduled_at)}` : '';
  const head = event === 'payment_reported' ? '💳 Khách báo ĐÃ CHUYỂN KHOẢN' : `🔔 ${s.ring_text || 'Tiểu nhị... tiểu nhị... tiểu nhị!'}`;
  const lines = [
    head,
    `${store} – Đơn #${order.code} · ${where}`,
    `${order.customer_name} · ${order.phone}`,
    when ? `⏰ ${when}` : '',
    order.fulfillment === 'delivery' ? `📍 ${[order.address, order.ward].filter(Boolean).join(', ')}${order.address_note ? ` (${order.address_note})` : ''}` : '',
    order.recipient_name || order.recipient_phone ? `👤 Người nhận: ${[order.recipient_name, order.recipient_phone].filter(Boolean).join(' · ')}` : '',
    ...order.items.map((i) => `• ${i.qty} × ${i.name}${i.options.length ? ` (${i.options.map((o) => o.option_name).join(', ')})` : ''}${i.note ? ` – ${i.note}` : ''}`),
    order.note ? `📝 ${order.note}` : '',
    `Tổng: ${formatVND(order.total)} (${items} món)`,
    baseUrl ? `Xem đơn: ${baseUrl}/admin#/orders` : '',
  ].filter(Boolean);
  const title = event === 'payment_reported' ? `Đơn #${order.code}: khách báo đã CK` : `Tiểu nhị ơi! Đơn mới #${order.code}`;
  const short = `${where}${when ? ` · ${when}` : ''} · ${items} món · ${formatVND(order.total)}`;
  // Câu đọc qua điện thoại: lặp "tiểu nhị" 3 lần như yêu cầu
  const speech =
    event === 'payment_reported'
      ? `Tiểu nhị ơi. Đơn ${spell(order.code)} khách báo đã chuyển khoản ${order.total} đồng.`
      : `Tiểu nhị. Tiểu nhị. Tiểu nhị. ${store} có đơn hàng mới, ${where}${when ? `, hẹn ${when.toLowerCase()}` : ''}, ${items} món, tổng ${order.total} đồng. Vui lòng mở phần mềm để xác nhận.`;
  return { title, short, text: lines.join('\n'), speech };
}
/** "11:30 hôm nay" / "08:00 ngày mai" / "08:00 25/12" theo giờ VN */
function whenText(iso) {
  const p = vnParts(new Date(iso));
  const today = vnParts().date;
  const day = p.date === today ? 'hôm nay' : p.date === addDays(today, 1) ? 'ngày mai' : p.date.slice(8, 10) + '/' + p.date.slice(5, 7);
  return `${p.time} ${day}`;
}
const spell = (code) => code.split('').join(' ');

// ---------------- Kênh: Web Push (app PWA) ----------------
function vapidKeys() {
  let v = getSetting('vapid');
  if (!v || !v.publicKey) {
    v = webpush.generateVAPIDKeys();
    setSetting('vapid', v);
  }
  return v;
}
function vapidDetails() {
  const v = vapidKeys();
  return { subject: process.env.VAPID_SUBJECT || 'mailto:admin@example.com', publicKey: v.publicKey, privateKey: v.privateKey };
}

async function sendPush(adminId, payload) {
  const subs = db.prepare('SELECT * FROM push_subscriptions WHERE admin_id = ?').all(adminId);
  const out = [];
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys) }, JSON.stringify(payload), {
        TTL: 900,
        urgency: 'high',
        vapidDetails: vapidDetails(),
        timeout: TIMEOUT,
      });
      out.push({ ok: true, detail: hostOf(s.endpoint) });
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(s.id);
      out.push({ ok: false, detail: `${hostOf(s.endpoint)}: ${e.statusCode || ''} ${e.body || e.message}` });
    }
  }
  return out;
}
const hostOf = (u) => {
  try {
    return new URL(u).host;
  } catch {
    return '';
  }
};

// ---------------- Kênh: Telegram ----------------
async function sendTelegram(cfg, chatId, text) {
  if (!cfg.bot_token || !chatId) throw new Error('Thiếu bot token hoặc chat ID');
  const r = await fetch(`https://api.telegram.org/bot${cfg.bot_token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(j.description || `HTTP ${r.status}`);
  return 'Đã gửi';
}

// ---------------- Kênh: Zalo OA ----------------
async function zaloToken() {
  const n = getSetting('notify');
  const z = n.zalo;
  if (z.access_token && z.expires_at && Date.now() < z.expires_at - 5 * 60 * 1000) return z.access_token;
  if (!z.refresh_token || !z.app_id || !z.secret_key) {
    if (z.access_token) return z.access_token; // dùng tạm token nhập tay
    throw new Error('Thiếu access token / refresh token Zalo OA');
  }
  const r = await fetch('https://oauth.zaloapp.com/v4/oa/access_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', secret_key: z.secret_key },
    body: new URLSearchParams({ refresh_token: z.refresh_token, app_id: z.app_id, grant_type: 'refresh_token' }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.access_token) throw new Error(`Làm mới token Zalo thất bại: ${j.error_description || j.message || r.status}`);
  // refresh token của Zalo chỉ dùng 1 lần → lưu token mới
  const cur = getSetting('notify');
  cur.zalo = { ...cur.zalo, access_token: j.access_token, refresh_token: j.refresh_token || z.refresh_token, expires_at: Date.now() + Number(j.expires_in || 3600) * 1000 };
  setSetting('notify', cur);
  return j.access_token;
}

async function sendZalo(userId, text) {
  if (!userId) throw new Error('Chưa có Zalo user ID của người nhận');
  const token = await zaloToken();
  const r = await fetch('https://openapi.zalo.me/v3.0/oa/message/cs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', access_token: token },
    body: JSON.stringify({ recipient: { user_id: userId }, message: { text: text.slice(0, 2000) } }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const j = await r.json().catch(() => ({}));
  if (j.error !== 0) throw new Error(`Zalo lỗi ${j.error}: ${j.message || r.status}`);
  return 'Đã gửi';
}

// ---------------- Kênh: Gọi điện đọc giọng nói ----------------
/** 0912345678 → 84912345678 */
function toIntl(phone) {
  const p = String(phone || '').replace(/[^\d+]/g, '').replace(/^\+/, '');
  if (p.startsWith('84')) return p;
  if (p.startsWith('0')) return `84${p.slice(1)}`;
  return p;
}

function stringeeJwt(sid, secret) {
  const now = Math.floor(Date.now() / 1000);
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = enc({ typ: 'JWT', alg: 'HS256', cty: 'stringee-api;v=1' });
  const body = enc({ jti: `${sid}-${now}`, iss: sid, exp: now + 3600, rest_api: true });
  const sig = crypto.createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}

async function callStringee(cfg, to, speech) {
  if (!cfg.api_key_sid || !cfg.api_key_secret || !cfg.from_number) throw new Error('Thiếu cấu hình Stringee');
  const from = toIntl(cfg.from_number);
  const r = await fetch('https://api.stringee.com/v1/call2/callout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-STRINGEE-AUTH': stringeeJwt(cfg.api_key_sid, cfg.api_key_secret) },
    body: JSON.stringify({
      from: { type: 'external', number: from, alias: from },
      to: [{ type: 'external', number: toIntl(to), alias: toIntl(to) }],
      actions: [{ action: 'talk', text: speech, voice: 'female', speed: -1, loop: 2 }],
    }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const j = await r.json().catch(() => ({}));
  if (j.r !== 0) throw new Error(`Stringee lỗi ${j.r ?? r.status}: ${j.message || ''}`);
  return `Đang gọi (${j.call_id || 'ok'})`;
}

function xmlEsc(s) {
  return String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);
}

async function callTwilio(cfg, to, speech) {
  if (!cfg.account_sid || !cfg.auth_token || !cfg.from_number) throw new Error('Thiếu cấu hình Twilio');
  const say = `<Say language="vi-VN" voice="Google.vi-VN-Standard-A">${xmlEsc(speech)}</Say>`;
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.account_sid)}/Calls.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${Buffer.from(`${cfg.account_sid}:${cfg.auth_token}`).toString('base64')}`,
    },
    body: new URLSearchParams({ To: `+${toIntl(to)}`, From: cfg.from_number, Twiml: `<Response>${say}<Pause length="1"/>${say}</Response>` }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Twilio lỗi ${j.code || r.status}: ${j.message || ''}`);
  return `Đang gọi (${j.sid})`;
}

async function placeCall(callCfg, to, speech) {
  if (!to) throw new Error('Chưa có số điện thoại người nhận');
  return callCfg.provider === 'twilio' ? callTwilio(callCfg.twilio, to, speech) : callStringee(callCfg.stringee, to, speech);
}

// ---------------- Kênh: Webhook ----------------
async function sendWebhook(url, payload) {
  if (!/^https?:\/\//.test(url || '')) throw new Error('URL webhook không hợp lệ');
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return `HTTP ${r.status}`;
}

// ---------------- Điều phối ----------------
function recipients() {
  return db.prepare('SELECT * FROM admins WHERE active = 1').all();
}

async function attempt(code, event, channel, who, fn) {
  try {
    const detail = await fn();
    log(code, event, channel, who, true, detail);
  } catch (e) {
    log(code, event, channel, who, false, e.message);
  }
}

/**
 * Gửi chuông cho đơn. event: 'new_order' | 'payment_reported'
 * Không chặn phản hồi cho khách: gọi hàm này sau khi đã trả kết quả.
 */
function notifyOrder(order, event, { baseUrl = '' } = {}) {
  const cfg = getSetting('notify');
  if (event === 'new_order' && cfg.on_new_order === false) return;
  if (event === 'payment_reported' && cfg.on_payment_reported === false) return;
  const msg = buildMessage(order, event, getSetting('store').public_base_url || baseUrl);
  const brief = { id: order.id, code: order.code, event, title: msg.title, short: msg.short, table_no: order.table_no, total: order.total, created_at: order.created_at };

  // 1) Trong phần mềm (tức thì) – mọi màn hình quản trị đang mở đổ chuông
  const screens = bus.listenerCount('order');
  bus.emit('order', brief);
  log(order.code, event, 'screen', `${screens} màn hình đang mở`, screens > 0, screens ? 'Đã đổ chuông' : 'Không có màn hình quản trị nào đang mở');

  const tasks = [];
  const users = recipients();
  for (const u of users) {
    const who = u.display_name || u.username;
    if (u.notify_app) {
      tasks.push(
        sendPush(u.id, { title: msg.title, body: `${msg.short}\n${order.customer_name}`, tag: `order-${order.code}-${event}`, url: '/admin#/orders', code: order.code }).then((rs) =>
          rs.forEach((r) => log(order.code, event, 'app', `${who} (${r.detail})`, r.ok, r.ok ? 'Đã gửi' : r.detail))
        )
      );
    }
    if (u.notify_telegram && cfg.telegram.enabled) tasks.push(attempt(order.code, event, 'telegram', who, () => sendTelegram(cfg.telegram, u.telegram_chat_id, msg.text)));
    if (u.notify_zalo && cfg.zalo.enabled) tasks.push(attempt(order.code, event, 'zalo', who, () => sendZalo(u.zalo_user_id, msg.text)));
  }
  if (cfg.webhook.enabled && cfg.webhook.url)
    tasks.push(attempt(order.code, event, 'webhook', cfg.webhook.url, () => sendWebhook(cfg.webhook.url, { event, message: msg.text, speech: msg.speech, order })));

  // Gọi điện: chỉ cho đơn mới; có thể hẹn N phút – nếu tới lúc đó đơn đã được xử lý thì không gọi
  if (event === 'new_order' && cfg.call.enabled) {
    const callers = users.filter((u) => u.notify_call && u.phone);
    const run = () => {
      const cur = db.prepare('SELECT status, payment_status FROM orders WHERE id = ?').get(order.id);
      const delay = Number(cfg.call.delay_minutes) || 0;
      if (delay && cur && (cur.status !== 'new' || cur.payment_status === 'paid')) {
        log(order.code, event, 'call', '-', true, 'Bỏ qua: đơn đã được xử lý trước khi gọi');
        return;
      }
      for (const u of callers) attempt(order.code, event, 'call', `${u.display_name || u.username} ${u.phone}`, () => placeCall(cfg.call, u.phone, msg.speech));
    };
    const ms = Math.max(0, Number(cfg.call.delay_minutes) || 0) * 60000;
    if (ms) setTimeout(run, ms).unref();
    else run();
  }
  return Promise.allSettled(tasks);
}

/** Gửi thử 1 kênh tới 1 tài khoản (nút "Gửi thử" trong Cài đặt). */
async function testChannel(channel, admin) {
  const cfg = getSetting('notify');
  const fake = {
    id: 0, code: 'DHTEST01', table_no: '5', fulfillment: 'dine_in', customer_name: 'Khách thử', phone: '0900000000', note: '', total: 99000,
    created_at: new Date().toISOString(), items: [{ qty: 2, name: 'Món thử', options: [], note: '' }],
  };
  const msg = buildMessage(fake, 'new_order');
  const who = admin.display_name || admin.username;
  if (channel === 'app') {
    bus.emit('order', { id: 0, code: fake.code, event: 'test', title: msg.title, short: msg.short, table_no: '5', total: fake.total, created_at: fake.created_at });
    const rs = await sendPush(admin.id, { title: msg.title, body: msg.short, tag: 'test', url: '/admin#/orders', code: fake.code });
    if (!rs.length) return 'Đã đổ chuông trên các màn hình đang mở. Thiết bị này chưa bật thông báo đẩy (bấm "Bật thông báo trên máy này").';
    const bad = rs.filter((r) => !r.ok);
    if (bad.length === rs.length) throw new Error(bad.map((b) => b.detail).join('; '));
    return `Đã gửi tới ${rs.length - bad.length}/${rs.length} thiết bị`;
  }
  if (channel === 'telegram') return sendTelegram(cfg.telegram, admin.telegram_chat_id, msg.text);
  if (channel === 'zalo') return sendZalo(admin.zalo_user_id, msg.text);
  if (channel === 'call') return placeCall(cfg.call, admin.phone, msg.speech);
  if (channel === 'webhook') return sendWebhook(cfg.webhook.url, { event: 'test', message: msg.text, speech: msg.speech, order: fake });
  throw new Error('Kênh không hợp lệ');
}

module.exports = { bus, emitOrderStatus, whenText, notifyOrder, testChannel, vapidKeys, buildMessage, stringeeJwt, toIntl, log };
