const fs = require('fs');
const REEL = ['fb_reels_total_plays', 'post_impressions_unique', 'post_video_avg_time_watched', 'post_video_followers', 'post_video_likes_by_reaction_type', 'post_video_social_actions'];
const PAGE = ['page_total_media_view_unique', 'page_views_total', 'page_daily_unfollows_unique'];
const hongMetric = new Set(); // chỉ số Meta đã bỏ, khỏi hỏi lại đến khi mở lại app

class Facebook {
  constructor({ version = 'v27.0', graph = 'https://graph.facebook.com', fetchImpl = fetch } = {}) {
    this.root = `${graph}/${version}`; this.fetch = fetchImpl;
  }
  // Token luôn nằm trong header, không bao giờ nằm trên URL (tránh lọt vào nhật ký).
  async call(method, p, token, params) {
    let url = p.startsWith('http') ? p : `${this.root}/${p}`;
    const opt = { method, headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60000) };
    if (method === 'GET') { if (params) url += '?' + new URLSearchParams(params); }
    else opt.body = new URLSearchParams(params || {});
    return this.parse(await this.fetch(url, opt));
  }
  async parse(res) {
    const j = await res.json().catch(() => ({}));
    if (!res.ok || j.error) {
      const e = new Error(`Facebook báo lỗi: ${j.error?.message || 'HTTP ' + res.status}`);
      e.code = j.error?.code; e.status = res.status; throw e;
    }
    return j;
  }
  async longLived(appId, appSecret, userToken) {
    const j = await this.parse(await this.fetch(`${this.root}/oauth/access_token`, {
      method: 'POST', signal: AbortSignal.timeout(60000),
      body: new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: appId, client_secret: appSecret, fb_exchange_token: userToken }),
    }));
    return j.access_token;
  }
  async pages(userToken) {
    const out = []; let after;
    do {
      const j = await this.call('GET', 'me/accounts', userToken, { fields: 'id,name,link,access_token,followers_count', limit: 100, ...(after && { after }) });
      out.push(...(j.data || [])); after = j.paging?.next ? j.paging.cursors?.after : null;
    } while (after && out.length < 1000);
    return out;
  }
  async publishReel(pageId, token, file, { title, description, ai }, onUploaded) {
    const start = await this.call('POST', `${pageId}/video_reels`, token, { upload_phase: 'start' });
    const size = fs.statSync(file).size;
    await this.parse(await this.fetch(start.upload_url, {
      method: 'POST', body: fs.readFileSync(file), signal: AbortSignal.timeout(15 * 60000),
      headers: { Authorization: `OAuth ${token}`, 'Content-Type': 'application/octet-stream', offset: '0', file_size: String(size) },
    }));
    // Từ đây trở đi bài có thể đã lên: báo cho engine ghi lại mã video trước.
    onUploaded?.(start.video_id);
    await this.call('POST', `${pageId}/video_reels`, token, { upload_phase: 'finish', video_id: start.video_id, video_state: 'PUBLISHED', title, description, is_ai_generated: String(!!ai) });
    return { id: start.video_id, url: `https://www.facebook.com/reel/${start.video_id}` };
  }
  async publishPhoto(pageId, token, file, caption, onUploaded) {
    const f = new FormData(); f.append('caption', caption); f.append('source', new Blob([fs.readFileSync(file)], { type: /png$/i.test(file) ? 'image/png' : 'image/jpeg' }), 'anh.' + (/png$/i.test(file) ? 'png' : 'jpg'));
    const r = await this.parse(await this.fetch(`${this.root}/${pageId}/photos`, { method: 'POST', body: f, headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5 * 60000) }));
    const id = r.post_id || r.id; onUploaded?.(id); return { id, url: `https://www.facebook.com/${id}` };
  }
  // Facebook xử lý video sau khi nhận: trả về 'xong', 'loi' kèm lý do, hoặc 'cho'.
  async status(videoId, token) {
    const s = (await this.call('GET', videoId, token, { fields: 'status' })).status || {}, ph = ['uploading_phase', 'processing_phase', 'publishing_phase'].map(k => s[k] || {});
    const bad = ph.find(p => p.status === 'error' || p.error?.message || p.errors?.length);
    if (bad || ['error', 'expired', 'upload_failed'].includes(s.video_status)) return { state: 'loi', message: bad?.error?.message || bad?.errors?.[0]?.message || s.video_status || 'không rõ lý do' };
    return { state: ph[2].publish_status === 'published' ? 'xong' : 'cho' };
  }
  comment(objectId, token, message) { return this.call('POST', `${objectId}/comments`, token, { message }); }
  async comments(videoId, token) {
    const out = []; let after;
    do {
      const j = await this.call('GET', `${videoId}/comments`, token, {
        fields: 'id,message,created_time,from,comments.limit(25){from}', order: 'reverse_chronological', limit: 100, ...(after && { after }) });
      out.push(...(j.data || [])); after = j.paging?.next ? j.paging.cursors?.after : null;
    } while (after && out.length < 300);
    return out;
  }
  async followers(pageId, token) { return (await this.call('GET', pageId, token, { fields: 'followers_count' })).followers_count || 0; }
  async insights(path, token, names, params = {}) {
    const ask = async L => Object.fromEntries((await this.call('GET', path, token, { ...params, metric: L.join(',') })).data?.map(d => [d.name, d.values?.at(-1)?.value]) || []);
    const L = names.filter(n => !hongMetric.has(n)); if (!L.length) return {};
    try { return await ask(L); } catch (e) {
      // Một chỉ số bị bỏ làm hỏng cả lượt đọc: dò từng cái, bỏ đúng cái hỏng.
      if (e.code !== 100 || !/metric/i.test(e.message)) throw e;
      if (L.length === 1) { hongMetric.add(L[0]); return {}; }
      const out = {}; for (const n of L) Object.assign(out, await this.insights(path, token, [n], params)); return out;
    }
  }
  // Lời các bài do chính Page viết, mới nhất trước.
  async posts(pageId, token) { return ((await this.call('GET', `${pageId}/posts`, token, { fields: 'message,created_time', limit: 100 })).data || []).map(x => x.message || '').filter(Boolean); }
  // Danh sách Reels đã đăng trên Page từ một mốc thời gian, kể cả bài đăng tay.
  async reels(pageId, token, since) {
    const get = async fields => { const out = []; let after;
      do { const j = await this.call('GET', `${pageId}/video_reels`, token, { fields, since: Math.floor(since / 1000), limit: 100, ...(after && { after }) }); out.push(...(j.data || [])); after = j.paging?.next ? j.paging.cursors?.after : null; } while (after && out.length < 500);
      return out; };
    let L; try { L = await get('id,title,description,created_time,length,permalink_url'); } catch (e) { if (e.code !== 100) throw e; L = await get('id,description,created_time'); }
    const at = x => x == null ? NaN : /^\d+$/.test(x) ? x * 1000 : Date.parse(x);
    return L.map(x => ({ id: String(x.id), title: x.title || '', description: x.description || '', t: at(x.created_time ?? x.updated_time), seconds: Number.isFinite(x.length) ? Math.round(x.length) : undefined, url: /^\//.test(x.permalink_url || '') ? 'https://www.facebook.com' + x.permalink_url : x.permalink_url || `https://www.facebook.com/reel/${x.id}` })).filter(x => x.t >= since);
  }
  // Số liệu chi tiết của một Reels. Chỉ số nào không đọc được thì bỏ trống.
  async reel(videoId, token) {
    const r = await this.insights(`${videoId}/video_insights`, token, REEL, { period: 'lifetime' }), num = x => Number.isFinite(x) ? x : undefined, obj = x => x && typeof x === 'object';
    const act = k => obj(r.post_video_social_actions) ? Object.entries(r.post_video_social_actions).filter(([n]) => k.test(n)).reduce((a, [, n]) => a + n, 0) : undefined, li = r.post_video_likes_by_reaction_type;
    return { plays: num(r.fb_reels_total_plays), reach: num(r.post_impressions_unique), avgSec: Number.isFinite(r.post_video_avg_time_watched) ? r.post_video_avg_time_watched / 1000 : undefined, follows: num(r.post_video_followers),
      likes: obj(li) ? Object.values(li).reduce((a, b) => a + b, 0) : num(li), comments: act(/comment/i), shares: act(/share/i) };
  }
  // Số liệu cả Page theo 7 và 28 ngày. Facebook chỉ trả khi Page có từ 100 lượt thích.
  async page(pageId, token) {
    const out = {}; for (const period of ['week', 'days_28']) { const r = await this.insights(`${pageId}/insights`, token, PAGE, { period }), n = k => Number.isFinite(r[k]) ? r[k] : undefined; out[period] = { viewers: n(PAGE[0]), visits: n(PAGE[1]), unfollows: n(PAGE[2]) }; }
    return out;
  }
  // Meta hay đổi tên chỉ số; thử lần lượt, trả null nếu không đọc được (không bịa số 0).
  async views(videoId, token) {
    try { const j = await this.call('GET', videoId, token, { fields: 'views' }); if (Number.isFinite(j.views)) return j.views; } catch {}
    for (const metric of ['fb_reels_total_plays', 'blue_reels_play_count']) try {
      const j = await this.call('GET', `${videoId}/video_insights`, token, { metric });
      const n = j.data?.[0]?.values?.[0]?.value; if (Number.isFinite(n)) return n;
    } catch {}
    return null;
  }
}
module.exports = { Facebook };
