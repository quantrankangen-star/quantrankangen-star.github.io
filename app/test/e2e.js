// Chạy app thật trong Electron, với Facebook và Claude giả.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tlk-app-')); process.env.TLK_TEST_DIR = dir;
const { app } = require('electron'); const shots = process.env.TLK_SHOTS;
const { fake } = require('./fake'); require('../src/main.js');
const wait = async (f, ms = 60000) => { const t = Date.now(); for (;;) { const r = await f(); if (r) return r; if (Date.now() - t > ms) throw new Error('Quá giờ: ' + f); await new Promise(r => setTimeout(r, 100)); } };
const ok = m => console.log('ĐẠT  ' + m);
(async () => {
  const F = await fake(), T = await wait(() => global.__tlk), { store, engine, claude, win, api } = T, { run } = require('../src/video');
  const Anthropic = require('@anthropic-ai/sdk').default, { Facebook } = require('../src/facebook');
  claude.makeClient = apiKey => new Anthropic({ apiKey, baseURL: F.url, maxRetries: 0 });
  engine.fb = () => new Facebook({ graph: F.url }); let spoken = 0;
  engine.speak = async (t, b) => { spoken++; await run(['-f', 'lavfi', '-i', 'sine=frequency=330:duration=2.6', b + '.wav']); return b + '.wav'; };
  const js = c => win.webContents.executeJavaScript(c).catch(e => { throw new Error(e.message + ' | ' + c); }), media = path.join(dir, 'anh sản phẩm'); fs.mkdirSync(media);
  await run(['-f', 'lavfi', '-i', 'testsrc2=s=1600x1200', '-frames:v', '1', path.join(media, 'kệ đứng.jpg')]);
  await run(['-f', 'lavfi', '-i', 'testsrc=s=640x360:d=1', '-pix_fmt', 'yuv420p', path.join(media, 'lắp kệ.mp4')]);
  F.st.script = { title: 'Bếp trọ 4m² gọn trong một buổi', caption: 'Bếp nhỏ nhưng không cần chật.', hashtags: ['bepnho', 'nhatro'], scenes: [
    { voice: 'Bếp trọ của bạn có chật thế này không?', text: 'Bếp trọ chật quá?', media: 'kệ đứng.jpg', imagePrompt: 'x' }, { voice: 'Lắp kệ đứng.', text: 'Dùng chiều cao tường', media: 'lắp kệ.mp4', imagePrompt: 'x' },
    { voice: 'Bạn hay để chảo ở đâu?', text: 'Bạn để chảo ở đâu?', media: '../../../etc/passwd', imagePrompt: 'Ảnh góc bếp' }] };

  await assert.rejects(claude.kit({}), /Chưa có khóa/); await api.saveKey({ name: 'anthropic', value: 'sk-test' }); ok('chưa có khóa thì báo rõ');
  const cid = api.saveChannel({ name: 'Bếp Nhỏ', platform: 'facebook', topic: 'Đồ bếp cho phòng trọ', slots: ['11:00', '19:30'], autoContent: true, linkRule: { minFollowers: 1000, minPosts: 0, minViews: 0, minDays: 0 } });
  const tid = api.saveChannel({ name: 'Bếp Nhỏ TikTok', platform: 'tiktok', url: 'https://www.tiktok.com/@bepnho', topic: 'Bếp', slots: ['12:00'] });
  await api.makeKit(cid); assert.equal(store.get('channels', cid).kit.names[0], 'Bếp Nhỏ');
  const q = F.st.claude[0]; assert.equal(q.q.model, 'claude-opus-5-6'); assert.match(q.beta, /server-side-fallback/); ok('soạn nhận diện kênh');
  assert.equal(await api.connectFacebook({ token: 'UTOK' }), 1); assert.equal(store.get('channels', cid).pageId, 'PG1'); assert.equal(store.data.channels.length, 2);
  assert.ok(!fs.readFileSync(path.join(dir, 'du-lieu.json'), 'utf8').includes('PTOK')); ok('kết nối Page, ghép đúng kênh, mã truy cập không nằm trong file dữ liệu');
  const pid = api.saveProduct({ name: 'Kệ bếp đứng', link: 'https://shopee.vn/product/1/2', notes: 'Thép sơn, 3 tầng', price: '189.000đ', mediaDir: media, channelIds: [] });
  assert.throws(() => api.saveProduct({ name: 'x', link: 'javascript:1' }));

  const vid = await api.createVideo({ channelId: cid, productId: pid, kind: 'review' }); const v = store.get('videos', vid);
  assert.equal(v.status, 'choduyet'); assert.equal(spoken, 3); assert.ok(v.seconds >= 8 && v.seconds <= 10, 'dài ' + v.seconds);
  const info = await run(['-i', v.file, '-f', 'null', '-']); assert.match(info, /1080x1920/); assert.match(info, /Audio: aac/); ok(`dựng video 1080x1920, ${v.seconds} giây, có tiếng, bỏ qua đường dẫn lạ`);
  if (shots) { fs.copyFileSync(v.file, path.join(shots, 'mau.mp4')); }

  await engine.tick(v.scheduledAt + 1000); assert.equal(v.status, 'choduyet'); assert.ok(!F.st.calls.some(c => /video_reels/.test(c.p))); ok('chưa duyệt thì không đăng');
  api.approve([vid]); F.st.failFinish = true; await engine.tick(v.scheduledAt + 1000); assert.equal(v.status, 'loi'); assert.match(v.error, /kiểm tra Page/);
  await engine.tick(v.scheduledAt + 61000); assert.equal(F.st.calls.filter(c => c.b?.upload_phase === 'start').length, 1); ok('đăng lỗi thì dừng, không tự đăng lặp');
  F.st.failFinish = false; api.approve([vid]); await engine.publish(v); assert.equal(v.status, 'dadang'); assert.equal(v.link, 'cho');
  const up = F.st.calls.filter(c => c.p === '/up').pop(); assert.equal(up.size, fs.statSync(v.file).size); assert.equal(up.auth, 'OAuth PTOK');
  assert.match(F.st.calls.filter(c => c.b?.upload_phase === 'finish').pop().b.description, /giọng|Giọng/); ok('đăng Reels đủ 3 bước, caption có ghi chú AI');
  assert.equal(F.st.calls.filter(c => c.b?.upload_phase === 'finish').pop().b.is_ai_generated, 'true');
  F.st.fbStatus = { video_status: 'processing', publishing_phase: { status: 'in_progress' } }; await engine.verifyPosts(v.publishedAt + 180000); assert.ok(!v.checked);
  F.st.fbStatus = { video_status: 'ready', publishing_phase: { status: 'complete', publish_status: 'published' } }; await engine.verifyPosts(v.publishedAt + 180000); assert.equal(v.checked, true);
  const bad = store.add('videos', { ...v, id: 'badvid', checked: false }); F.st.fbStatus = { processing_phase: { status: 'error', error: { message: 'Resolution too low' } } }; await engine.verifyPosts(v.publishedAt + 180000); assert.equal(bad.status, 'loi'); store.remove('videos', 'badvid'); store.get('channels', cid).stats.posts = 1; ok('khai báo AI với Facebook, kiểm tra lại bài sau khi đăng');
  F.st.failComment = 1; const p = v.publishedAt; await engine.attachLinks(p + 60000); assert.equal(v.link, 'cho'); await engine.attachLinks(p + 180000); assert.equal(v.linkTries, 1); await engine.attachLinks(p + 900000); assert.equal(v.link, 'dagan');
  assert.match(F.st.calls.filter(c => c.p.endsWith('VID1/comments') && c.m === 'POST').pop().b.message, /tiếp thị liên kết/); ok('gắn link kèm câu công khai, lỗi thì thử lại');
  const n = F.st.calls.length; await engine.attachLinks(p + 9e6); assert.equal(F.st.calls.length, n); ok('không gắn link hai lần');

  F.st.comments = [['C1', 'Kệ này chắc không ạ?'], ['C2', 'Tôi muốn hoàn tiền'], ['C3', 'cho link lạ']].map(([id, message]) => ({ id, message, created_time: '2026-12-23T10:00:00+0000', from: { id: 'U', name: 'Lan <b>' } })).concat({ id: 'C4', message: 'của page', from: { id: 'PG1' } });
  await api.syncComments(); assert.deepEqual(store.data.comments.map(c => c.status), ['choduyet', 'cannguoi', 'cannguoi']);
  await engine.autoReplies(); assert.ok(!F.st.calls.some(c => c.p.endsWith('C1/comments'))); ok('phân loại bình luận, chưa bật tự trả lời thì không gửi');
  store.get('channels', cid).autoReply = true; await engine.autoReplies(); await engine.autoReplies(); assert.equal(F.st.calls.filter(c => c.p.endsWith('C1/comments')).length, 1); assert.ok(!F.st.calls.some(c => /C[23]\/comments/.test(c.p))); ok('tự trả lời đúng một lần, khiếu nại và link lạ để lại cho người');
  await engine.syncStats(); assert.equal(store.get('channels', cid).stats.views, 20000); ok('đọc số liệu');
  const sent = JSON.stringify(F.st.claude.map(x => x.q)); assert.ok(!sent.includes('Lan <b>') && !/"C1"|\\"C1\\"/.test(sent)); ok('không gửi tên và mã người bình luận cho Claude');
  const rep = () => api.report({ days: 28 }).find(r => r.id === cid); let rr = rep(); assert.equal(rr.engagement, 0.05); assert.equal(rr.avgSec, 4.5); assert.equal(rr.pageViewers, 8000); assert.equal(rr.newFollowers, null); assert.equal(rr.videos[0].reach, 15000);
  F.st.noPerm = true; await api.syncStats(); assert.match(rep().insightError, /read_insights/); assert.equal(rep().videos[0].likes, 900); F.st.noPerm = false; await api.syncStats(); assert.equal(rep().insightError, ''); ok('báo cáo chi tiết từ Facebook, thiếu quyền thì báo rõ và giữ số cũ');
  // Bài đăng ngoài app
  const D1 = 864e5, now0 = Date.now(), ch0 = store.get('channels', cid), noti = []; delete ch0.importedAt; const oldNotify = engine.notify; engine.notify = (a, b) => noti.push(a + b); ch0.history.unshift({ day: '2026-01-01', t: now0 - 10 * D1, followers: 1400, views: 100 });
  F.st.reels = [...Array(9)].map((_, i) => ({ id: 'EXT' + i, description: 'Bài cũ ' + i + '\ndòng hai', created_time: new Date(now0 - (i + 3) * D1).toISOString() })).concat({ id: 'EXT9', description: 'Bài bật <b>', created_time: new Date(now0 - D1).toISOString() }, { id: 'VID1', created_time: new Date(now0).toISOString() }); F.st.extViews = { EXT9: 9000 };
  await api.syncStats(); const im = () => store.data.videos.filter(x => x.imported); assert.equal(im().length, 10); assert.equal(im().at(-1).title, 'Bài bật <b>'); assert.equal(ch0.stats.views, 20000 + 4500 + 9000); assert.equal(ch0.history[0].views, 100 + 4500 + 9000); assert.equal(api.report({ days: 7 }).find(r => r.id === cid).newViews, 20000 - 100);
  assert.ok(noti.some(x => /đang bật.*Bài bật/.test(x) || /Có video đang bật/.test(x))); assert.equal(api.state().hot.length, 2); const nn = noti.length; await api.syncStats(); assert.equal(noti.length, nn); assert.equal(im().length, 10); assert.equal(rep().grade.level, 'donsuc');
  const cc = F.st.calls.length; await engine.syncComments(); assert.ok(!F.st.calls.slice(cc).some(c => /EXT/.test(c.p))); await api.deleteVideo('fbEXT0'); await api.syncStats(); assert.equal(im().length, 9); ok('đọc bài đăng ngoài app, không tính nhầm tăng trưởng, báo bài bật một lần, xóa rồi không nhập lại');
  engine.notify = oldNotify;
  api.saveSale({ channelId: cid, day: '2026-12-23', clicks: 10, orders: '', commission: '' }); api.saveSale({ channelId: cid, day: '2026-12-23', clicks: 100, orders: 4, commission: 60000 }); assert.equal(store.data.sales.length, 1); assert.throws(() => api.saveSale({ channelId: cid, day: '2026-12-23', orders: -1 }), /Số không/);
  api.saveStats({ id: tid, followers: 5000, views: 90000 }); assert.equal(store.get('channels', tid).history.length, 1); assert.throws(() => api.saveStats({ id: cid, followers: 1, views: 1 }), /tự đọc/);
  const xf = api.exportReport({ days: 28 }); assert.match(fs.readFileSync(xf[0], 'utf8'), /^\ufeffKênh[,;]/); assert.match(fs.readFileSync(xf[1], 'utf8'), /Bếp trọ 4m²/); ok('nhập đơn hàng, nhập số liệu tay, xuất CSV');

  F.st.agentSteps = [['xem_tinh_hinh', {}], ['tao_video', { kenhId: tid, yeuCau: 'vui' }], ['tao_video', { kenhId: 'sai' }]];
  assert.equal(await api.chat('Làm 1 video cho TikTok'), 'Em làm xong rồi ạ.'); const tv = store.data.videos.find(x => x.channelId === tid); assert.equal(tv.status, 'choduyet');
  const last = F.st.claude.at(-1).q.messages; assert.equal(last.at(-1).content[0].is_error, true); assert.deepEqual(api.chatView().map(m => m.role), ['user', 'assistant']);
  await api.chat('Cảm ơn'); assert.equal(F.st.claude.at(-1).q.messages.length, last.length + 2); ok('giao việc bằng lời: Claude dùng công cụ, nhớ hội thoại');
  api.approve([tv.id]); await engine.tick(tv.scheduledAt + 1000); assert.equal(tv.status, 'chotay'); assert.equal(tv.link, 'khong'); ok('kênh TikTok chuyển sang đăng tay, chưa đủ điều kiện nên không có link');
  store.data.usage[require('../src/rules').dayKey()] = 99; await assert.rejects(claude.kit({}), /mức chi/); store.data.usage = {}; ok('chặn vượt mức chi trong ngày');
  Object.assign(tv, { status: 'dangdang' }); const { Engine } = require('../src/engine'); new Engine({ store, claude, fb: engine.fb, textPng: engine.textPng, videoDir: engine.videoDir }); assert.equal(tv.status, 'loi'); Object.assign(tv, { status: 'chotay', error: '' }); ok('tắt app giữa chừng thì không đăng trùng');
  // tự lái: làm nội dung rồi chờ duyệt
  api.saveSettings({ autopilot: true, queueDays: 1 }); await wait(() => !engine.busy); engine.last.content = 0; const before = store.data.videos.length; await engine.tick(); assert.equal(store.data.videos.length, before + 1); assert.equal(store.data.videos.at(-1).status, 'choduyet'); ok('Tự lái làm thêm video và vẫn chờ duyệt');

  // ---- Chạy tự động ----
  const ac = store.get('channels', cid), keep = { slots: ac.slots, topic: ac.topic, linkRule: ac.linkRule }, latest = () => store.data.videos.at(-1), mkv = () => engine.createVideo({ channelId: cid });
  await assert.rejects(api.autoRun({ id: tid, topic: 'x', slots: ['19:30'], trial: 1 }), /chưa kết nối/); engine.last.content = Date.now(); engine.last.comments = Date.now();
  ac.approved = 0; await api.autoRun({ id: cid, topic: 'Nhà gọn', audience: 'Mẹ bận', tone: 'vui', slots: ['19:30'], trial: 1 }); await wait(() => !engine.busy); assert.match(ac.voice, /Xưng mình/); const vq = JSON.stringify(F.st.claude.map(x => x.q).filter(x => /chủ trang tự viết/.test(JSON.stringify(x)))); assert.ok(vq.includes('góc bếp nhỏ') && !vq.includes('0912'));
  await mkv(); assert.ok(JSON.stringify(F.st.claude.at(-1).q).includes('Xưng mình')); assert.equal(latest().status, 'choduyet'); assert.match(latest().hold, /Video thử 1\/1/); assert.equal(latest().kind, 'giatri'); api.approve([latest().id]); assert.equal(ac.approved, 1);
  await mkv(); assert.equal(latest().status, 'dalich'); F.st.review = { ok: false, problems: ['Hứa chữa bệnh.'] }; await mkv(); assert.equal(latest().status, 'choduyet'); assert.match(latest().hold, /chữa bệnh/); F.st.review = null;
  await api.syncStats(); F.st.failFinish = true; const f1 = store.add('videos', { ...latest(), id: 'f1', postId: '', seconds: 9 }), f2 = store.add('videos', { ...f1, id: 'f2' }); await engine.publish(f1); assert.equal(ac.autoPost, true); await engine.publish(f2); assert.equal(ac.autoPost, false); assert.match(ac.stopped, /2 lần/); F.st.failFinish = false;
  for (const x of store.data.videos.filter(x => x.channelId === cid && ['dalich', 'loi', 'choduyet'].includes(x.status))) store.remove('videos', x.id); Object.assign(ac, keep, { solo: false, stopped: '', autoContent: true, autoReply: false, trial: 0 }); store.save(); ok('chạy tự động: duyệt thử, Claude kiểm tra lại, lỗi liên tiếp thì tự dừng');

  // ---- Thư mục làm việc theo bản thiết kế ----
  api.saveSettings({ autopilot: false }); const W = path.join(dir, 'affiliate-factory'), csvF = path.join(W, '00_config/affiliate_links.csv'), jsonF = path.join(W, '00_config/channels.json');
  api.setupWorkspace(W); const homes = () => store.data.channels.filter(c => c.code === 'CH01_HOME'), P = k => store.data.products.find(p => p.code === k);
  assert.equal(store.data.channels.filter(c => c.code).length, 15); assert.deepEqual(homes().map(c => c.platform), ['facebook', 'tiktok', 'youtube']); assert.deepEqual(homes().map(c => c.autoContent), [true, false, false]);
  assert.deepEqual(homes()[0].slots, ['11:30', '19:30', '21:00']); assert.ok(fs.existsSync(path.join(W, '01_media_assets/CH05_AUTO/P401_bom_lop_mini_oto/final_render'))); assert.notEqual(fs.readFileSync(csvF)[0], 0xef); ok('tạo khung thư mục, 5 hệ kênh x 3 nền tảng, 7 sản phẩm, UTF-8 không BOM');
  api.setupWorkspace(W); assert.equal(store.data.channels.filter(c => c.code).length, 15); assert.equal(store.data.products.filter(p => p.code).length, 7);
  const [hb, ht] = homes(), p1 = P('P001'); fs.copyFileSync(v.file, path.join(p1.mediaDir, 'final_render', 'ke goc.mp4')); engine.ws.sync();
  assert.equal(p1.status, 'READY_TO_POST'); assert.match(fs.readFileSync(csvF, 'utf8'), /P001.*READY_TO_POST/); ok('có file trong final_render thì CSV đổi sang READY_TO_POST');
  hb.linkOverride = 'on'; const pk = await api.createPack({ channelId: hb.id, productId: p1.id, kind: 'review', file: engine.ws.finals(p1)[0] }); const pv = store.get('videos', pk); assert.equal(pv.status, 'choduyet'); assert.ok(!/http/.test(pv.pinned));
  assert.equal(engine.canLink(pv, hb), false); ok('link DEMO không bao giờ được gắn');
  let raw = fs.readFileSync(csvF, 'utf8').replace('https://s.shopee.vn/DEMO_P001', 'https://s.shopee.vn/abc123').replace('status\r\n', 'status,ghi_chu\r\n').replace('P002,', 'P002,'); fs.writeFileSync(csvF, raw); fs.utimesSync(csvF, new Date(), new Date(Date.now() + 5000)); engine.ws.sync();
  assert.equal(engine.canLink(pv, hb), true); assert.equal(engine.canLink({ ...pv, kind: 'giatri' }, hb), false); ok('sửa link trong CSV thì app nhận, video giá trị không gắn link');
  api.approve([pk]); const clones = () => store.data.videos.filter(x => x.cloneOf === pk); assert.equal(clones().length, 2); assert.ok(clones().every(x => x.status === 'dalich')); api.unapprove(pk); assert.equal(clones().length, 0); api.approve([pk]); assert.equal(clones().length, 2); ok('duyệt một lần, xếp lịch cho cả TikTok và YouTube');
  await engine.publish(clones()[0]); api.markPosted({ id: clones()[0].id, url: 'https://www.tiktok.com/@a/video/1' }); const lf = fs.readdirSync(path.join(W, '02_published_logs')); assert.equal(lf.length, 1);
  engine.markPosted(pk, 'https://fb.example/1'); const lg = fs.readFileSync(path.join(W, '02_published_logs', lf[0]), 'utf8').trim().split('\r\n'); assert.equal(lg.length, 3); assert.match(lg[2], /CH01_HOME,facebook/); assert.equal(p1.status, 'PUBLISHED'); assert.match(fs.readFileSync(csvF, 'utf8'), /ghi_chu[\s\S]*P001.*PUBLISHED/); ok('ghi nhật ký đăng, CSV đổi sang PUBLISHED, giữ cột anh tự thêm');
  { const pg = engine.addChannel({ name: 'Nguyễn Vân', pageId: 'PG9', stats: { followers: 940 } }); store.setSecret('page_PG9', 'T9'); store.add('videos', { channelId: pg.id, status: 'dadang', publishedAt: 1, title: 'cũ', hashtags: [], scenes: [] });
    const b = store.data.channels.find(x => x.code === 'CH05_AUTO' && x.platform === 'facebook'), rid = await api.autoRun({ id: pg.id, base: b.id, topic: 'Xe', audience: 'a', tone: 'b', slots: ['19:30'], trial: 3 }); await wait(() => !engine.busy);
    assert.equal(rid, b.id); assert.ok(!store.get('channels', pg.id)); assert.equal(b.pageName, 'Nguyễn Vân'); assert.ok(engine.connected(b)); assert.equal(store.data.videos.find(x => x.title === 'cũ').channelId, b.id); engine.ws.sync(true); assert.equal(b.pageId, 'PG9'); assert.ok(engine.productsFor(b).length);
    api.stopRun(b.id); store.setSecret('page_PG9', ''); Object.assign(b, { pageId: '', pageName: '', solo: false }); store.remove('videos', store.data.videos.find(x => x.title === 'cũ').id); api.saveSettings({ autopilot: false }); ok('nối Page có sẵn vào hệ kênh, dùng chung sản phẩm'); }
  await api.deleteVideo(pk); assert.equal(engine.ws.finals(p1).length, 1); ok('xóa trong app không xóa file anh làm sẵn');
  const np = api.saveProduct({ code: 'P003', channelCode: 'CH01_HOME', name: 'Đèn "ngủ", cảm ứng', price: '99000', link: '', notes: 'n' }); assert.equal(store.get('products', np).name, 'Đèn "ngủ", cảm ứng'); assert.ok(fs.existsSync(path.join(W, '01_media_assets/CH01_HOME/P003_den_ngu_cam_ung/raw_clips')));
  assert.throws(() => api.saveProduct({ code: 'P003', channelCode: 'CH01_HOME', name: 'x' }), /đã có/); await api.deleteProduct(np); assert.ok(!fs.readFileSync(csvF, 'utf8').includes('P003')); ok('thêm, xóa sản phẩm ghi thẳng vào CSV');
  api.saveChannel({ ...hb, connected: undefined, topic: 'Nhà gọn' }); assert.equal(ht.topic, 'Nhà gọn'); assert.equal(JSON.parse(fs.readFileSync(jsonF)).channels[0].niche, 'Nhà gọn'); assert.equal(JSON.parse(fs.readFileSync(jsonF)).timezone, 'Asia/Ho_Chi_Minh');
  await api.deleteChannel(homes()[2].id); engine.ws.sync(true); assert.equal(homes().length, 2); ok('sửa kênh ghi vào channels.json, áp dụng cho cả hệ');
  fs.writeFileSync(jsonF, '{hong'); assert.throws(() => engine.ws.sync(true), /lỗi định dạng/); assert.equal(fs.readFileSync(jsonF, 'utf8'), '{hong'); fs.writeFileSync(jsonF, JSON.stringify(require('../src/seed.json').config)); engine.ws.sync(true); ok('channels.json lỗi thì báo, không ghi đè');

  // ---- Gemini ----
  F.st.png = fs.readFileSync(path.join(__dirname, '../src/ui/icon.png')).toString('base64'); T.gemini.base = F.url + '/g'; await api.saveKey({ name: 'gemini', value: 'GKEY' }); assert.equal(store.data.settings.tts, 'gemini');
  const tts = require('../src/tts'); engine.speak = (x, b) => tts.speak(x, b, store.data.settings, '', T.gemini);
  const gv = store.get('videos', await api.createVideo({ channelId: cid, productId: pid, kind: 'review' })); const pics = () => F.st.gem.filter(g => /banana/.test(g.p)).length;
  assert.equal(pics(), 1); assert.equal(F.st.gem[0].key, 'GKEY'); assert.ok(gv.aiImage && gv.aiVoice && fs.existsSync(gv.scenes[2].aiFile)); assert.ok(gv.seconds >= 10 && gv.seconds <= 11, gv.seconds); ok('Gemini chỉ vẽ cảnh chưa có ảnh thật, đọc được lời thoại');
  await api.renderVideo(gv.id); assert.equal(pics(), 1); ok('dựng lại không tốn tiền vẽ lại hình cũ');
  F.st.gemFail = true; store.data.settings.tts = 'none'; gv.scenes[2].imagePrompt = 'khác'; await api.renderVideo(gv.id); assert.equal(gv.status, 'choduyet'); F.st.gemFail = false;
  store.data.settings.geminiImagesPerDay = 0; await assert.rejects(T.gemini.image('x'), /Đã đủ/); store.data.settings.geminiImagesPerDay = 40; ok('Gemini lỗi hoặc hết hạn mức thì vẫn ra video');
  assert.ok(fs.existsSync(await api.kitImage({ id: cid, which: 'avatar' }))); ok('tạo ảnh đại diện kênh');

  const errs = []; win.webContents.on('console-message', e => { if (e.level === 'error') errs.push(e.message); });
  // Số liệu mẫu 40 ngày để kiểm tra biểu đồ.
  const demo = store.get('channels', cid), DAY = 864e5, R2 = require('../src/rules'), T0 = Date.now(); demo.history = [...Array(41)].map((_, i) => ({ day: R2.dayKey(T0 - (40 - i) * DAY), t: T0 - (40 - i) * DAY, followers: 1100 + i * 10 + (i % 5) * 4, views: Math.round(20000 * (i / 40) ** 1.6) }));
  for (let i = 0; i < 11; i++) store.data.videos.push({ id: 'dm' + i, channelId: cid, productId: i % 2 ? pid : '', kind: ['giatri', 'review', 'giatri', 'chotdon'][i % 4], title: 'Mẹo sắp xếp bếp trọ số ' + (i + 1), status: 'dadang', hashtags: [], scenes: [], caption: '', seconds: 30, publishedAt: new Date(T0 - (i * 2 + 1) * DAY).setHours(i % 2 ? 11 : 19, 30), views: 900 + i * 310, m: { reach: 700 + i * 200, likes: 40 + i, comments: 6, shares: 3, follows: 2, avgSec: 9 + i } });
  store.save(); for (const t of ['report', 'chat', 'home', 'cal', 'channels', 'products', 'videos', 'comments', 'cross', 'log', 'settings']) {
    await js(`document.querySelector('[data-tab=${t}]').click()`); await new Promise(r => setTimeout(r, 700));
    assert.ok(await js(`document.querySelector('#main').innerText.length>20`)); assert.ok(await js(`document.querySelector('#main').scrollWidth<=document.querySelector('#main').clientWidth+1`), 'tràn ngang ' + t);
    if (t === 'report') { assert.equal(await js(`document.querySelectorAll('svg.chart').length`), 2); if (shots) for (const [i, y] of [[1, 0], [2, 650], [3, 1300], [4, 2000]]) { await js(`document.querySelector('#main').scrollTop=${y}`); await new Promise(r => setTimeout(r, 300)); fs.writeFileSync(path.join(shots, `report${i}.png`), (await win.webContents.capturePage()).toPNG()); }
      await js(`document.querySelector('[data-act=repDays][data-id="7"]').click()`); await wait(() => js(`document.querySelector('[data-act=repDays][data-id="7"]').className.includes('p')`), 5000); }
    if (t === 'home') { assert.ok(await js(`!!document.querySelector('[data-act=followUp]')`)); await js(`document.querySelector('[data-act=followUp]').click()`); await wait(() => js(`document.querySelector('#dlg').open`), 3000); assert.match(await js(`document.querySelector('#dlg [name=note]').value`), /phần tiếp theo/); await js(`document.querySelector('#dlg').close()`); }
    if (t === 'videos') assert.ok(await wait(() => js(`document.querySelector('#main video')?.videoWidth`), 8000) === 1080);
    if (t === 'videos') { await js(`document.querySelector('[data-act=freeVideo]').click()`); await new Promise(r => setTimeout(r, 200)); if (shots) fs.writeFileSync(path.join(shots, 'mien-phi.png'), (await win.webContents.capturePage()).toPNG()); await js(`document.querySelector('#dlg').close()`); }
    if (t === 'comments') assert.equal(await js(`document.querySelectorAll('#main b b').length`), 0);
    if (shots) fs.writeFileSync(path.join(shots, t + '.png'), (await win.webContents.capturePage()).toPNG());
  }
  await js(`document.querySelector('[data-tab=channels]').click();document.querySelector('[data-act=autoRun]').click()`); await new Promise(r => setTimeout(r, 300)); assert.ok(await js(`document.querySelector('#dlg').open`)); if (shots) fs.writeFileSync(path.join(shots, 'tu-dong.png'), (await win.webContents.capturePage()).toPNG()); await js(`document.querySelector('#dlg').close()`);
  await js(`document.querySelector('[data-tab=channels]').click();document.querySelector('[data-act=editChannel][data-id="${cid}"]').click()`); await new Promise(r => setTimeout(r, 300));
  if (shots) fs.writeFileSync(path.join(shots, 'sua-kenh.png'), (await win.webContents.capturePage()).toPNG());
  await js(`document.querySelector('#dlg [name=topic]').value='Bếp trọ';document.querySelector('#dlg form').requestSubmit()`); await wait(() => store.get('channels', cid).topic === 'Bếp trọ', 5000);
  assert.equal(store.get('channels', cid).connected, undefined); assert.deepEqual(errs, []); ok('mọi màn hình mở được, xem được video, lưu được biểu mẫu');
  F.close(); console.log('TẤT CẢ ĐẠT'); app.exit(0);
})().catch(e => { console.error('HỎNG', e); app.exit(1); });
