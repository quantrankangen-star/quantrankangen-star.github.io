'use strict';
// Kiểm thử chuông báo đơn "Tiểu nhị" + phân quyền nhân viên
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnb-notify-'));
process.env.DB_FILE = path.join(tmp, 'test.db');
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');

const { createApp } = require('../server/index');
const { stringeeJwt, toIntl, buildMessage } = require('../server/notify');

let server;
let base;
let owner;
let staff;
let hook;
let hookUrl;
const hookCalls = [];

async function call(method, url, body, token) {
  const headers = {};
  if (body !== undefined && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(base + url, { method, headers, body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const login = async (u, p) => (await call('POST', '/api/admin/login', { username: u, password: p })).data.token;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function placeOrder() {
  const menu = (await call('GET', '/api/menu')).data;
  const flan = menu.products.find((p) => p.name === 'Bánh flan');
  const r = await call('POST', '/api/orders', { customer_name: 'Khách chuông', phone: '0911000111', fulfillment: 'dine_in', table_no: '9', items: [{ product_id: flan.id, qty: 2, option_ids: [] }] });
  assert.equal(r.status, 201);
  return r.data;
}

before(async () => {
  const app = createApp();
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}`;
  hook = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      hookCalls.push(JSON.parse(b));
      res.end('ok');
    });
  });
  await new Promise((r) => hook.listen(0, r));
  hookUrl = `http://127.0.0.1:${hook.address().port}/hook`;
  owner = await login('admin', 'admin123');
  staff = await login('tieunhi', 'tieunhi123');
});

after(() => {
  server?.close();
  hook?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('Tài khoản Tiểu nhị mẫu đăng nhập được, chỉ có quyền đơn hàng & ca', async () => {
  assert.ok(staff);
  const me = await call('GET', '/api/admin/me', undefined, staff);
  assert.equal(me.data.role, 'staff');
  assert.ok(me.data.vapid_public_key.length > 60);
  assert.equal((await call('GET', '/api/admin/orders', undefined, staff)).status, 200);
  assert.equal((await call('GET', '/api/admin/shifts', undefined, staff)).status, 200);
  for (const url of ['/api/admin/products', '/api/admin/reports', '/api/admin/settings', '/api/admin/settings/notify', '/api/admin/users', '/api/admin/costs'])
    assert.equal((await call('GET', url, undefined, staff)).status, 403, url);
  // Tiểu nhị tự cập nhật kênh nhận của mình
  const r = await call('PUT', '/api/admin/me/notify', { display_name: 'Tiểu nhị Lan', phone: '0988777666', notify_app: true, notify_call: true }, staff);
  assert.equal(r.data.display_name, 'Tiểu nhị Lan');
  assert.equal(r.data.notify_call, true);
});

test('Đơn mới → trang quản trị nhận sự kiện tức thì qua SSE (đổ chuông)', async () => {
  const ctrl = new AbortController();
  const res = await fetch(`${base}/api/admin/events?token=${encodeURIComponent(staff)}`, { signal: ctrl.signal });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/event-stream/);
  const reader = res.body.getReader();
  const got = (async () => {
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += Buffer.from(value).toString();
      const m = buf.match(/event: order\ndata: (.+)\n/);
      if (m) return JSON.parse(m[1]);
    }
  })();
  await wait(100);
  const order = await placeOrder();
  const ev = await Promise.race([got, wait(3000).then(() => null)]);
  ctrl.abort();
  assert.ok(ev, 'phải nhận được sự kiện');
  assert.equal(ev.code, order.code);
  assert.equal(ev.event, 'new_order');
  assert.match(ev.title, /Tiểu nhị/);
  assert.match(ev.short, /Bàn 9/);
  // SSE không cho token sai
  assert.equal((await fetch(`${base}/api/admin/events?token=sai`)).status, 401);
});

test('Webhook nhận nội dung "Tiểu nhị..." khi có đơn mới và khi khách báo đã CK', async () => {
  const r = await call('PUT', '/api/admin/settings/notify', { webhook: { enabled: true, url: hookUrl } }, owner);
  assert.equal(r.status, 200);
  hookCalls.length = 0;
  const order = await placeOrder();
  await wait(300);
  const c = hookCalls.find((x) => x.order?.code === order.code);
  assert.ok(c, 'webhook phải được gọi');
  assert.equal(c.event, 'new_order');
  assert.match(c.message, /Tiểu nhị/);
  assert.match(c.speech, /^Tiểu nhị\. Tiểu nhị\. Tiểu nhị\./);
  await call('POST', `/api/orders/${order.code}/paid`);
  await wait(300);
  assert.ok(hookCalls.some((x) => x.order?.code === order.code && x.event === 'payment_reported'));
  const logs = await call('GET', '/api/admin/notify/logs', undefined, owner);
  assert.ok(logs.data.some((l) => l.channel === 'webhook' && l.ok === 1 && l.order_code === order.code));
});

test('Tắt "báo khi đơn mới" thì không gửi', async () => {
  await call('PUT', '/api/admin/settings/notify', { on_new_order: false, webhook: { enabled: true, url: hookUrl } }, owner);
  hookCalls.length = 0;
  await placeOrder();
  await wait(300);
  assert.equal(hookCalls.length, 0);
  await call('PUT', '/api/admin/settings/notify', { on_new_order: true, webhook: { enabled: true, url: hookUrl } }, owner);
});

test('Khóa bí mật (Telegram, Zalo, Stringee) được ẩn khi đọc lại, để trống = giữ nguyên', async () => {
  await call('PUT', '/api/admin/settings/notify', { telegram: { enabled: true, bot_token: '123:ABC' }, call: { enabled: false, provider: 'stringee', stringee: { api_key_sid: 'SK1', api_key_secret: 'bimat' } } }, owner);
  let n = (await call('GET', '/api/admin/settings/notify', undefined, owner)).data;
  assert.equal(n.telegram.bot_token, '');
  assert.equal(n.secrets_set['telegram.bot_token'], true);
  assert.equal(n.call.stringee.api_key_sid, 'SK1');
  assert.equal(n.call.stringee.api_key_secret, '');
  await call('PUT', '/api/admin/settings/notify', { telegram: { enabled: true, bot_token: '' } }, owner);
  n = (await call('GET', '/api/admin/settings/notify', undefined, owner)).data;
  assert.equal(n.secrets_set['telegram.bot_token'], true, 'để trống không xóa token');
  assert.equal(n.secrets_set['call.stringee.api_key_secret'], true);
});

test('Gửi thử kênh lỗi trả thông báo rõ ràng và ghi nhật ký', async () => {
  const r = await call('POST', '/api/admin/notify/test', { channel: 'zalo' }, staff);
  assert.equal(r.status, 400);
  assert.match(r.data.error, /Zalo/);
  const ok = await call('POST', '/api/admin/notify/test', { channel: 'app' }, staff);
  assert.equal(ok.status, 200);
  const logs = (await call('GET', '/api/admin/notify/logs', undefined, owner)).data;
  assert.ok(logs.some((l) => l.event === 'test' && l.channel === 'zalo' && l.ok === 0));
});

test('Đăng ký thông báo đẩy (Web Push) cho thiết bị', async () => {
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } };
  assert.equal((await call('POST', '/api/admin/push/subscribe', { subscription: sub }, staff)).status, 200);
  const me = (await call('GET', '/api/admin/me', undefined, staff)).data;
  assert.equal(me.push_devices, 1);
  assert.equal((await call('POST', '/api/admin/push/subscribe', { subscription: { endpoint: 'http://x' } }, staff)).status, 400);
  await call('POST', '/api/admin/push/unsubscribe', { endpoint: sub.endpoint }, staff);
  assert.equal((await call('GET', '/api/admin/me', undefined, staff)).data.push_devices, 0);
});

test('Quản lý nhân viên: thêm Tiểu nhị, khóa tài khoản, luôn giữ ít nhất 1 Chủ quán', async () => {
  const r = await call('POST', '/api/admin/users', { username: 'tieunhi2', password: '123456', display_name: 'Tiểu nhị 2', role: 'staff', phone: '0901234567', notify_call: true }, owner);
  assert.equal(r.status, 201);
  assert.equal(r.data.role, 'staff');
  const t2 = await login('tieunhi2', '123456');
  assert.ok(t2);
  await call('PUT', `/api/admin/users/${r.data.id}`, { active: false }, owner);
  assert.equal((await call('GET', '/api/admin/me', undefined, t2)).status, 401, 'khóa tài khoản → đăng xuất');
  assert.equal((await call('POST', '/api/admin/login', { username: 'tieunhi2', password: '123456' })).status, 401);
  const users = (await call('GET', '/api/admin/users', undefined, owner)).data;
  const admin = users.find((u) => u.username === 'admin');
  assert.equal((await call('PUT', `/api/admin/users/${admin.id}`, { role: 'staff' }, owner)).status, 400);
  assert.equal((await call('DELETE', `/api/admin/users/${admin.id}`, undefined, owner)).status, 400);
  assert.equal((await call('POST', '/api/admin/users', { username: 'x', password: '123456' }, owner)).status, 400);
  assert.equal((await call('GET', '/api/admin/users', undefined, staff)).status, 403);
});

test('Nội dung gọi điện & chuẩn hóa số; JWT Stringee đúng cấu trúc', () => {
  assert.equal(toIntl('0912 345 678'), '84912345678');
  assert.equal(toIntl('+84912345678'), '84912345678');
  const jwt = stringeeJwt('SKabc', 'secret');
  const [h, p] = jwt.split('.').slice(0, 2).map((x) => JSON.parse(Buffer.from(x, 'base64url').toString()));
  assert.equal(h.cty, 'stringee-api;v=1');
  assert.equal(p.iss, 'SKabc');
  assert.equal(p.rest_api, true);
  const msg = buildMessage({ code: 'DHABC123', table_no: '3', fulfillment: 'dine_in', customer_name: 'A', phone: '09', note: '', total: 45000, items: [{ qty: 1, name: 'Phở', options: [], note: '' }] }, 'new_order');
  assert.match(msg.speech, /^Tiểu nhị\. Tiểu nhị\. Tiểu nhị\./);
  assert.match(msg.text, /Bàn 3/);
});

test('Upload file ghi âm chuông (chỉ nhận file âm thanh)', async () => {
  const fd = new FormData();
  fd.append('audio', new Blob([Buffer.from('ID3fakeaudio')], { type: 'audio/mpeg' }), 'tieunhi.mp3');
  const r = await call('POST', '/api/admin/uploads/audio', fd, owner);
  assert.equal(r.status, 201);
  assert.match(r.data.url, /^\/uploads\/audio\/.+\.mp3$/);
  const bad = new FormData();
  bad.append('audio', new Blob(['x'], { type: 'text/plain' }), 'a.txt');
  assert.equal((await call('POST', '/api/admin/uploads/audio', bad, owner)).status, 400);
  await call('PUT', '/api/admin/settings/notify', { ring_audio: r.data.url }, owner);
  const me = (await call('GET', '/api/admin/me', undefined, staff)).data;
  assert.equal(me.ring.audio, r.data.url);
});
