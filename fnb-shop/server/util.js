'use strict';
const crypto = require('node:crypto');
const { TZ_OFFSET_MINUTES } = require('./config');

const OFFSET_MS = TZ_OFFSET_MINUTES * 60 * 1000;

/** Trả về các thành phần ngày giờ theo múi giờ Asia/Ho_Chi_Minh. */
function vnParts(date = new Date()) {
  const d = new Date(date.getTime() + OFFSET_MS);
  const iso = d.toISOString();
  return {
    date: iso.slice(0, 10), // YYYY-MM-DD
    month: iso.slice(0, 7), // YYYY-MM
    time: iso.slice(11, 16), // HH:mm
    minutes: d.getUTCHours() * 60 + d.getUTCMinutes(),
  };
}

/** Chuyển 'YYYY-MM-DD' + 'HH:mm' giờ VN sang Date (UTC). */
function vnToDate(dateStr, timeStr = '00:00') {
  return new Date(new Date(`${dateStr}T${timeStr}:00Z`).getTime() - OFFSET_MS);
}

function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function hhmmToMinutes(s) {
  const [h, m] = String(s || '0:0').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function formatVND(n) {
  return `${Math.round(Number(n) || 0).toLocaleString('vi-VN').replace(/,/g, '.')}đ`;
}

/** Bỏ dấu tiếng Việt, chỉ giữ chữ/số/khoảng trắng (dùng cho nội dung chuyển khoản). */
function removeDiacritics(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function slugText(s) {
  return removeDiacritics(s).toLowerCase();
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function randomCode(len = 6) {
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

// ---------- Mật khẩu ----------
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  const [algo, salt, hash] = String(stored || '').split('$');
  if (algo !== 'scrypt' || !salt || !hash) return false;
  const test = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return expected.length === test.length && crypto.timingSafeEqual(expected, test);
}

// ---------- Token đăng nhập (HMAC) ----------
function signToken(payload, secret) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token, secret) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const toInt = (v, def = 0) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : def;
};
const toMoney = (v) => {
  const n = Math.round(Number(String(v ?? '').replace(/[^\d.-]/g, '')));
  return Number.isFinite(n) && n >= 0 ? n : 0;
};
/** "07:00 - 22:00" → { open: 420, close: 1320 } (phút trong ngày); close < open = mở qua đêm. Không đọc được → null */
function parseOpeningHours(text) {
  const m = String(text || '').match(/(\d{1,2})[:hg.](\d{2})?\s*[-–—~đến]+\s*(\d{1,2})[:hg.](\d{2})?/i);
  if (!m) return null;
  const open = Number(m[1]) * 60 + Number(m[2] || 0);
  let close = Number(m[3]) * 60 + Number(m[4] || 0);
  if (open > 24 * 60 || close > 24 * 60) return null;
  if (close === 0) close = 24 * 60;
  return { open, close };
}
/** Phút trong ngày (giờ VN) có nằm trong giờ mở cửa không */
function withinHours(hours, minutes) {
  if (!hours) return true;
  return hours.close > hours.open ? minutes >= hours.open && minutes <= hours.close : minutes >= hours.open || minutes <= hours.close;
}

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

module.exports = {
  vnParts,
  vnToDate,
  addDays,
  hhmmToMinutes,
  formatVND,
  removeDiacritics,
  slugText,
  randomCode,
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  HttpError,
  toInt,
  toMoney,
  isDate,
  parseOpeningHours,
  withinHours,
};
