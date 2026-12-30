// Báo cáo từng kênh. Thuần tính toán: thiếu số liệu thì trả null, không bao giờ thay bằng số 0.
const R = require('./rules');
const known = (L, f) => L.map(f).filter(Number.isFinite);
const sum = L => (L.length ? L.reduce((a, b) => a + b, 0) : null);
const avg = L => (L.length ? sum(L) / L.length : null);
const median = L => { if (!L.length) return null; const a = [...L].sort((x, y) => x - y), i = a.length >> 1; return a.length % 2 ? a[i] : (a[i - 1] + a[i]) / 2; };
const ratio = (a, b) => (Number.isFinite(a) && b > 0 ? a / b : null);
const engaged = v => { const m = v.m || {}, k = known(['likes', 'comments', 'shares'], x => m[x]); return k.length === 3 ? sum(k) : null; };
const CHO = ['moi', 'choduyet', 'cannguoi'];

function videoRow(v, products = [], all = [], now) {
  const m = v.m || {}, e = engaged(v);
  return { id: v.id, title: v.title, kind: v.kind, product: products.find(p => p.id === v.productId)?.name || '', publishedAt: v.publishedAt, url: v.url || '', seconds: v.seconds || null, linked: v.link === 'dagan', imported: !!v.imported, hot: R.breakout(v, all, now)?.times ?? null, statsAt: v.statsAt || null,
    views: v.views ?? null, reach: m.reach ?? null, likes: m.likes ?? null, comments: m.comments ?? null, shares: m.shares ?? null, follows: m.follows ?? null, avgSec: m.avgSec ?? null,
    engagement: ratio(e, v.views), watched: ratio(m.avgSec, v.seconds) };
}
function group(rows, key) {
  const g = {}; for (const r of rows) (g[key(r)] ||= []).push(r);
  return Object.entries(g).map(([k, L]) => ({ key: k, posts: L.length, avgViews: avg(known(L, x => x.views)), engagement: avg(known(L, x => x.engagement)), watched: avg(known(L, x => x.watched)) })).sort((a, b) => (b.avgViews ?? -1) - (a.avgViews ?? -1));
}

function channelReport(c, data, { days = 28, now = Date.now(), stock = 0, connected = false } = {}) {
  const from = now - days * R.NGAY, s = c.stats || {}, h = c.history || [], page = connected ? c.page?.[days === 7 ? 'week' : days === 28 ? 'days_28' : ''] || {} : {};
  const base = [...h].reverse().find(x => x.t <= from) || h[0], last = h.at(-1);
  const covered = base && last ? Math.min(days, (last.t - base.t) / R.NGAY) : 0, hasGrowth = covered >= 0.8;
  const rows = data.videos.filter(v => v.channelId === c.id && v.status === 'dadang' && v.publishedAt > from).map(v => videoRow(v, data.products, data.videos, now)).sort((a, b) => b.publishedAt - a.publishedAt);
  const cm = data.comments.filter(x => x.channelId === c.id && x.t > from), sales = (data.sales || []).filter(x => x.channelId === c.id && x.day > R.dayKey(from) && x.day <= R.dayKey(now));
  const waiting = data.comments.filter(x => x.channelId === c.id && CHO.includes(x.status)).length, replied = cm.filter(x => x.status === 'datraloi').length, need = cm.filter(x => x.status !== 'boqua').length;
  const series = h.filter(x => x.t > from || x === base).map((x, i, a) => ({ day: x.day, t: x.t, followers: x.followers, views: i ? Math.max(0, x.views - a[i - 1].views) : null, gap: i ? Math.max(1, Math.round((x.t - a[i - 1].t) / R.NGAY)) : 0 }));
  const newViews = hasGrowth ? Math.max(0, last.views - base.views) : null, newFollowers = hasGrowth ? last.followers - base.followers : null;
  const orders = sum(known(sales, x => x.orders)), clicks = sum(known(sales, x => x.clicks)), commission = sum(known(sales, x => x.commission));
  const mixTotal = Object.values(c.mix || {}).reduce((a, b) => a + b, 0) || 1, link = R.linkEligibility(c, now);
  const r = {
    id: c.id, name: c.name, code: c.code, platform: c.platform, connected, updatedAt: s.updatedAt || null, insightError: c.insightError || '', covered: Math.round(covered * 10) / 10,
    followers: s.updatedAt ? s.followers || 0 : null, totalViews: s.updatedAt ? s.views || 0 : null, newFollowers, newViews,
    kpi: { followers: Math.round((c.kpi?.followers || 0) * days / 7), views: Math.round((c.kpi?.views || 0) * days / 7), posts: Math.round((c.slots || []).length * days) },
    posts: rows.length, avgViews: avg(known(rows, x => x.views)), reach: sum(known(rows, x => x.reach)), likes: sum(known(rows, x => x.likes)), comments: sum(known(rows, x => x.comments)), shares: sum(known(rows, x => x.shares)), videoFollows: sum(known(rows, x => x.follows)),
    engagement: ratio(sum(known(rows.filter(x => x.engagement != null), x => x.engagement * x.views)), sum(known(rows.filter(x => x.engagement != null), x => x.views))),
    avgSec: avg(known(rows, x => x.avgSec)), watched: avg(known(rows, x => x.watched)),
    pageViewers: page.viewers ?? null, pageVisits: page.visits ?? null, unfollows: page.unfollows ?? null,
    inbox: { received: cm.length, replied, waiting, rate: ratio(replied, need), hours: median(known(cm.filter(x => x.repliedAt), x => (x.repliedAt - x.t) / R.GIO)) },
    linked: rows.filter(x => x.linked).length, link, stock, clicks, orders, commission, conversion: ratio(orders, clicks), perThousand: hasGrowth && commission != null ? ratio(commission * 1000, newViews) : null,
    mix: Object.keys(R.KINDS).map(k => ({ kind: k, posts: rows.filter(x => x.kind === k).length, share: ratio(rows.filter(x => x.kind === k).length, rows.length), target: (c.mix?.[k] || 0) / mixTotal })),
    byKind: group(rows, x => x.kind || 'khac'), byHour: group(rows, x => String(new Date(x.publishedAt).getHours()).padStart(2, '0') + ':00'), byProduct: group(rows.filter(x => x.product), x => x.product), videos: rows, series,
  };
  r.todo = todo(r, days, data.settings?.minStock ?? 5, now);
  return r;
}

// Chấm từng kênh theo các bài đăng trước 2 đến 60 ngày. Chỉ là gợi ý, app không tự dừng kênh nào.
const MIN_POSTS = 8, MIN_PAUSE = 20;
function grades(channels, data, now = Date.now()) {
  const g = {}, n = x => Math.round(x).toLocaleString('vi-VN');
  for (const c of channels) {
    const all = data.videos.filter(v => v.channelId === c.id && v.status === 'dadang' && Number.isFinite(v.views)), L = all.filter(v => now - v.publishedAt >= 2 * R.NGAY && now - v.publishedAt < 60 * R.NGAY).sort((a, b) => a.publishedAt - b.publishedAt).map(v => v.views), h = L.length >> 1;
    const old = R.middle(L.slice(0, h)); g[c.id] = { platform: c.platform, posts: L.length, usual: R.middle(L), trend: L.length >= MIN_POSTS && old > 0 ? R.middle(L.slice(-h)) / old : null, hot: all.filter(v => R.breakout(v, all, now)).length };
  }
  for (const x of Object.values(g)) {
    const peers = Object.values(g).filter(y => y !== x && y.platform === x.platform && y.posts >= MIN_POSTS), peer = peers.length >= 2 ? R.middle(peers.map(y => y.usual)) : null, dir = x.trend == null ? '' : x.trend >= 1.2 ? ', đang tăng' : x.trend <= 0.8 ? ', đang giảm' : ', đi ngang', base = `Mức xem thường ngày ${n(x.usual || 0)}${dir}.`;
    const set = (level, reason) => Object.assign(x, { level, reason });
    if (x.posts < MIN_POSTS) set('chuadu', `Mới có ${x.posts} bài đủ 2 ngày tuổi, cần ${MIN_POSTS} bài mới chấm được.`);
    else if ((x.hot || peer && x.usual >= 2 * peer) && !(x.trend < 0.7)) set('donsuc', `${base} ${x.hot ? `Có ${x.hot} bài bật trong 30 ngày.` : `Gấp ${(x.usual / peer).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} lần các kênh cùng nền tảng.`} Nên làm tiếp chủ đề đang chạy tốt.`);
    else if (x.posts >= MIN_PAUSE && !x.hot && peer && x.usual < peer / 2 && !(x.trend > 1.1)) set('tamdung', `${base} Chưa bằng nửa các kênh cùng nền tảng (${n(peer)}) sau ${x.posts} bài. Nên tạm dừng, dồn công cho kênh khác hoặc đổi hẳn chủ đề.`);
    else set('theodoi', `${base} Tiếp tục đăng và thử cách mở đầu khác.`);
  }
  return g;
}

// Những việc nên làm, rút thẳng từ số liệu ở trên.
function todo(r, days, minStock, now) {
  const L = [], add = (level, text) => L.push({ level, text }), full = r.covered >= days * 0.8, n = x => Math.round(x).toLocaleString('vi-VN');
  if (r.inbox.waiting) add('gap', `${r.inbox.waiting} bình luận đang chờ xử lý.`);
  if (r.insightError) add('gap', `Chưa đọc được số liệu chi tiết: ${r.insightError}`);
  if (!r.connected && (!r.updatedAt || now - r.updatedAt > 7 * R.NGAY)) add('gap', r.updatedAt ? 'Số liệu nhập tay đã quá 7 ngày.' : 'Chưa có số liệu. Kênh này cần anh nhập tay.');
  if (r.stock < minStock) add('nen', `Kho còn ${r.stock} video, dưới mức ${minStock}.`);
  if (full && r.kpi.followers && r.newFollowers < r.kpi.followers) add('nen', `Theo dõi mới đạt ${n(r.newFollowers)}/${n(r.kpi.followers)} so với mục tiêu.`);
  if (full && r.kpi.views && r.newViews < r.kpi.views) add('nen', `Lượt xem mới đạt ${n(r.newViews)}/${n(r.kpi.views)} so với mục tiêu.`);
  if (r.posts >= 10) for (const m of r.mix) if (Math.abs(m.share - m.target) > 0.15) add('nen', `${R.KINDS[m.kind]} chiếm ${Math.round(m.share * 100)}% số bài, mục tiêu ${Math.round(m.target * 100)}%.`);
  if (r.posts >= 5 && r.watched != null && r.watched < 0.4) add('nen', `Người xem chỉ xem ${Math.round(r.watched * 100)}% độ dài video. Nên rút ngắn hoặc đổi cách mở đầu.`);
  // Chỉ so khung giờ khi mỗi khung có từ 3 bài, tránh kết luận từ một video ăn may.
  const hrs = r.byHour.filter(x => x.posts >= 3 && x.avgViews != null); if (hrs.length > 1 && hrs[0].avgViews > hrs.at(-1).avgViews * 1.5) add('nen', `Khung ${hrs[0].key} có lượt xem trung bình cao hơn khung ${hrs.at(-1).key} (${n(hrs[0].avgViews)} so với ${n(hrs.at(-1).avgViews)}).`);
  return L;
}

const HEAD = [['Kênh', 'name'], ['Đánh giá', r => ({ donsuc: 'Dồn sức', theodoi: 'Theo dõi thêm', tamdung: 'Nên tạm dừng' })[r.grade?.level] || 'Chưa đủ số liệu'], ['Hệ kênh', 'code'], ['Nền tảng', 'platform'], ['Người theo dõi', 'followers'], ['Theo dõi mới', 'newFollowers'], ['Lượt xem mới', 'newViews'], ['Số ngày có số liệu', 'covered'], ['Bài đã đăng', 'posts'], ['Lượt xem TB mỗi bài', 'avgViews'], ['Tiếp cận (cộng từng video)', 'reach'], ['Thích', 'likes'], ['Bình luận trên bài', 'comments'], ['Chia sẻ', 'shares'], ['Tỷ lệ tương tác %', r => r.engagement == null ? null : r.engagement * 100], ['Xem TB (giây)', 'avgSec'], ['Xem TB (% độ dài)', r => r.watched == null ? null : r.watched * 100], ['Bình luận chờ xử lý', r => r.inbox.waiting], ['Tỷ lệ trả lời %', r => r.inbox.rate == null ? null : r.inbox.rate * 100], ['Kho video', 'stock'], ['Bài đã gắn link', 'linked'], ['Lượt bấm link', 'clicks'], ['Đơn hàng', 'orders'], ['Hoa hồng (đ)', 'commission']];
const VHEAD = [['Kênh', 'channel'], ['Tiêu đề', 'title'], ['Ngày đăng', r => R.dayKey(r.publishedAt)], ['Loại', r => R.KINDS[r.kind] || ''], ['Sản phẩm', 'product'], ['Dài (giây)', 'seconds'], ['Lượt xem', 'views'], ['Tiếp cận', 'reach'], ['Thích', 'likes'], ['Bình luận', 'comments'], ['Chia sẻ', 'shares'], ['Theo dõi từ video', 'follows'], ['Tỷ lệ tương tác %', r => r.engagement == null ? null : r.engagement * 100], ['Xem TB (giây)', 'avgSec'], ['Nguồn', r => r.imported ? 'Đăng ngoài app' : 'Từ app'], ['Link bài', 'url']];
// Chữ bắt đầu bằng = + - @ được thêm dấu nháy để Excel không hiểu thành công thức.
const cell = (x, dec) => x == null ? '' : typeof x === 'number' ? String(Math.round(x * 10) / 10).replace('.', dec) : /^[=+\-@\t\r]/.test(x) ? "'" + x : String(x);
const sheet = (head, rows, dec) => ({ head: head.map(h => h[0]), rows: rows.map(r => Object.fromEntries(head.map(([t, k]) => [t, cell(typeof k === 'function' ? k(r) : r[k], dec)]))) });
// Excel tiếng Việt dùng dấu phẩy thập phân và ngăn cột bằng chấm phẩy; Excel tiếng Anh thì ngược lại.
const sheets = (reports, dec = ',') => ({ kenh: sheet(HEAD, reports, dec), video: sheet(VHEAD, reports.flatMap(r => r.videos.map(v => ({ ...v, channel: r.name }))), dec) });
module.exports = { grades, channelReport, sheets };
