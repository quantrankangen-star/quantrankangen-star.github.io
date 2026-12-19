'use strict';
// Kiểm thử MCP server (kết nối Claude Desktop): chạy server thật + tiến trình MCP qua stdio.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnb-mcp-'));
process.env.DB_FILE = path.join(tmp, 'test.db');
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
const { createApp } = require('../server/index');
const { norm, findOne } = require('../mcp/server/index');

let server;
let proc;
let nextId = 0;
const pending = new Map();

function rpc(method, params) {
  const id = ++nextId;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
}
async function callTool(name, args = {}) {
  const r = await rpc('tools/call', { name, arguments: args });
  return { text: r.result.content[0].text, isError: !!r.result.isError };
}

function startMcp(env = {}) {
  const p = spawn(process.execPath, [path.join(__dirname, '..', 'mcp', 'server', 'index.js')], {
    env: { ...process.env, FNB_URL: `http://127.0.0.1:${server.address().port}`, FNB_USERNAME: 'admin', FNB_PASSWORD: 'admin123', ...env },
  });
  let buf = '';
  p.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const m = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      pending.get(m.id)?.(m);
    }
  });
  return p;
}

before(async () => {
  await new Promise((r) => (server = createApp().listen(0, '127.0.0.1', r)));
  proc = startMcp();
});
after(() => {
  proc?.kill();
  server?.close();
});

test('so khớp tên tiếng Việt không dấu, ưu tiên khớp nguyên từ', () => {
  assert.equal(norm('Cà phê sữa đá'), 'ca phe sua da');
  assert.equal(norm('cafe sữa'), 'ca phe sua');
  const list = [
    { id: 1, name: 'Trà sữa trân châu' },
    { id: 2, name: 'Trân châu đen' },
    { id: 3, name: 'Tráng miệng' },
  ];
  assert.equal(findOne(list, 'trân châu', 'x').id, 2);
  assert.equal(findOne(list, '#1', 'x').id, 1);
  assert.throws(() => findOne(list, 'bò', 'x'), /Không tìm thấy/);
  assert.throws(() => findOne([{ id: 1, name: 'Trà đào' }, { id: 2, name: 'Trà vải' }], 'tra', 'x'), /khớp nhiều/);
});

test('initialize + tools/list', async () => {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.equal(init.result.serverInfo.name, 'fnb-shop');
  const old = await rpc('initialize', { protocolVersion: '2024-11-05' });
  assert.equal(old.result.protocolVersion, '2024-11-05');
  const { result } = await rpc('tools/list');
  const names = result.tools.map((t) => t.name);
  for (const n of ['today_overview', 'list_orders', 'update_order', 'sales_report', 'set_availability', 'set_costs', 'create_order'])
    assert.ok(names.includes(n), n);
  for (const t of result.tools) assert.equal(t.inputSchema.type, 'object');
  const bad = await rpc('nope/method');
  assert.equal(bad.error.code, -32601);
});

test('tổng quan, báo cáo, menu', async () => {
  const o = await callTool('today_overview');
  assert.ok(!o.isError, o.text);
  assert.match(o.text, /Doanh thu: [\d.]+đ/);
  const r = await callTool('sales_report', { month: new Date().toISOString().slice(0, 7), top_items: 3 });
  assert.match(r.text, /Món bán chạy/);
  const m = await callTool('get_menu', { search: 'cafe' });
  assert.match(m.text, /Cà phê sữa đá – 25\.000đ/);
});

test('báo hết / còn món và topping', async () => {
  const r = await callTool('set_availability', { items: ['bánh flan', 'trân châu'], available: false });
  assert.match(r.text, /Món Bánh flan: HẾT HÀNG/);
  assert.match(r.text, /Tùy chọn Trân châu đen/);
  const menu = await fetch(`http://127.0.0.1:${server.address().port}/api/menu`).then((x) => x.json());
  const flan = menu.products.find((p) => p.name === 'Bánh flan');
  assert.ok(!flan.available);
  await callTool('set_availability', { items: ['bánh flan', 'trân châu'], available: true });
});

test('tạo đơn tại quầy với tùy chọn theo tên, rồi chuyển trạng thái', async () => {
  const c = await callTool('create_order', {
    customer_name: 'Khách MCP',
    phone: '0901234567',
    fulfillment: 'takeaway',
    items: [{ product: 'cà phê sữa', qty: 2, options: ['L', 'ít đá'] }],
  });
  assert.ok(!c.isError, c.text);
  assert.match(c.text, /2 × Cà phê sữa đá \(Size L, Ít đá.*\) = 64\.000đ/);
  const code = c.text.match(/DH[A-Z0-9]+/)[0];
  const u = await callTool('update_order', { order: code.toLowerCase(), status: 'completed' });
  assert.match(u.text, /Hoàn thành · Đã thu tiền/);
  const g = await callTool('get_order', { order: code });
  assert.match(g.text, /bởi admin/);
});

test('giá vốn và sửa món', async () => {
  const s = await callTool('set_costs', { items: [{ item: 'cà phê sữa đá', cost: 9100 }] });
  assert.match(s.text, /→ 9\.100đ/);
  const l = await callTool('list_costs', { search: 'ca phe' });
  assert.match(l.text, /vốn 9\.100đ/);
  const p = await callTool('update_product', { product: 'bánh flan', price: 21000 });
  assert.match(p.text, /→ 21\.000đ/);
});

test('lỗi được trả về dưới dạng isError, chế độ chỉ xem ẩn công cụ ghi', async () => {
  const e = await callTool('get_order', { order: 'DHKHONGCO' });
  assert.ok(e.isError);
  const ro = startMcp({ FNB_READ_ONLY: 'true' });
  const saved = proc;
  proc = ro;
  try {
    const { result } = await rpc('tools/list');
    const names = result.tools.map((t) => t.name);
    assert.ok(names.includes('today_overview'));
    assert.ok(!names.includes('update_order') && !names.includes('set_costs'));
  } finally {
    ro.kill();
    proc = saved;
  }
});

test('sai mật khẩu báo lỗi rõ ràng', async () => {
  const bad = startMcp({ FNB_PASSWORD: 'sai' });
  const saved = proc;
  proc = bad;
  try {
    const r = await callTool('today_overview');
    assert.ok(r.isError);
    assert.match(r.text, /Sai tài khoản hoặc mật khẩu/);
  } finally {
    bad.kill();
    proc = saved;
  }
});
