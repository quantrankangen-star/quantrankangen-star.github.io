'use strict';
// Kiểm thử tự động: chạy `npm test`. Dùng CSDL & thư mục upload tạm, không ảnh hưởng dữ liệu thật.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnb-test-'));
process.env.DB_FILE = path.join(tmp, 'test.db');
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');

const { createApp } = require('../server/index');
const { buildVietQRPayload, crc16, parseTLV, buildTransferContent } = require('../server/vietqr');
const { db } = require('../server/db');
const { vnParts, addDays } = require('../server/util');

let server;
let base;
let token;

async function call(method, url, body, auth = true) {
  const headers = {};
  if (body !== undefined && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
  if (auth && token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(base + url, { method, headers, body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data, headers: res.headers };
}

before(async () => {
  const app = createApp(); // tự seed dữ liệu mẫu vì DB trống
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await call('POST', '/api/admin/login', { username: 'admin', password: 'admin123' }, false);
  assert.equal(r.status, 200);
  token = r.data.token;
});

after(() => {
  server?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('CRC16-CCITT đúng chuẩn (vector "123456789" = 29B1)', () => {
  assert.equal(crc16('123456789'), '29B1');
});

test('Payload VietQR chứa đúng BIN, STK, số tiền, nội dung và CRC hợp lệ', () => {
  const p = buildVietQRPayload({ bin: '970436', accountNo: '0123456789', amount: 125000, content: 'DH ABC123' });
  const top = parseTLV(p);
  assert.equal(top['00'], '01');
  assert.equal(top['01'], '12');
  assert.equal(top['53'], '704');
  assert.equal(top['54'], '125000');
  assert.equal(top['58'], 'VN');
  const m = parseTLV(top['38']);
  assert.equal(m['00'], 'A000000727');
  assert.equal(m['02'], 'QRIBFTTA');
  const ben = parseTLV(m['01']);
  assert.equal(ben['00'], '970436');
  assert.equal(ben['01'], '0123456789');
  assert.equal(parseTLV(top['62'])['08'], 'DH ABC123');
  assert.equal(top['63'], crc16(p.slice(0, -4)));
});

test('Nội dung CK bỏ dấu, chứa mã đơn', () => {
  assert.equal(buildTransferContent('Thanh toán {code}', { code: 'DHX7K2Q9' }), 'Thanh toan DHX7K2Q9');
});

test('Menu công khai có danh mục, món, nhóm tùy chọn', async () => {
  const r = await call('GET', '/api/menu', undefined, false);
  assert.equal(r.status, 200);
  assert.ok(r.data.categories.length >= 3);
  assert.ok(r.data.products.length >= 10);
  assert.equal(r.data.store.name, 'Cửa Hàng Demo');
  const p = r.data.products.find((x) => x.name === 'Trà sữa trân châu');
  const names = p.group_ids.map((g) => r.data.groups[g].name);
  assert.ok(names.includes('Size') && names.includes('Topping'));
});

async function menu() {
  return (await call('GET', '/api/menu', undefined, false)).data;
}

test('Đặt hàng: server tự tính giá (bỏ qua giá client), sinh mã đơn & QR đúng số tiền', async () => {
  const m = await menu();
  const p = m.products.find((x) => x.name === 'Trà sữa trân châu');
  const size = Object.values(m.groups).find((g) => g.name === 'Size');
  const topping = Object.values(m.groups).find((g) => g.name === 'Topping');
  const L = size.options.find((o) => o.name === 'Size L');
  const t1 = topping.options[0];
  const t2 = topping.options[2];
  const r = await call('POST', '/api/orders', {
    customer_name: 'Khách Test', phone: '0912345678', fulfillment: 'dine_in', table_no: '5', source: 'qr',
    total: 1, subtotal: 1, // cố tình gửi tổng sai – server phải bỏ qua
    items: [{ product_id: p.id, qty: 2, option_ids: [L.id, t1.id, t2.id], note: 'ít ngọt', price: 1 }],
  }, false);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const expected = (p.price + L.price + t1.price + t2.price) * 2;
  assert.equal(r.data.total, expected);
  assert.match(r.data.code, /^DH[A-Z0-9]{6}$/);
  assert.equal(r.data.items[0].options.length, 3);

  const pay = await call('GET', `/api/orders/${r.data.code}/payment`, undefined, false);
  assert.equal(pay.status, 200);
  const top = parseTLV(pay.data.qr_payload);
  assert.equal(top['54'], String(expected));
  assert.ok(parseTLV(top['62'])['08'].includes(r.data.code));
  assert.match(pay.data.qr_image, /^data:image\/png;base64,/);

  // Khách báo đã chuyển khoản
  const paid = await call('POST', `/api/orders/${r.data.code}/paid`, undefined, false);
  assert.equal(paid.data.payment_status, 'reported');
  assert.equal(paid.data.status, 'pending_payment');
});

test('Từ chối: thiếu nhóm bắt buộc, chọn 2 trong nhóm 1 lựa chọn, tùy chọn không thuộc món, món hết hàng', async () => {
  const m = await menu();
  const tea = m.products.find((x) => x.name === 'Trà sữa trân châu');
  const size = Object.values(m.groups).find((g) => g.name === 'Size');
  const spicy = Object.values(m.groups).find((g) => g.name === 'Mức độ cay');
  const base = { customer_name: 'A', phone: '0912345678', fulfillment: 'takeaway' };
  let r = await call('POST', '/api/orders', { ...base, items: [{ product_id: tea.id, qty: 1, option_ids: [] }] }, false);
  assert.equal(r.status, 400);
  assert.match(r.data.error, /Size/);
  r = await call('POST', '/api/orders', { ...base, items: [{ product_id: tea.id, qty: 1, option_ids: size.options.map((o) => o.id) }] }, false);
  assert.equal(r.status, 400);
  r = await call('POST', '/api/orders', { ...base, items: [{ product_id: tea.id, qty: 1, option_ids: [size.options[0].id, spicy.options[0].id] }] }, false);
  assert.equal(r.status, 400);
  const soldout = m.products.find((x) => !x.available);
  r = await call('POST', '/api/orders', { ...base, items: [{ product_id: soldout.id, qty: 1, option_ids: [] }] }, false);
  assert.equal(r.status, 409);
  r = await call('POST', '/api/orders', { ...base, fulfillment: 'delivery', items: [{ product_id: tea.id, qty: 1, option_ids: [size.options[0].id] }] }, false);
  assert.equal(r.status, 400); // thiếu địa chỉ
});

test('Admin cần đăng nhập', async () => {
  const r = await call('GET', '/api/admin/orders', undefined, false);
  assert.equal(r.status, 401);
});

test('Quản lý nhóm phụ kiện: thêm nhóm, thêm/sửa/xóa lựa chọn, gán món, hiển thị trên menu', async () => {
  const m = await menu();
  const pho = m.products.find((x) => x.name === 'Phở bò tái');
  let r = await call('POST', '/api/admin/modifier-groups', {
    name: 'Nước dùng', type: 'single', required: true, product_ids: [pho.id],
    options: [{ name: 'Nhiều nước', price: 0 }, { name: 'Thêm nước béo', price: 5000, cost: 2000 }],
  });
  assert.equal(r.status, 201);
  const gid = r.data.id;
  assert.equal(r.data.options.length, 2);
  r = await call('POST', `/api/admin/modifier-groups/${gid}/options`, { name: 'Ít nước', price: 0 });
  const optId = r.data.id;
  r = await call('PUT', `/api/admin/modifier-options/${optId}`, { name: 'Ít nước dùng', price: 1000, available: false });
  assert.equal(r.data.price, 1000);
  assert.equal(r.data.available, 0);
  let mm = await menu();
  const g = mm.groups[gid];
  assert.ok(mm.products.find((x) => x.id === pho.id).group_ids.includes(gid));
  assert.equal(g.options.find((o) => o.id === optId).available, false);
  r = await call('DELETE', `/api/admin/modifier-options/${optId}`);
  assert.equal(r.status, 200);
  r = await call('PUT', `/api/admin/modifier-groups/${gid}`, { active: false });
  mm = await menu();
  assert.equal(mm.groups[gid], undefined); // nhóm tắt => ẩn khỏi menu
  await call('DELETE', `/api/admin/modifier-groups/${gid}`);
});

test('Upload ảnh món: lưu file, gắn vào món, thay ảnh xóa file cũ', async () => {
  // PNG 1x1
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const up = async () => {
    const fd = new FormData();
    fd.append('image', new Blob([png], { type: 'image/png' }), 'a.png');
    return call('POST', '/api/admin/uploads', fd);
  };
  const u1 = await up();
  assert.equal(u1.status, 201);
  assert.match(u1.data.url, /^\/uploads\/\d{4}-\d{2}\/.+\.png$/);
  const img = await fetch(base + u1.data.url);
  assert.equal(img.status, 200);
  const p = await call('POST', '/api/admin/products', { name: 'Món ảnh', price: 10000, image: u1.data.url, cost: 4000 });
  assert.equal(p.status, 201);
  const u2 = await up();
  await call('PUT', `/api/admin/products/${p.data.id}`, { image: u2.data.url });
  await new Promise((r) => setTimeout(r, 100));
  const file1 = path.join(process.env.UPLOAD_DIR, u1.data.url.replace('/uploads/', ''));
  assert.equal(fs.existsSync(file1), false, 'ảnh cũ phải bị xóa');
  // file không phải ảnh bị từ chối
  const fd = new FormData();
  fd.append('image', new Blob(['hello'], { type: 'text/plain' }), 'a.txt');
  assert.equal((await call('POST', '/api/admin/uploads', fd)).status, 400);
  await call('DELETE', `/api/admin/products/${p.data.id}`);
});

test('Giá vốn theo lịch sử: đổi giá vốn hôm nay KHÔNG làm sai báo cáo ngày trước', async () => {
  const today = vnParts().date;
  const yesterday = addDays(today, -1);
  const prod = await call('POST', '/api/admin/products', { name: 'Món test cost', price: 50000, cost: 20000 });
  const id = prod.data.id;
  // Ghi giá vốn theo tháng (đầu tháng trước) rồi tạo 1 đơn "hôm qua"
  const firstPrev = `${addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7)}-01`;
  await call('POST', '/api/admin/costs', { period: 'month', effective_from: firstPrev.slice(0, 7), items: [{ item_type: 'product', item_id: id, cost: 20000 }] });
  db.prepare("DELETE FROM cost_history WHERE item_type='product' AND item_id=? AND effective_from=?").run(id, today);
  const { createOrder } = require('../server/services');
  const at = new Date(Date.now() - 24 * 3600 * 1000);
  createOrder({ customer_name: 'X', phone: '0912345678', fulfillment: 'takeaway', items: [{ product_id: id, qty: 3, option_ids: [] }] },
    { at, shift: { shift_id: null, shift_name: 'Ca test' }, status: 'completed', payment_status: 'paid' });
  const before = await call('GET', `/api/admin/reports?from=${yesterday}&to=${yesterday}&shift_name=Ca test`);
  assert.equal(before.data.summary.revenue, 150000);
  assert.equal(before.data.summary.cost, 60000);
  // Cập nhật giá vốn theo ngày từ hôm nay
  const r = await call('POST', '/api/admin/costs', { period: 'day', effective_from: today, items: [{ item_type: 'product', item_id: id, cost: 30000 }] });
  assert.equal(r.data.saved, 1);
  const afterRep = await call('GET', `/api/admin/reports?from=${yesterday}&to=${yesterday}&shift_name=Ca test`);
  assert.equal(afterRep.data.summary.cost, 60000, 'báo cáo hôm qua giữ giá vốn cũ');
  assert.equal(afterRep.data.summary.profit, 90000);
  assert.equal(afterRep.data.summary.cost_ratio, 40);
  const costs = await call('GET', `/api/admin/costs?date=${today}`);
  assert.equal(costs.data.rows.find((x) => x.item_type === 'product' && x.item_id === id).cost, 30000);
  const hist = await call('GET', `/api/admin/costs/history?item_type=product&item_id=${id}`);
  assert.ok(hist.data.length >= 2);
});

test('Báo cáo theo ngày / tháng / ca + xuất CSV', async () => {
  const today = vnParts().date;
  const from = addDays(today, -10);
  const day = await call('GET', `/api/admin/reports?from=${from}&to=${today}&group_by=day`);
  assert.equal(day.status, 200);
  assert.equal(day.data.series.length, 11);
  const s = day.data.summary;
  assert.ok(s.orders_total > 0 && s.revenue > 0 && s.cost > 0);
  assert.equal(s.profit, s.revenue - s.cost);
  assert.equal(s.orders_total, s.orders_completed + s.orders_cancelled + s.orders_in_progress);
  // tổng chi tiết món = tổng doanh thu
  assert.equal(day.data.items.reduce((a, i) => a + i.revenue, 0), s.revenue);
  const month = await call('GET', `/api/admin/reports?month=${today.slice(0, 7)}`);
  assert.equal(month.status, 200);
  const shift = await call('GET', `/api/admin/reports?from=${from}&to=${today}&group_by=shift&shift_name=Ca tối`);
  assert.ok(shift.data.by_shift.every((x) => x.label === 'Ca tối'));
  const csv = await call('GET', `/api/admin/reports/export?from=${from}&to=${today}&type=items`);
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  const raw = Buffer.from(await (await fetch(`${base}/api/admin/reports/export?from=${from}&to=${today}&type=items`, { headers: { Authorization: `Bearer ${token}` } })).arrayBuffer());
  assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'CSV có BOM UTF-8 để Excel hiển thị đúng tiếng Việt');
  assert.match(csv.data, /Lợi nhuận/);
  const csv2 = await call('GET', `/api/admin/reports/export?from=${from}&to=${today}&type=summary`);
  assert.match(csv2.data, /Tổng doanh thu|Doanh thu/);
});

test('Ca làm việc: mở ca → đơn mới gắn vào ca → đóng ca', async () => {
  const open = await call('POST', '/api/admin/shifts/open', { name: 'Ca kiểm thử' });
  assert.equal(open.status, 201);
  const m = await menu();
  const flan = m.products.find((x) => x.name === 'Bánh flan');
  const o = await call('POST', '/api/orders', { customer_name: 'B', phone: '0987654321', fulfillment: 'takeaway', items: [{ product_id: flan.id, qty: 1, option_ids: [] }] }, false);
  const detail = (await call('GET', '/api/admin/orders?q=' + o.data.code)).data.orders[0];
  assert.equal(detail.shift_id, open.data.id);
  assert.equal(detail.shift_name, 'Ca kiểm thử');
  // chuyển trạng thái
  let r = await call('PATCH', `/api/admin/orders/${detail.id}`, { status: 'confirmed' });
  assert.equal(r.data.payment_status, 'paid');
  r = await call('PATCH', `/api/admin/orders/${detail.id}`, { status: 'completed' });
  assert.equal(r.data.status, 'completed');
  const closed = await call('POST', `/api/admin/shifts/${open.data.id}/close`, {});
  assert.equal(closed.data.summary.orders, 1);
  assert.equal(closed.data.summary.revenue, flan.price);
});

test('Mang về / giao hàng: hẹn giờ, địa chỉ chi tiết, người nhận, vị trí GPS', async () => {
  const st = (await call('GET', '/api/admin/settings')).data.store;
  await call('PUT', '/api/admin/settings/store', { ...st, opening_hours: '00:00 - 23:59', takeaway_lead_minutes: 15, delivery_lead_minutes: 40, schedule_days: 2, allow_schedule: true });
  const pub = (await call('GET', '/api/store', undefined, false)).data;
  assert.equal(pub.delivery_lead_minutes, 40);
  assert.ok(pub.server_time);
  const m = await menu();
  const flan = m.products.find((x) => x.name === 'Bánh flan');
  const items = [{ product_id: flan.id, qty: 1, option_ids: [] }];
  const base = { customer_name: 'Chị Hoa', phone: '0912345678', items };
  const inMin = (n) => new Date(Date.now() + n * 60000).toISOString();

  // Quá sớm so với thời gian chuẩn bị
  let r = await call('POST', '/api/orders', { ...base, fulfillment: 'delivery', address: '12 Lê Lợi', scheduled_at: inMin(10) }, false);
  assert.equal(r.status, 400);
  assert.match(r.data.error, /quá sớm/);
  // Quá xa (chỉ nhận đến ngày mai)
  r = await call('POST', '/api/orders', { ...base, fulfillment: 'takeaway', scheduled_at: inMin(3 * 24 * 60) }, false);
  assert.equal(r.status, 400);
  // SĐT người nhận sai
  r = await call('POST', '/api/orders', { ...base, fulfillment: 'delivery', address: '12 Lê Lợi', recipient_phone: '123' }, false);
  assert.equal(r.status, 400);

  // Hợp lệ
  const when = inMin(90);
  r = await call('POST', '/api/orders', {
    ...base, fulfillment: 'delivery', address: '12 Lê Lợi', ward: 'Phường Bến Thành', address_note: 'Tòa A, tầng 5',
    geo: '10.772100,106.698300', recipient_name: 'Anh Minh', recipient_phone: '0987 654 321', scheduled_at: when,
  }, false);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const o = r.data;
  assert.equal(o.full_address, '12 Lê Lợi, Phường Bến Thành');
  assert.equal(o.scheduled_at, when);
  assert.equal(o.recipient_phone, '098****321');
  // Trang khách: thấy địa chỉ, giờ hẹn; SĐT người nhận được che bớt
  const pubOrder = (await call('GET', `/api/orders/${o.code}`, undefined, false)).data;
  assert.equal(pubOrder.full_address, '12 Lê Lợi, Phường Bến Thành');
  assert.equal(pubOrder.scheduled_at, when);
  assert.match(pubOrder.recipient_phone, /\*/);
  // Quản trị: thấy đủ, kể cả GPS
  const adm = (await call('GET', '/api/admin/orders?q=' + o.code)).data.orders[0];
  assert.equal(adm.geo, '10.772100,106.698300');
  assert.equal(adm.address_note, 'Tòa A, tầng 5');
  assert.equal(adm.recipient_phone, '0987654321');
  // GPS sai định dạng bị bỏ qua; đơn tại quán không lưu giờ hẹn / địa chỉ
  r = await call('POST', '/api/orders', { ...base, fulfillment: 'dine_in', table_no: '2', scheduled_at: when, address: 'x', geo: 'abc' }, false);
  assert.equal(r.data.scheduled_at, null);
  assert.equal(r.data.full_address, '');
  // Ngoài giờ mở cửa
  await call('PUT', '/api/admin/settings/store', { ...st, opening_hours: '03:00 - 03:30' });
  const vnNow = new Date(Date.now() + 7 * 3600e3);
  const tomorrow10 = new Date(Date.UTC(vnNow.getUTCFullYear(), vnNow.getUTCMonth(), vnNow.getUTCDate() + 1, 10 - 7, 0)).toISOString();
  r = await call('POST', '/api/orders', { ...base, fulfillment: 'takeaway', scheduled_at: tomorrow10 }, false);
  assert.equal(r.status, 400);
  assert.match(r.data.error, /ngoài giờ mở cửa/);
  // Tắt hẹn giờ
  await call('PUT', '/api/admin/settings/store', { ...st, allow_schedule: false });
  r = await call('POST', '/api/orders', { ...base, fulfillment: 'takeaway', scheduled_at: inMin(120) }, false);
  assert.equal(r.status, 400);
  // Quầy vẫn được hẹn tự do
  r = await call('POST', '/api/admin/orders', { ...base, fulfillment: 'takeaway', scheduled_at: inMin(5) });
  assert.equal(r.status, 201);
  await call('PUT', '/api/admin/settings/store', st);
});

test('Trang theo dõi đơn của khách nhận trạng thái mới tức thì (SSE)', async () => {
  const m = await menu();
  const flan = m.products.find((x) => x.name === 'Bánh flan');
  const o = await call('POST', '/api/orders', { customer_name: 'D', phone: '0987654321', fulfillment: 'dine_in', table_no: '3', items: [{ product_id: flan.id, qty: 1, option_ids: [] }] }, false);
  const code = o.data.code;
  assert.equal((await fetch(`${base}/api/orders/DHKHONGCO/events`)).status, 404);
  const ac = new AbortController();
  const res = await fetch(`${base}/api/orders/${code}/events`, { signal: ac.signal });
  assert.match(res.headers.get('content-type'), /text\/event-stream/);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const nextStatus = async () => {
    for (;;) {
      const i = buf.indexOf('\n\n');
      if (i >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const d = block.split('\n').find((l) => l.startsWith('data: '));
        if (block.includes('event: status') && d) return JSON.parse(d.slice(6));
        continue;
      }
      const { value, done } = await reader.read();
      if (done) throw new Error('stream closed');
      buf += dec.decode(value, { stream: true });
    }
  };
  assert.equal((await nextStatus()).status, 'new'); // trạng thái hiện tại gửi ngay khi kết nối
  await call('POST', `/api/orders/${code}/paid`, {}, false);
  assert.deepEqual(await nextStatus(), { code, status: 'pending_payment', payment_status: 'reported' });
  const id = (await call('GET', '/api/admin/orders?q=' + code)).data.orders[0].id;
  const t = Date.now();
  await call('PATCH', `/api/admin/orders/${id}`, { status: 'preparing' });
  const s = await nextStatus();
  assert.equal(s.status, 'preparing');
  assert.equal(s.payment_status, 'paid');
  assert.ok(Date.now() - t < 1000);
  ac.abort();
});

test('Cài đặt: đổi tên cửa hàng & ngân hàng áp dụng ngay cho menu và QR', async () => {
  const st = (await call('GET', '/api/admin/settings')).data.store;
  await call('PUT', '/api/admin/settings/store', { ...st, name: 'Quán Test' });
  assert.equal((await menu()).store.name, 'Quán Test');
  const bad = await call('PUT', '/api/admin/settings/payment', { bank_bin: '970422', account_no: '999888777', account_name: 'Tran Thi B', transfer_template: 'no code' });
  assert.equal(bad.status, 400);
  const ok = await call('PUT', '/api/admin/settings/payment', { bank_bin: '970422', account_no: '999888777', account_name: 'Tran Thi B', transfer_template: 'TT {code}' });
  assert.equal(ok.status, 200);
  const m = await menu();
  const flan = m.products.find((x) => x.name === 'Bánh flan');
  const o = await call('POST', '/api/orders', { customer_name: 'C', phone: '0987654321', fulfillment: 'takeaway', items: [{ product_id: flan.id, qty: 2, option_ids: [] }] }, false);
  const pay = (await call('GET', `/api/orders/${o.data.code}/payment`, undefined, false)).data;
  const ben = parseTLV(parseTLV(parseTLV(pay.qr_payload)['38'])['01']);
  assert.equal(ben['00'], '970422');
  assert.equal(ben['01'], '999888777');
  assert.equal(pay.content, `TT ${o.data.code}`);
  assert.equal(pay.account_name, 'TRAN THI B');
});

test('Đổi mật khẩu vô hiệu hóa token cũ', async () => {
  const r = await call('POST', '/api/admin/change-password', { current_password: 'admin123', new_password: 'matkhau-moi' });
  assert.equal(r.status, 200);
  assert.equal((await call('GET', '/api/admin/me')).status, 401);
  const l = await call('POST', '/api/admin/login', { username: 'admin', password: 'matkhau-moi' }, false);
  assert.equal(l.status, 200);
  token = l.data.token;
});
