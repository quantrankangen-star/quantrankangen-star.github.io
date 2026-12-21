'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');
const { hashPassword } = require('./util');

fs.mkdirSync(path.dirname(config.DB_FILE), { recursive: true });
fs.mkdirSync(config.UPLOAD_DIR, { recursive: true });

const db = new DatabaseSync(config.DB_FILE);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  token_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL DEFAULT 0,
  image TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  available INTEGER NOT NULL DEFAULT 1,  -- còn hàng / hết hàng
  active INTEGER NOT NULL DEFAULT 1,     -- hiển thị trên menu
  deleted INTEGER NOT NULL DEFAULT 0     -- xóa mềm để giữ lịch sử báo cáo
);

CREATE TABLE IF NOT EXISTS modifier_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'single' CHECK (type IN ('single','multiple')),
  required INTEGER NOT NULL DEFAULT 0,
  max_select INTEGER NOT NULL DEFAULT 0, -- 0 = không giới hạn (chỉ áp dụng cho multiple)
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS modifier_options (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL REFERENCES modifier_groups(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  available INTEGER NOT NULL DEFAULT 1,
  is_default INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS product_modifier_groups (
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL REFERENCES modifier_groups(id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, group_id)
);

CREATE TABLE IF NOT EXISTS category_modifier_groups (
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL REFERENCES modifier_groups(id) ON DELETE CASCADE,
  PRIMARY KEY (category_id, group_id)
);

-- Lịch sử giá vốn: giá vốn áp dụng cho 1 ngày = bản ghi có effective_from lớn nhất <= ngày đó.
-- Cập nhật "theo tháng" = effective_from là ngày 01 của tháng.
CREATE TABLE IF NOT EXISTS cost_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_type TEXT NOT NULL CHECK (item_type IN ('product','option')),
  item_id INTEGER NOT NULL,
  cost INTEGER NOT NULL,
  effective_from TEXT NOT NULL, -- YYYY-MM-DD (giờ VN)
  period TEXT NOT NULL DEFAULT 'day' CHECK (period IN ('day','month')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (item_type, item_id, effective_from)
);
CREATE INDEX IF NOT EXISTS idx_cost_lookup ON cost_history (item_type, item_id, effective_from);

CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  business_date TEXT NOT NULL,
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  opened_by TEXT NOT NULL DEFAULT '',
  closed_by TEXT NOT NULL DEFAULT '',
  opening_note TEXT NOT NULL DEFAULT '',
  closing_note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL DEFAULT 'link',      -- link | qr | admin
  table_no TEXT NOT NULL DEFAULT '',
  customer_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  fulfillment TEXT NOT NULL CHECK (fulfillment IN ('dine_in','takeaway','delivery')),
  address TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  subtotal INTEGER NOT NULL,
  total INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'new'
    CHECK (status IN ('new','pending_payment','confirmed','preparing','completed','cancelled')),
  payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','reported','paid')),
  payment_reported_at TEXT,
  paid_at TEXT,
  shift_id INTEGER REFERENCES shifts(id) ON DELETE SET NULL,
  shift_name TEXT NOT NULL DEFAULT '',
  business_date TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_date ON orders (business_date);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders (created_at);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER,
  name TEXT NOT NULL,
  unit_price INTEGER NOT NULL,     -- giá món gốc
  options_price INTEGER NOT NULL,  -- tổng giá phụ kiện / 1 phần
  qty INTEGER NOT NULL,
  line_total INTEGER NOT NULL,     -- (unit_price + options_price) * qty
  note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS order_item_options (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_item_id INTEGER NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  option_id INTEGER,
  group_name TEXT NOT NULL,
  option_name TEXT NOT NULL,
  price INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS order_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
`);

// ---------------- Nâng cấp CSDL (thêm cột cho DB cũ) ----------------
function addColumn(table, def) {
  const name = def.split(' ')[0];
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${def}`);
}
// Phân quyền & kênh nhận chuông cho từng tài khoản
addColumn('admins', "role TEXT NOT NULL DEFAULT 'owner'"); // owner = chủ quán, staff = tiểu nhị
addColumn('admins', "display_name TEXT NOT NULL DEFAULT ''");
addColumn('admins', "phone TEXT NOT NULL DEFAULT ''");
addColumn('admins', "zalo_user_id TEXT NOT NULL DEFAULT ''");
addColumn('admins', "telegram_chat_id TEXT NOT NULL DEFAULT ''");
addColumn('admins', 'notify_app INTEGER NOT NULL DEFAULT 1');
addColumn('admins', 'notify_zalo INTEGER NOT NULL DEFAULT 0');
addColumn('admins', 'notify_telegram INTEGER NOT NULL DEFAULT 0');
addColumn('admins', 'notify_call INTEGER NOT NULL DEFAULT 0');
addColumn('admins', 'active INTEGER NOT NULL DEFAULT 1');
// Thông tin hẹn giờ & giao hàng của đơn
addColumn('orders', 'scheduled_at TEXT'); // NULL = sớm nhất có thể
addColumn('orders', "ward TEXT NOT NULL DEFAULT ''"); // phường / xã
addColumn('orders', "address_note TEXT NOT NULL DEFAULT ''"); // tòa nhà, tầng, cổng, chỉ đường cho shipper
addColumn('orders', "geo TEXT NOT NULL DEFAULT ''"); // "vĩ độ,kinh độ" khi khách bấm "Dùng vị trí hiện tại"
addColumn('orders', "recipient_name TEXT NOT NULL DEFAULT ''"); // người nhận (nếu khác người đặt)
addColumn('orders', "recipient_phone TEXT NOT NULL DEFAULT ''");

db.exec(`
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  keys TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS notification_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_code TEXT NOT NULL DEFAULT '',
  event TEXT NOT NULL,
  channel TEXT NOT NULL,
  recipient TEXT NOT NULL DEFAULT '',
  ok INTEGER NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
`);

// ---------------- Cài đặt mặc định ----------------
const DEFAULT_SETTINGS = {
  store: {
    name: 'Cửa Hàng Demo',
    logo: '',
    phone: '0900 000 000',
    address: '123 Đường Mẫu, Quận 1, TP. Hồ Chí Minh',
    opening_hours: '07:00 - 22:00',
    notice: 'Chào mừng quý khách! Đặt món nhanh – thanh toán chuyển khoản VietQR.',
    accepting_orders: true,
    fulfillment: { dine_in: true, takeaway: true, delivery: true },
    public_base_url: '', // để trống = dùng địa chỉ đang truy cập
    // Hẹn giờ lấy món / giao hàng
    allow_schedule: true, // cho khách chọn giờ (ngoài "Sớm nhất có thể")
    takeaway_lead_minutes: 15, // thời gian chuẩn bị món mang về
    delivery_lead_minutes: 40, // thời gian chuẩn bị + giao hàng
    schedule_days: 2, // cho hẹn trước tối đa: 1 = hôm nay, 2 = đến ngày mai…
    delivery_note: 'Phí ship (nếu có) quán sẽ báo lại khi xác nhận đơn.',
  },
  payment: {
    bank_bin: '970436',
    bank_name: 'Vietcombank',
    account_no: '0123456789',
    account_name: 'NGUYEN VAN A',
    transfer_template: 'Thanh toan {code}',
    static_qr_image: '',
    show_static_qr: false,
  },
  // Chuông báo đơn mới "Tiểu nhị... tiểu nhị... tiểu nhị"
  notify: {
    ring_text: 'Tiểu nhị... tiểu nhị... tiểu nhị... Có đơn hàng mới!',
    ring_audio: '', // file ghi âm tự tải lên (mp3/m4a/wav), để trống = đọc giọng nói tự động
    ring_repeat_seconds: 6,
    on_new_order: true,
    on_payment_reported: true,
    telegram: { enabled: false, bot_token: '' },
    zalo: { enabled: false, app_id: '', secret_key: '', access_token: '', refresh_token: '', expires_at: 0 },
    call: {
      enabled: false,
      provider: 'stringee', // stringee | twilio
      delay_minutes: 0, // gọi nếu sau N phút đơn vẫn chưa được xử lý (0 = gọi ngay)
      stringee: { api_key_sid: '', api_key_secret: '', from_number: '' },
      twilio: { account_sid: '', auth_token: '', from_number: '' },
    },
    webhook: { enabled: false, url: '' },
  },
  shifts: {
    templates: [
      { name: 'Ca sáng', start: '06:00', end: '11:00' },
      { name: 'Ca chiều', start: '11:00', end: '17:00' },
      { name: 'Ca tối', start: '17:00', end: '23:59' },
    ],
  },
};

const getSettingStmt = db.prepare('SELECT value FROM settings WHERE key = ?');
const setSettingStmt = db.prepare(
  'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
);

function getSetting(key) {
  const row = getSettingStmt.get(key);
  const def = DEFAULT_SETTINGS[key];
  if (!row) return def === undefined ? null : structuredClone(def);
  const val = JSON.parse(row.value);
  if (isPlainObject(def)) return deepMerge(structuredClone(def), val);
  return val;
}

function isPlainObject(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}
/** Gộp sâu: giữ giá trị mặc định cho các khóa mới thêm ở phiên bản sau. */
function deepMerge(target, src) {
  if (!isPlainObject(src)) return target;
  for (const [k, v] of Object.entries(src)) {
    target[k] = isPlainObject(v) && isPlainObject(target[k]) ? deepMerge(target[k], v) : v;
  }
  return target;
}

function setSetting(key, value) {
  setSettingStmt.run(key, JSON.stringify(value));
}

function transaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function getAuthSecret() {
  if (config.AUTH_SECRET) return config.AUTH_SECRET;
  let secret = getSetting('auth_secret');
  if (!secret) {
    secret = crypto.randomBytes(32).toString('hex');
    setSetting('auth_secret', secret);
  }
  return secret;
}

function ensureDefaultAdmin() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM admins').get().c;
  if (count === 0) {
    db.prepare('INSERT INTO admins (username, password_hash) VALUES (?, ?)').run(
      process.env.ADMIN_USERNAME || 'admin',
      hashPassword(process.env.ADMIN_PASSWORD || 'admin123')
    );
  }
}

// ---------------- Giá vốn theo thời điểm ----------------
const costAtStmt = db.prepare(
  `SELECT cost FROM cost_history WHERE item_type = ? AND item_id = ? AND effective_from <= ?
   ORDER BY effective_from DESC LIMIT 1`
);

/** Giá vốn áp dụng cho 1 món/phụ kiện tại ngày (YYYY-MM-DD). Không có lịch sử => 0. */
function costAt(itemType, itemId, date) {
  if (itemId == null) return 0;
  const row = costAtStmt.get(itemType, itemId, date);
  return row ? row.cost : 0;
}

/** Bộ nhớ đệm tra cứu giá vốn trong 1 lần tính báo cáo. */
function makeCostResolver() {
  const cache = new Map();
  return (type, id, date) => {
    const k = `${type}:${id}:${date}`;
    if (!cache.has(k)) cache.set(k, costAt(type, id, date));
    return cache.get(k);
  };
}

module.exports = {
  db,
  DEFAULT_SETTINGS,
  getSetting,
  setSetting,
  deepMerge,
  transaction,
  getAuthSecret,
  ensureDefaultAdmin,
  costAt,
  makeCostResolver,
};
