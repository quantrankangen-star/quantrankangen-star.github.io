'use strict';
// Cấu hình qua biến môi trường (xem README). Mọi đường dẫn có thể đổi để sau này chuyển sang cloud.
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

module.exports = {
  ROOT,
  PORT: Number(process.env.PORT) || 3000,
  HOST: process.env.HOST || '0.0.0.0',
  // File cơ sở dữ liệu SQLite
  DB_FILE: path.resolve(ROOT, process.env.DB_FILE || 'data/shop.db'),
  // Thư mục lưu ảnh upload (phục vụ tĩnh tại /uploads)
  UPLOAD_DIR: path.resolve(ROOT, process.env.UPLOAD_DIR || 'data/uploads'),
  // URL công khai cho ảnh (đổi thành CDN/cloud storage nếu cần)
  UPLOAD_URL_PREFIX: process.env.UPLOAD_URL_PREFIX || '/uploads',
  // Dung lượng ảnh tối đa (byte) – ảnh đã được nén ở trình duyệt trước khi gửi
  MAX_UPLOAD_BYTES: Number(process.env.MAX_UPLOAD_BYTES) || 5 * 1024 * 1024,
  // Khóa ký token đăng nhập. Nếu bỏ trống sẽ tự sinh và lưu trong DB.
  AUTH_SECRET: process.env.AUTH_SECRET || '',
  TOKEN_TTL_HOURS: Number(process.env.TOKEN_TTL_HOURS) || 24 * 7,
  TZ_OFFSET_MINUTES: 7 * 60, // Asia/Ho_Chi_Minh (UTC+7, không có giờ mùa hè)
};
