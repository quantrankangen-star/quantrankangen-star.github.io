'use strict';
/**
 * Kiểm thử giao diện end-to-end bằng Playwright (tùy chọn, không nằm trong `npm test`).
 *   1) npm start  (server chạy ở cổng 3000, hoặc đặt BASE_URL)
 *   2) npm i -D playwright && npx playwright install chromium   (nếu máy chưa có)
 *   3) node tests/e2e-ui.js
 * Lưu ý: script tạo dữ liệu thật (đơn, nhóm tùy chọn, giá vốn) trong DB đang chạy – dùng trên dữ liệu mẫu.
 */
const assert = require('node:assert/strict');
const { chromium, devices } = require('playwright');

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const USER = process.env.ADMIN_USER || 'admin';
const PASS = process.env.ADMIN_PASS || 'admin123';
const results = [];
const step = async (name, fn) => {
  try {
    await fn();
    results.push(['✅', name]);
  } catch (e) {
    results.push(['❌', `${name}: ${e.message}`]);
  }
};

(async () => {
  const browser = await chromium.launch();
  const errors = [];

  // ---------- Admin ----------
  const admin = await browser.newPage({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
  admin.on('pageerror', (e) => errors.push(`admin: ${e.message}`));
  await admin.goto(`${BASE}/admin`);
  await admin.fill('[name=username]', USER);
  await admin.fill('[name=password]', PASS);
  await admin.click('button:has-text("Đăng nhập")');
  await admin.waitForSelector('#page-title');
  const token = await admin.evaluate(() => localStorage.getItem('fnb_admin_token'));
  const api = (path, method = 'GET', body) =>
    admin.evaluate(async ([p, m, b, t]) => (await fetch(`/api/admin${p}`, { method: m, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: b ? JSON.stringify(b) : undefined })).json(), [path, method, body, token]);

  // Nhóm bắt buộc KHÔNG có mặc định, gán cho Bánh flan (để test chặn đặt món khi chưa chọn)
  const menu0 = await (await fetch(`${BASE}/api/menu`)).json();
  const flan = menu0.products.find((p) => p.name === 'Bánh flan');
  const grp = await api('/modifier-groups', 'POST', { name: 'Kiểu ăn E2E', type: 'single', required: true, product_ids: [flan.id], options: [{ name: 'Ăn liền', price: 0 }, { name: 'Thêm caramel', price: 3000, cost: 1000 }] });

  await step('Thêm lựa chọn phụ kiện qua giao diện admin', async () => {
    await admin.goto(`${BASE}/admin#/modifiers`);
    const card = admin.locator(`[data-group="${grp.id}"]`);
    await card.locator('[data-new="name"]').fill('Thêm kem tươi');
    await card.locator('[data-new="price"]').fill('6000');
    await card.locator('[data-new="cost"]').fill('2500');
    await card.locator('[data-add-opt]').click();
    await admin.waitForSelector(`[data-group="${grp.id}"] input[value="Thêm kem tươi"]`);
  });

  // ---------- Khách hàng (điện thoại) ----------
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`customer: ${e.message}`));
  let code;
  await step('Mở menu qua QR bàn (?table=7&source=qr), tìm kiếm & lọc danh mục', async () => {
    await page.goto(`${BASE}/?table=7&source=qr`);
    await page.waitForSelector('.product');
    assert.match(await page.textContent('.table-pill'), /Bàn 7/);
    await page.click('.chip:has-text("Tráng miệng")');
    assert.equal(await page.locator('.menu-section').count(), 1);
    await page.click('.chip:has-text("Tất cả")');
    await page.fill('#q', 'flan');
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.product').count(), 1);
  });
  await step('Chặn thêm món khi chưa chọn nhóm bắt buộc; chọn phụ kiện có phí cập nhật giá', async () => {
    await page.click('.product');
    await page.waitForSelector('.sheet.show');
    await page.click('#sheet-add');
    assert.match(await page.textContent(`[data-err="${grp.id}"]`), /Vui lòng chọn/);
    await page.click('text=Thêm caramel');
    await page.click('[data-qty="1"]');
    assert.match(await page.textContent('#sheet-add'), /36\.000đ/); // (15.000 + 3.000) × 2
    await page.fill('#item-note', 'Không đường');
    await page.click('#sheet-add');
    await page.waitForSelector('.cart-bar');
  });
  await step('Giỏ hàng: tăng số lượng, tạm tính đúng, đặt hàng → màn hình VietQR', async () => {
    await page.click('.cart-bar');
    await page.click('[data-act="inc"]');
    assert.equal(await page.textContent('#cart-total'), '54.000đ');
    await page.fill('[name=customer_name]', 'Khách E2E');
    await page.fill('[name=phone]', '0911222333');
    await page.click('#place');
    await page.waitForSelector('#pay-card');
    code = page.url().split('/order/')[1];
    assert.match(code, /^DH[A-Z0-9]{6}$/);
    assert.equal(await page.textContent('.pay-amount .amt'), '54.000đ');
    assert.ok((await page.textContent('#pay-card')).includes(code));
    assert.equal(await page.locator('#qr-img').count(), 1);
  });
  await step('Khách bấm "Tôi đã chuyển khoản" → chờ duyệt', async () => {
    await page.click('#paid-btn');
    await page.waitForSelector('.status-banner.warn');
  });

  await step('Màn hình quản trị đổ chuông "Tiểu nhị..." khi có đơn và tắt khi bấm Đã nhận', async () => {
    await admin.waitForSelector('#ring-overlay.show', { timeout: 15000 });
    assert.match(await admin.textContent('#ring-overlay'), new RegExp(code));
    await admin.click('[data-ring=ack]');
    await admin.waitForSelector('#ring-overlay.show', { state: 'detached', timeout: 3000 }).catch(() => {});
    assert.equal(await admin.locator('#ring-overlay.show').count(), 0);
  });

  await step('Admin thấy đơn, xác nhận đã thu tiền → Đang làm → Hoàn thành; khách thấy cập nhật', async () => {
    await admin.goto(`${BASE}/admin#/orders`);
    await admin.waitForSelector('#tabs .chip');
    if (await admin.locator('#ring-overlay.show').count()) await admin.click('[data-ring=mute]'); // chuông "khách báo đã CK"
    await admin.fill('#f-q', code);
    await admin.click('#tabs [data-st="all"]');
    const card = admin.locator('.order-card', { hasText: code });
    await card.waitFor();
    assert.match(await card.textContent(), /Khách báo đã CK/);
    assert.match(await card.textContent(), /Thêm caramel/);
    for (const label of ['Xác nhận đã thu tiền', 'Bắt đầu làm', 'Hoàn thành']) {
      await card.locator(`button:has-text("${label}")`).click();
      await admin.waitForTimeout(400);
    }
    assert.match(await card.textContent(), /Hoàn thành/);
    await page.reload();
    await page.waitForSelector('.status-banner.ok');
  });

  const dismissRing = async () => {
    if (await admin.locator('#ring-overlay.show').count()) await admin.click('[data-ring=mute]');
  };
  await dismissRing();
  await step('Cập nhật giá vốn theo bảng (theo tháng) và xem lịch sử', async () => {
    await admin.goto(`${BASE}/admin#/costs`);
    await admin.click('label:has([name=mode][value=month]) span');
    await admin.waitForTimeout(500);
    const row = admin.locator('tr', { hasText: 'Bánh flan' }).first();
    const newCost = 5000 + Math.floor(Math.random() * 20) * 100;
    await row.locator('[data-cost]').fill(String(newCost));
    await admin.click('#c-save');
    await admin.waitForTimeout(500);
    assert.match(await row.textContent(), /tháng/);
    await row.locator('[data-hist]').click();
    await admin.waitForSelector('.modal');
    assert.ok((await admin.textContent('.modal')).includes(newCost.toLocaleString('vi-VN').replace(/,/g, '.')));
  });

  await step('Báo cáo theo ngày / tháng / ca + xuất CSV', async () => {
    await admin.goto(`${BASE}/admin#/reports`);
    await admin.waitForSelector('.kpi');
    await admin.click('[data-mode=month]');
    await admin.waitForTimeout(500);
    await admin.click('[data-mode=shift]');
    await admin.waitForTimeout(500);
    assert.ok(await admin.locator('.chart').count());
    const [dl] = await Promise.all([admin.waitForEvent('download'), admin.click('#exp-items')]);
    assert.match(dl.suggestedFilename(), /\.csv$/);
    const [dl2] = await Promise.all([admin.waitForEvent('download'), admin.click('#exp-sum')]);
    assert.match(dl2.suggestedFilename(), /tong-hop/);
  });

  await step('Tạo QR theo bàn & copy link menu', async () => {
    await admin.goto(`${BASE}/admin#/qr`);
    await admin.waitForSelector('#t-grid .qr-card');
    assert.ok((await admin.locator('#t-grid .qr-card').count()) >= 6);
    assert.ok((await admin.getAttribute('#qr-general', 'src')).startsWith('data:image/png'));
  });

  await api(`/modifier-groups/${grp.id}`, 'DELETE');
  await browser.close();
  console.log(results.map((r) => r.join(' ')).join('\n'));
  if (errors.length) console.log('Lỗi JS trên trang:', errors);
  process.exit(results.some((r) => r[0] === '❌') || errors.length ? 1 : 0);
})();
