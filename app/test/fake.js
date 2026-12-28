// Máy chủ giả cho Facebook và Claude, để kiểm thử không đụng mạng thật.
const http = require('http');
const body = req => new Promise(r => { const b = []; req.on('data', d => b.push(d)); req.on('end', () => r(Buffer.concat(b))); });
async function fake() {
  const st = { gem: [], calls: [], claude: [], comments: [], failComment: 0, failFinish: false, followers: 1500, script: null, agentSteps: [] };
  const srv = http.createServer(async (req, res) => {
    const b = await body(req), u = new URL(req.url, 'http://x'), send = (j, c = 200) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
    if (u.pathname === '/v1/messages') {
      const q = JSON.parse(b); st.claude.push({ q, beta: req.headers['anthropic-beta'] });
      const msg = (content, stop_reason = 'end_turn') => send({ id: 'msg_1', type: 'message', role: 'assistant', model: q.model, content, stop_reason, stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 500 } });
      if (q.tools) { const s = st.agentSteps.shift(); return s ? msg([{ type: 'tool_use', id: 'toolu_' + st.agentSteps.length, name: s[0], input: s[1] }], 'tool_use') : msg([{ type: 'text', text: 'Em làm xong rồi ạ.' }]); }
      const props = q.output_config.format.schema.properties;
      let out;
      if (props.guide) out = { guide: 'Xưng mình, câu ngắn, hay hỏi lại.' };
      else if (props.problems) out = st.review || { ok: true, problems: [] };
      else if (props.scenes) out = st.script;
      else if (props.items) out = { items: JSON.parse(q.messages[0].content.split('Bình luận: ').pop()).map(x => /hoàn tiền/.test(x.binhLuan) ? { id: x.id, action: 'can_nguoi', reply: 'Dạ', reason: 'khiếu nại' } : /link lạ/.test(x.binhLuan) ? { id: x.id, action: 'tra_loi', reply: 'Xem tại http://evil.example', reason: '' } : { id: x.id, action: 'tra_loi', reply: 'Dạ cảm ơn bạn đã xem ạ', reason: '' }) };
      else if (props.pinned) out = { hook: 'Góc tắm bừa bộn?', caption: 'Gọn trong 5 phút', hashtags: ['nhatam'], pinned: 'Xem kệ ở đây http://x.vn/1' };
      else out = { names: ['Bếp Nhỏ'], bio: 'Mẹo bếp', audience: 'Người thuê trọ', tone: 'vui', pillars: ['Mẹo'], avatarPrompt: 'a', coverPrompt: 'b', firstWeek: ['1'] };
      return msg([{ type: 'text', text: JSON.stringify(out) }]);
    }
    if (u.pathname.startsWith('/g/models/')) {
      st.gem.push({ p: u.pathname, key: req.headers['x-goog-api-key'], q: b.length ? JSON.parse(b) : null }); if (st.gemFail) return send({ error: { message: 'hết hạn mức' } }, 429);
      const d = (mimeType, data) => send({ candidates: [{ content: { parts: [{ text: 'x' }, { inlineData: { mimeType, data } }] } }] });
      return /tts/.test(u.pathname) ? d('audio/L16;codec=pcm;rate=24000', Buffer.alloc(24000 * 2 * 3).toString('base64')) : d('image/png', st.png);
    }
    st.calls.push({ m: req.method, p: u.pathname, q: Object.fromEntries(u.searchParams), size: b.length, b: b.length < 5000 ? Object.fromEntries(new URLSearchParams(b.toString())) : null, auth: req.headers.authorization });
    const p = u.pathname.replace('/v27.0/', ''), err = (m, c = 400) => send({ error: { message: m, code: 100 } }, c);
    if (p === 'me/accounts') return send({ data: [{ id: 'PG1', name: 'Bếp Nhỏ', link: 'https://www.facebook.com/bepnho', access_token: 'PTOK', followers_count: st.followers }] });
    if (p === 'PG1/video_reels' && req.method === 'POST') { const phase = new URLSearchParams(b.toString()).get('upload_phase'); if (phase === 'start') return send({ video_id: 'VID1', upload_url: `http://127.0.0.1:${srv.address().port}/up` }); return st.failFinish ? err('hỏng') : send({ success: true }); }
    if (p === '/up') return send({ success: true });
    if (p === 'PG1') return send({ followers_count: st.followers });
    if (p === 'VID1' && u.searchParams.get('fields') === 'status') return send({ status: st.fbStatus });
    if (p === 'VID1') return send({ views: 20000 });
    if (p === 'VID1/video_insights') return st.noPerm ? send({ error: { message: '(#200) thiếu quyền read_insights', code: 200 } }, 403) : send({ data: [['post_impressions_unique', 15000], ['post_video_avg_time_watched', 4500], ['post_video_followers', 12], ['post_video_likes_by_reaction_type', { REACTION_LIKE: 900 }], ['post_video_social_actions', { COMMENT: 60, SHARE: 40 }]].map(([name, value]) => ({ name, values: [{ value }] })) });
    if (p === 'PG1/video_reels' && req.method === 'GET') return send({ data: st.reels || [] });
    if (/^EXT\d+$/.test(p)) return send({ views: st.extViews?.[p] ?? 500 });
    if (/^EXT\d+\/video_insights$/.test(p)) return send({ data: [] });
    if (p === 'PG1/posts') return send({ data: ['Hôm nay mình dọn lại góc bếp nhỏ, nhẹ cả người luôn các mẹ ạ. Gọi 0912 345 678', 'Sáng ra pha ấm trà, ngồi nhìn cái cây mới nhú mầm mà vui.', 'Các mẹ có hay để dành hũ thủy tinh không, mình thì mê lắm đó.', 'ngắn'].map(message => ({ message })) });
    if (p === 'PG1/insights') return send({ data: [['page_total_media_view_unique', 8000], ['page_views_total', 300], ['page_daily_unfollows_unique', 5]].map(([name, value]) => ({ name, values: [{ value: 1 }, { value }] })) });
    if (p === 'VID1/comments' && req.method === 'GET') return send({ data: st.comments });
    if (/\/comments$/.test(p)) { if (st.failComment-- > 0) return err('chưa xử lý xong'); return send({ id: 'CMT' + st.calls.length }); }
    err('không rõ ' + p, 404);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { st, url: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() };
}
module.exports = { fake };
