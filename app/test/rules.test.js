const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const R = require('../src/rules'), { Store } = require('../src/store');
const rule = { minFollowers: 1000, minPosts: 2, minViews: 100, minDays: 14 }, now = Date.now();

test('đủ điều kiện gắn link', () => {
  const ok = { followers: 1000, posts: 2, views: 100, firstPostAt: now - 15 * R.NGAY };
  assert.equal(R.linkEligibility({ linkRule: rule, stats: ok }, now).ok, true);
  assert.deepEqual(R.linkEligibility({ linkRule: rule, stats: { ...ok, followers: 999 } }, now).missing, ['Người theo dõi: 999/1000']);
  assert.equal(R.linkEligibility({ linkRule: rule, stats: {} }, now).missing.length, 4);
  assert.equal(R.linkEligibility({ linkRule: rule, stats: {}, linkOverride: 'on' }).ok, true);
  assert.equal(R.linkEligibility({ linkRule: rule, stats: ok, linkOverride: 'off' }).ok, false);
});
test('khung giờ trống', () => {
  const c = { id: 'c', slots: ['19:30', '11:00'] }, t = new Date(2026, 11, 24, 12, 0).getTime();
  const a = R.nextSlot(c, [], t); assert.equal(new Date(a).getHours(), 19);
  const b = R.nextSlot(c, [{ channelId: 'c', scheduledAt: a }], t); assert.equal(new Date(b).getDate(), 25); assert.equal(new Date(b).getHours(), 11);
  assert.equal(R.nextSlot({ id: 'c', slots: [] }, [], t), null);
});
test('không đăng dồn khi mở máy trễ', () => {
  const v = (id, h) => ({ id, channelId: 'c', status: 'dalich', scheduledAt: now - h * R.GIO });
  const s = { channels: [{ id: 'c' }], videos: [v('a', 1), v('b', 3), v('cu', 20)] };
  let d = R.duePosts(s, now); assert.deepEqual(d.publish.map(x => x.id), ['b']); assert.deepEqual(d.reschedule.map(x => x.id), ['cu']);
  s.videos.push({ channelId: 'c', status: 'dadang', publishedAt: now - 10 * R.PHUT }); assert.equal(R.duePosts(s, now).publish.length, 0);
  assert.equal(R.duePosts({ channels: [{ id: 'c' }], videos: [{ ...v('x', 1), status: 'choduyet' }] }, now).publish.length, 0);
});
test('câu trả lời an toàn', () => {
  assert.ok(R.safeReply('Dạ giá 99.000đ bạn nhé. Cảm ơn bạn!'));
  for (const x of ['', 'xem http://a.b/c', 'vào shopee.vn/abc', 'a'.repeat(601)]) assert.ok(!R.safeReply(x), x);
  assert.ok(R.safeReply('Xem https://s.vn/1.', ['https://s.vn/1']));
});
test('caption và công khai link', () => {
  const c = R.buildCaption({ caption: 'A', hashtags: ['#bep nho', 'nha'], aiVoice: true }, {}, { aiLabel: true, aiLabelText: 'AI' }, { name: 'B', url: 'https://b' });
  assert.equal(c, 'A\n\nTheo dõi thêm B: https://b\n\nAI\n\n#bepnho #nha');
  assert.match(R.linkComment({ name: 'Kệ', link: 'https://s' }, { disclosure: 'Link tiếp thị' }), /Link tiếp thị$/);
  assert.equal(R.isHttp('javascript:alert(1)'), false);
});
test('lưu trữ: khóa không lộ, file hỏng thì cứu từ bản sao lưu', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tlk-')), cr = { encrypt: s => Buffer.from(s).map(x => x ^ 7), decrypt: b => Buffer.from(b.map(x => x ^ 7)).toString() };
  let s = new Store(dir, cr); s.setSecret('anthropic', 'sk-bi-mat'); s.add('products', { name: 'Kệ' }); s.save();
  assert.ok(!fs.readdirSync(dir).some(f => fs.readFileSync(path.join(dir, f)).includes('sk-bi-mat')));
  fs.writeFileSync(path.join(dir, 'du-lieu.json'), '{hong');
  s = new Store(dir, cr); assert.equal(s.data.products[0].name, 'Kệ'); assert.equal(s.secrets.anthropic, 'sk-bi-mat');
});

test('tỷ lệ 60/30/10', () => {
  const c = { id: 'c', mix: { giatri: 60, review: 30, chotdon: 10 } }, vs = [];
  for (let i = 0; i < 20; i++) vs.push({ channelId: 'c', kind: R.nextKind(c, vs) });
  const n = k => vs.filter(v => v.kind === k).length; assert.deepEqual([n('giatri'), n('review'), n('chotdon')], [12, 6, 2]);
});
test('video tốt nhất', () => {
  const v = (id, views, d) => ({ id, views, channelId: 'c', status: 'dadang', publishedAt: now - d * R.NGAY });
  assert.deepEqual(R.topVideos([v('a', 5, 1), v('b', 9, 2), v('cu', 99, 40), v('0', 0, 1)], 'c', 5, now).map(x => x.id), ['b', 'a']);
});
test('CSV dấu chấm phẩy và dấu nháy', () => {
  const { parseCsv, toCsv } = require('../src/workspace'), t = parseCsv('\ufeffa;b;c;d\r\n1;"x;""y""\nz";;4\r\n');
  assert.equal(t.rows[0].b, 'x;"y"\nz'); assert.deepEqual(parseCsv(toCsv(t)), t);
});
