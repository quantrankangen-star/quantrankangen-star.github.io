const path = require('path'), fs = require('fs');
const R = require('./rules'), video = require('./video'), tts = require('./tts');
const { channelReport, grades } = require('./report'), { CHANNEL } = require('./store'), { Workspace } = require('./workspace');
const CHUA_DANG = ['choduyet', 'dalich', 'chotay', 'goi'];

class Engine {
  constructor({ store, claude, gemini, fb, textPng, videoDir, notify = () => {}, speak }) {
    Object.assign(this, { store, claude, gemini, fb, textPng, videoDir, notify });
    this.speak = speak || ((text, base) => tts.speak(text, base, store.data.settings, store.secrets.google, gemini));
    this.ws = new Workspace(store, p => this.addChannel(p)); this.busy = false; this.last = { comments: 0, stats: 0, content: 0, purge: 0 }; this.renderChain = Promise.resolve();
    // App tắt đột ngột giữa chừng: không tự làm lại việc có thể đã xong trên Facebook, tránh đăng trùng.
    for (const v of store.data.videos) {
      if (v.status === 'dangdang') Object.assign(v, { status: 'loi', error: 'App bị tắt khi đang đăng. Hãy kiểm tra trên Page xem bài đã lên chưa rồi mới đăng lại.' });
      if (v.status === 'dangdung') Object.assign(v, { status: 'loi', error: 'App bị tắt khi đang dựng. Bấm Dựng lại.' });
      if (v.link === 'danggui') Object.assign(v, { link: 'loi', linkError: 'App bị tắt khi đang gắn link. Kiểm tra bình luận trên bài.' });
    }
    for (const c of store.data.comments) if (c.status === 'danggui') Object.assign(c, { status: 'cannguoi', reason: 'App bị tắt khi đang gửi. Kiểm tra trên Page trước khi gửi lại.' });
    store.save();
  }
  token(c) { const t = this.store.secrets['page_' + c.pageId]; if (!t) throw new Error(`Kênh ${c.name} chưa kết nối Facebook.`); return t; }
  connected(c) { return c.platform === 'facebook' && !!c.pageId && !!this.store.secrets['page_' + c.pageId]; }

  addChannel(p) { const d = CHANNEL(); return this.store.add('channels', { ...d, ...p, linkRule: { ...d.linkRule, ...p.linkRule }, stats: { ...d.stats, ...p.stats } }); }
  async makeKit(id) {
    const c = this.store.must('channels', id);
    const kit = await this.claude.kit({ ten: c.name, nenTang: c.platform, chuDe: c.topic, khach: c.audience, giong: c.tone });
    return this.store.update('channels', id, { kit, audience: c.audience || kit.audience });
  }
  async connectPages(userToken, appId, appSecret) {
    const s = this.store;
    const tok = appId && appSecret ? await this.fb().longLived(appId, appSecret, userToken) : userToken;
    const pages = await this.fb().pages(tok);
    if (!pages.length) throw new Error('Token này không thấy Page nào. Kiểm tra quyền pages_show_list và quyền quản trị Page.');
    for (const p of pages) {
      s.setSecret('page_' + p.id, p.access_token);
      const c = s.data.channels.find(x => x.pageId === p.id) || s.data.channels.find(x => x.platform === 'facebook' && !x.pageId && x.name.trim().toLowerCase() === p.name.trim().toLowerCase());
      const url = p.link || `https://www.facebook.com/${p.id}`;
      if (c) { if (c.pageId !== p.id) { c.history = []; delete c.stats.updatedAt; } Object.assign(c, { pageId: p.id, url }); c.stats.followers = p.followers_count || 0; }
      // Page mới nhập để tắt tự làm nội dung, tránh app tự viết cho Page anh chưa cấu hình.
      else this.addChannel({ name: p.name, pageId: p.id, url, autoContent: false, stats: { followers: p.followers_count || 0 } });
    }
    s.log(`Đã kết nối ${pages.length} Page Facebook.`);
    return pages.length;
  }

  // ---- Nội dung ----
  // Sản phẩm dùng được cho kênh: theo mã hệ kênh trong CSV, hoặc theo danh sách chọn tay.
  productsFor(c) { return this.store.data.products.filter(p => !p.hidden && (p.channelCode ? p.channelCode === c.code : !p.channelIds?.length || p.channelIds.includes(c.id))); }
  // File thành phẩm chưa dùng cho kênh này. Không lấy video app dựng mà anh chưa cho đăng, và không đăng trùng file lên hai kênh cùng nền tảng.
  freshFinals(c) {
    const s = this.store, plat = id => s.get('channels', id)?.platform;
    return this.productsFor(c).filter(p => p.code).flatMap(p => this.ws.finals(p).filter(f => { const used = s.data.videos.filter(v => v.file === f);
      return !used.some(v => v.channelId === c.id || plat(v.channelId) === c.platform) && used.every(v => v.external || v.status === 'dadang'); }).map(file => ({ product: p, file })));
  }
  stock(c) { return this.store.data.videos.filter(v => v.channelId === c.id && v.file && CHUA_DANG.includes(v.status)).length + this.freshFinals(c).length; }
  // Bộ nội dung: tiêu đề, caption, hashtag, bình luận ghim. Có file thành phẩm thì vào hàng chờ duyệt, không thì để anh chép đăng tay.
  async createPack({ channelId, productId, kind, note, file }) {
    const s = this.store, c = s.must('channels', channelId), product = productId ? s.must('products', productId) : null;
    if (file && (!product || !this.ws.finals(product).includes(file))) throw new Error('File không nằm trong final_render của sản phẩm này.');
    kind = R.KINDS[kind] ? kind : R.nextKind(c, s.data.videos);
    const k = await this.claude.pack({ channel: c, product, kind, note, fileName: file && path.basename(file), recent: s.data.videos.filter(v => v.channelId === c.id).slice(-25).map(v => v.title) });
    const v = s.add('videos', { channelId, productId: productId || '', kind, title: k.hook, caption: k.caption, hashtags: k.hashtags, pinned: k.pinned.replace(/https?:\/\/\S+/g, '').trim(), scenes: [],
      ...(file ? { file, external: true, status: 'choduyet', scheduledAt: R.nextSlot(c, s.data.videos), seconds: Math.round(await video.duration(file)) } : { status: 'goi' }) });
    v.finalCaption = file ? undefined : R.buildCaption(v, c, s.data.settings); v.link = !file && this.canLink(v, c) ? 'cho' : 'khong'; s.save();
    if (file) await this.autoApprove(v, c, product);
    s.log(`Đã soạn bộ nội dung "${v.title}" cho ${c.name}.`); return v;
  }
  canLink(v, c) { const p = v.productId && this.store.get('products', v.productId); return !!p && v.kind !== 'giatri' && R.isRealLink(p.link) && R.linkEligibility(c).ok; }
  async createVideo({ channelId, productId, note, kind }) {
    const s = this.store, c = s.must('channels', channelId), product = productId ? s.must('products', productId) : null;
    const recent = s.data.videos.filter(v => v.channelId === c.id).slice(-25).map(v => v.title);
    kind = R.KINDS[kind] ? kind : product ? R.nextKind(c, s.data.videos) : 'giatri'; // không có sản phẩm thì không thể review hay chốt đơn
    const sc = await this.claude.script({ best: R.topVideos(s.data.videos, c.id).map(v => ({ tieuDe: v.title, luotXem: v.views })), kind, channel: c, product, media: video.listMedia(product?.mediaDir), recent, note });
    if (!sc.scenes.length) throw new Error('Kịch bản không có cảnh nào, anh thử lại.');
    const v = s.add('videos', { channelId, productId: productId || '', kind, ...sc, scenes: sc.scenes.slice(0, 12), status: 'nhap' });
    s.log(`Đã viết kịch bản "${v.title}" cho ${c.name}.`);
    return this.renderVideo(v.id);
  }
  // Nhập gói nội dung làm sẵn: thư mục có noi-dung.json cùng các file .mp4, .jpg. Không cần khóa nào.
  // tay = true: người khác (Ngân An) đăng, app chỉ theo dõi lịch và nhắc. Nhập lại gói cũ thì chỉ thêm bài chưa có.
  async importPack(dir, tay) {
    const s = this.store, str = (x, n) => String(x ?? '').trim().slice(0, n); let k;
    try { k = JSON.parse(fs.readFileSync(path.join(dir, 'noi-dung.json'), 'utf8').replace(/^\uFEFF/, '')); } catch { throw new Error('Thư mục này không có file noi-dung.json đúng định dạng. Anh giải nén gói rồi chọn đúng thư mục chứa file đó.'); }
    const page = str(k?.kenh, 100), L = (Array.isArray(k?.bai) ? k.bai : []).slice(0, 60).map((x, i) => {
      const f = str(x?.file, 120), at = Date.parse(x?.gio), src = path.join(dir, f);
      if (!/^[\w-]+\.(mp4|jpg|png)$/i.test(f) || !fs.existsSync(src)) throw new Error(`Bài thứ ${i + 1} thiếu file ${f || 'video'}. Anh giải nén lại cả gói.`);
      if (!str(x.tieuDe, 150) || !Number.isFinite(at)) throw new Error(`Bài thứ ${i + 1} thiếu tiêu đề hoặc giờ đăng.`);
      return { src, f, at, title: str(x.tieuDe, 150), caption: str(x.caption, 2000), hashtags: (Array.isArray(x.hashtags) ? x.hashtags : []).slice(0, 10).map(h => str(h, 40)) }; });
    if (!page || !L.length) throw new Error('Gói này không có bài nào.');
    if (tay == null) return { page, count: L.length }; // chỉ xem trước
    const same = x => String(x || '').trim().toLowerCase() === page.toLowerCase(), slots = [...new Set(L.map(x => R.hm(x.at)))].sort();
    let c = s.data.channels.find(c => c.platform === 'facebook' && (same(c.name) || same(c.pageName)));
    c ||= this.addChannel({ name: page, url: R.isHttp(k.link) ? k.link : '', topic: str(k.chuDe, 300), slots, autoContent: false });
    const out = path.join(this.videoDir, 'goi-noi-dung'); fs.mkdirSync(out, { recursive: true }); let n = 0;
    for (const x of L) {
      if (s.data.videos.some(v => v.channelId === c.id && v.title === x.title)) continue;
      const photo = !/\.mp4$/i.test(x.f), file = path.join(out, `${c.id}-${x.f}`), seconds = photo ? 0 : Math.round(await video.duration(x.src)); fs.copyFileSync(x.src, file);
      s.add('videos', { channelId: c.id, productId: '', kind: 'giatri', external: true, photo, tay: !!tay, file, seconds, title: x.title, caption: x.caption, hashtags: x.hashtags, scenes: [], link: 'khong', scheduledAt: x.at, status: tay ? 'dalich' : 'choduyet' }); n++;
    }
    s.save(); if (!n) throw new Error('Các bài trong gói này đã có trong app rồi.');
    s.log(`Đã nhập ${n} bài cho ${c.name}${tay ? ', Ngân An đăng' : ', app đăng sau khi anh duyệt'}.`); return { n, page, connected: this.connected(c) };
  }
  // Bài do Ngân An đăng: tới giờ thì chuyển sang mục cần đánh dấu, app không đăng để khỏi trùng.
  handOver(now) {
    const L = this.store.data.videos.filter(v => v.tay && v.status === 'dalich' && v.scheduledAt <= now); if (!L.length) return;
    for (const v of L) this.store.update('videos', v.id, { status: 'chotay', finalCaption: R.buildCaption(v, this.store.must('channels', v.channelId), this.store.data.settings) });
    this.notify('Tới giờ đăng', `${L[0].title}${L.length > 1 ? ` và ${L.length - 1} bài khác` : ''}. Ngân An đăng bài này, anh kiểm tra trên Page.`);
  }
  // Dựng lần lượt từng video để không làm treo máy.
  renderVideo(id) { const p = this.renderChain.then(() => this._render(id)); this.renderChain = p.catch(() => {}); return p; }
  async _render(id) {
    const s = this.store, v = s.must('videos', id), c = s.must('channels', v.channelId), product = v.productId && s.get('products', v.productId);
    if (v.external || !v.scenes.length) throw new Error('Đây là file anh làm sẵn, app không dựng lại.');
    if (['dangdang', 'dadang', 'chotay'].includes(v.status)) throw new Error('Video này đã đăng hoặc đang đăng, không dựng lại được.');
    this.dropClones(id); s.update('videos', id, { status: 'dangdung', error: '' });
    try {
      await this.drawScenes(v, product);
      const r = await video.render({
        scenes: v.scenes, mediaDir: product?.mediaDir, workDir: path.join(this.videoDir, '.tam-' + id), outFile: v.file || path.join(product?.code && product.mediaDir ? path.join(product.mediaDir, 'final_render') : this.videoDir, id + '.mp4'),
        speak: this.speak, textPng: this.textPng, music: s.data.settings.musicFile, onStep: (i, n) => { v.step = `${i}/${n}`; s.save(); },
      });
      s.update('videos', id, { file: r.file, seconds: r.seconds, aiVoice: r.hasVoice, aiImage: v.scenes.some(x => x.aiFile && !video.listMedia(product?.mediaDir).includes(x.media)), status: 'choduyet', step: '', scheduledAt: v.scheduledAt || R.nextSlot(c, s.data.videos) });
      s.log(`Đã dựng xong "${v.title}" (${r.seconds} giây).`); await this.autoApprove(v, c, product);
      return v;
    } catch (e) { s.update('videos', id, { status: 'loi', error: e.message, step: '' }); throw e; }
  }
  // Tự duyệt khi kênh đã bật tự đăng: qua số video thử có người duyệt, rồi mỗi video còn phải qua một lượt kiểm tra riêng của Claude.
  async autoApprove(v, c, product) {
    const s = this.store; if (!s.data.settings.autopilot || !c.autoPost || !this.connected(c)) return false;
    const hold = (why, title = 'Video cần anh xem') => { s.update('videos', v.id, { hold: why }); s.log(`"${v.title}" chờ anh duyệt: ${why}`, 'canhbao'); this.notify(title, `${c.pageName || c.name}: ${v.title}`); return false; };
    if ((c.approved || 0) < (c.trial || 0)) return hold(`Video thử ${c.approved + 1}/${c.trial}. Duyệt đủ ${c.trial} video thì app tự đăng các video sau.`, 'Video thử chờ duyệt');
    try { const r = await this.claude.review({ channel: c, product, video: v, images: v.scenes.map(x => x.aiFile).filter(Boolean) }); if (!r.ok || r.problems.length) return hold(r.problems.join(' ') || 'Claude chưa yên tâm về video này.'); }
    catch (e) { return hold(`Chưa kiểm tra được: ${e.message}`); }
    if (v.status !== 'choduyet' || !c.autoPost) return false; // anh đã đổi ý trong lúc kiểm tra
    v.hold = ''; this.approve(v.id); s.log(`"${v.title}" đã qua kiểm tra, tự lên lịch.`); return true;
  }
  // Học giọng viết từ bài của chính Page, hoặc từ các bài anh dán vào.
  async learnVoice(id, text) {
    const c = this.store.must('channels', id); if (!text && !this.connected(c)) throw new Error('Kênh chưa kết nối Facebook. Anh dán vài bài viết vào ô bên dưới.');
    const raw = text ? text.split(/\n\s*\n/) : await this.fb().posts(c.pageId, this.token(c));
    const L = raw.map(x => x.replace(/https?:\/\/\S+/g, '').replace(/(?:\+?84|0)(?:[\s.-]?\d){9}/g, '').trim()).filter(x => x.length >= 40).slice(0, 25).map(x => x.slice(0, 1200));
    if (text ? !L.length : L.length < 3) throw new Error('Chưa đủ bài có lời để học giọng viết (mỗi bài từ 40 ký tự). Anh dán thêm vài bài vào ô bên dưới.');
    this.store.update('channels', id, { voice: (await this.claude.voice(L)).guide }); this.store.log(`Đã học giọng viết của ${c.pageName || c.name} từ ${L.length} đoạn.`); return L.length;
  }
  // Bật chạy tự động cho một Page. Nếu chọn hệ kênh có sẵn thì nối Page vào hệ đó để dùng chung sản phẩm.
  autoRun(id, p) {
    const s = this.store; let c = s.must('channels', id); if (!this.connected(c)) throw new Error('Kênh này chưa kết nối Facebook. Anh vào Cài đặt để kết nối trước.');
    if (!s.secrets.anthropic) throw new Error('Chưa có khóa API Claude. Anh vào Cài đặt để nhập trước.');
    if (p.base && p.base !== id) {
      const b = s.must('channels', p.base); if (b.platform !== 'facebook' || b.pageId) throw new Error('Hệ kênh này đã nối với Page khác.'); if (c.code) throw new Error('Page này đã thuộc một hệ kênh.');
      Object.assign(b, { pageId: c.pageId, pageName: c.pageName || c.name, url: c.url, stats: c.stats, history: c.history, importedAt: c.importedAt, page: c.page, approved: c.approved, voice: c.voice });
      for (const k of ['videos', 'comments', 'sales']) for (const x of s.data[k]) if (x.channelId === id) x.channelId = b.id;
      s.remove('channels', id); c = b;
    }
    Object.assign(c, { topic: p.topic, audience: p.audience, tone: p.tone, slots: p.slots, trial: p.trial, autoContent: true, autoPost: true, autoReply: !!p.autoReply, solo: true, stopped: '', fails: 0 }); if (c.code && this.ws.root) this.ws.saveChannel(c);
    s.data.settings.autopilot = true; s.save(); s.log(`Đã bật chạy tự động cho ${c.pageName || c.name}.`); return c.id;
  }
  stopRun(id, why = '') { const c = this.store.update('channels', id, { autoContent: false, autoPost: false, autoReply: false, stopped: why }); this.store.log(`Đã dừng chạy tự động ${c.pageName || c.name}${why ? ': ' + why : '.'}`, why ? 'loi' : 'tin'); if (why) this.notify('App đã dừng kênh', `${c.pageName || c.name}: ${why}`); }
  // Cảnh chưa có hình thật thì nhờ Gemini vẽ minh họa. Lỗi thì dùng nền chữ, không làm hỏng cả video.
  async drawScenes(v, product) {
    const s = this.store; if (!s.data.settings.geminiImages || !this.gemini?.ready) return;
    const real = new Set(video.listMedia(product?.mediaDir)), dir = path.join(this.videoDir, 'anh-ai');
    for (let i = 0; i < v.scenes.length; i++) {
      const x = v.scenes[i]; if (real.has(x.media) || !x.imagePrompt || (x.aiPrompt === x.imagePrompt && fs.existsSync(x.aiFile || ''))) continue;
      v.step = `vẽ hình ${i + 1}/${v.scenes.length}`; s.save();
      try { const r = await this.gemini.scene(x.imagePrompt); fs.mkdirSync(dir, { recursive: true });
        x.aiFile = path.join(dir, `${v.id}-${i + 1}.${/png/.test(r.mime) ? 'png' : /webp/.test(r.mime) ? 'webp' : 'jpg'}`); x.aiPrompt = x.imagePrompt; fs.writeFileSync(x.aiFile, r.buf); s.save(); }
      catch (e) { s.log(`Không tạo được hình bằng Gemini, dùng nền chữ: ${e.message}`, 'canhbao'); return; }
    }
  }
  async kitImage(id, which) {
    const c = this.store.must('channels', id); if (!c.kit) throw new Error('Anh soạn bộ nhận diện trước.');
    const r = await this.gemini.image(which === 'cover' ? c.kit.coverPrompt : c.kit.avatarPrompt, which === 'cover' ? '16:9' : '1:1'), dir = path.join(this.videoDir, 'nhan-dien'); fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, `${c.code || c.id}-${which === 'cover' ? 'anh-bia' : 'dai-dien'}-${Date.now()}.${/png/.test(r.mime) ? 'png' : 'jpg'}`); fs.writeFileSync(f, r.buf); return f;
  }
  approve(id) {
    const s = this.store, v = s.must('videos', id), c = s.must('channels', v.channelId);
    if (!v.file || !fs.existsSync(v.file)) throw new Error('Video chưa dựng xong.');
    if (!['choduyet', 'loi'].includes(v.status)) throw new Error('Video này không ở trạng thái chờ duyệt.');
    let at = v.scheduledAt; if (!at || at < Date.now()) at = R.nextSlot(c, s.data.videos);
    if (!at) throw new Error('Kênh chưa có khung giờ đăng.');
    s.update('videos', id, { status: 'dalich', scheduledAt: at, error: '', checked: false }); this.fanout(v, c); return v;
  }
  // Duyệt một lần, xếp lịch cho các trang cùng hệ kênh trên nền tảng khác.
  fanout(v, c) {
    const s = this.store; if (!c.code || v.cloneOf || c.solo) return; // kênh chạy tự động không tạo việc đăng tay ở nền tảng khác
    for (const o of s.data.channels.filter(o => o.code === c.code && o.id !== c.id && o.platform !== c.platform && !s.data.videos.some(x => x.file === v.file && x.channelId === o.id)))
      s.add('videos', { cloneOf: v.id, external: true, channelId: o.id, productId: v.productId, kind: v.kind, title: v.title, caption: v.caption, hashtags: v.hashtags, pinned: v.pinned, aiVoice: v.aiVoice, aiImage: v.aiImage, file: v.file, seconds: v.seconds, scenes: [], status: 'dalich', scheduledAt: R.nextSlot(o, s.data.videos) });
  }
  // Sửa, bỏ duyệt hoặc dựng lại bản chính thì rút các bản sao chưa đăng.
  dropClones(id) { const s = this.store; s.data.videos = s.data.videos.filter(v => !(v.cloneOf === id && ['dalich', 'chotay'].includes(v.status))); s.save(); }

  sisterFor(c) {
    const s = this.store, n = s.data.settings.crossEvery, others = s.data.channels.filter(x => x.id !== c.id && R.isHttp(x.url));
    const count = s.data.videos.filter(v => v.channelId === c.id && v.publishedAt).length;
    return n > 0 && others.length && (count + 1) % n === 0 ? others[Math.floor(count / n) % others.length] : null;
  }
  async publish(v) {
    const s = this.store, c = s.must('channels', v.channelId);
    const caption = R.buildCaption(v, c, s.data.settings, this.sisterFor(c));
    const product = v.productId && s.get('products', v.productId);
    const link = this.canLink(v, c) ? 'cho' : 'khong';
    if (product && v.kind !== 'giatri' && product.link && !R.isRealLink(product.link)) s.log(`${product.name} đang dùng link mẫu DEMO nên app không gắn link.`, 'canhbao');
    if (!this.connected(c)) {
      s.update('videos', v.id, { status: 'chotay', finalCaption: caption, link });
      s.log(`Đến giờ đăng "${v.title}" lên ${c.name}. Kênh này cần anh đăng tay.`, 'canhbao');
      this.notify('Đến giờ đăng video', `${c.name}: ${v.title}`); return;
    }
    if (!v.photo && (v.seconds < 3 || v.seconds > 90)) { s.update('videos', v.id, { status: 'loi', error: `Reels cần dài 3-90 giây, video này dài ${v.seconds} giây.` }); s.log(`"${v.title}" không đăng được vì dài ${v.seconds} giây.`, 'loi'); return; }
    s.update('videos', v.id, { status: 'dangdang', finalCaption: caption });
    try {
      const r = v.photo ? await this.fb().publishPhoto(c.pageId, this.token(c), v.file, caption, id => s.update('videos', v.id, { postId: id })) : await this.fb().publishReel(c.pageId, this.token(c), v.file, { title: v.title, description: caption, ai: v.aiVoice || v.aiImage }, id => s.update('videos', v.id, { postId: id }));
      c.fails = 0; this.markPosted(v.id, r.url, { postId: r.id, link, checked: !!v.photo });
    } catch (e) {
      s.update('videos', v.id, { status: 'loi', error: e.message + (v.postId ? ' (File đã tải lên, hãy kiểm tra Page trước khi đăng lại.)' : '') });
      s.log(`Đăng "${v.title}" thất bại: ${e.message}`, 'loi'); this.notify('Đăng video thất bại', v.title);
      c.fails = (c.fails || 0) + 1; if (c.autoPost && (c.fails >= 2 || e.code === 190)) this.stopRun(c.id, e.code === 190 ? 'Mã truy cập Facebook hết hạn, anh kết nối lại trong Cài đặt.' : 'Đăng lỗi 2 lần liên tiếp.');
    }
  }
  markPosted(id, url, extra = {}) {
    const s = this.store, v = s.must('videos', id), c = s.must('channels', v.channelId);
    s.update('videos', id, { status: 'dadang', url, publishedAt: Date.now(), error: '', ...extra });
    c.stats.posts = (c.stats.posts || 0) + 1; c.stats.firstPostAt ||= Date.now();
    s.log(`Đã đăng "${v.title}" lên ${c.name}.`);
    if (this.ws.root) { try { this.ws.logPublished(v, c, v.productId && s.get('products', v.productId)); this.ws.statuses(); } catch (e) { s.log(`Bài đã đăng nhưng chưa ghi được vào thư mục làm việc: ${e.message}`, 'loi'); } }
  }
  // Kiểm tra bài đã thật sự hiện trên Page hay bị Facebook báo lỗi khi xử lý.
  async verifyPosts(now) {
    const s = this.store;
    for (const v of s.data.videos.filter(v => v.status === 'dadang' && v.postId && !v.checked && now - v.publishedAt > 2 * R.PHUT && now - v.publishedAt < R.NGAY)) {
      const c = s.get('channels', v.channelId); if (!c || !this.connected(c)) continue;
      const r = await this.fb().status(v.postId, this.token(c)); if (r.state === 'cho') continue;
      if (r.state === 'xong') { s.update('videos', v.id, { checked: true }); continue; }
      c.stats.posts = Math.max(0, c.stats.posts - 1); s.update('videos', v.id, { status: 'loi', checked: true, publishedAt: undefined, error: 'Facebook không xử lý được video: ' + r.message });
      s.log(`"${v.title}" bị Facebook báo lỗi khi xử lý: ${r.message}`, 'loi'); this.notify('Facebook báo lỗi video', v.title);
    }
  }
  async attachLinks(now) {
    const s = this.store;
    for (const v of s.data.videos.filter(v => v.status === 'dadang' && v.link === 'cho' && v.postId && now - v.publishedAt > 2 * R.PHUT && now >= (v.linkRetryAt || 0))) {
      const c = s.get('channels', v.channelId), p = s.get('products', v.productId);
      if (!c || !p || !this.connected(c)) continue;
      s.update('videos', v.id, { link: 'danggui' });
      try { const r = await this.fb().comment(v.postId, this.token(c), R.linkComment(p, s.data.settings, v.pinned)); s.update('videos', v.id, { link: 'dagan', linkCommentId: r.id }); s.log(`Đã gắn link sản phẩm vào "${v.title}".`); }
      catch (e) {
        // Chỉ thử lại khi Facebook trả lời rõ là lỗi. Mất mạng giữa chừng thì không chắc, để anh kiểm tra.
        const n = (v.linkTries || 0) + 1, retry = e.status && n < 5;
        s.update('videos', v.id, { link: retry ? 'cho' : 'loi', linkTries: n, linkRetryAt: now + n * 10 * R.PHUT, linkError: e.message });
        if (!retry) s.log(`Không gắn được link vào "${v.title}": ${e.message}`, 'loi');
      }
    }
  }

  // ---- Bình luận ----
  async syncComments(now = Date.now()) {
    const s = this.store;
    for (const c of s.data.channels.filter(c => this.connected(c))) {
      try {
        for (const v of s.data.videos.filter(v => v.channelId === c.id && v.postId && !v.imported && v.status === 'dadang' && now - v.publishedAt < 30 * R.NGAY)) {
          for (const m of await this.fb().comments(v.postId, this.token(c))) {
            if (!m.message || m.from?.id === c.pageId || m.id === v.linkCommentId || s.get('comments', m.id) || s.data.forgotten.some(x => x.id === m.id)) continue;
            const replied = (m.comments?.data || []).some(x => x.from?.id === c.pageId);
            s.data.comments.push({ id: m.id, channelId: c.id, videoId: v.id, from: m.from?.name || 'Người xem', text: m.message.slice(0, 1500), t: Date.parse(m.created_time) || now, status: replied ? 'datraloi' : 'moi' });
          }
        }
      } catch (e) { s.log(`Không đọc được bình luận của ${c.name}: ${e.message}`, 'loi'); }
    }
    s.save();
  }
  async draftReplies() {
    const s = this.store;
    for (const c of s.data.channels) {
      const news = s.data.comments.filter(x => x.channelId === c.id && x.status === 'moi').slice(0, 25);
      if (!news.length) continue;
      // Không gửi tên người bình luận hay mã bình luận thật cho Claude, chỉ gửi số thứ tự.
      const items = news.map((x, i) => { const v = s.get('videos', x.videoId), p = v?.productId && s.get('products', v.productId);
        return { id: String(i + 1), binhLuan: x.text, video: v?.title || '', sanPham: p ? { ten: p.name, thongTin: p.notes, gia: p.price } : null, linkDaGan: v?.link === 'dagan' }; });
      const out = await this.claude.replies({ channel: c, items });
      const byId = new Map(out.items.map(i => [i.id, i]));
      for (const [i, x] of news.entries()) {
        const r = byId.get(String(i + 1));
        if (!r) { Object.assign(x, { status: 'cannguoi', draft: '', reason: 'Claude chưa xử lý được' }); continue; }
        Object.assign(x, { draft: r.reply, reason: r.reason, status: r.action === 'bo_qua' ? 'boqua' : r.action === 'can_nguoi' || !R.safeReply(r.reply) ? 'cannguoi' : 'choduyet' });
      }
      const need = news.filter(x => x.status === 'cannguoi').length;
      if (need) this.notify('Có bình luận cần anh xem', `${c.name}: ${need} bình luận`);
      s.log(`Đã soạn trả lời cho ${news.length} bình luận của ${c.name}.`);
    }
  }
  async sendReply(id, text, auto = false) {
    const s = this.store, x = s.must('comments', id), c = s.must('channels', x.channelId), msg = (text ?? x.draft ?? '').trim();
    if (!msg) throw new Error('Câu trả lời đang trống.');
    if (!['moi', 'choduyet', 'cannguoi'].includes(x.status)) throw new Error('Bình luận này đã được xử lý.');
    const token = this.token(c), old = x.status;
    s.update('comments', id, { status: 'danggui', draft: msg });
    try { await this.fb().comment(id, token, msg); s.update('comments', id, { status: 'datraloi', repliedAt: Date.now(), auto }); }
    catch (e) { s.update('comments', id, { status: e.status ? old : 'cannguoi', reason: e.message }); throw e; }
  }
  async autoReplies(now = Date.now()) {
    const s = this.store; let room = 20 - s.data.comments.filter(x => x.auto && now - (x.repliedAt || 0) < R.GIO).length;
    for (const x of s.data.comments.filter(x => x.status === 'choduyet')) {
      if (room <= 0) break;
      const c = s.get('channels', x.channelId); if (!c?.autoReply || !this.connected(c)) continue;
      try { await this.sendReply(x.id, undefined, true); room--; }
      catch (e) { s.update('comments', x.id, { status: 'cannguoi', reason: e.message }); s.log(`Trả lời bình luận lỗi: ${e.message}`, 'loi'); break; }
    }
  }

  // ---- Số liệu ----
  snapshotDay(c, now) {
    // Mỗi ngày một mốc, giữ số mới nhất trong ngày. Lần đầu có số thật thì bỏ các mốc cũ, để số sẵn có không bị tính là tăng trưởng.
    if (!c.stats.updatedAt) c.history = []; c.stats.updatedAt = now;
    c.history ||= []; const x = { day: R.dayKey(now), t: now, followers: c.stats.followers || 0, views: c.stats.views || 0 };
    if (c.history.at(-1)?.day === x.day) c.history[c.history.length - 1] = x; else c.history.push(x);
  }
  // Đưa các Reels đăng ngoài app vào để tính số liệu. App không đọc bình luận của các bài này.
  async importPosts(c, now) {
    const s = this.store, first = !c.importedAt, since = first ? now - 90 * R.NGAY : c.importedAt - 3 * R.NGAY; let n = 0;
    for (const p of (await this.fb().reels(c.pageId, this.token(c), since)).sort((a, b) => a.t - b.t)) {
      if (s.data.skipPosts.includes(p.id) || s.data.videos.some(v => v.postId === p.id)) continue;
      s.data.videos.push({ id: 'fb' + p.id, createdAt: now, imported: true, external: true, checked: true, channelId: c.id, productId: '', kind: '', postId: p.id, url: p.url, status: 'dadang', link: 'khong', publishedAt: p.t, seconds: p.seconds,
        title: (p.title || p.description.split('\n')[0] || 'Reels không có tiêu đề').slice(0, 120), caption: p.description.slice(0, 2000), hashtags: [], scenes: [] });
      c.stats.posts = (c.stats.posts || 0) + 1; c.stats.firstPostAt = Math.min(c.stats.firstPostAt || p.t, p.t); n++;
    }
    c.importedAt = now; if (n) s.log(`Đã đọc ${n} bài đăng ngoài app của ${c.name}.`);
  }
  // Ghi lượt xem mới đọc được. Bài cũ nhập từ ngoài vào không được tính là tăng trưởng: cộng bù vào các mốc trước.
  setViews(c, v, n) {
    if (v.imported && v.views == null && v.publishedAt < (c.history?.at(-1)?.t || 0)) for (const x of c.history) x.views += n;
    v.views = n;
  }
  spotHot(c, now) {
    const s = this.store, news = [];
    for (const v of s.data.videos.filter(v => v.channelId === c.id && !v.hotAt)) { const b = R.breakout(v, s.data.videos, now); if (!b) continue; v.hotAt = now; if (now - v.publishedAt < 7 * R.NGAY) news.push([v, b]); }
    for (const [v, b] of news) s.log(`"${v.title}" của ${c.name} đang bật: ${v.views.toLocaleString('vi-VN')} lượt xem, thường ngày khoảng ${b.usual.toLocaleString('vi-VN')}.`);
    if (news.length) this.notify('Có video đang bật', `${c.name}: ${news[0][0].title}${news.length > 1 ? ` và ${news.length - 1} video khác` : ''}`);
  }
  // Mỗi lúc chỉ chạy một lượt đọc số liệu.
  syncStats(now = Date.now(), force = false) { return this.statsRun ||= this._syncStats(now, force).finally(() => { this.statsRun = null; }); }
  async _syncStats(now, force) {
    const s = this.store;
    for (const c of s.data.channels) {
      if (!this.connected(c)) continue; // kênh nhập tay: chỉ ghi mốc khi anh nhập số
      const before = R.linkEligibility(c, now).ok;
      try {
        let ask = true; c.insightError = '';
        const chan = e => { c.insightError = e.message; if ([4, 10, 17, 32, 190, 613].includes(e.code) || e.code >= 200 && e.code < 300) ask = false; }; // thiếu quyền hoặc quá lượt gọi thì thôi hỏi tiếp
        c.stats.followers = await this.fb().followers(c.pageId, this.token(c));
        try { await this.importPosts(c, now); } catch (e) { chan(e); }
        // Bài cũ ít đổi, đọc mỗi ngày một lần. Mỗi lượt tối đa 60 bài một kênh để không vượt hạn mức gọi của Facebook; phần còn lại để lượt sau.
        const fresh = v => now - v.publishedAt <= 7 * R.NGAY, L = s.data.videos.filter(v => v.channelId === c.id && v.postId && !v.photo && v.status === 'dadang' && now - v.publishedAt < 90 * R.NGAY && (force || fresh(v) || now - (v.statsAt || 0) >= 20 * R.GIO));
        for (const v of L.sort((a, b) => fresh(b) - fresh(a) || (a.statsAt || 0) - (b.statsAt || 0) || b.publishedAt - a.publishedAt).slice(0, 60)) {
          const n = await this.fb().views(v.postId, this.token(c)); if (n != null) this.setViews(c, v, n);
          if (ask) try { const { plays, ...m } = await this.fb().reel(v.postId, this.token(c)); if (n == null && plays != null) this.setViews(c, v, plays); v.m = { ...v.m, ...JSON.parse(JSON.stringify(m)) }; } catch (e) { chan(e); }
          v.statsAt = now;
        }
        c.stats.views = s.data.videos.filter(v => v.channelId === c.id).reduce((a, v) => a + (v.views || 0), 0);
        this.snapshotDay(c, now); this.spotHot(c, now);
        if (ask) try { c.page = await this.fb().page(c.pageId, this.token(c)); } catch (e) { c.page = null; if (e.code !== 100) chan(e); }
      } catch (e) { s.log(`Không đọc được số liệu ${c.name}: ${e.message}`, 'loi'); if (e.code === 190 && c.autoPost) this.stopRun(c.id, 'Mã truy cập Facebook hết hạn, anh kết nối lại trong Cài đặt.'); }
      if (!before && R.linkEligibility(c, now).ok) { s.log(`${c.name} đã đủ điều kiện gắn link sản phẩm.`); this.notify('Kênh đủ điều kiện gắn link', c.name); }
    }
    s.save();
  }

  report(days = 28, now = Date.now()) { const d = this.store.data, g = grades(d.channels, d, now); return d.channels.map(c => ({ grade: g[c.id], ...channelReport(c, d, { days, now, stock: this.stock(c), connected: this.connected(c) }) })); }

  // ---- Thời hạn lưu dữ liệu, đúng như trang quyền riêng tư đã ghi ----
  purge(now = Date.now()) {
    const d = this.store.data, old = now - 730 * R.NGAY;
    d.comments = d.comments.filter(x => now - x.t < 365 * R.NGAY); d.forgotten = d.forgotten.filter(x => now - x.t < 60 * R.NGAY);
    for (const c of d.channels) c.history = (c.history || []).filter(x => x.t > old);
    d.videos = d.videos.filter(v => !(v.imported && v.publishedAt < old));
    for (const v of d.videos) if (v.publishedAt && v.publishedAt < old) { delete v.views; delete v.m; }
    d.sales = d.sales.filter(x => x.day > R.dayKey(old));
    for (const f of fs.readdirSync(this.store.dir)) { const m = /\.hong-(\d+)$/.exec(f); if (m && now - m[1] > 30 * R.NGAY) fs.rmSync(path.join(this.store.dir, f), { force: true }); }
    this.store.save(); this.store.save(); // lần hai để bản sao lưu .bak cũng không còn dữ liệu đã xóa
  }
  // Người xem yêu cầu xóa dữ liệu: bỏ mọi bình luận theo tên, nhớ lại mã bình luận để không tải về nữa.
  forget(name) {
    const d = this.store.data, k = String(name).trim().toLowerCase(), L = d.comments.filter(x => x.from.trim().toLowerCase() === k);
    d.forgotten.push(...L.map(x => ({ id: x.id, t: Date.now() }))); d.comments = d.comments.filter(x => !L.includes(x));
    for (const f of fs.readdirSync(this.store.dir)) if (/\.hong-\d+$/.test(f)) fs.rmSync(path.join(this.store.dir, f), { force: true });
    this.store.save(); this.store.save(); return L.length;
  }

  // ---- Tự lái ----
  async fillQueue(now = Date.now()) {
    const s = this.store;
    for (const c of s.data.channels.filter(c => c.autoContent && c.topic && this.connected(c))) {
      const mine = s.data.videos.filter(v => v.channelId === c.id);
      const queued = mine.filter(v => ['dangdung', 'choduyet', 'dalich'].includes(v.status)).length;
      if (queued >= c.slots.length * s.data.settings.queueDays) continue;
      if (mine.filter(v => v.status === 'loi' && now - v.createdAt < R.NGAY).length >= 3) continue; // lỗi liên tục thì dừng, khỏi tốn tiền
      const ready = this.freshFinals(c)[0]; // ưu tiên video anh đã làm sẵn
      if (ready) { await this.createPack({ channelId: c.id, productId: ready.product.id, file: ready.file }); return; }
      const ps = this.productsFor(c).filter(p => !p.code || (p.status !== 'DRAFT' && video.listMedia(p.mediaDir).length));
      const lastUse = p => Math.max(0, ...mine.filter(v => v.productId === p.id).map(v => v.createdAt));
      const p = ps.sort((a, b) => lastUse(a) - lastUse(b))[0]; // sản phẩm lâu chưa làm nhất
      await this.createVideo({ channelId: c.id, productId: p?.id });
      return; // mỗi lượt một video
    }
  }
  async tick(now = Date.now()) {
    if (this.busy) return; this.busy = true;
    const s = this.store, step = async (name, f) => { try { await f(); } catch (e) { const m = `${name}: ${e.message}`; if (this.lastErr !== m) { this.lastErr = m; s.log(m, 'loi'); } } };
    try {
      await step('Thư mục làm việc', () => this.ws.sync());
      // Bài đã duyệt luôn được đăng đúng giờ, kể cả khi tắt Tự lái.
      await step('Đăng bài', async () => {
        this.handOver(now);
        const { publish, reschedule } = R.duePosts(s.data, now);
        for (const v of reschedule) { const c = s.get('channels', v.channelId); s.update('videos', v.id, { scheduledAt: R.nextSlot(c, s.data.videos, now) }); s.log(`"${v.title}" trễ quá 12 giờ, đã xếp lại lịch.`, 'canhbao'); }
        for (const v of publish) await this.publish(v);
      });
      await step('Kiểm tra bài đăng', () => this.verifyPosts(now));
      await step('Gắn link', () => this.attachLinks(now));
      if (now - this.last.purge > R.NGAY) { this.last.purge = now; await step('Dọn dữ liệu cũ', () => this.purge(now)); }
      if (now - this.last.stats > 3 * R.GIO) { this.last.stats = now; step('Số liệu', () => this.syncStats(now)); } // chạy song song: nhiều Page thì đọc lâu, không được làm trễ giờ đăng
      if (s.data.settings.autopilot && s.secrets.anthropic) {
        if (now - this.last.comments > 10 * R.PHUT) { this.last.comments = now;
          await step('Đọc bình luận', () => this.syncComments(now)); await step('Soạn trả lời', () => this.draftReplies()); await step('Gửi trả lời', () => this.autoReplies(now)); }
        if (now - this.last.content > 5 * R.PHUT) { this.last.content = now; await step('Làm nội dung', () => this.fillQueue(now)); }
      }
    } finally { this.busy = false; }
  }
}
module.exports = { Engine };
