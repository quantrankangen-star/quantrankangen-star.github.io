#!/usr/bin/env node
'use strict';
/**
 * MCP server cho phần mềm đặt món: cho phép Claude Desktop (hoặc ứng dụng MCP khác)
 * xem đơn, doanh thu, bật/tắt món, sửa giá vốn, mở/đóng ca... qua API quản trị của quán.
 *
 * Không cần cài thư viện: chỉ cần Node.js 18+ (Claude Desktop đã có sẵn khi cài dạng .mcpb).
 * Giao tiếp: JSON-RPC 2.0 qua stdin/stdout, mỗi thông điệp một dòng.
 *
 * Biến môi trường:
 *   FNB_URL       Địa chỉ quán, ví dụ https://order.tenquan.vn
 *   FNB_USERNAME  Tài khoản quản trị (nên là Chủ quán; Tiểu nhị chỉ dùng được đơn hàng & ca)
 *   FNB_PASSWORD  Mật khẩu
 *   FNB_READ_ONLY=1  Chỉ cho xem, ẩn mọi công cụ thay đổi dữ liệu
 */

const SERVER_INFO = { name: 'fnb-shop', title: 'Quán của tôi (đặt món)', version: '1.1.0' };
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const BASE = String(process.env.FNB_URL || 'http://localhost:3000').trim().replace(/\/+$/, '');
const USER = String(process.env.FNB_USERNAME || '').trim();
const PASS = String(process.env.FNB_PASSWORD || '');
const READ_ONLY = /^(1|true|yes)$/i.test(String(process.env.FNB_READ_ONLY || ''));

const log = (...a) => process.stderr.write(`[fnb-mcp] ${a.join(' ')}\n`);

// ---------------------------------------------------------------- Tiện ích

class ToolError extends Error {}

const STATUS = {
  new: 'Mới',
  pending_payment: 'Chờ thanh toán',
  confirmed: 'Đã xác nhận / Đã thu tiền',
  preparing: 'Đang làm',
  completed: 'Hoàn thành',
  cancelled: 'Hủy',
};
const PAYMENT = { unpaid: 'Chưa thanh toán', reported: 'Khách báo đã CK', paid: 'Đã thu tiền' };
const FULFILL = { dine_in: 'Tại quán', takeaway: 'Mang về', delivery: 'Giao hàng' };

const money = (n) => `${Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;

/** Giờ Việt Nam (UTC+7) không phụ thuộc ICU của máy */
function vnTime(iso, withDate = true) {
  if (!iso) return '';
  const d = new Date(new Date(iso).getTime() + 7 * 3600 * 1000);
  const p = (x) => String(x).padStart(2, '0');
  const t = `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
  return withDate ? `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)} ${t}` : t;
}
function vnToday() {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

const norm = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(cafe|caphe|coffee|cf)\b/g, 'ca phe')
    .trim();

/**
 * Chấm điểm độ khớp tên: trùng hẳn > đủ các từ > đầu từ > chuỗi con.
 * Cộng thêm tỉ lệ số từ khớp / số từ của tên để "trân châu" ưu tiên "Trân châu đen" hơn "Trà sữa trân châu".
 */
function matchScore(name, q) {
  const n = norm(name);
  if (!n || !q) return 0;
  if (n === q) return 1000;
  const nw = n.split(' ');
  const qw = q.split(' ');
  const cov = qw.length / nw.length;
  if (qw.every((w) => nw.includes(w))) return 500 + cov * 100;
  if (qw.every((w) => nw.some((x) => x.startsWith(w)))) return 200 + cov * 100;
  if (n.includes(q)) return 50 + cov * 10;
  return 0;
}

/**
 * Tìm 1 mục theo tên gần đúng (không dấu, không phân biệt hoa thường) hoặc theo ID ("12" / "#12").
 */
function findOne(list, query, kind, nameOf = (x) => x.name) {
  const q = String(query ?? '').trim();
  if (!q) throw new ToolError(`Chưa nêu ${kind}`);
  const idm = q.match(/^#?(\d+)$/);
  if (idm) {
    const hit = list.find((x) => x.id === Number(idm[1]));
    if (hit) return hit;
  }
  const nq = norm(q);
  const scored = list.map((x) => ({ x, s: matchScore(nameOf(x), nq) })).filter((r) => r.s > 0);
  if (!scored.length) throw new ToolError(`Không tìm thấy ${kind} "${q}"`);
  const best = Math.max(...scored.map((r) => r.s));
  const top = scored.filter((r) => Math.abs(r.s - best) < 1e-9).map((r) => r.x);
  if (top.length === 1) return top[0];
  throw ambiguous(q, kind, top, nameOf);
}
function ambiguous(q, kind, list, nameOf) {
  return new ToolError(
    `"${q}" khớp nhiều ${kind}: ${list
      .slice(0, 10)
      .map((x) => `${nameOf(x)} (#${x.id})`)
      .join(', ')}. Hãy nói rõ tên hoặc dùng mã #ID.`
  );
}

/** "2026-12-24 11:30" (giờ VN) → ISO; đã là ISO có múi giờ thì giữ nguyên */
function parseVnDateTime(v) {
  const t = String(v || '').trim();
  if (!t) return null;
  const m = t.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})$/);
  if (m) return new Date(Date.parse(`${m[1]}T${m[2].padStart(2, '0')}:${m[3]}:00Z`) - 7 * 3600 * 1000).toISOString();
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) throw new ToolError(`Giờ hẹn "${t}" không hợp lệ, dùng dạng YYYY-MM-DD HH:mm`);
  return d.toISOString();
}

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

// ---------------------------------------------------------------- Gọi API quán

let token = null;

async function login() {
  if (!USER || !PASS) throw new ToolError('Chưa cấu hình FNB_USERNAME / FNB_PASSWORD cho kết nối.');
  const r = await rawFetch('POST', '/api/admin/login', { username: USER, password: PASS }, false);
  token = r.token;
  return r;
}

async function rawFetch(method, path, body, auth = true) {
  let res;
  try {
    res = await fetch(BASE + path, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(auth && token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    throw new ToolError(`Không kết nối được tới ${BASE} (${e.cause?.code || e.name || e.message}). Kiểm tra địa chỉ FNB_URL và mạng.`);
  }
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text.slice(0, 200) };
  }
  if (!res.ok) {
    const err = new ToolError(data.error || `Lỗi ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function api(method, path, body) {
  if (!token) await login();
  try {
    return await rawFetch(method, path, body);
  } catch (e) {
    if (e.status === 401) {
      await login();
      return rawFetch(method, path, body);
    }
    if (e.status === 403) throw new ToolError(`${e.message}. Tài khoản "${USER}" không đủ quyền (cần tài khoản Chủ quán).`);
    throw e;
  }
}

const qs = (o) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

async function findOrder(ref) {
  const q = String(ref ?? '').trim();
  if (!q) throw new ToolError('Chưa nêu mã đơn');
  if (/^#?\d+$/.test(q) && !/^DH/i.test(q)) {
    try {
      return await api('GET', `/api/admin/orders/${q.replace('#', '')}`);
    } catch (e) {
      if (e.status !== 404) throw e;
    }
  }
  const { orders } = await api('GET', `/api/admin/orders${qs({ q, limit: 20 })}`);
  const hit = orders.find((o) => o.code.toUpperCase() === q.toUpperCase()) || (orders.length === 1 ? orders[0] : null);
  if (!hit) {
    if (orders.length > 1) throw new ToolError(`"${q}" khớp nhiều đơn: ${orders.slice(0, 8).map((o) => o.code).join(', ')}`);
    throw new ToolError(`Không tìm thấy đơn "${q}"`);
  }
  return api('GET', `/api/admin/orders/${hit.id}`);
}

// ---------------------------------------------------------------- Định dạng kết quả

function fmtItem(it) {
  const opts = it.options?.length ? ` (${it.options.map((o) => o.option_name).join(', ')})` : '';
  const note = it.note ? ` – ghi chú: ${it.note}` : '';
  return `${it.qty} × ${it.name}${opts} = ${money(it.line_total)}${note}`;
}

function fmtOrderLine(o) {
  const where = o.fulfillment === 'dine_in' && o.table_no ? `Bàn ${o.table_no}` : FULFILL[o.fulfillment];
  const items = (o.items || []).map((it) => `${it.qty}×${it.name}`).join(', ');
  const when = o.fulfillment !== 'dine_in' && o.scheduled_at ? ` | ⏰ hẹn ${vnTime(o.scheduled_at)}` : '';
  const addr = o.fulfillment === 'delivery' ? ` | 📍 ${o.full_address || o.address}` : '';
  return `• ${o.code} | ${vnTime(o.created_at)} | ${STATUS[o.status]} | ${PAYMENT[o.payment_status]} | ${where} | ${o.customer_name} | ${money(o.total)} | ${items}${when}${addr}`;
}

function fmtOrderFull(o) {
  const lines = [
    `Đơn ${o.code} (#${o.id}) – ${STATUS[o.status]} – ${PAYMENT[o.payment_status]}`,
    `Đặt lúc: ${vnTime(o.created_at)} · Ca: ${o.shift_name || '—'} · Nguồn: ${o.source}`,
    `Khách: ${o.customer_name} · ĐT: ${o.phone}`,
    `Nhận: ${FULFILL[o.fulfillment]}${o.table_no ? ` · Bàn ${o.table_no}` : ''}`,
  ];
  if (o.fulfillment !== 'dine_in') lines.push(`Thời gian ${o.fulfillment === 'delivery' ? 'giao' : 'lấy'}: ${o.scheduled_at ? vnTime(o.scheduled_at) : 'sớm nhất có thể'}`);
  if (o.fulfillment === 'delivery') {
    lines.push(`Giao đến: ${o.full_address || o.address}${o.address_note ? ` (${o.address_note})` : ''}${o.geo ? ` · GPS https://maps.google.com/?q=${o.geo}` : ''}`);
    if (o.recipient_name || o.recipient_phone) lines.push(`Người nhận: ${[o.recipient_name, o.recipient_phone].filter(Boolean).join(' · ')}`);
    lines.push(o.payment_status === 'paid' ? 'Shipper: đã thanh toán, không thu tiền' : `Shipper thu hộ (COD): ${money(o.total)}`);
  }
  if (o.note) lines.push(`Ghi chú đơn: ${o.note}`);
  lines.push('Món:');
  for (const it of o.items || []) lines.push(`  - ${fmtItem(it)}`);
  lines.push(`Tổng cộng: ${money(o.total)}`);
  if (o.payment_reported_at) lines.push(`Khách báo đã chuyển khoản lúc ${vnTime(o.payment_reported_at)}`);
  if (o.events?.length) {
    lines.push('Lịch sử:');
    for (const e of o.events.slice(-10)) lines.push(`  - ${vnTime(e.created_at)} ${e.detail || e.type}`);
  }
  return lines.join('\n');
}

function fmtSummary(s) {
  return [
    `Doanh thu: ${money(s.revenue)} (${s.orders_revenue} đơn tính doanh thu)`,
    `Giá vốn: ${money(s.cost)} (${s.cost_ratio}% doanh thu) · Lợi nhuận gộp: ${money(s.profit)}`,
    `Giá trị TB/đơn: ${money(s.avg_order_value)}`,
    `Tổng đơn: ${s.orders_total} · Hoàn thành: ${s.orders_completed} · Đang xử lý: ${s.orders_in_progress} · Hủy: ${s.orders_cancelled}`,
  ].join('\n');
}

// ---------------------------------------------------------------- Công cụ

const S = {
  str: (description, extra = {}) => ({ type: 'string', description, ...extra }),
  int: (description, extra = {}) => ({ type: 'integer', description, ...extra }),
  num: (description, extra = {}) => ({ type: 'number', description, ...extra }),
  bool: (description) => ({ type: 'boolean', description }),
};
const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const RO = { readOnlyHint: true, openWorldHint: false };
const RW = (destructive = false, idempotent = false) => ({
  readOnlyHint: false,
  destructiveHint: destructive,
  idempotentHint: idempotent,
  openWorldHint: false,
});

const TOOLS = [];
const tool = (name, title, description, inputSchema, annotations, run) =>
  TOOLS.push({ name, title, description, inputSchema, annotations: { title, ...annotations }, run });

tool(
  'today_overview',
  'Tổng quan hôm nay',
  'Xem nhanh tình hình quán HÔM NAY: doanh thu, giá vốn, lợi nhuận, số đơn theo trạng thái, ca đang mở, các đơn đang chờ xử lý và đơn khách báo đã chuyển khoản. Dùng khi chủ quán hỏi "hôm nay thế nào", "đang có đơn nào".',
  obj({}),
  RO,
  async () => {
    const today = vnToday();
    const [rep, act, shifts, me] = await Promise.all([
      api('GET', `/api/admin/reports${qs({ from: today, to: today })}`).catch(() => null),
      api('GET', `/api/admin/orders${qs({ status: 'active', limit: 30 })}`),
      api('GET', '/api/admin/shifts?limit=1'),
      api('GET', '/api/admin/me'),
    ]);
    const out = [`${me.store?.name || 'Cửa hàng'} – ngày ${today.split('-').reverse().join('/')}`];
    if (me.store && me.store.accepting_orders === false) out.push('⚠️ Quán đang TẠM NGƯNG nhận đơn online.');
    if (rep) out.push('', fmtSummary(rep.summary));
    const counts = Object.entries(act.today_counts || {}).map(([k, v]) => `${STATUS[k] || k}: ${v}`);
    if (counts.length) out.push(`Đơn hôm nay theo trạng thái: ${counts.join(' · ')}`);
    const open = shifts.open;
    out.push(
      '',
      open
        ? `Ca đang mở: ${open.name} (mở lúc ${vnTime(open.opened_at, false)} bởi ${open.opened_by}) – ${open.summary.orders} đơn, doanh thu ${money(open.summary.revenue)}`
        : `Không có ca nào đang mở (ca theo giờ hiện tại: ${shifts.current?.name || '—'})`
    );
    if (act.awaiting_payment_confirm) out.push(`💰 ${act.awaiting_payment_confirm} đơn khách báo đã chuyển khoản, cần kiểm tra tài khoản và xác nhận.`);
    out.push('', act.orders.length ? `Đơn chưa xong (${act.orders.length}):` : 'Không có đơn nào đang chờ xử lý.');
    for (const o of act.orders) out.push(fmtOrderLine(o));
    return out.join('\n');
  }
);

tool(
  'list_orders',
  'Danh sách đơn hàng',
  'Liệt kê / tìm đơn hàng theo trạng thái, khoảng ngày hoặc từ khóa (mã đơn, tên khách, số điện thoại, số bàn). Mặc định: 20 đơn mới nhất của mọi trạng thái.',
  obj({
    status: S.str('Lọc trạng thái', { enum: ['all', 'active', ...Object.keys(STATUS)] }),
    date_from: S.str('Từ ngày YYYY-MM-DD'),
    date_to: S.str('Đến ngày YYYY-MM-DD'),
    search: S.str('Mã đơn, tên khách, SĐT hoặc số bàn'),
    limit: S.int('Số đơn tối đa (1-100), mặc định 20', { minimum: 1, maximum: 100 }),
  }),
  RO,
  async (a) => {
    const r = await api(
      'GET',
      `/api/admin/orders${qs({
        status: a.status && a.status !== 'all' ? a.status : '',
        from: isDate(a.date_from) ? a.date_from : '',
        to: isDate(a.date_to) ? a.date_to : '',
        q: a.search,
        limit: a.limit || 20,
      })}`
    );
    if (!r.orders.length) return 'Không có đơn nào khớp điều kiện.';
    const total = r.orders.filter((o) => ['confirmed', 'preparing', 'completed'].includes(o.status)).reduce((s, o) => s + o.total, 0);
    return [
      `${r.orders.length} đơn (mới nhất trước). Tổng tiền các đơn đã thu trong danh sách: ${money(total)}`,
      'Mã | Giờ | Trạng thái | Thanh toán | Nhận | Khách | Tổng | Món',
      ...r.orders.map(fmtOrderLine),
    ].join('\n');
  }
);

tool(
  'get_order',
  'Chi tiết đơn',
  'Xem chi tiết 1 đơn: món, tùy chọn, ghi chú, khách, thanh toán, lịch sử trạng thái.',
  obj({ order: S.str('Mã đơn (vd DH12AB34) hoặc ID') }, ['order']),
  RO,
  async (a) => fmtOrderFull(await findOrder(a.order))
);

tool(
  'update_order',
  'Cập nhật đơn',
  `Chuyển trạng thái đơn hoặc xác nhận đã nhận tiền. Luồng: new (Mới) → pending_payment (Chờ thanh toán) → confirmed (Đã xác nhận/Đã thu tiền) → preparing (Đang làm) → completed (Hoàn thành); cancelled = Hủy. Chuyển sang confirmed/preparing/completed sẽ tự đánh dấu đã thu tiền. Chỉ xác nhận đã thu tiền khi chủ quán đã kiểm tra tài khoản.`,
  obj(
    {
      order: S.str('Mã đơn hoặc ID'),
      status: S.str('Trạng thái mới', { enum: Object.keys(STATUS) }),
      mark_paid: S.bool('true = xác nhận đã thu tiền'),
    },
    ['order']
  ),
  RW(false, true),
  async (a) => {
    if (!a.status && !a.mark_paid) throw new ToolError('Cần status hoặc mark_paid');
    const o = await findOrder(a.order);
    const body = {};
    if (a.status) body.status = a.status;
    if (a.mark_paid) body.payment_status = 'paid';
    const u = await api('PATCH', `/api/admin/orders/${o.id}`, body);
    return `Đã cập nhật đơn ${u.code}: ${STATUS[o.status]} → ${STATUS[u.status]} · ${PAYMENT[u.payment_status]} · ${money(u.total)}`;
  }
);

// Bộ nhớ đệm menu cho các công cụ cần tìm món theo tên
async function loadMenu() {
  const [products, categories, groups] = await Promise.all([
    api('GET', '/api/admin/products'),
    api('GET', '/api/admin/categories'),
    api('GET', '/api/admin/modifier-groups'),
  ]);
  return { products, categories, groups };
}

tool(
  'get_menu',
  'Xem menu',
  'Xem menu đầy đủ: danh mục, món, giá bán, giá vốn hôm nay, còn/hết hàng, đang hiện/ẩn, và các nhóm tùy chọn (size, topping, đường, đá...) kèm giá. Cần tài khoản Chủ quán.',
  obj({
    search: S.str('Chỉ hiện món có tên chứa từ này'),
    include_options: S.bool('Có liệt kê nhóm tùy chọn không (mặc định có)'),
  }),
  RO,
  async (a) => {
    const { products, categories, groups } = await loadMenu();
    const catName = new Map(categories.map((c) => [c.id, c.name]));
    const list = a.search ? products.filter((p) => norm(p.name).includes(norm(a.search))) : products;
    const out = [];
    let cur;
    for (const p of list) {
      const c = catName.get(p.category_id) || 'Chưa phân loại';
      if (c !== cur) out.push(`\n[${c}]`);
      cur = c;
      const flags = [!p.available && 'HẾT HÀNG', !p.active && 'ĐANG ẨN'].filter(Boolean);
      const margin = p.price ? Math.round(((p.price - p.cost) / p.price) * 100) : 0;
      const gnames = p.effective_group_ids.map((id) => groups.find((g) => g.id === id)?.name).filter(Boolean);
      out.push(
        `• #${p.id} ${p.name} – ${money(p.price)} (vốn ${money(p.cost)}, lãi gộp ${margin}%)${flags.length ? ` [${flags.join(', ')}]` : ''}${gnames.length ? ` · tùy chọn: ${gnames.join(', ')}` : ''}`
      );
    }
    if (!list.length) out.push('Không có món nào khớp.');
    if (a.include_options !== false && !a.search) {
      out.push('\nNHÓM TÙY CHỌN:');
      for (const g of groups) {
        out.push(
          `• ${g.name} (${g.type === 'single' ? 'chọn 1' : 'chọn nhiều'}${g.required ? ', bắt buộc' : ''}${g.active ? '' : ', đang tắt'}): ${g.options
            .map((o) => `${o.name}${o.price ? ` +${money(o.price)}` : ''}${o.available ? '' : ' [HẾT]'}`)
            .join(', ')}`
        );
      }
    }
    return out.join('\n').trim();
  }
);

tool(
  'set_availability',
  'Báo còn / hết món',
  'Đánh dấu món hoặc tùy chọn (vd topping "Trân châu") là HẾT HÀNG hoặc CÒN HÀNG. Khách vẫn thấy món nhưng không đặt được khi hết. Tìm theo tên gần đúng, ưu tiên món trước rồi đến tùy chọn.',
  obj(
    {
      items: { type: 'array', items: { type: 'string' }, minItems: 1, description: 'Tên (hoặc #ID) các món / tùy chọn' },
      available: S.bool('true = còn hàng, false = hết hàng'),
    },
    ['items', 'available']
  ),
  RW(false, true),
  async (a) => {
    const { products, groups } = await loadMenu();
    const all = [
      ...products.map((p) => ({ ...p, kind: 'product', label: p.name })),
      ...groups.flatMap((g) => g.options.map((o) => ({ ...o, id: `o${o.id}`, oid: o.id, kind: 'option', label: `${o.name} (${g.name})`, name: o.name }))),
    ];
    const out = [];
    for (const name of a.items) {
      const hit = findOne(all, name, 'món hoặc tùy chọn', (x) => x.name);
      if (hit.kind === 'product') {
        await api('PUT', `/api/admin/products/${hit.id}`, { available: a.available });
        out.push(`Món ${hit.name}: ${a.available ? 'CÒN HÀNG' : 'HẾT HÀNG'}`);
      } else {
        await api('PUT', `/api/admin/modifier-options/${hit.oid}`, { available: a.available });
        out.push(`Tùy chọn ${hit.label}: ${a.available ? 'CÒN HÀNG' : 'HẾT HÀNG'}`);
      }
    }
    return `Đã cập nhật:\n${out.join('\n')}`;
  }
);

tool(
  'update_product',
  'Sửa món',
  'Sửa thông tin 1 món: tên, giá bán, mô tả, danh mục, hiện/ẩn khỏi menu, giá vốn (áp dụng từ hôm nay). Chỉ gửi trường cần đổi.',
  obj(
    {
      product: S.str('Tên hoặc #ID món'),
      name: S.str('Tên mới'),
      price: S.int('Giá bán mới (VNĐ)', { minimum: 0 }),
      description: S.str('Mô tả'),
      category: S.str('Tên danh mục mới'),
      visible: S.bool('false = ẩn khỏi menu khách'),
      cost: S.int('Giá vốn mới từ hôm nay (VNĐ)', { minimum: 0 }),
    },
    ['product']
  ),
  RW(false, true),
  async (a) => {
    const { products, categories } = await loadMenu();
    const p = findOne(products, a.product, 'món');
    const body = {};
    if (a.name !== undefined) body.name = a.name;
    if (a.price !== undefined) body.price = a.price;
    if (a.description !== undefined) body.description = a.description;
    if (a.visible !== undefined) body.active = a.visible;
    if (a.cost !== undefined) body.cost = a.cost;
    if (a.category !== undefined) body.category_id = findOne(categories, a.category, 'danh mục').id;
    if (!Object.keys(body).length) throw new ToolError('Không có thông tin nào để sửa');
    const u = await api('PUT', `/api/admin/products/${p.id}`, body);
    const changes = [];
    if (u.name !== p.name) changes.push(`tên: ${p.name} → ${u.name}`);
    if (u.price !== p.price) changes.push(`giá: ${money(p.price)} → ${money(u.price)}`);
    if (a.cost !== undefined) changes.push(`giá vốn từ hôm nay: ${money(a.cost)}`);
    if (u.active !== p.active) changes.push(u.active ? 'hiện trên menu' : 'đã ẩn khỏi menu');
    if (u.category_id !== p.category_id) changes.push(`danh mục: ${categories.find((c) => c.id === u.category_id)?.name}`);
    if (a.description !== undefined) changes.push('mô tả mới');
    return `Đã sửa món #${u.id} ${u.name}: ${changes.join('; ') || 'không có thay đổi'}`;
  }
);

tool(
  'create_product',
  'Thêm món mới',
  'Thêm món mới vào menu (chưa có ảnh; ảnh thêm trong trang quản trị). Món tự áp dụng các nhóm tùy chọn gắn với danh mục.',
  obj(
    {
      name: S.str('Tên món'),
      price: S.int('Giá bán (VNĐ)', { minimum: 0 }),
      category: S.str('Tên danh mục'),
      description: S.str('Mô tả ngắn'),
      cost: S.int('Giá vốn (VNĐ)', { minimum: 0 }),
      available: S.bool('Còn hàng (mặc định true)'),
    },
    ['name', 'price', 'category']
  ),
  RW(false, false),
  async (a) => {
    const { categories } = await loadMenu();
    const c = findOne(categories, a.category, 'danh mục');
    const p = await api('POST', '/api/admin/products', {
      name: a.name,
      price: a.price,
      category_id: c.id,
      description: a.description || '',
      cost: a.cost ?? 0,
      available: a.available !== false,
    });
    return `Đã thêm món #${p.id} ${p.name} – ${money(p.price)} vào danh mục ${c.name}${a.cost ? `, giá vốn ${money(a.cost)}` : ''}.`;
  }
);

tool(
  'create_order',
  'Tạo đơn tại quầy',
  'Tạo đơn hộ khách (gọi điện / tại quầy), kể cả đơn mang về hẹn giờ hoặc giao hàng tận nơi. Giá do server tính. Tùy chọn ghi theo tên, vd ["Size L", "Ít đá", "Trân châu"]; nhóm bắt buộc chưa chọn sẽ lấy lựa chọn mặc định.',
  obj(
    {
      customer_name: S.str('Tên khách'),
      phone: S.str('Số điện thoại khách'),
      fulfillment: S.str('Hình thức nhận', { enum: Object.keys(FULFILL) }),
      table_no: S.str('Số bàn (nếu tại quán)'),
      address: S.str('Số nhà, tên đường (bắt buộc nếu giao hàng)'),
      ward: S.str('Phường / Xã'),
      address_note: S.str('Hướng dẫn cho shipper: tòa nhà, tầng, cổng...'),
      recipient_name: S.str('Tên người nhận nếu khác người đặt'),
      recipient_phone: S.str('SĐT người nhận nếu khác người đặt'),
      scheduled_at: S.str('Giờ hẹn lấy/giao theo giờ Việt Nam, dạng "YYYY-MM-DD HH:mm". Bỏ trống = sớm nhất'),
      note: S.str('Ghi chú đơn'),
      items: {
        type: 'array',
        minItems: 1,
        description: 'Các món',
        items: obj(
          {
            product: S.str('Tên hoặc #ID món'),
            qty: S.int('Số lượng', { minimum: 1, maximum: 99 }),
            options: { type: 'array', items: { type: 'string' }, description: 'Tên các tùy chọn' },
            note: S.str('Ghi chú món'),
          },
          ['product']
        ),
      },
    },
    ['customer_name', 'phone', 'fulfillment', 'items']
  ),
  RW(false, false),
  async (a) => {
    const { products, groups } = await loadMenu();
    const items = a.items.map((it) => {
      const p = findOne(products.filter((x) => x.active), it.product, 'món');
      const pg = p.effective_group_ids.map((id) => groups.find((g) => g.id === id)).filter((g) => g && g.active);
      const chosen = new Map();
      for (const on of it.options || []) {
        const cands = pg.flatMap((g) => g.options.map((o) => ({ ...o, g, label: `${g.name}: ${o.name}` })));
        if (!cands.length) throw new ToolError(`Món ${p.name} không có tùy chọn`);
        let o;
        try {
          o = findOne(cands, on, `tùy chọn của ${p.name}`, (x) => x.name);
        } catch {
          o = findOne(cands, on, `tùy chọn của ${p.name}`, (x) => x.label);
        }
        if (o.g.type === 'single') for (const [id, x] of chosen) if (x.g.id === o.g.id) chosen.delete(id);
        chosen.set(o.id, o);
      }
      for (const g of pg) {
        if (!g.required || [...chosen.values()].some((x) => x.g.id === g.id)) continue;
        const def = g.options.find((o) => o.is_default && o.available) || (g.type === 'single' ? g.options.find((o) => o.available) : null);
        if (def) chosen.set(def.id, { ...def, g });
      }
      return { product_id: p.id, qty: it.qty || 1, option_ids: [...chosen.keys()], note: it.note || '' };
    });
    const o = await api('POST', '/api/admin/orders', {
      customer_name: a.customer_name,
      phone: a.phone,
      fulfillment: a.fulfillment,
      table_no: a.table_no || '',
      address: a.address || '',
      ward: a.ward || '',
      address_note: a.address_note || '',
      recipient_name: a.recipient_name || '',
      recipient_phone: a.recipient_phone || '',
      scheduled_at: parseVnDateTime(a.scheduled_at),
      note: a.note || '',
      items,
    });
    return `Đã tạo đơn.\n${fmtOrderFull(o)}`;
  }
);

tool(
  'sales_report',
  'Báo cáo doanh thu',
  'Báo cáo doanh thu, giá vốn, lợi nhuận gộp theo ngày / tháng / ca, kèm món bán chạy. Mặc định là hôm nay. Ví dụ: tháng này → month "2026-12"; tuần qua → date_from/date_to. Cần tài khoản Chủ quán.',
  obj({
    date_from: S.str('Từ ngày YYYY-MM-DD'),
    date_to: S.str('Đến ngày YYYY-MM-DD'),
    month: S.str('Cả tháng YYYY-MM (ưu tiên hơn date_from/date_to)'),
    group_by: S.str('Chia nhỏ theo', { enum: ['day', 'month', 'shift'] }),
    shift_name: S.str('Chỉ tính 1 ca (vd "Ca sáng")'),
    top_items: S.int('Số món bán chạy hiển thị (mặc định 10)', { minimum: 0, maximum: 100 }),
  }),
  RO,
  async (a) => {
    const r = await api(
      'GET',
      `/api/admin/reports${qs({
        from: a.date_from,
        to: a.date_to,
        month: /^\d{4}-\d{2}$/.test(a.month || '') ? a.month : '',
        group_by: a.group_by,
        shift_name: a.shift_name,
      })}`
    );
    const f = r.filter;
    const out = [
      `Báo cáo ${f.from === f.to ? `ngày ${f.from}` : `từ ${f.from} đến ${f.to}`}${f.shift_name ? ` · ${f.shift_name}` : ''}`,
      fmtSummary(r.summary),
    ];
    const series = r.series.filter((s) => s.orders || r.series.length <= 31);
    if (series.length > 1) {
      out.push('', `Theo ${f.group_by === 'month' ? 'tháng' : f.group_by === 'shift' ? 'ca' : 'ngày'}: (đơn | doanh thu | vốn | lãi gộp)`);
      for (const s of series) out.push(`• ${s.label}: ${s.orders} | ${money(s.revenue)} | ${money(s.cost)} | ${money(s.profit)}`);
    }
    if (r.by_shift.length > 1 && f.group_by !== 'shift') {
      out.push('', 'Theo ca:');
      for (const s of r.by_shift) out.push(`• ${s.label}: ${s.orders} đơn · ${money(s.revenue)} · lãi ${money(s.profit)}`);
    }
    const top = a.top_items ?? 10;
    if (top && r.items.length) {
      out.push('', `Món bán chạy (theo doanh thu):`);
      for (const it of r.items.slice(0, top))
        out.push(`• ${it.name}: ${it.qty} phần · ${money(it.revenue)} · vốn ${money(it.cost)} (${it.cost_ratio}%) · lãi ${money(it.profit)}`);
    }
    return out.join('\n');
  }
);

tool(
  'list_costs',
  'Xem giá vốn',
  'Bảng giá vốn của từng món và tùy chọn tại 1 ngày (mặc định hôm nay), kèm giá bán và tỉ lệ vốn. Cần tài khoản Chủ quán.',
  obj({ date: S.str('Ngày YYYY-MM-DD'), search: S.str('Lọc theo tên') }),
  RO,
  async (a) => {
    const r = await api('GET', `/api/admin/costs${qs({ date: isDate(a.date) ? a.date : '' })}`);
    const rows = a.search ? r.rows.filter((x) => norm(x.name).includes(norm(a.search))) : r.rows;
    const out = [`Giá vốn áp dụng ngày ${r.date}:`];
    let g;
    for (const x of rows) {
      if (x.group !== g) out.push(`\n[${x.group}]`);
      g = x.group;
      const ratio = x.price ? ` (${Math.round((x.cost / x.price) * 100)}% giá bán)` : '';
      out.push(`• ${x.name}: vốn ${money(x.cost)} / bán ${money(x.price)}${ratio}${x.effective_from ? ` · từ ${x.effective_from}` : ' · chưa nhập'}`);
    }
    return out.join('\n');
  }
);

tool(
  'set_costs',
  'Cập nhật giá vốn',
  'Nhập giá vốn mới cho 1 hoặc nhiều món / tùy chọn, áp dụng từ 1 ngày (period "day") hoặc từ đầu 1 tháng (period "month"). Báo cáo các ngày trước đó vẫn giữ giá vốn cũ.',
  obj(
    {
      items: {
        type: 'array',
        minItems: 1,
        items: obj({ item: S.str('Tên hoặc #ID món / tùy chọn'), cost: S.int('Giá vốn (VNĐ)', { minimum: 0 }) }, ['item', 'cost']),
      },
      period: S.str('day = theo ngày, month = theo tháng', { enum: ['day', 'month'] }),
      effective_from: S.str('Áp dụng từ ngày YYYY-MM-DD (hoặc tháng YYYY-MM). Mặc định hôm nay / tháng này'),
      note: S.str('Ghi chú (vd "giá sữa tăng")'),
    },
    ['items']
  ),
  RW(false, true),
  async (a) => {
    const period = a.period === 'month' ? 'month' : 'day';
    const eff = a.effective_from || (period === 'month' ? vnToday().slice(0, 7) : vnToday());
    const { rows } = await api('GET', '/api/admin/costs');
    const list = rows.map((r) => ({
      ...r,
      id: r.item_type === 'option' ? `o${r.item_id}` : r.item_id,
      label: r.item_type === 'option' ? `${r.name} (${r.group})` : r.name,
    }));
    const resolved = a.items.map((it) => ({ hit: findOne(list, it.item, 'món hoặc tùy chọn'), cost: it.cost }));
    const r = await api('POST', '/api/admin/costs', {
      period,
      effective_from: eff,
      note: a.note || '',
      items: resolved.map(({ hit, cost }) => ({ item_type: hit.item_type, item_id: hit.item_id, cost })),
    });
    return [
      `Đã lưu ${r.saved} giá vốn, áp dụng từ ${r.effective_from} (${period === 'month' ? 'theo tháng' : 'theo ngày'}):`,
      ...resolved.map(({ hit, cost }) => `• ${hit.label}: ${money(hit.cost)} → ${money(cost)}`),
    ].join('\n');
  }
);

tool(
  'list_shifts',
  'Xem ca làm việc',
  'Ca đang mở và các ca gần đây kèm số đơn, doanh thu từng ca.',
  obj({ limit: S.int('Số ca gần nhất (mặc định 10)', { minimum: 1, maximum: 50 }) }),
  RO,
  async (a) => {
    const r = await api('GET', `/api/admin/shifts${qs({ limit: a.limit || 10 })}`);
    const out = [r.open ? `Đang mở: ${r.open.name} (#${r.open.id}) từ ${vnTime(r.open.opened_at)} bởi ${r.open.opened_by}` : 'Không có ca đang mở.'];
    if (r.templates?.length) out.push(`Mẫu ca: ${r.templates.map((t) => `${t.name} ${t.start}-${t.end}`).join(', ')}`);
    out.push('', 'Ca gần đây:');
    for (const s of r.list)
      out.push(
        `• #${s.id} ${s.name} ${s.business_date}: ${vnTime(s.opened_at, false)}–${s.closed_at ? vnTime(s.closed_at, false) : 'đang mở'} · ${s.summary.orders} đơn · ${money(s.summary.revenue)}${s.closing_note ? ` · ghi chú: ${s.closing_note}` : ''}`
      );
    return out.join('\n');
  }
);

tool(
  'open_shift',
  'Mở ca',
  'Mở ca làm việc mới (chỉ khi chưa có ca nào đang mở).',
  obj({ name: S.str('Tên ca, vd "Ca sáng"'), note: S.str('Ghi chú đầu ca (vd tiền lẻ đầu ca)') }, ['name']),
  RW(false, false),
  async (a) => {
    const s = await api('POST', '/api/admin/shifts/open', { name: a.name, note: a.note || '' });
    return `Đã mở ${s.name} (#${s.id}) lúc ${vnTime(s.opened_at)}.`;
  }
);

tool(
  'close_shift',
  'Đóng ca',
  'Đóng ca đang mở và trả về tổng kết ca (số đơn, doanh thu).',
  obj({ note: S.str('Ghi chú cuối ca') }),
  RW(false, false),
  async (a) => {
    const r = await api('GET', '/api/admin/shifts?limit=1');
    if (!r.open) throw new ToolError('Không có ca nào đang mở');
    const s = await api('POST', `/api/admin/shifts/${r.open.id}/close`, { note: a.note || '' });
    return `Đã đóng ${s.name} (#${s.id}) ${vnTime(s.opened_at, false)}–${vnTime(s.closed_at, false)}: ${s.summary.orders} đơn, hoàn thành ${s.summary.completed}, hủy ${s.summary.cancelled}, doanh thu ${money(s.summary.revenue)}.`;
  }
);

tool(
  'get_store_info',
  'Thông tin cửa hàng',
  'Xem tên quán, SĐT, địa chỉ, giờ mở cửa, trạng thái nhận đơn, hình thức nhận và tài khoản nhận tiền VietQR. Cần tài khoản Chủ quán.',
  obj({}),
  RO,
  async () => {
    const { store: s, payment: p } = await api('GET', '/api/admin/settings');
    return [
      `Tên: ${s.name} · ĐT: ${s.phone}`,
      `Địa chỉ: ${s.address} · Giờ mở cửa: ${s.opening_hours}`,
      `Nhận đơn online: ${s.accepting_orders ? 'ĐANG MỞ' : 'TẠM NGƯNG'}`,
      `Hình thức: ${Object.entries(FULFILL).filter(([k]) => s.fulfillment?.[k] !== false).map(([, v]) => v).join(', ')}`,
      `Thông báo trên menu: ${s.notice || '—'}`,
      `Địa chỉ công khai: ${s.public_base_url || '(chưa đặt)'} · Link menu: ${(s.public_base_url || BASE)}/`,
      `Nhận tiền: ${p.bank_name} · STK ${p.account_no} · ${p.account_name} · Nội dung CK: "${p.transfer_template}"`,
    ].join('\n');
  }
);

tool(
  'set_store_status',
  'Mở / tạm ngưng nhận đơn',
  'Bật hoặc tạm ngưng nhận đơn online (vd hết nguyên liệu, quá tải), và/hoặc đổi dòng thông báo hiển thị trên menu khách.',
  obj({
    accepting_orders: S.bool('true = nhận đơn, false = tạm ngưng'),
    notice: S.str('Thông báo mới trên đầu menu'),
  }),
  RW(false, true),
  async (a) => {
    if (a.accepting_orders === undefined && a.notice === undefined) throw new ToolError('Không có gì để đổi');
    const { store } = await api('GET', '/api/admin/settings');
    const next = { ...store };
    if (a.accepting_orders !== undefined) next.accepting_orders = a.accepting_orders;
    if (a.notice !== undefined) next.notice = a.notice;
    const s = await api('PUT', '/api/admin/settings/store', next);
    return `Nhận đơn online: ${s.accepting_orders ? 'ĐANG MỞ' : 'TẠM NGƯNG'}. Thông báo: ${s.notice || '—'}`;
  }
);

// ---------------------------------------------------------------- JSON-RPC qua stdio

const visibleTools = () => TOOLS.filter((t) => !READ_ONLY || t.annotations.readOnlyHint);

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

async function handle(msg) {
  const { id, method, params } = msg;
  const isRequest = id !== undefined && id !== null;
  try {
    let result;
    switch (method) {
      case 'initialize': {
        const want = params?.protocolVersion;
        result = {
          protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions:
            'Công cụ quản lý quán F&B (đặt món online). Trả lời chủ quán bằng tiếng Việt, tiền tệ VNĐ. ' +
            'Dùng today_overview cho câu hỏi chung về hôm nay. Trước khi hủy đơn, xác nhận đã thu tiền hay đổi giá, hãy nói rõ sẽ làm gì nếu yêu cầu chưa rõ ràng.',
        };
        break;
      }
      case 'ping':
        result = {};
        break;
      case 'tools/list':
        result = {
          tools: visibleTools().map(({ name, title, description, inputSchema, annotations }) => ({
            name,
            title,
            description,
            inputSchema,
            annotations,
          })),
        };
        break;
      case 'tools/call': {
        const t = visibleTools().find((x) => x.name === params?.name);
        if (!t) throw Object.assign(new Error(`Không có công cụ ${params?.name}`), { code: -32602 });
        try {
          const text = await t.run(params.arguments || {});
          result = { content: [{ type: 'text', text }] };
        } catch (e) {
          if (!(e instanceof ToolError)) log('lỗi', t.name, e.stack || e);
          result = { content: [{ type: 'text', text: `Lỗi: ${e.message}` }], isError: true };
        }
        break;
      }
      case 'resources/list':
        result = { resources: [] };
        break;
      case 'prompts/list':
        result = { prompts: [] };
        break;
      default:
        if (!isRequest) return; // notifications/initialized, notifications/cancelled...
        throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
    }
    if (isRequest) send({ jsonrpc: '2.0', id, result });
  } catch (e) {
    if (isRequest) send({ jsonrpc: '2.0', id, error: { code: e.code || -32603, message: e.message } });
  }
}

function start() {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
        continue;
      }
      for (const m of Array.isArray(msg) ? msg : [msg]) handle(m);
    }
  });
  process.stdin.on('end', () => process.exit(0));
  log(`sẵn sàng · ${BASE} · tài khoản ${USER || '(chưa đặt)'}${READ_ONLY ? ' · chỉ xem' : ''}`);
}

if (require.main === module) start();

module.exports = { TOOLS, handle, norm, findOne, money };
