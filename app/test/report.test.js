const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const { channelReport, sheets } = require('../src/report'), R = require('../src/rules'), { Store } = require('../src/store'), { Engine } = require('../src/engine'), { Facebook } = require('../src/facebook');
const now = new Date(2026, 11, 24, 12).getTime(), D = n => now - n * R.NGAY, h = (d, followers, views) => ({ day: R.dayKey(D(d)), t: D(d), followers, views });
const ch = (x = {}) => ({ id: 'c', name: 'Bếp', platform: 'facebook', slots: ['11:00'], kpi: { followers: 100, views: 1000 }, mix: { giatri: 60, review: 30, chotdon: 10 }, stats: { followers: 1300, views: 9000, updatedAt: now }, history: [h(30, 1000, 2000), h(7, 1200, 7000), h(3, 1250, 8000), h(0, 1300, 9000)], ...x });
const post = (id, x) => ({ id, channelId: 'c', status: 'dadang', title: id, kind: 'giatri', seconds: 20, publishedAt: D(1), ...x }), data = x => ({ videos: [], comments: [], sales: [], products: [], ...x });

test('tăng trưởng theo kỳ, mục tiêu quy đổi theo số ngày', () => {
  const a = channelReport(ch(), data(), { days: 7, now }), b = channelReport(ch(), data(), { days: 28, now });
  assert.deepEqual([a.newFollowers, a.newViews, a.kpi.followers], [100, 2000, 100]); assert.deepEqual([b.newFollowers, b.newViews, b.kpi.followers], [300, 7000, 400]);
  assert.deepEqual(a.series.map(x => x.views), [null, 1000, 1000]); assert.deepEqual(a.series.map(x => x.gap), [0, 4, 3]);
});
test('thiếu số liệu thì để trống, không thành 0', () => {
  const r = channelReport(ch({ history: [h(0, 5000, 90000)] }), data({ videos: [post('a', {}), post('b', { views: 100, m: { likes: 5 } })] }), { days: 7, now });
  assert.deepEqual([r.newFollowers, r.newViews, r.engagement, r.watched, r.orders, r.commission, r.conversion], Array(7).fill(null)); assert.equal(r.avgViews, 100);
  assert.equal(channelReport(ch({ stats: { followers: 0 }, history: [] }), data(), { now }).followers, null);
});
test('tương tác, thời gian xem, bình luận, đơn hàng', () => {
  const m = { likes: 8, comments: 1, shares: 1, avgSec: 10 };
  const r = channelReport(ch(), data({ videos: [post('a', { views: 100, m }), post('b', { views: 900, m, kind: 'review' }), post('cu', { views: 1, publishedAt: D(50) })],
    comments: [{ channelId: 'c', t: D(1), status: 'datraloi', repliedAt: D(1) + 2 * R.GIO }, { channelId: 'c', t: D(1), status: 'cannguoi' }, { channelId: 'c', t: D(1), status: 'boqua' }],
    sales: [{ channelId: 'c', day: R.dayKey(D(1)), clicks: 50, orders: 2, commission: 30000 }, { channelId: 'c', day: R.dayKey(D(40)), orders: 9 }, { channelId: 'khac', day: R.dayKey(D(1)), orders: 9 }] }), { days: 28, now });
  assert.equal(r.posts, 2); assert.equal(r.engagement, 0.02); assert.equal(r.watched, 0.5); assert.deepEqual([r.inbox.rate, r.inbox.hours, r.inbox.waiting], [0.5, 2, 1]);
  assert.deepEqual([r.orders, r.conversion], [2, 0.04]); assert.equal(Math.round(r.perThousand), 4286); assert.equal(r.byKind[0].key, 'review');
  const s = sheets([{ ...r, name: '=HACK()' }]); assert.equal(s.kenh.rows[0]['Kênh'], "'=HACK()"); assert.equal(s.video.rows.length, 2); assert.equal(s.kenh.rows[0]['Tỷ lệ tương tác %'], '2');
});
test('một chỉ số bị Meta bỏ thì vẫn đọc được các chỉ số còn lại', async () => {
  let calls = 0; const fb = new Facebook({ fetchImpl: async u => { calls++; const L = new URL(u).searchParams.get('metric').split(','); const bad = L.includes('post_impressions_unique');
    const val = { fb_reels_total_plays: 50, post_video_avg_time_watched: 6500, post_video_followers: 3, post_video_likes_by_reaction_type: { REACTION_LIKE: 4, REACTION_LOVE: 1 }, post_video_social_actions: { COMMENT: 2 } };
    return { ok: !bad, status: bad ? 400 : 200, json: async () => bad ? { error: { code: 100, message: '(#100) The value must be a valid insights metric' } } : { data: L.map(name => ({ name, values: [{ value: val[name] }] })) } }; } });
  const r = await fb.reel('V', 't'); assert.deepEqual([r.plays, r.reach, r.avgSec, r.follows, r.likes, r.comments, r.shares], [50, undefined, 6.5, 3, 5, 2, 0]);
  calls = 0; await fb.reel('V', 't'); assert.equal(calls, 1);
});
test('hết hạn lưu thì xóa, người xem yêu cầu thì xóa cả bản sao lưu', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tlk-')), s = new Store(dir, { encrypt: x => Buffer.from(x), decrypt: String }), e = new Engine({ store: s, videoDir: dir });
  s.data.comments.push({ id: '1', from: 'Lan Anh', text: 'a', t: D(1) }, { id: '2', from: 'Minh', text: 'b', t: D(400) }, { id: '3', from: 'Minh', text: 'c', t: D(2) }); s.data.channels.push({ id: 'c', history: [h(800, 1, 1), h(1, 2, 2)] }); s.data.videos.push(post('cu', { views: 5, m: {}, publishedAt: D(800) })); s.save(); s.save();
  fs.writeFileSync(path.join(dir, `du-lieu.json.hong-${D(40)}`), 'Lan Anh');
  e.purge(now); assert.deepEqual(s.data.comments.map(x => x.id), ['1', '3']); assert.equal(s.data.channels[0].history.length, 1); assert.equal(s.data.videos[0].views, undefined);
  assert.equal(e.forget(' lan anh '), 1); assert.equal(s.data.forgotten[0].id, '1'); for (const f of fs.readdirSync(dir)) assert.ok(!fs.readFileSync(path.join(dir, f), 'utf8').includes('Lan Anh'), f);
});
test('bài bật: so với mức thường ngày của chính kênh', () => {
  const L = [400, 500, 600, 500, 500].map((views, i) => post('n' + i, { views, publishedAt: D(5 + i) })), v = post('x', { views: 1600 });
  assert.equal(R.breakout(v, [...L, v], now).usual, 500); assert.equal(R.breakout({ ...v, views: 900 }, L, now), null); assert.equal(R.breakout(v, L.slice(1), now), null); assert.equal(R.breakout({ ...v, publishedAt: D(40) }, L, now), null);
});
test('chấm kênh: đủ bài mới chấm, chỉ khuyên dừng khi có kênh khác để so', () => {
  const { grades } = require('../src/report'), mk = (id, n, f) => [...Array(n)].map((_, i) => post(id + i, { channelId: id, views: f(i), publishedAt: D(3 + i) })), C = ids => ids.map(id => ({ id, platform: 'facebook' }));
  const videos = [...mk('tot', 20, () => 5000), ...mk('vua', 20, () => 1500), ...mk('vua2', 20, () => 1600), ...mk('kem', 20, () => 300), ...mk('moi', 3, () => 9), ...mk('len', 20, i => i < 10 ? 600 : 200)], g = grades(C(['tot', 'vua', 'vua2', 'kem', 'moi', 'len']), { videos }, now);
  assert.deepEqual(Object.values(g).map(x => x.level), ['donsuc', 'theodoi', 'theodoi', 'tamdung', 'chuadu', 'theodoi']); assert.equal(g.len.trend, 3);
  assert.equal(grades(C(['kem']), { videos }, now).kem.level, 'theodoi');
});
