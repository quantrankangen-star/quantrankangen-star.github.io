'use strict';
/**
 * Sinh chuỗi dữ liệu QR theo chuẩn VietQR (EMVCo Merchant-Presented QR, NAPAS 247).
 * Mã sinh ra được tất cả ứng dụng ngân hàng tại Việt Nam đọc được, tự điền
 * số tài khoản, số tiền và nội dung chuyển khoản.
 */
const { removeDiacritics } = require('./util');

function tlv(id, value) {
  const v = String(value);
  return `${id}${String(v.length).padStart(2, '0')}${v}`;
}

/** CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF) – theo yêu cầu EMVCo. */
function crc16(str) {
  let crc = 0xffff;
  const bytes = Buffer.from(str, 'utf8');
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1;
      crc &= 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** Nội dung CK: không dấu, chỉ chữ/số/khoảng trắng, tối đa 25 ký tự (an toàn cho mọi ngân hàng). */
function sanitizeTransferContent(s, max = 25) {
  return removeDiacritics(s)
    .replace(/[^A-Za-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

function buildTransferContent(template, order) {
  const tpl = template && template.includes('{code}') ? template : 'DH {code}';
  return sanitizeTransferContent(
    tpl
      .replace(/\{code\}/g, order.code)
      .replace(/\{table\}/g, order.table_no || '')
      .replace(/\{phone\}/g, order.phone || '')
  );
}

/**
 * @param {object} p
 * @param {string} p.bin       Mã BIN ngân hàng (6 số), vd 970436
 * @param {string} p.accountNo Số tài khoản
 * @param {number} [p.amount]  Số tiền (VNĐ, số nguyên)
 * @param {string} [p.content] Nội dung chuyển khoản
 */
function buildVietQRPayload({ bin, accountNo, amount, content }) {
  if (!/^\d{6}$/.test(String(bin || ''))) throw new Error('Mã BIN ngân hàng không hợp lệ');
  const acc = String(accountNo || '').replace(/\s/g, '');
  if (!/^[0-9A-Za-z]{1,19}$/.test(acc)) throw new Error('Số tài khoản không hợp lệ');

  const beneficiary = tlv('00', bin) + tlv('01', acc);
  const merchantInfo = tlv('00', 'A000000727') + tlv('01', beneficiary) + tlv('02', 'QRIBFTTA');
  const amt = Math.round(Number(amount) || 0);

  let payload =
    tlv('00', '01') +
    tlv('01', amt > 0 ? '12' : '11') + // 12 = QR động (có số tiền), 11 = QR tĩnh
    tlv('38', merchantInfo) +
    tlv('53', '704') + // VND
    (amt > 0 ? tlv('54', String(amt)) : '') +
    tlv('58', 'VN');
  const c = sanitizeTransferContent(content || '');
  if (c) payload += tlv('62', tlv('08', c));
  payload += '6304';
  return payload + crc16(payload);
}

/** Giải mã TLV (phục vụ kiểm thử). */
function parseTLV(str) {
  const out = {};
  let i = 0;
  while (i < str.length) {
    const id = str.slice(i, i + 2);
    const len = Number(str.slice(i + 2, i + 4));
    out[id] = str.slice(i + 4, i + 4 + len);
    i += 4 + len;
  }
  return out;
}

module.exports = { buildVietQRPayload, buildTransferContent, sanitizeTransferContent, crc16, parseTLV };
