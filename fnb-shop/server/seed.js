'use strict';
/**
 * Dữ liệu mẫu: danh mục, món, nhóm gia vị/phụ kiện, lịch sử giá vốn, ca làm việc và đơn hàng ~3 tuần gần nhất.
 * Chạy: npm run seed   (xóa dữ liệu bán hàng cũ, GIỮ tài khoản admin & cài đặt)
 */
const fs = require('node:fs');
const path = require('node:path');
const config = require('./config');
const { db, transaction, ensureDefaultAdmin } = require('./db');
const { vnParts, vnToDate, addDays, hhmmToMinutes } = require('./util');

// PRNG cố định để dữ liệu mẫu ổn định giữa các lần chạy
let s = 20261219;
const rand = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const between = (a, b) => a + Math.floor(rand() * (b - a + 1));

const CATEGORY_STYLE = {
  'Cơm & Bún': ['#ff7a45', '#ffb36b'],
  'Ăn vặt': ['#f5a623', '#ffd56b'],
  'Đồ uống': ['#13a89e', '#7be0c3'],
  'Tráng miệng': ['#d6457a', '#ff9ec2'],
};

function placeholderSvg(emoji, [c1, c2]) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="400" height="300">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs>
<rect width="400" height="300" fill="url(#g)"/><circle cx="330" cy="40" r="90" fill="#fff" opacity=".12"/><circle cx="40" cy="280" r="70" fill="#fff" opacity=".12"/>
<text x="200" y="150" font-size="140" text-anchor="middle" dominant-baseline="central">${emoji}</text></svg>`;
}

const MENU = [
  ['Cơm & Bún', [
    ['Cơm tấm sườn bì chả', 'Sườn nướng than hoa, bì, chả trứng, mỡ hành, đồ chua', 45000, 22000, '🍛'],
    ['Bún bò Huế', 'Nước dùng đậm đà sả ớt, bắp bò, giò heo, chả cua', 50000, 24000, '🍜'],
    ['Phở bò tái', 'Bánh phở mềm, bò tái, nước dùng hầm xương 12 tiếng', 55000, 27000, '🍲'],
    ['Cơm gà xối mỡ', 'Đùi gà giòn rụm, cơm chiên nước gà, dưa leo', 45000, 21000, '🍗'],
    ['Mì xào hải sản', 'Tôm, mực, rau cải, sốt dầu hào', 60000, 30000, '🍝', false],
  ]],
  ['Ăn vặt', [
    ['Gỏi cuốn tôm thịt (3 cuốn)', 'Tôm, thịt luộc, bún, rau sống cuốn bánh tráng', 30000, 12000, '🥟'],
    ['Chả giò rế', 'Chả giò giòn rụm nhân thịt, khoai môn (5 cuốn)', 35000, 14000, '🌯'],
    ['Khoai tây chiên', 'Khoai tây chiên giòn, rắc muối bơ', 25000, 9000, '🍟'],
  ]],
  ['Đồ uống', [
    ['Trà sữa trân châu', 'Trà đen pha sữa béo, trân châu đường đen', 35000, 12000, '🧋'],
    ['Cà phê sữa đá', 'Cà phê phin Robusta đậm vị, sữa đặc', 25000, 8000, '☕'],
    ['Trà đào cam sả', 'Trà đào thơm mát, cam tươi, sả', 35000, 11000, '🍑'],
    ['Nước ép cam', 'Cam sành vắt tươi 100%', 30000, 12000, '🍊'],
  ]],
  ['Tráng miệng', [
    ['Chè khúc bạch', 'Khúc bạch phô mai, nhãn, hạnh nhân lát', 30000, 11000, '🍮'],
    ['Bánh flan', 'Bánh flan trứng sữa, caramel, cà phê', 15000, 5000, '🍰'],
  ]],
];

// [tên, type, required, max, [[tên, giá, giá vốn, mặc định]], {categories:[], products:[]}]
const GROUPS = [
  ['Mức độ cay', 'single', 1, 0, [['Không cay', 0], ['Ít cay', 0, 0, 1], ['Cay vừa', 0], ['Cay nhiều', 0]], { categories: ['Cơm & Bún'] }],
  ['Gia vị tùy chỉnh', 'multiple', 0, 0, [['Không hành', 0], ['Không rau thơm', 0], ['Nêm nhạt / ít muối', 0], ['Thêm ớt tươi', 0]], { categories: ['Cơm & Bún', 'Ăn vặt'] }],
  ['Thêm món', 'multiple', 0, 3, [['Trứng ốp la', 7000, 3000], ['Thêm chả', 10000, 4000], ['Thêm thịt', 15000, 7000], ['Thêm cơm/bún', 5000, 1500]], { categories: ['Cơm & Bún'] }],
  ['Nước chấm', 'single', 1, 0, [['Nước mắm chua ngọt', 0, 0, 1], ['Tương đậu phộng', 0], ['Tương ớt', 0]], { products: ['Gỏi cuốn tôm thịt (3 cuốn)', 'Chả giò rế'] }],
  ['Size', 'single', 1, 0, [['Size M', 0, 0, 1], ['Size L', 7000, 2500]], { categories: ['Đồ uống'] }],
  ['Lượng đá', 'single', 0, 0, [['Đá bình thường', 0, 0, 1], ['Ít đá', 0], ['Không đá', 0]], { categories: ['Đồ uống'] }],
  ['Lượng đường', 'single', 0, 0, [['100% đường', 0, 0, 1], ['70% đường', 0], ['50% đường', 0], ['30% đường', 0]], { categories: ['Đồ uống'] }],
  ['Topping', 'multiple', 0, 4, [['Trân châu đen', 5000, 1500], ['Thạch dừa', 5000, 1500], ['Pudding trứng', 8000, 3000], ['Kem cheese', 10000, 4000]], { products: ['Trà sữa trân châu', 'Trà đào cam sả'] }],
  ['Đóng gói mang về', 'single', 0, 0, [['Không cần', 0, 0, 1], ['Hộp giấy', 2000, 1500], ['Túi giữ nhiệt', 5000, 3500]], { categories: ['Cơm & Bún', 'Ăn vặt'] }],
];

const NAMES = ['Anh Minh', 'Chị Lan', 'Anh Tuấn', 'Chị Hương', 'Bạn Nam', 'Chị Thảo', 'Anh Phúc', 'Bạn Vy', 'Anh Khoa', 'Chị Ngọc', 'Bạn Huy', 'Chị Mai'];
const ADDRESSES = ['12 Lê Lợi, Q.1', '45/3 Nguyễn Trãi, Q.5', '88 Võ Văn Tần, Q.3', '201 Điện Biên Phủ, Bình Thạnh', '7 Phan Xích Long, Phú Nhuận'];

function clearData() {
  db.exec(`
    DELETE FROM order_events; DELETE FROM order_item_options; DELETE FROM order_items; DELETE FROM orders;
    DELETE FROM shifts; DELETE FROM cost_history; DELETE FROM product_modifier_groups; DELETE FROM category_modifier_groups;
    DELETE FROM modifier_options; DELETE FROM modifier_groups; DELETE FROM products; DELETE FROM categories;
    DELETE FROM sqlite_sequence WHERE name NOT IN ('admins');
  `);
}

function seed({ reset = false } = {}) {
  ensureDefaultAdmin();
  const { createOrder } = require('./services');
  const today = vnParts().date;
  const firstOfPrevMonth = `${addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7)}-01`;
  const weekAgo = addDays(today, -7);
  const seedDir = path.join(config.UPLOAD_DIR, 'seed');
  fs.mkdirSync(seedDir, { recursive: true });

  const productIds = {};
  const categoryIds = {};
  const costIns = db.prepare(
    `INSERT OR REPLACE INTO cost_history (item_type, item_id, cost, effective_from, period, note) VALUES (?,?,?,?,?,?)`
  );

  // Tài khoản nhân viên mẫu (quyền Tiểu nhị)
  if (!db.prepare("SELECT 1 FROM admins WHERE username = 'tieunhi'").get()) {
    db.prepare("INSERT INTO admins (username, password_hash, role, display_name) VALUES ('tieunhi', ?, 'staff', 'Tiểu nhị 1')").run(
      require('./util').hashPassword('tieunhi123')
    );
  }

  transaction(() => {
    if (reset) clearData();
    MENU.forEach(([cat, items], ci) => {
      const cid = Number(db.prepare('INSERT INTO categories (name, sort_order) VALUES (?, ?)').run(cat, ci + 1).lastInsertRowid);
      categoryIds[cat] = cid;
      items.forEach(([name, desc, price, cost, emoji, available = true], pi) => {
        const file = `p${ci + 1}-${pi + 1}.svg`;
        fs.writeFileSync(path.join(seedDir, file), placeholderSvg(emoji, CATEGORY_STYLE[cat]));
        const pid = Number(
          db
            .prepare(
              'INSERT INTO products (category_id, name, description, price, image, sort_order, available) VALUES (?,?,?,?,?,?,?)'
            )
            .run(cid, name, desc, price, `${config.UPLOAD_URL_PREFIX}/seed/${file}`, pi + 1, available ? 1 : 0).lastInsertRowid
        );
        productIds[name] = pid;
        // Giá vốn theo tháng (từ đầu tháng trước) + một số món tăng giá vốn theo ngày (7 ngày trước)
        costIns.run('product', pid, Math.round(cost * 0.92 / 500) * 500, firstOfPrevMonth, 'month', 'Giá vốn tháng (mẫu)');
        if (pi % 2 === 0) costIns.run('product', pid, cost, weekAgo, 'day', 'Tăng giá nguyên liệu (mẫu)');
        else costIns.run('product', pid, cost, `${today.slice(0, 7)}-01`, 'month', 'Giá vốn tháng này (mẫu)');
      });
    });

    GROUPS.forEach(([name, type, required, max, options, assign], gi) => {
      const gid = Number(
        db
          .prepare('INSERT INTO modifier_groups (name, type, required, max_select, sort_order) VALUES (?,?,?,?,?)')
          .run(name, type, required, max, gi + 1).lastInsertRowid
      );
      options.forEach(([oname, price, cost = 0, def = 0], oi) => {
        const oid = Number(
          db
            .prepare('INSERT INTO modifier_options (group_id, name, price, sort_order, is_default) VALUES (?,?,?,?,?)')
            .run(gid, oname, price, oi + 1, def).lastInsertRowid
        );
        if (cost) costIns.run('option', oid, cost, firstOfPrevMonth, 'month', 'Giá vốn phụ kiện (mẫu)');
      });
      for (const c of assign.categories || [])
        db.prepare('INSERT INTO category_modifier_groups (category_id, group_id) VALUES (?, ?)').run(categoryIds[c], gid);
      for (const p of assign.products || [])
        db.prepare('INSERT INTO product_modifier_groups (product_id, group_id) VALUES (?, ?)').run(productIds[p], gid);
    });
  });

  // ---------- Đơn hàng mẫu 20 ngày gần nhất, theo từng ca ----------
  const { getPublicMenu } = require('./services');
  const menu = getPublicMenu();
  const sellable = menu.products.filter((p) => p.available);
  const templates = [
    { name: 'Ca sáng', start: '06:00', end: '11:00', weight: [2, 5] },
    { name: 'Ca chiều', start: '11:00', end: '17:00', weight: [3, 7] },
    { name: 'Ca tối', start: '17:00', end: '22:30', weight: [3, 8] },
  ];
  const now = new Date();
  const nowMin = vnParts(now).minutes;
  let orderCount = 0;

  function randomItems() {
    const n = between(1, 3);
    const items = [];
    for (let i = 0; i < n; i++) {
      const p = pick(sellable);
      const option_ids = [];
      for (const gid of p.group_ids) {
        const g = menu.groups[gid];
        const opts = g.options.filter((o) => o.available);
        if (g.type === 'single') {
          if (g.required || rand() < 0.4) option_ids.push((rand() < 0.5 && opts.find((o) => o.is_default)) || pick(opts));
        } else if (rand() < 0.45) {
          const k = Math.min(g.max_select || 2, between(1, 2));
          for (const o of [...opts].sort(() => rand() - 0.5).slice(0, k)) option_ids.push(o);
        }
      }
      items.push({
        product_id: p.id,
        qty: rand() < 0.75 ? 1 : between(2, 3),
        option_ids: option_ids.map((o) => o.id),
        note: rand() < 0.12 ? pick(['Làm nhanh giúp mình', 'Để riêng nước dùng', 'Không lấy đũa muỗng', 'Ít dầu mỡ']) : '',
      });
    }
    return items;
  }

  for (let d = 20; d >= 0; d--) {
    const date = addDays(today, -d);
    const weekend = [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());
    for (const t of templates) {
      const sMin = hhmmToMinutes(t.start);
      const eMin = hhmmToMinutes(t.end);
      if (d === 0 && sMin >= nowMin) continue; // ca chưa tới
      const isToday = d === 0;
      const endMin = isToday ? Math.min(eMin, nowMin) : eMin;
      const opened = vnToDate(date, t.start);
      const shiftId = isToday
        ? null
        : Number(
            db
              .prepare(
                `INSERT INTO shifts (name, business_date, opened_at, closed_at, opened_by, closed_by, closing_note)
                 VALUES (?,?,?,?,?,?,?)`
              )
              .run(t.name, date, opened.toISOString(), vnToDate(date, t.end).toISOString(), 'admin', 'admin', 'Dữ liệu mẫu')
              .lastInsertRowid
          );
      const count = between(t.weight[0], t.weight[1]) + (weekend ? 2 : 0);
      const times = Array.from({ length: count }, () => between(sMin, Math.max(sMin, endMin - 1))).sort((a, b) => a - b);
      for (const m of times) {
        const at = new Date(opened.getTime() + (m - sMin) * 60000 + between(0, 59) * 1000);
        if (at > now) continue;
        const fulfillment = pick(['dine_in', 'dine_in', 'takeaway', 'delivery']);
        let status = 'completed';
        let payment = 'paid';
        const r = rand();
        if (isToday && nowMin - m < 90) {
          [status, payment] = pick([
            ['new', 'unpaid'],
            ['pending_payment', 'reported'],
            ['confirmed', 'paid'],
            ['preparing', 'paid'],
            ['completed', 'paid'],
          ]);
        } else if (r < 0.07) {
          [status, payment] = ['cancelled', 'unpaid'];
        }
        const order = createOrder(
          {
            customer_name: pick(NAMES),
            phone: `09${between(10000000, 99999999)}`,
            fulfillment,
            address: fulfillment === 'delivery' ? pick(ADDRESSES) : '',
            table_no: fulfillment === 'dine_in' ? String(between(1, 12)) : '',
            source: fulfillment === 'dine_in' ? 'qr' : 'link',
            note: rand() < 0.1 ? 'Gọi trước khi giao' : '',
            items: randomItems(),
          },
          { at, shift: { shift_id: shiftId, shift_name: t.name }, status, payment_status: payment }
        );
        if (payment === 'reported')
          db.prepare('UPDATE orders SET payment_reported_at = ? WHERE id = ?').run(at.toISOString(), order.id);
        orderCount++;
      }
    }
  }
  return { categories: MENU.length, products: Object.keys(productIds).length, groups: GROUPS.length, orders: orderCount };
}

if (require.main === module) {
  const result = seed({ reset: process.argv.includes('--reset') });
  console.log('✅ Đã nạp dữ liệu mẫu:', result);
}

module.exports = { seed };
