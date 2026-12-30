// Các luật thuần (không đụng mạng, không đụng ổ đĩa) để dễ kiểm thử.
const PHUT = 60000, GIO = 60 * PHUT, NGAY = 24 * GIO;

// Kênh đã đủ điều kiện gắn link sản phẩm chưa?
function linkEligibility(channel, now = Date.now()) {
  if (channel.linkOverride === 'on') return { ok: true, missing: [], manual: true };
  if (channel.linkOverride === 'off') return { ok: false, missing: ['Đang tắt bằng tay'], manual: true };
  const r = channel.linkRule || {}, s = channel.stats || {}, missing = [];
  const need = (label, have, want) => { if ((have || 0) < (want || 0)) missing.push(`${label}: ${have || 0}/${want}`); };
  need('Người theo dõi', s.followers, r.minFollowers);
  need('Bài đã đăng', s.posts, r.minPosts);
  need('Tổng lượt xem', s.views, r.minViews);
  need('Số ngày hoạt động', s.firstPostAt ? Math.floor((now - s.firstPostAt) / NGAY) : 0, r.minDays);
  return { ok: missing.length === 0, missing, manual: false };
}

// Tìm khung giờ trống kế tiếp của kênh (giờ của máy tính).
function nextSlot(channel, videos, now = Date.now()) {
  const taken = new Set(videos.filter(v => v.channelId === channel.id && v.scheduledAt).map(v => v.scheduledAt));
  const slots = [...(channel.slots || [])].sort();
  if (!slots.length) return null;
  const base = new Date(now);
  for (let d = 0; d < 366; d++) for (const s of slots) {
    const [h, m] = s.split(':').map(Number);
    const t = new Date(base.getFullYear(), base.getMonth(), base.getDate() + d, h, m).getTime();
    if (t > now + 5 * PHUT && !taken.has(t)) return t;
  }
  return null;
}

// Chọn các video đến giờ đăng. Mỗi kênh tối đa 1 bài một lượt, cách nhau ít nhất 30 phút,
// để máy tắt lâu rồi mở lại không đăng dồn dập. Bài trễ quá 12 giờ thì xếp lại lịch.
function duePosts(state, now = Date.now()) {
  const publish = [], reschedule = [];
  for (const c of state.channels) {
    const mine = state.videos.filter(v => v.channelId === c.id);
    const last = Math.max(0, ...mine.map(v => v.publishedAt || 0));
    const due = mine.filter(v => v.status === 'dalich' && !v.tay && v.scheduledAt && v.scheduledAt <= now)
      .sort((a, b) => a.scheduledAt - b.scheduledAt);
    const fresh = due.filter(v => now - v.scheduledAt <= 12 * GIO);
    reschedule.push(...due.filter(v => now - v.scheduledAt > 12 * GIO));
    const day = mine.filter(v => now - (v.publishedAt || 0) < NGAY).length; // Facebook cho tối đa 30 Reels mỗi 24 giờ, chừa một ít
    if (fresh.length && day < 25 && now - last >= 30 * PHUT) publish.push(fresh[0]);
  }
  return { publish, reschedule };
}

function buildCaption(video, channel, settings, sister) {
  const tags = [...new Set([...(video.hashtags || []), ...(channel.hashtags || [])].map(t => '#' + String(t).replace(/^#+/, '').replace(/\s+/g, '').toLowerCase()))].slice(0, 10).join(' ');
  return [video.caption, sister && `Theo dõi thêm ${sister.name}: ${sister.url}`,
    settings.aiLabel && (video.aiVoice || video.aiImage) && settings.aiLabelText, tags].filter(Boolean).join('\n\n');
}

// Tỷ lệ nội dung nuôi kênh: chọn loại đang thiếu nhất so với tỷ lệ đặt ra.
const KINDS = { giatri: 'Giá trị, giải trí', review: 'Review, so sánh', chotdon: 'Chốt đơn' };
function nextKind(channel, videos) {
  const mix = channel.mix || { giatri: 60, review: 30, chotdon: 10 }, mine = videos.filter(v => v.channelId === channel.id && v.kind);
  const sum = Object.values(mix).reduce((a, b) => a + b, 0) || 1;
  return Object.keys(KINDS).map(k => [k, (mix[k] || 0) / sum * (mine.length + 1) - mine.filter(v => v.kind === k).length]).sort((a, b) => b[1] - a[1])[0][0];
}
// So sánh 7 ngày gần nhất với mục tiêu, từ các mốc số liệu chụp mỗi ngày.
function weekly(channel, videos, comments, now = Date.now()) {
  const from = now - 7 * NGAY, h = channel.history || [], base = [...h].reverse().find(x => x.t <= from) || h[0], s = channel.stats || {};
  return { posts: videos.filter(v => v.channelId === channel.id && v.publishedAt > from).length, comments: comments.filter(c => c.channelId === channel.id && c.t > from).length,
    views: base ? Math.max(0, (s.views || 0) - base.views) : null, followers: base ? (s.followers || 0) - base.followers : null };
}
// Video nhiều lượt xem nhất trong 30 ngày.
const topVideos = (videos, channelId, n = 5, now = Date.now()) => videos.filter(v => v.status === 'dadang' && v.views > 0 && now - v.publishedAt < 30 * NGAY && (!channelId || v.channelId === channelId)).sort((a, b) => b.views - a.views).slice(0, n);
const middle = L => { const a = [...L].sort((x, y) => x - y), i = a.length >> 1; return a.length ? (a.length % 2 ? a[i] : (a[i - 1] + a[i]) / 2) : null; };
// Bài đang bật: từ 1.000 lượt xem và gấp 3 lần mức thường ngày của chính kênh đó.
// Mức thường ngày là trung vị của các bài khác, đăng trước 2 đến 60 ngày; cần ít nhất 5 bài mới xét.
function breakout(v, videos, now = Date.now()) {
  if (v.status !== 'dadang' || !(v.views >= 1000) || now - v.publishedAt > 30 * NGAY) return null;
  const L = videos.filter(x => x !== v && x.channelId === v.channelId && x.status === 'dadang' && Number.isFinite(x.views) && now - x.publishedAt >= 2 * NGAY && now - x.publishedAt < 60 * NGAY).map(x => x.views);
  if (L.length < 5) return null; const usual = middle(L); return v.views >= 3 * usual ? { usual: Math.round(usual), times: usual ? v.views / usual : null } : null;
}
// Link mẫu trong file CSV (DEMO_...) không bao giờ được đăng.
const isRealLink = u => isHttp(u) && !/DEMO/i.test(u);

function linkComment(product, settings, pinned) {
  return `${pinned || 'Sản phẩm trong video: ' + product.name}\n${product.link}\n${settings.disclosure}`;
}

const isHttp = u => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } };

// Câu trả lời tự gửi không được chứa link lạ, và không được quá dài.
function safeReply(text, allowedLinks = []) {
  if (!text || !text.trim()) return false;
  if (text.length > 600) return false;
  const links = text.match(/(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|vn|net|org|ee|me|ly|shop|link)(?:\/\S*)?/gi) || [];
  return links.every(l => allowedLinks.includes(l.replace(/[.,;!?)]+$/, '')));
}

// Giá USD cho 1 triệu token (vào/ra), dùng để ước tính chi phí và chặn vượt mức.
const PRICES = {
  'claude-opus-5-6': [4, 20, 0.2], 'claude-sonnet-5-6': [2, 10, 0.1], 'claude-haiku-5-5': [0.1, 0.5, 0.01],
};
function costUsd(model, u = {}) {
  const [i, o, cached] = PRICES[model] || PRICES['claude-opus-5-6'];
  return ((u.input_tokens || 0) * i + (u.cache_creation_input_tokens || 0) * i * 1.25 +
    (u.cache_read_input_tokens || 0) * cached + (u.output_tokens || 0) * o) / 1e6;
}
const hm = t => { const d = new Date(t); return [d.getHours(), d.getMinutes()].map(x => String(x).padStart(2, '0')).join(':'); };
const dayKey = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

module.exports = { middle, breakout, KINDS, topVideos, nextKind, weekly, isRealLink, linkEligibility, nextSlot, duePosts, buildCaption, linkComment, safeReply, isHttp, costUsd, dayKey, hm, PRICES, PHUT, GIO, NGAY };
