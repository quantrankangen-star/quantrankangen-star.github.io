'use strict';
const path = require('node:path');
const express = require('express');
const multer = require('multer');
const config = require('./config');
const { db, ensureDefaultAdmin } = require('./db');

function createApp() {
  ensureDefaultAdmin();
  // Tự nạp dữ liệu mẫu ở lần chạy đầu tiên (DB trống). Tắt bằng SEED_ON_EMPTY=0
  if (process.env.SEED_ON_EMPTY !== '0' && db.prepare('SELECT COUNT(*) AS c FROM categories').get().c === 0) {
    require('./seed').seed();
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  app.use(express.json({ limit: '200kb' }));
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  app.use('/api', require('./routes/public'));
  app.use('/api/admin', require('./routes/admin'));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Không tìm thấy API' }));

  app.use(config.UPLOAD_URL_PREFIX, express.static(config.UPLOAD_DIR, { maxAge: '30d', immutable: true, fallthrough: false }));
  app.get('/sw.js', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(config.ROOT, 'public', 'sw.js'));
  });
  app.use(express.static(path.join(config.ROOT, 'public'), { maxAge: '1h', extensions: ['html'] }));
  app.get('/admin', (req, res) => res.sendFile(path.join(config.ROOT, 'public', 'admin.html')));

  // Xử lý lỗi chung – trả JSON tiếng Việt
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    let status = err.status || err.statusCode || 500;
    let message = err.message;
    if (err instanceof multer.MulterError) {
      status = 400;
      message = err.code === 'LIMIT_FILE_SIZE' ? 'File quá lớn' : 'Lỗi tải file';
    } else if (err.type === 'entity.parse.failed') {
      status = 400;
      message = 'Dữ liệu gửi lên không hợp lệ';
    }
    if (status >= 500) {
      console.error(err);
      message = 'Lỗi máy chủ, vui lòng thử lại';
    }
    if (req.path.startsWith('/api') || req.accepts(['json', 'html']) === 'json') return res.status(status).json({ error: message });
    res.status(status).send(message);
  });
  return app;
}

if (require.main === module) {
  const app = createApp();
  app.listen(config.PORT, config.HOST, () => {
    console.log(`\n🍜  F&B Shop đang chạy:`);
    console.log(`   • Menu khách:   http://localhost:${config.PORT}/`);
    console.log(`   • Quản trị:     http://localhost:${config.PORT}/admin`);
    if (config.HOST === '0.0.0.0' || config.HOST === '::') {
      const lan = Object.values(require('os').networkInterfaces())
        .flat()
        .filter((i) => i && i.family === 'IPv4' && !i.internal)
        .map((i) => i.address);
      for (const ip of lan) console.log(`   • Cùng mạng Wi-Fi: http://${ip}:${config.PORT}/`);
    }
    console.log(`   • CSDL:         ${config.DB_FILE}`);
    console.log(`   • Ảnh upload:   ${config.UPLOAD_DIR}\n`);
  });
}

module.exports = { createApp };
