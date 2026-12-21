'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');
const QRCode = require('qrcode');
const config = require('../config');
const { db, getSetting, setSetting, deepMerge, transaction, getAuthSecret, costAt } = require('../db');
const banks = require('../banks');
const { buildVietQRPayload, buildTransferContent } = require('../vietqr');
const { bus, emitOrderStatus, testChannel, vapidKeys, log: notifyLog } = require('../notify');
const {
  STATUS_LABELS,
  hydrateOrders,
  getOrderById,
  addOrderEvent,
  getOpenShift,
  resolveShiftForNow,
  buildReport,
  createOrder,
  groupIdsForProduct,
} = require('../services');
const {
  HttpError,
  signToken,
  verifyToken,
  hashPassword,
  verifyPassword,
  toInt,
  toMoney,
  isDate,
  vnParts,
  addDays,
} = require('../util');

const router = express.Router();

// =============== Xác thực ===============
const loginAttempts = new Map();

router.post('/login', (req, res) => {
  const key = req.ip;
  const now = Date.now();
  const att = (loginAttempts.get(key) || []).filter((t) => now - t < 15 * 60 * 1000);
  if (att.length >= 10) throw new HttpError(429, 'Đăng nhập sai quá nhiều lần, thử lại sau 15 phút');
  const { username, password } = req.body || {};
  const admin = db.prepare('SELECT * FROM admins WHERE username = ?').get(String(username || '').trim());
  if (!admin || !admin.active || !verifyPassword(password, admin.password_hash)) {
    att.push(now);
    loginAttempts.set(key, att);
    throw new HttpError(401, 'Sai tài khoản hoặc mật khẩu');
  }
  loginAttempts.delete(key);
  const token = signToken(
    { uid: admin.id, v: admin.token_version, exp: now + config.TOKEN_TTL_HOURS * 3600 * 1000 },
    getAuthSecret()
  );
  res.json({ token, username: admin.username, role: admin.role });
});

function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  // EventSource (SSE) không gửi được header → cho phép token qua query chỉ với /events
  const token = h.startsWith('Bearer ') ? h.slice(7) : req.path === '/events' ? String(req.query.token || '') : '';
  const payload = verifyToken(token, getAuthSecret());
  const admin = payload && db.prepare('SELECT * FROM admins WHERE id = ?').get(payload.uid);
  if (!admin || !admin.active || admin.token_version !== payload.v)
    return res.status(401).json({ error: 'Phiên đăng nhập hết hạn, vui lòng đăng nhập lại' });
  req.admin = admin;
  next();
}

router.use(requireAuth);

// Phân quyền: "Tiểu nhị" (staff) chỉ được xem/xử lý đơn, ca làm việc và thông báo của mình
const STAFF_ALLOWED = [/^\/me(\/|$)/, /^\/change-password$/, /^\/orders(\/|$)/, /^\/shifts(\/|$)/, /^\/events$/, /^\/push\//, /^\/notify\/test$/];
router.use((req, res, next) => {
  if (req.admin.role === 'owner' || STAFF_ALLOWED.some((r) => r.test(req.path))) return next();
  res.status(403).json({ error: 'Tài khoản Tiểu nhị không có quyền dùng chức năng này' });
});

function publicUser(u) {
  return {
    id: u.id, username: u.username, role: u.role, display_name: u.display_name, phone: u.phone,
    zalo_user_id: u.zalo_user_id, telegram_chat_id: u.telegram_chat_id,
    notify_app: !!u.notify_app, notify_zalo: !!u.notify_zalo, notify_telegram: !!u.notify_telegram, notify_call: !!u.notify_call,
    active: !!u.active, push_devices: db.prepare('SELECT COUNT(*) AS c FROM push_subscriptions WHERE admin_id = ?').get(u.id).c,
  };
}

router.get('/me', (req, res) => {
  const store = getSetting('store');
  const n = getSetting('notify');
  res.json({
    ...publicUser(req.admin),
    store: { name: store.name, logo: store.logo, phone: store.phone, address: store.address, public_base_url: store.public_base_url },
    ring: { text: n.ring_text, audio: n.ring_audio, repeat_seconds: n.ring_repeat_seconds },
    channels: { zalo: !!n.zalo.enabled, telegram: !!n.telegram.enabled, call: !!n.call.enabled },
    vapid_public_key: vapidKeys().publicKey,
  });
});

// Mỗi người tự cập nhật kênh nhận chuông của mình
router.put('/me/notify', (req, res) => {
  const b = req.body || {};
  db.prepare(
    `UPDATE admins SET display_name=?, phone=?, zalo_user_id=?, telegram_chat_id=?, notify_app=?, notify_zalo=?, notify_telegram=?, notify_call=? WHERE id=?`
  ).run(
    str(b.display_name, 60), str(b.phone, 20), str(b.zalo_user_id, 40), str(b.telegram_chat_id, 40),
    b.notify_app === false ? 0 : 1, b.notify_zalo ? 1 : 0, b.notify_telegram ? 1 : 0, b.notify_call ? 1 : 0, req.admin.id
  );
  res.json(publicUser(db.prepare('SELECT * FROM admins WHERE id = ?').get(req.admin.id)));
});

// =============== Thông báo thời gian thực (SSE) ===============
router.get('/events', (req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 3000\n\n');
  const onOrder = (o) => res.write(`event: order\ndata: ${JSON.stringify(o)}\n\n`);
  bus.on('order', onOrder);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => {
    clearInterval(ping);
    bus.off('order', onOrder);
  });
});

// =============== Web Push (app trên điện thoại) ===============
router.get('/push/key', (req, res) => res.json({ publicKey: vapidKeys().publicKey }));
router.post('/push/subscribe', (req, res) => {
  const sub = req.body?.subscription;
  if (!sub?.endpoint || !/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) throw new HttpError(400, 'Đăng ký thông báo không hợp lệ');
  db.prepare(
    `INSERT INTO push_subscriptions (admin_id, endpoint, keys, user_agent) VALUES (?,?,?,?)
     ON CONFLICT(endpoint) DO UPDATE SET admin_id = excluded.admin_id, keys = excluded.keys, user_agent = excluded.user_agent`
  ).run(req.admin.id, sub.endpoint, JSON.stringify({ p256dh: sub.keys.p256dh, auth: sub.keys.auth }), str(req.headers['user-agent'], 200));
  res.json({ ok: true });
});
router.post('/push/unsubscribe', (req, res) => {
  db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND admin_id = ?').run(str(req.body?.endpoint, 1000), req.admin.id);
  res.json({ ok: true });
});

// Gửi thử 1 kênh (Tiểu nhị chỉ thử cho chính mình)
router.post('/notify/test', async (req, res) => {
  const target = req.body?.user_id && req.admin.role === 'owner' ? db.prepare('SELECT * FROM admins WHERE id = ?').get(toInt(req.body.user_id)) : req.admin;
  if (!target) throw new HttpError(404, 'Không tìm thấy tài khoản');
  try {
    const detail = await testChannel(String(req.body?.channel || ''), target);
    notifyLog('DHTEST01', 'test', req.body.channel, target.display_name || target.username, true, detail);
    res.json({ ok: true, detail });
  } catch (e) {
    notifyLog('DHTEST01', 'test', String(req.body?.channel || ''), target.display_name || target.username, false, e.message);
    throw new HttpError(400, e.message);
  }
});

router.post('/change-password', (req, res) => {
  const { current_password, new_password, new_username } = req.body || {};
  const admin = db.prepare('SELECT * FROM admins WHERE id = ?').get(req.admin.id);
  if (!verifyPassword(current_password, admin.password_hash)) throw new HttpError(400, 'Mật khẩu hiện tại không đúng');
  if (!new_password || String(new_password).length < 6) throw new HttpError(400, 'Mật khẩu mới tối thiểu 6 ký tự');
  const username = String(new_username || admin.username).trim();
  if (!/^[A-Za-z0-9_.@-]{3,40}$/.test(username)) throw new HttpError(400, 'Tên đăng nhập không hợp lệ');
  db.prepare('UPDATE admins SET username = ?, password_hash = ?, token_version = token_version + 1 WHERE id = ?').run(
    username,
    hashPassword(new_password),
    admin.id
  );
  res.json({ ok: true, message: 'Đã đổi mật khẩu. Vui lòng đăng nhập lại.' });
});

// =============== Upload ảnh ===============
const ALLOWED_MIME = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const sub = new Date().toISOString().slice(0, 7); // chia thư mục theo tháng
      const dir = path.join(config.UPLOAD_DIR, sub);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(5).toString('hex')}${ALLOWED_MIME[file.mimetype]}`),
  }),
  limits: { fileSize: config.MAX_UPLOAD_BYTES, files: 1 },
  fileFilter: (req, file, cb) =>
    ALLOWED_MIME[file.mimetype] ? cb(null, true) : cb(new HttpError(400, 'Chỉ chấp nhận ảnh JPG, PNG, WEBP, GIF')),
});

function fileToUrl(file) {
  const rel = path.relative(config.UPLOAD_DIR, file.path).split(path.sep).join('/');
  return `${config.UPLOAD_URL_PREFIX}/${rel}`;
}

/** Xóa file ảnh cũ nếu không còn được dùng ở đâu. */
function removeUploadIfUnused(url) {
  if (!url || !url.startsWith(`${config.UPLOAD_URL_PREFIX}/`)) return;
  const used =
    db.prepare('SELECT 1 FROM products WHERE image = ? LIMIT 1').get(url) ||
    JSON.stringify(getSetting('store')).includes(url) ||
    JSON.stringify(getSetting('payment')).includes(url) ||
    JSON.stringify(getSetting('notify')).includes(url);
  if (used) return;
  const rel = url.slice(config.UPLOAD_URL_PREFIX.length + 1);
  const full = path.resolve(config.UPLOAD_DIR, rel);
  if (!full.startsWith(config.UPLOAD_DIR + path.sep)) return;
  fs.rm(full, { force: true }, () => {});
}

router.post('/uploads', upload.single('image'), (req, res) => {
  if (!req.file) throw new HttpError(400, 'Chưa chọn ảnh');
  res.status(201).json({ url: fileToUrl(req.file), size: req.file.size });
});

// =============== Cài đặt ===============
router.get('/banks', (req, res) => res.json(banks));

router.get('/settings', (req, res) => {
  res.json({ store: getSetting('store'), payment: getSetting('payment'), shifts: getSetting('shifts') });
});

const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);

router.put('/settings/store', (req, res) => {
  const b = req.body || {};
  const old = getSetting('store');
  const next = {
    ...old,
    name: str(b.name, 80) || 'Cửa Hàng Demo',
    logo: str(b.logo, 300),
    phone: str(b.phone, 30),
    address: str(b.address, 250),
    opening_hours: str(b.opening_hours, 100),
    notice: str(b.notice, 300),
    accepting_orders: b.accepting_orders !== false,
    fulfillment: {
      dine_in: b.fulfillment?.dine_in !== false,
      takeaway: b.fulfillment?.takeaway !== false,
      delivery: b.fulfillment?.delivery !== false,
    },
    public_base_url: str(b.public_base_url, 200).replace(/\/+$/, ''),
    allow_schedule: b.allow_schedule !== undefined ? b.allow_schedule !== false : old.allow_schedule !== false,
    takeaway_lead_minutes: b.takeaway_lead_minutes !== undefined ? Math.min(600, Math.max(0, toInt(b.takeaway_lead_minutes, 15))) : old.takeaway_lead_minutes,
    delivery_lead_minutes: b.delivery_lead_minutes !== undefined ? Math.min(600, Math.max(0, toInt(b.delivery_lead_minutes, 40))) : old.delivery_lead_minutes,
    schedule_days: b.schedule_days !== undefined ? Math.min(14, Math.max(1, toInt(b.schedule_days, 2))) : old.schedule_days,
    delivery_note: b.delivery_note !== undefined ? str(b.delivery_note, 200) : old.delivery_note,
  };
  setSetting('store', next);
  if (old.logo !== next.logo) removeUploadIfUnused(old.logo);
  res.json(next);
});

router.put('/settings/payment', (req, res) => {
  const b = req.body || {};
  const old = getSetting('payment');
  const bin = str(b.bank_bin, 6);
  if (!/^\d{6}$/.test(bin)) throw new HttpError(400, 'Mã BIN ngân hàng phải gồm 6 chữ số');
  const account_no = str(b.account_no, 19).replace(/\s/g, '');
  if (!/^[0-9A-Za-z]{4,19}$/.test(account_no)) throw new HttpError(400, 'Số tài khoản không hợp lệ');
  const tpl = str(b.transfer_template, 40) || 'DH {code}';
  if (!tpl.includes('{code}')) throw new HttpError(400, 'Mẫu nội dung CK phải chứa {code} (mã đơn)');
  const next = {
    bank_bin: bin,
    bank_name: str(b.bank_name, 60) || banks.find((x) => x.bin === bin)?.short || '',
    account_no,
    account_name: str(b.account_name, 60).toUpperCase(),
    transfer_template: tpl,
    static_qr_image: str(b.static_qr_image, 300),
    show_static_qr: !!b.show_static_qr,
  };
  setSetting('payment', next);
  if (old.static_qr_image !== next.static_qr_image) removeUploadIfUnused(old.static_qr_image);
  res.json(next);
});

router.put('/settings/shifts', (req, res) => {
  const list = Array.isArray(req.body?.templates) ? req.body.templates : [];
  const templates = list
    .map((t) => ({ name: str(t.name, 40), start: str(t.start, 5), end: str(t.end, 5) }))
    .filter((t) => t.name && /^\d{2}:\d{2}$/.test(t.start) && /^\d{2}:\d{2}$/.test(t.end));
  if (!templates.length) throw new HttpError(400, 'Cần ít nhất 1 ca hợp lệ (tên, giờ bắt đầu HH:mm, giờ kết thúc HH:mm)');
  setSetting('shifts', { templates });
  res.json({ templates });
});

// =============== Nhân viên & phân quyền (chỉ chủ quán) ===============
router.get('/users', (req, res) => res.json(db.prepare('SELECT * FROM admins ORDER BY role DESC, id').all().map(publicUser)));

function userPayload(b, old = {}) {
  const username = b.username !== undefined ? str(b.username, 40) : old.username;
  if (!/^[A-Za-z0-9_.@-]{3,40}$/.test(username || '')) throw new HttpError(400, 'Tên đăng nhập 3-40 ký tự, không dấu, không khoảng trắng');
  const pick = (k, def) => (b[k] !== undefined ? b[k] : def);
  return {
    username,
    role: pick('role', old.role || 'staff') === 'owner' ? 'owner' : 'staff',
    display_name: str(pick('display_name', old.display_name || ''), 60),
    phone: str(pick('phone', old.phone || ''), 20),
    zalo_user_id: str(pick('zalo_user_id', old.zalo_user_id || ''), 40),
    telegram_chat_id: str(pick('telegram_chat_id', old.telegram_chat_id || ''), 40),
    notify_app: pick('notify_app', old.notify_app ?? 1) ? 1 : 0,
    notify_zalo: pick('notify_zalo', old.notify_zalo ?? 0) ? 1 : 0,
    notify_telegram: pick('notify_telegram', old.notify_telegram ?? 0) ? 1 : 0,
    notify_call: pick('notify_call', old.notify_call ?? 0) ? 1 : 0,
    active: pick('active', old.active ?? 1) ? 1 : 0,
  };
}
const ownerCount = (excludeId = 0) =>
  db.prepare("SELECT COUNT(*) AS c FROM admins WHERE role = 'owner' AND active = 1 AND id <> ?").get(excludeId).c;

router.post('/users', (req, res) => {
  const u = userPayload(req.body || {});
  const pw = String(req.body?.password || '');
  if (pw.length < 6) throw new HttpError(400, 'Mật khẩu tối thiểu 6 ký tự');
  if (db.prepare('SELECT 1 FROM admins WHERE username = ?').get(u.username)) throw new HttpError(409, 'Tên đăng nhập đã tồn tại');
  const r = db
    .prepare(
      `INSERT INTO admins (username, password_hash, role, display_name, phone, zalo_user_id, telegram_chat_id, notify_app, notify_zalo, notify_telegram, notify_call, active)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(u.username, hashPassword(pw), u.role, u.display_name, u.phone, u.zalo_user_id, u.telegram_chat_id, u.notify_app, u.notify_zalo, u.notify_telegram, u.notify_call, u.active);
  res.status(201).json(publicUser(db.prepare('SELECT * FROM admins WHERE id = ?').get(Number(r.lastInsertRowid))));
});

router.put('/users/:id', (req, res) => {
  const id = toInt(req.params.id);
  const old = db.prepare('SELECT * FROM admins WHERE id = ?').get(id);
  if (!old) throw new HttpError(404, 'Không tìm thấy tài khoản');
  const u = userPayload(req.body || {}, old);
  if ((u.role !== 'owner' || !u.active) && old.role === 'owner' && ownerCount(id) === 0)
    throw new HttpError(400, 'Phải còn ít nhất 1 tài khoản Chủ quán đang hoạt động');
  if (db.prepare('SELECT 1 FROM admins WHERE username = ? AND id <> ?').get(u.username, id)) throw new HttpError(409, 'Tên đăng nhập đã tồn tại');
  const pw = String(req.body?.password || '');
  if (pw && pw.length < 6) throw new HttpError(400, 'Mật khẩu tối thiểu 6 ký tự');
  const bump = pw || u.role !== old.role || !u.active ? 1 : 0; // đổi mật khẩu/quyền → đăng xuất phiên cũ
  db.prepare(
    `UPDATE admins SET username=?, role=?, display_name=?, phone=?, zalo_user_id=?, telegram_chat_id=?, notify_app=?, notify_zalo=?, notify_telegram=?, notify_call=?, active=?,
       password_hash = COALESCE(?, password_hash), token_version = token_version + ? WHERE id=?`
  ).run(u.username, u.role, u.display_name, u.phone, u.zalo_user_id, u.telegram_chat_id, u.notify_app, u.notify_zalo, u.notify_telegram, u.notify_call, u.active, pw ? hashPassword(pw) : null, bump, id);
  res.json(publicUser(db.prepare('SELECT * FROM admins WHERE id = ?').get(id)));
});

router.delete('/users/:id', (req, res) => {
  const id = toInt(req.params.id);
  if (id === req.admin.id) throw new HttpError(400, 'Không thể xóa chính mình');
  const old = db.prepare('SELECT * FROM admins WHERE id = ?').get(id);
  if (old?.role === 'owner' && ownerCount(id) === 0) throw new HttpError(400, 'Phải còn ít nhất 1 tài khoản Chủ quán');
  db.prepare('DELETE FROM admins WHERE id = ?').run(id);
  res.json({ ok: true });
});

// =============== Cấu hình chuông & kênh thông báo (chỉ chủ quán) ===============
const SECRET_PATHS = [['telegram', 'bot_token'], ['zalo', 'secret_key'], ['zalo', 'access_token'], ['zalo', 'refresh_token'], ['call', 'stringee', 'api_key_secret'], ['call', 'twilio', 'auth_token']];
const getPath = (o, p) => p.reduce((a, k) => a?.[k], o);
const setPath = (o, p, v) => {
  p.slice(0, -1).reduce((a, k) => (a[k] = a[k] || {}), o)[p[p.length - 1]] = v;
};

function maskedNotify() {
  const n = structuredClone(getSetting('notify'));
  n.secrets_set = {};
  for (const p of SECRET_PATHS) {
    n.secrets_set[p.join('.')] = !!getPath(n, p);
    setPath(n, p, '');
  }
  delete n.zalo.expires_at;
  return n;
}

router.get('/settings/notify', (req, res) => res.json(maskedNotify()));

router.put('/settings/notify', (req, res) => {
  const b = req.body || {};
  const old = getSetting('notify');
  const next = deepMerge(structuredClone(old), {
    ring_text: str(b.ring_text, 120) || old.ring_text,
    ring_audio: str(b.ring_audio, 300),
    ring_repeat_seconds: Math.min(60, Math.max(3, toInt(b.ring_repeat_seconds, 6))),
    on_new_order: b.on_new_order !== false,
    on_payment_reported: b.on_payment_reported !== false,
    telegram: { enabled: !!b.telegram?.enabled },
    zalo: { enabled: !!b.zalo?.enabled, app_id: str(b.zalo?.app_id, 40) },
    call: {
      enabled: !!b.call?.enabled,
      provider: b.call?.provider === 'twilio' ? 'twilio' : 'stringee',
      delay_minutes: Math.min(30, Math.max(0, toInt(b.call?.delay_minutes, 0))),
      stringee: { api_key_sid: str(b.call?.stringee?.api_key_sid, 80), from_number: str(b.call?.stringee?.from_number, 20) },
      twilio: { account_sid: str(b.call?.twilio?.account_sid, 80), from_number: str(b.call?.twilio?.from_number, 20) },
    },
    webhook: { enabled: !!b.webhook?.enabled, url: str(b.webhook?.url, 500) },
  });
  // Khóa bí mật: để trống = giữ nguyên; gửi "__clear__" = xóa
  for (const p of SECRET_PATHS) {
    const v = getPath(b, p);
    if (v === '__clear__') setPath(next, p, '');
    else if (v) setPath(next, p, str(v, 500));
  }
  if (getPath(b, ['zalo', 'access_token'])) next.zalo.expires_at = 0;
  setSetting('notify', next);
  if (old.ring_audio && old.ring_audio !== next.ring_audio) removeUploadIfUnused(old.ring_audio);
  res.json(maskedNotify());
});

router.get('/notify/logs', (req, res) => {
  res.json(db.prepare('SELECT * FROM notification_logs ORDER BY id DESC LIMIT ?').all(Math.min(300, toInt(req.query.limit, 100))));
});

// Upload file âm thanh chuông (ghi âm giọng "Tiểu nhị... tiểu nhị...")
const AUDIO_MIME = { 'audio/mpeg': '.mp3', 'audio/mp3': '.mp3', 'audio/mp4': '.m4a', 'audio/x-m4a': '.m4a', 'audio/aac': '.aac', 'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/ogg': '.ogg', 'audio/webm': '.webm' };
const uploadAudio = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const dir = path.join(config.UPLOAD_DIR, 'audio');
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${AUDIO_MIME[file.mimetype]}`),
  }),
  limits: { fileSize: 3 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => (AUDIO_MIME[file.mimetype] ? cb(null, true) : cb(new HttpError(400, 'Chỉ nhận file âm thanh MP3, M4A, WAV, OGG (≤ 3MB)'))),
});
router.post('/uploads/audio', uploadAudio.single('audio'), (req, res) => {
  if (!req.file) throw new HttpError(400, 'Chưa chọn file');
  res.status(201).json({ url: fileToUrl(req.file), size: req.file.size });
});

// QR thử nghiệm VietQR 10.000đ với thông tin đang nhập (chưa cần lưu)
router.post('/payment/test-qr', async (req, res) => {
  const b = req.body || {};
  const content = buildTransferContent(str(b.transfer_template, 40) || 'DH {code}', { code: 'DHTEST01', table_no: '1', phone: '' });
  let payload;
  try {
    payload = buildVietQRPayload({ bin: str(b.bank_bin, 6), accountNo: str(b.account_no, 19), amount: 10000, content });
  } catch (e) {
    throw new HttpError(400, e.message);
  }
  const image = await QRCode.toDataURL(payload, { errorCorrectionLevel: 'M', margin: 2, width: 600 });
  res.json({ image, content, payload });
});

// QR dạng ảnh (QR menu / QR theo bàn)
router.post('/qr', async (req, res) => {
  const text = str(req.body?.text, 1000);
  if (!text) throw new HttpError(400, 'Thiếu nội dung QR');
  const image = await QRCode.toDataURL(text, { errorCorrectionLevel: 'M', margin: 2, width: 800 });
  res.json({ image });
});

// =============== Danh mục ===============
router.get('/categories', (req, res) => {
  const rows = db
    .prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.deleted = 0) AS product_count
       FROM categories c ORDER BY sort_order, id`
    )
    .all();
  for (const r of rows)
    r.group_ids = db
      .prepare('SELECT group_id FROM category_modifier_groups WHERE category_id = ?')
      .all(r.id)
      .map((x) => x.group_id);
  res.json(rows);
});

function setCategoryGroups(categoryId, groupIds) {
  if (!Array.isArray(groupIds)) return;
  db.prepare('DELETE FROM category_modifier_groups WHERE category_id = ?').run(categoryId);
  const ins = db.prepare('INSERT OR IGNORE INTO category_modifier_groups (category_id, group_id) VALUES (?, ?)');
  for (const g of groupIds) if (db.prepare('SELECT 1 FROM modifier_groups WHERE id = ?').get(toInt(g))) ins.run(categoryId, toInt(g));
}

router.post('/categories', (req, res) => {
  const name = str(req.body?.name, 60);
  if (!name) throw new HttpError(400, 'Nhập tên danh mục');
  const max = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories').get().m;
  const id = transaction(() => {
    const r = db
      .prepare('INSERT INTO categories (name, sort_order, active) VALUES (?, ?, ?)')
      .run(name, max + 1, req.body?.active === false ? 0 : 1);
    setCategoryGroups(Number(r.lastInsertRowid), req.body?.group_ids);
    return Number(r.lastInsertRowid);
  });
  res.status(201).json(db.prepare('SELECT * FROM categories WHERE id = ?').get(id));
});

router.put('/categories/:id', (req, res) => {
  const id = toInt(req.params.id);
  const c = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
  if (!c) throw new HttpError(404, 'Không tìm thấy danh mục');
  const b = req.body || {};
  transaction(() => {
    db.prepare('UPDATE categories SET name = ?, active = ? WHERE id = ?').run(
      b.name !== undefined ? str(b.name, 60) || c.name : c.name,
      b.active !== undefined ? (b.active ? 1 : 0) : c.active,
      id
    );
    setCategoryGroups(id, b.group_ids);
  });
  res.json(db.prepare('SELECT * FROM categories WHERE id = ?').get(id));
});

router.delete('/categories/:id', (req, res) => {
  const id = toInt(req.params.id);
  const n = db.prepare('SELECT COUNT(*) AS c FROM products WHERE category_id = ? AND deleted = 0').get(id).c;
  if (n > 0) throw new HttpError(409, `Danh mục còn ${n} món. Hãy chuyển/xóa món trước.`);
  db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  res.json({ ok: true });
});

function reorder(table, ids) {
  if (!Array.isArray(ids)) throw new HttpError(400, 'Danh sách không hợp lệ');
  transaction(() => {
    const st = db.prepare(`UPDATE ${table} SET sort_order = ? WHERE id = ?`);
    ids.forEach((id, i) => st.run(i + 1, toInt(id)));
  });
}
router.post('/categories/reorder', (req, res) => {
  reorder('categories', req.body?.ids);
  res.json({ ok: true });
});

// =============== Món ăn ===============
router.get('/products', (req, res) => {
  const rows = db
    .prepare(
      `SELECT p.* FROM products p LEFT JOIN categories c ON c.id = p.category_id
       WHERE p.deleted = 0 ORDER BY c.sort_order IS NULL, c.sort_order, p.sort_order, p.id`
    )
    .all();
  const today = vnParts().date;
  for (const r of rows) {
    r.group_ids = db
      .prepare('SELECT group_id FROM product_modifier_groups WHERE product_id = ?')
      .all(r.id)
      .map((x) => x.group_id);
    r.effective_group_ids = groupIdsForProduct(r);
    r.cost = costAt('product', r.id, today);
  }
  res.json(rows);
});

function setProductGroups(productId, groupIds) {
  if (!Array.isArray(groupIds)) return;
  db.prepare('DELETE FROM product_modifier_groups WHERE product_id = ?').run(productId);
  const ins = db.prepare('INSERT OR IGNORE INTO product_modifier_groups (product_id, group_id) VALUES (?, ?)');
  for (const g of groupIds) if (db.prepare('SELECT 1 FROM modifier_groups WHERE id = ?').get(toInt(g))) ins.run(productId, toInt(g));
}

function upsertTodayCost(type, id, cost) {
  if (cost === undefined || cost === null || cost === '') return;
  const today = vnParts().date;
  const value = toMoney(cost);
  if (costAt(type, id, today) === value && db.prepare('SELECT 1 FROM cost_history WHERE item_type=? AND item_id=?').get(type, id)) return;
  db.prepare(
    `INSERT INTO cost_history (item_type, item_id, cost, effective_from, period) VALUES (?,?,?,?, 'day')
     ON CONFLICT(item_type, item_id, effective_from) DO UPDATE SET cost = excluded.cost, created_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`
  ).run(type, id, value, today);
}

function productPayload(b, old = {}) {
  const name = b.name !== undefined ? str(b.name, 100) : old.name;
  if (!name) throw new HttpError(400, 'Nhập tên món');
  let category_id = b.category_id !== undefined ? toInt(b.category_id, null) : old.category_id;
  if (category_id && !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(category_id)) category_id = null;
  return {
    name,
    category_id: category_id || null,
    description: b.description !== undefined ? str(b.description, 300) : old.description || '',
    price: b.price !== undefined ? toMoney(b.price) : old.price || 0,
    image: b.image !== undefined ? str(b.image, 300) || null : old.image ?? null,
    available: b.available !== undefined ? (b.available ? 1 : 0) : old.available ?? 1,
    active: b.active !== undefined ? (b.active ? 1 : 0) : old.active ?? 1,
  };
}

router.post('/products', (req, res) => {
  const p = productPayload(req.body || {});
  const max = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM products').get().m;
  const id = transaction(() => {
    const r = db
      .prepare(
        `INSERT INTO products (category_id, name, description, price, image, sort_order, available, active)
         VALUES (?,?,?,?,?,?,?,?)`
      )
      .run(p.category_id, p.name, p.description, p.price, p.image, max + 1, p.available, p.active);
    const nid = Number(r.lastInsertRowid);
    setProductGroups(nid, req.body?.group_ids);
    upsertTodayCost('product', nid, req.body?.cost ?? 0);
    return nid;
  });
  res.status(201).json(db.prepare('SELECT * FROM products WHERE id = ?').get(id));
});

router.put('/products/:id', (req, res) => {
  const id = toInt(req.params.id);
  const old = db.prepare('SELECT * FROM products WHERE id = ? AND deleted = 0').get(id);
  if (!old) throw new HttpError(404, 'Không tìm thấy món');
  const p = productPayload(req.body || {}, old);
  transaction(() => {
    db.prepare(
      `UPDATE products SET category_id=?, name=?, description=?, price=?, image=?, available=?, active=? WHERE id=?`
    ).run(p.category_id, p.name, p.description, p.price, p.image, p.available, p.active, id);
    setProductGroups(id, req.body?.group_ids);
    if (req.body?.cost !== undefined) upsertTodayCost('product', id, req.body.cost);
  });
  if (old.image && old.image !== p.image) removeUploadIfUnused(old.image);
  res.json(db.prepare('SELECT * FROM products WHERE id = ?').get(id));
});

router.delete('/products/:id', (req, res) => {
  const id = toInt(req.params.id);
  const old = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!old) throw new HttpError(404, 'Không tìm thấy món');
  const used = db.prepare('SELECT 1 FROM order_items WHERE product_id = ? LIMIT 1').get(id);
  if (used) {
    // Giữ lại để báo cáo cũ vẫn đúng; ẩn khỏi menu & quản trị
    db.prepare('UPDATE products SET deleted = 1, active = 0, image = NULL WHERE id = ?').run(id);
  } else {
    db.prepare('DELETE FROM products WHERE id = ?').run(id);
    db.prepare("DELETE FROM cost_history WHERE item_type = 'product' AND item_id = ?").run(id);
  }
  removeUploadIfUnused(old.image);
  res.json({ ok: true });
});

router.post('/products/reorder', (req, res) => {
  reorder('products', req.body?.ids);
  res.json({ ok: true });
});

// =============== Nhóm tùy chọn (gia vị / phụ kiện) ===============
function loadAdminGroups() {
  const today = vnParts().date;
  const groups = db.prepare('SELECT * FROM modifier_groups ORDER BY sort_order, id').all();
  for (const g of groups) {
    g.options = db.prepare('SELECT * FROM modifier_options WHERE group_id = ? ORDER BY sort_order, id').all(g.id);
    for (const o of g.options) o.cost = costAt('option', o.id, today);
    g.product_ids = db.prepare('SELECT product_id FROM product_modifier_groups WHERE group_id = ?').all(g.id).map((x) => x.product_id);
    g.category_ids = db.prepare('SELECT category_id FROM category_modifier_groups WHERE group_id = ?').all(g.id).map((x) => x.category_id);
  }
  return groups;
}

router.get('/modifier-groups', (req, res) => res.json(loadAdminGroups()));

function groupPayload(b, old = {}) {
  const name = b.name !== undefined ? str(b.name, 60) : old.name;
  if (!name) throw new HttpError(400, 'Nhập tên nhóm');
  const type = b.type !== undefined ? (b.type === 'multiple' ? 'multiple' : 'single') : old.type || 'single';
  return {
    name,
    type,
    required: b.required !== undefined ? (b.required ? 1 : 0) : old.required ?? 0,
    max_select: type === 'multiple' ? Math.max(0, toInt(b.max_select ?? old.max_select, 0)) : 0,
    active: b.active !== undefined ? (b.active ? 1 : 0) : old.active ?? 1,
  };
}

function setGroupAssignments(groupId, b) {
  if (Array.isArray(b.product_ids)) {
    db.prepare('DELETE FROM product_modifier_groups WHERE group_id = ?').run(groupId);
    const ins = db.prepare('INSERT OR IGNORE INTO product_modifier_groups (product_id, group_id) VALUES (?, ?)');
    for (const pid of b.product_ids) if (db.prepare('SELECT 1 FROM products WHERE id = ?').get(toInt(pid))) ins.run(toInt(pid), groupId);
  }
  if (Array.isArray(b.category_ids)) {
    db.prepare('DELETE FROM category_modifier_groups WHERE group_id = ?').run(groupId);
    const ins = db.prepare('INSERT OR IGNORE INTO category_modifier_groups (category_id, group_id) VALUES (?, ?)');
    for (const cid of b.category_ids) if (db.prepare('SELECT 1 FROM categories WHERE id = ?').get(toInt(cid))) ins.run(toInt(cid), groupId);
  }
}

router.post('/modifier-groups', (req, res) => {
  const b = req.body || {};
  const g = groupPayload(b);
  const max = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM modifier_groups').get().m;
  const id = transaction(() => {
    const r = db
      .prepare('INSERT INTO modifier_groups (name, type, required, max_select, sort_order, active) VALUES (?,?,?,?,?,?)')
      .run(g.name, g.type, g.required, g.max_select, max + 1, g.active);
    const gid = Number(r.lastInsertRowid);
    if (Array.isArray(b.options)) for (const o of b.options) insertOption(gid, o);
    setGroupAssignments(gid, b);
    return gid;
  });
  res.status(201).json(loadAdminGroups().find((x) => x.id === id));
});

router.put('/modifier-groups/:id', (req, res) => {
  const id = toInt(req.params.id);
  const old = db.prepare('SELECT * FROM modifier_groups WHERE id = ?').get(id);
  if (!old) throw new HttpError(404, 'Không tìm thấy nhóm');
  const g = groupPayload(req.body || {}, old);
  transaction(() => {
    db.prepare('UPDATE modifier_groups SET name=?, type=?, required=?, max_select=?, active=? WHERE id=?').run(
      g.name, g.type, g.required, g.max_select, g.active, id
    );
    setGroupAssignments(id, req.body || {});
  });
  res.json(loadAdminGroups().find((x) => x.id === id));
});

router.delete('/modifier-groups/:id', (req, res) => {
  db.prepare('DELETE FROM modifier_groups WHERE id = ?').run(toInt(req.params.id));
  res.json({ ok: true });
});

router.post('/modifier-groups/reorder', (req, res) => {
  reorder('modifier_groups', req.body?.ids);
  res.json({ ok: true });
});

function insertOption(groupId, b) {
  const name = str(b.name, 60);
  if (!name) throw new HttpError(400, 'Nhập tên lựa chọn');
  const max = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM modifier_options WHERE group_id = ?').get(groupId).m;
  const r = db
    .prepare('INSERT INTO modifier_options (group_id, name, price, sort_order, available, is_default) VALUES (?,?,?,?,?,?)')
    .run(groupId, name, toMoney(b.price), max + 1, b.available === false ? 0 : 1, b.is_default ? 1 : 0);
  const id = Number(r.lastInsertRowid);
  if (b.cost !== undefined && b.cost !== '') upsertTodayCost('option', id, b.cost);
  return id;
}

router.post('/modifier-groups/:id/options', (req, res) => {
  const gid = toInt(req.params.id);
  if (!db.prepare('SELECT 1 FROM modifier_groups WHERE id = ?').get(gid)) throw new HttpError(404, 'Không tìm thấy nhóm');
  const id = transaction(() => insertOption(gid, req.body || {}));
  res.status(201).json(db.prepare('SELECT * FROM modifier_options WHERE id = ?').get(id));
});

router.put('/modifier-options/:id', (req, res) => {
  const id = toInt(req.params.id);
  const o = db.prepare('SELECT * FROM modifier_options WHERE id = ?').get(id);
  if (!o) throw new HttpError(404, 'Không tìm thấy lựa chọn');
  const b = req.body || {};
  transaction(() => {
    db.prepare('UPDATE modifier_options SET name=?, price=?, available=?, is_default=? WHERE id=?').run(
      b.name !== undefined ? str(b.name, 60) || o.name : o.name,
      b.price !== undefined ? toMoney(b.price) : o.price,
      b.available !== undefined ? (b.available ? 1 : 0) : o.available,
      b.is_default !== undefined ? (b.is_default ? 1 : 0) : o.is_default,
      id
    );
    if (b.cost !== undefined) upsertTodayCost('option', id, b.cost);
  });
  res.json(db.prepare('SELECT * FROM modifier_options WHERE id = ?').get(id));
});

router.delete('/modifier-options/:id', (req, res) => {
  db.prepare('DELETE FROM modifier_options WHERE id = ?').run(toInt(req.params.id));
  res.json({ ok: true });
});

router.post('/modifier-options/reorder', (req, res) => {
  reorder('modifier_options', req.body?.ids);
  res.json({ ok: true });
});

// =============== Giá vốn (lịch sử theo ngày / tháng) ===============
router.get('/costs', (req, res) => {
  const date = isDate(req.query.date) ? req.query.date : vnParts().date;
  const lastRec = db.prepare(
    `SELECT cost, effective_from, period FROM cost_history WHERE item_type = ? AND item_id = ? AND effective_from <= ?
     ORDER BY effective_from DESC LIMIT 1`
  );
  const countRec = db.prepare('SELECT COUNT(*) AS c FROM cost_history WHERE item_type = ? AND item_id = ?');
  const rows = [];
  const products = db
    .prepare(
      `SELECT p.id, p.name, p.price, c.name AS category FROM products p LEFT JOIN categories c ON c.id = p.category_id
       WHERE p.deleted = 0 ORDER BY c.sort_order, p.sort_order, p.id`
    )
    .all();
  for (const p of products) {
    const rec = lastRec.get('product', p.id, date);
    rows.push({
      item_type: 'product', item_id: p.id, name: p.name, group: p.category || 'Chưa phân loại', price: p.price,
      cost: rec?.cost ?? 0, effective_from: rec?.effective_from || null, period: rec?.period || null,
      history_count: countRec.get('product', p.id).c,
    });
  }
  const options = db
    .prepare(
      `SELECT o.id, o.name, o.price, g.name AS grp FROM modifier_options o JOIN modifier_groups g ON g.id = o.group_id
       ORDER BY g.sort_order, o.sort_order, o.id`
    )
    .all();
  for (const o of options) {
    const rec = lastRec.get('option', o.id, date);
    rows.push({
      item_type: 'option', item_id: o.id, name: o.name, group: `Phụ kiện: ${o.grp}`, price: o.price,
      cost: rec?.cost ?? 0, effective_from: rec?.effective_from || null, period: rec?.period || null,
      history_count: countRec.get('option', o.id).c,
    });
  }
  res.json({ date, rows });
});

router.post('/costs', (req, res) => {
  const b = req.body || {};
  const period = b.period === 'month' ? 'month' : 'day';
  let eff = String(b.effective_from || '');
  if (period === 'month') {
    if (/^\d{4}-\d{2}$/.test(eff)) eff = `${eff}-01`;
    if (!isDate(eff)) throw new HttpError(400, 'Tháng áp dụng không hợp lệ');
    eff = `${eff.slice(0, 7)}-01`;
  } else if (!isDate(eff)) throw new HttpError(400, 'Ngày áp dụng không hợp lệ');
  const items = Array.isArray(b.items) ? b.items : [];
  if (!items.length) throw new HttpError(400, 'Không có dòng nào để lưu');
  const st = db.prepare(
    `INSERT INTO cost_history (item_type, item_id, cost, effective_from, period, note) VALUES (?,?,?,?,?,?)
     ON CONFLICT(item_type, item_id, effective_from) DO UPDATE SET cost = excluded.cost, period = excluded.period,
       note = excluded.note, created_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`
  );
  let saved = 0;
  transaction(() => {
    for (const it of items) {
      const type = it.item_type === 'option' ? 'option' : 'product';
      const id = toInt(it.item_id);
      const table = type === 'option' ? 'modifier_options' : 'products';
      if (!db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id)) continue;
      st.run(type, id, toMoney(it.cost), eff, period, str(b.note, 100));
      saved++;
    }
  });
  res.json({ ok: true, saved, effective_from: eff, period });
});

router.get('/costs/history', (req, res) => {
  const type = req.query.item_type === 'option' ? 'option' : 'product';
  res.json(
    db
      .prepare('SELECT * FROM cost_history WHERE item_type = ? AND item_id = ? ORDER BY effective_from DESC')
      .all(type, toInt(req.query.item_id))
  );
});

router.delete('/costs/history/:id', (req, res) => {
  db.prepare('DELETE FROM cost_history WHERE id = ?').run(toInt(req.params.id));
  res.json({ ok: true });
});

// =============== Đơn hàng ===============
router.get('/orders', (req, res) => {
  const where = [];
  const params = [];
  const q = req.query;
  if (q.status && STATUS_LABELS[q.status]) {
    where.push('status = ?');
    params.push(q.status);
  } else if (q.status === 'active') {
    where.push("status NOT IN ('completed','cancelled')");
  }
  if (isDate(q.from)) {
    where.push('business_date >= ?');
    params.push(q.from);
  }
  if (isDate(q.to)) {
    where.push('business_date <= ?');
    params.push(q.to);
  }
  if (q.shift_id) {
    where.push('shift_id = ?');
    params.push(toInt(q.shift_id));
  }
  if (q.q) {
    where.push('(code LIKE ? OR customer_name LIKE ? OR phone LIKE ? OR table_no = ?)');
    const like = `%${String(q.q).trim()}%`;
    params.push(like, like, like, String(q.q).trim());
  }
  const limit = Math.min(200, Math.max(1, toInt(q.limit, 100)));
  const orders = db
    .prepare(`SELECT * FROM orders ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, id DESC LIMIT ?`)
    .all(...params, limit);
  hydrateOrders(orders);
  const counts = {};
  for (const r of db.prepare("SELECT status, COUNT(*) AS c FROM orders WHERE business_date = ? GROUP BY status").all(vnParts().date))
    counts[r.status] = r.c;
  const latest = db.prepare('SELECT MAX(id) AS id FROM orders').get().id || 0;
  const awaiting = db.prepare("SELECT COUNT(*) AS c FROM orders WHERE payment_status = 'reported' AND status NOT IN ('cancelled')").get().c;
  res.json({ orders, today_counts: counts, latest_id: latest, awaiting_payment_confirm: awaiting });
});

router.get('/orders/:id', (req, res) => {
  const o = getOrderById(toInt(req.params.id));
  if (!o) throw new HttpError(404, 'Không tìm thấy đơn');
  o.events = db.prepare('SELECT * FROM order_events WHERE order_id = ? ORDER BY id').all(o.id);
  res.json(o);
});

router.patch('/orders/:id', (req, res) => {
  const id = toInt(req.params.id);
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  if (!o) throw new HttpError(404, 'Không tìm thấy đơn');
  const b = req.body || {};
  const now = new Date().toISOString();
  let status = o.status;
  let payment = o.payment_status;
  const events = [];
  if (b.status !== undefined) {
    if (!STATUS_LABELS[b.status]) throw new HttpError(400, 'Trạng thái không hợp lệ');
    status = b.status;
    if (['confirmed', 'preparing', 'completed'].includes(status)) payment = 'paid';
    events.push(['status', `${STATUS_LABELS[o.status]} → ${STATUS_LABELS[status]}`]);
  }
  if (b.payment_status !== undefined) {
    if (!['unpaid', 'reported', 'paid'].includes(b.payment_status)) throw new HttpError(400, 'Trạng thái thanh toán không hợp lệ');
    payment = b.payment_status;
    if (payment === 'paid' && ['new', 'pending_payment'].includes(status)) status = 'confirmed';
    events.push(['payment', `Thanh toán: ${payment}`]);
  }
  db.prepare('UPDATE orders SET status = ?, payment_status = ?, paid_at = ?, updated_at = ? WHERE id = ?').run(
    status,
    payment,
    payment === 'paid' ? o.paid_at || now : null,
    now,
    id
  );
  for (const [t, d] of events) addOrderEvent(id, t, `${d} (bởi ${req.admin.username})`, now);
  const updated = getOrderById(id);
  emitOrderStatus(updated);
  res.json(updated);
});

// Tạo đơn tại quầy (nhân viên nhập hộ)
router.post('/orders', (req, res) => {
  const order = createOrder({ ...req.body, source: 'admin' });
  res.status(201).json(order);
});

// =============== Ca làm việc ===============
function shiftSummary(shiftId) {
  const r = db
    .prepare(
      `SELECT COUNT(*) AS orders,
        SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS completed,
        SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END) AS cancelled,
        SUM(CASE WHEN status IN ('confirmed','preparing','completed') THEN total ELSE 0 END) AS revenue
       FROM orders WHERE shift_id = ?`
    )
    .get(shiftId);
  return { orders: r.orders || 0, completed: r.completed || 0, cancelled: r.cancelled || 0, revenue: r.revenue || 0 };
}

router.get('/shifts', (req, res) => {
  const open = getOpenShift();
  const list = db.prepare('SELECT * FROM shifts ORDER BY id DESC LIMIT ?').all(Math.min(200, toInt(req.query.limit, 50)));
  for (const s of list) s.summary = shiftSummary(s.id);
  res.json({
    open: open ? { ...open, summary: shiftSummary(open.id) } : null,
    current: resolveShiftForNow(),
    templates: getSetting('shifts').templates,
    list,
  });
});

router.post('/shifts/open', (req, res) => {
  if (getOpenShift()) throw new HttpError(409, 'Đang có ca mở. Hãy đóng ca hiện tại trước.');
  const name = str(req.body?.name, 40);
  if (!name) throw new HttpError(400, 'Chọn tên ca');
  const now = new Date();
  const r = db
    .prepare('INSERT INTO shifts (name, business_date, opened_at, opened_by, opening_note) VALUES (?,?,?,?,?)')
    .run(name, vnParts(now).date, now.toISOString(), req.admin.username, str(req.body?.note, 200));
  res.status(201).json(db.prepare('SELECT * FROM shifts WHERE id = ?').get(Number(r.lastInsertRowid)));
});

router.post('/shifts/:id/close', (req, res) => {
  const id = toInt(req.params.id);
  const s = db.prepare('SELECT * FROM shifts WHERE id = ?').get(id);
  if (!s) throw new HttpError(404, 'Không tìm thấy ca');
  if (s.closed_at) throw new HttpError(409, 'Ca đã đóng');
  db.prepare('UPDATE shifts SET closed_at = ?, closed_by = ?, closing_note = ? WHERE id = ?').run(
    new Date().toISOString(),
    req.admin.username,
    str(req.body?.note, 200),
    id
  );
  res.json({ ...db.prepare('SELECT * FROM shifts WHERE id = ?').get(id), summary: shiftSummary(id) });
});

// =============== Báo cáo ===============
function reportParams(q) {
  const today = vnParts().date;
  let from = isDate(q.from) ? q.from : today;
  let to = isDate(q.to) ? q.to : from;
  if (/^\d{4}-\d{2}$/.test(q.month || '')) {
    from = `${q.month}-01`;
    const [y, m] = q.month.split('-').map(Number);
    to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  }
  if (from > to) [from, to] = [to, from];
  if (addDays(from, 731) < to) throw new HttpError(400, 'Khoảng thời gian tối đa 2 năm');
  const groupBy = ['day', 'month', 'shift'].includes(q.group_by) ? q.group_by : 'day';
  return { from, to, groupBy, shiftName: str(q.shift_name, 40), shiftId: q.shift_id ? toInt(q.shift_id) : null };
}

router.get('/reports', (req, res) => {
  const p = reportParams(req.query);
  const report = buildReport(p);
  report.shift_names = db.prepare("SELECT DISTINCT shift_name FROM orders WHERE shift_name <> '' ORDER BY shift_name").all().map((r) => r.shift_name);
  res.json(report);
});

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function toCsv(rows) {
  return `\uFEFF${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

router.get('/reports/export', (req, res) => {
  const p = reportParams(req.query);
  const r = buildReport(p);
  const type = req.query.type === 'items' ? 'items' : 'summary';
  const store = getSetting('store').name;
  const head = [
    [`Báo cáo ${type === 'items' ? 'chi tiết món' : 'doanh thu tổng hợp'} - ${store}`],
    [`Từ ngày ${p.from} đến ${p.to}${p.shiftName ? ` - ${p.shiftName}` : ''}`],
    [],
  ];
  let rows;
  if (type === 'items') {
    rows = [
      ...head,
      ['Món', 'Số lượng bán', 'Đơn giá bán TB (đ)', 'Giá vốn TB (đ)', 'Doanh thu (đ)', 'Tổng chi phí (đ)', 'Lợi nhuận (đ)', 'Tỷ lệ cost (%)'],
      ...r.items.map((i) => [i.name, i.qty, i.avg_price, i.avg_cost, i.revenue, i.cost, i.profit, i.cost_ratio]),
      ['TỔNG', r.items.reduce((s, i) => s + i.qty, 0), '', '', r.summary.revenue, r.summary.cost, r.summary.profit, r.summary.cost_ratio],
    ];
  } else {
    const s = r.summary;
    const label = { day: 'Ngày', month: 'Tháng', shift: 'Ngày · Ca' }[p.groupBy];
    rows = [
      ...head,
      ['Chỉ số', 'Giá trị'],
      ['Tổng số đơn', s.orders_total],
      ['Đơn hoàn thành', s.orders_completed],
      ['Đơn hủy', s.orders_cancelled],
      ['Đơn đang xử lý', s.orders_in_progress],
      ['Doanh thu (đ)', s.revenue],
      ['Chi phí vốn (đ)', s.cost],
      ['Lợi nhuận gộp (đ)', s.profit],
      ['Tỷ lệ cost (%)', s.cost_ratio],
      [],
      [label, 'Số đơn tính doanh thu', 'Doanh thu (đ)', 'Chi phí vốn (đ)', 'Lợi nhuận (đ)', 'Tỷ lệ cost (%)'],
      ...r.series.map((x) => [x.label, x.orders, x.revenue, x.cost, x.profit, x.cost_ratio]),
      [],
      ['Theo ca', 'Số đơn', 'Doanh thu (đ)', 'Chi phí vốn (đ)', 'Lợi nhuận (đ)', 'Tỷ lệ cost (%)'],
      ...r.by_shift.map((x) => [x.label, x.orders, x.revenue, x.cost, x.profit, x.cost_ratio]),
    ];
  }
  const filename = `bao-cao-${type === 'items' ? 'chi-tiet-mon' : 'tong-hop'}_${p.from}_${p.to}.csv`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(toCsv(rows));
});

module.exports = router;
