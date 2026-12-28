const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, Notification, Tray, Menu, nativeImage, protocol, net } = require('electron');
const path = require('path'), fs = require('fs'), { pathToFileURL } = require('url');
const { Store } = require('./store'), { Claude } = require('./claude'), { Engine } = require('./engine'), { Facebook } = require('./facebook'), { Gemini } = require('./gemini');
const { textPng } = require('./textpng'), agent = require('./agent'), R = require('./rules'), { listMedia } = require('./video'), { sheets } = require('./report'), { toCsv } = require('./workspace');

let win, tray, store, engine, claude, gemini, quitting = false, chatBusy = false;
const TEST = !app.isPackaged && process.env.TLK_TEST_DIR;
if (TEST) app.setPath('userData', TEST);
if (!TEST && !app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { win?.show(); win?.focus(); });
protocol.registerSchemesAsPrivileged([{ scheme: 'clip', privileges: { stream: true, supportFetchAPI: true } }]);

const crypt = {
  encrypt: s => { if (safeStorage.isEncryptionAvailable()) return safeStorage.encryptString(s); if (TEST) return Buffer.from(s); throw new Error('Máy này không hỗ trợ mã hóa khóa, app không lưu khóa ở dạng thường.'); },
  decrypt: b => (safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(b) : b.toString()),
};
const notify = (title, body) => { if (Notification.isSupported()) { const n = new Notification({ title, body }); n.on('click', () => win?.show()); n.show(); } };
const confirm = async (message, detail) => TEST ? true : (await dialog.showMessageBox(win, { type: 'question', message, detail, buttons: ['Đồng ý', 'Không'], defaultId: 1, cancelId: 1, noLink: true })).response === 0;
const count = x => { const n = Number(x); if (x === '' || !(n >= 0) || !Number.isFinite(n)) throw new Error('Số không hợp lệ.'); return n; };
const decimalComma = () => { try { return (1.5).toLocaleString(app.getSystemLocale().split('@')[0]).includes(','); } catch { return true; } };
const pick = (o, keys) => Object.fromEntries(keys.filter(k => k in (o || {})).map(k => [k, o[k]]));

function snapshot() {
  const d = store.data;
  return { settings: d.settings, kinds: R.KINDS, channels: d.channels.map(c => ({ ...c, history: undefined, stock: engine.stock(c), week: R.weekly(c, d.videos, d.comments), nextKind: R.nextKind(c, d.videos), connected: engine.connected(c), link: R.linkEligibility(c) })), products: d.products.filter(p => !p.hidden).map(p => ({ ...p, ...engine.ws.counts(p), files: engine.ws.finals(p), realLink: R.isRealLink(p.link), media: listMedia(p.mediaDir).length })),
    top: R.topVideos(d.videos), hot: d.videos.filter(v => v.hotAt && Date.now() - v.publishedAt < 14 * R.NGAY && R.breakout(v, d.videos)).sort((a, b) => b.publishedAt - a.publishedAt).slice(0, 8).map(v => ({ id: v.id, channelId: v.channelId, title: v.title, views: v.views, url: v.url, ...R.breakout(v, d.videos) })), videos: [...d.videos.filter(v => !v.imported).slice(-400), ...d.videos.filter(v => v.imported).sort((a, b) => a.publishedAt - b.publishedAt).slice(-200)], comments: d.comments.slice(-400), log: d.log.slice(0, 200), spent: claude.spentToday(), crossDone: d.crossDone,
    has: { anthropic: !!store.secrets.anthropic, google: !!store.secrets.google, gemini: gemini.ready }, geminiToday: gemini.imagesToday(), version: app.getVersion() };
}

const api = {
  state: snapshot,
  chatView: () => agent.view(store.data.chat),
  chatReset: () => { store.data.chat = []; store.save(); },
  chat: async text => {
    if (chatBusy) throw new Error('Claude đang làm việc trước, anh chờ một chút.');
    chatBusy = true;
    try { return await agent.chat(engine, String(text), confirm, n => win.webContents.send('step', n)); } finally { chatBusy = false; }
  },
  saveSettings: p => {
    const clean = pick(p, ['model', 'autopilot', 'dailyBudgetUsd', 'queueDays', 'minStock', 'tts', 'googleVoice', 'musicFile', 'disclosure', 'aiLabel', 'aiLabelText', 'geminiImages', 'geminiImagesPerDay', 'geminiImageModel', 'geminiTtsModel', 'geminiVoice', 'crossEvery', 'graphVersion', 'openAtLogin']);
    for (const k of ['dailyBudgetUsd', 'queueDays', 'minStock', 'geminiImagesPerDay', 'crossEvery']) if (k in clean) { clean[k] = Number(clean[k]); if (!(clean[k] >= 0)) throw new Error('Số không hợp lệ.'); }
    if ('disclosure' in clean && !clean.disclosure.trim()) throw new Error('Câu công khai link tiếp thị không được để trống.');
    for (const k of ['geminiImageModel', 'geminiTtsModel', 'geminiVoice']) if (k in clean && !/^[\w.-]+$/.test(clean[k])) throw new Error('Tên mô hình hoặc giọng Gemini không hợp lệ.');
    if ('graphVersion' in clean && !/^v\d+\.\d+$/.test(clean.graphVersion)) throw new Error('Phiên bản Graph API có dạng v27.0.');
    if ('openAtLogin' in clean && app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!clean.openAtLogin, args: ['--an'] });
    Object.assign(store.data.settings, clean); store.save(); if (clean.autopilot) engine.tick();
  },
  saveKey: ({ name, value }) => { if (!['anthropic', 'google', 'gemini'].includes(name)) throw new Error('Khóa không hợp lệ.'); store.setSecret(name, String(value).trim()); if (name === 'gemini' && store.data.settings.tts === 'windows') store.data.settings.tts = 'gemini'; store.save(); },
  testGemini: () => gemini.check(),
  kitImage: async ({ id, which }) => { const f = await engine.kitImage(id, which); if (!TEST) shell.showItemInFolder(f); return f; },
  testClaude: async () => { const c = claude.client(); await c.models.retrieve(store.data.settings.model); return 'Kết nối Claude tốt.'; },
  connectFacebook: ({ token, appId, appSecret }) => { if (!token?.trim()) throw new Error('Anh chưa dán mã truy cập.'); return engine.connectPages(token.trim(), appId?.trim(), appSecret?.trim()); },
  saveChannel: c => {
    const p = pick(c, ['name', 'code', 'hook', 'hashtags', 'mix', 'kpi', 'platform', 'url', 'topic', 'audience', 'tone', 'slots', 'autoContent', 'autoPost', 'autoReply', 'linkRule', 'linkOverride', 'voice']);
    if (!p.name?.trim()) throw new Error('Kênh cần có tên.');
    if (p.url && !R.isHttp(p.url)) throw new Error('Link kênh phải bắt đầu bằng http.');
    if (p.code && !/^[\w-]+$/.test(p.code)) throw new Error('Mã hệ kênh chỉ gồm chữ không dấu, số, gạch dưới.');
    if (!p.slots?.length || !p.slots.every(x => /^([01]\d|2[0-3]):[0-5]\d$/.test(x))) throw new Error('Khung giờ có dạng 11:00, cách nhau bằng dấu phẩy.');
    if (c.id) { const o = store.must('channels', c.id); if (!engine.connected(o) && c.stats) { const n = pick(c.stats, ['followers', 'views']); if (Object.keys(n).some(k => n[k] !== (o.stats[k] || 0))) { Object.assign(o.stats, n); engine.snapshotDay(o, Date.now()); } } store.update('channels', c.id, p); if (p.code && engine.ws.root) engine.ws.saveChannel(o); return o.id; }
    if (p.code && store.data.channels.some(x => x.code === p.code && x.platform === p.platform)) throw new Error('Hệ kênh này đã có trang trên nền tảng đó.');
    const n = engine.addChannel(p); if (p.code && engine.ws.root) engine.ws.saveChannel(n); return n.id;
  },
  makeKit: id => engine.makeKit(id).then(() => null),
  deleteChannel: async id => { const c = store.must('channels', id);
    if (!await confirm(`Xóa kênh "${c.name}" khỏi app?`, 'Lịch và bình luận của kênh trong app cũng bị xóa. Kênh trên mạng xã hội không bị ảnh hưởng.')) return;
    if (c.pageId) store.setSecret('page_' + c.pageId, ''); store.data.videos = store.data.videos.filter(v => v.channelId !== id); store.data.comments = store.data.comments.filter(x => x.channelId !== id); store.data.sales = store.data.sales.filter(x => x.channelId !== id); store.remove('channels', id); if (c.code && engine.ws.root) engine.ws.removeChannel(c); },
  saveProduct: p => {
    const q = pick(p, ['name', 'link', 'price', 'notes', 'mediaDir', 'channelIds']);
    if (!q.name?.trim()) throw new Error('Sản phẩm cần có tên.'); if (q.link && !R.isHttp(q.link)) throw new Error('Link sản phẩm phải bắt đầu bằng http.');
    if (engine.ws.root && (!p.id || store.must('products', p.id).code)) return engine.ws.saveProduct(p.id && store.must('products', p.id), { ...q, ...pick(p, ['code', 'channelCode', 'commission', 'status']) }).id;
    return (p.id ? store.update('products', p.id, q) : store.add('products', q)).id;
  },
  deleteProduct: async id => { if (await confirm(`Xóa sản phẩm "${store.must('products', id).name}" khỏi app?`, 'Dòng trong affiliate_links.csv cũng được bỏ. Ảnh và clip trên máy vẫn giữ nguyên.')) { const p = store.must('products', id); if (p.code && engine.ws.root) engine.ws.removeProduct(p); store.remove('products', id); } },
  setupWorkspace: dir => { const root = String(dir || '').trim(); if (!path.isAbsolute(root)) throw new Error('Đường dẫn thư mục chưa đúng, ví dụ C:\\affiliate-factory'); engine.ws.setup(root); },
  syncWorkspace: () => engine.ws.sync(true),
  openWorkspace: async sub => { const e = await shell.openPath(sub ? store.must('products', sub).mediaDir : engine.ws.root); if (e) throw new Error(e); },
  createPack: p => engine.createPack(p).then(v => v.id),
  pickFolder: async () => (await dialog.showOpenDialog(win, { properties: ['openDirectory'] })).filePaths[0] || '',
  pickMusic: async () => (await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Nhạc', extensions: ['mp3', 'm4a', 'wav'] }] })).filePaths[0] || '',
  createVideo: p => engine.createVideo(p).then(v => v.id),
  saveVideo: v => { const o = store.must('videos', v.id); if (['dangdang', 'dadang', 'dangdung'].includes(o.status)) throw new Error('Không sửa được video ở trạng thái này.');
    const p = pick(v, ['title', 'caption', 'hashtags', 'scenes', 'scheduledAt']); if ('scheduledAt' in p && !Number.isFinite(p.scheduledAt)) throw new Error('Giờ đăng không hợp lệ.'); store.update('videos', v.id, p); if (o.status === 'dalich' && !o.cloneOf) { engine.dropClones(o.id); engine.fanout(o, store.must('channels', o.channelId)); } },
  renderVideo: id => engine.renderVideo(id).then(() => null),
  approve: ids => { ids.forEach(id => { const v = engine.approve(id), c = store.must('channels', v.channelId); v.hold = ''; if (!v.cloneOf) c.approved = (c.approved || 0) + 1; }); store.save(); },
  learnVoice: ({ id, text }) => engine.learnVoice(id, String(text || '').trim()),
  addScripts: ({ channelId, text }) => { const ids = engine.addScripts(channelId, String(text || '').trim()); for (const id of ids) engine.renderVideo(id).catch(e => store.log(`Dựng video lỗi: ${e.message}`, 'loi')); return ids.length; },
  autoRun: async p => { const slots = p.slots || [], t = Number(p.trial); if (!p.topic?.trim()) throw new Error('Kênh cần có chủ đề.'); if (!slots.length || !slots.every(x => /^([01]\d|2[0-3]):[0-5]\d$/.test(x))) throw new Error('Khung giờ có dạng 11:00, cách nhau bằng dấu phẩy.'); if (!(t >= 0 && t <= 20)) throw new Error('Số video thử từ 0 đến 20.');
    const id = engine.autoRun(p.id, { ...p, slots, trial: t }); if (!store.must('channels', id).voice) try { await engine.learnVoice(id); } catch (e) { store.log(`Chưa học được giọng viết: ${e.message}`, 'canhbao'); } engine.tick(); return id; },
  stopRun: id => engine.stopRun(id),
  unapprove: id => { if (store.must('videos', id).status !== 'dalich') throw new Error('Video không ở trạng thái đã lên lịch.'); store.update('videos', id, { status: 'choduyet' }); engine.dropClones(id); },
  markPosted: ({ id, url }) => { const v = store.must('videos', id); if (!['chotay', 'goi'].includes(v.status)) throw new Error('Video không ở trạng thái chờ đăng tay.'); if (url && !R.isHttp(url)) throw new Error('Link bài phải bắt đầu bằng http.'); engine.markPosted(id, url, { link: 'khong' }); },
  deleteVideo: async id => { const v = store.must('videos', id); if (v.status === 'dangdang' || v.status === 'dangdung') throw new Error('Video đang được xử lý.');
    if (!await confirm(`Xóa video "${v.title}" khỏi app?`, (v.external || !v.file ? 'File video của anh vẫn giữ nguyên.' : 'File video app dựng cũng bị xóa.') + ' Bài đã đăng trên mạng không bị ảnh hưởng.')) return; if (v.postId) store.data.skipPosts = [...store.data.skipPosts, v.postId].slice(-5000); engine.dropClones(id); store.remove('videos', id); if (v.file && !v.external && !store.data.videos.some(x => x.file === v.file)) fs.rmSync(v.file, { force: true }); },
  linkText: id => { const v = store.must('videos', id), p = store.must('products', v.productId); return R.linkComment(p, store.data.settings, v.pinned); },
  showFile: id => shell.showItemInFolder(store.must('videos', id).file),
  openUrl: u => { if (R.isHttp(u)) shell.openExternal(u); },
  syncComments: async () => { await engine.syncComments(); await engine.draftReplies(); },
  sendReply: ({ id, text }) => engine.sendReply(id, text),
  skipComment: id => { store.update('comments', id, { status: 'boqua' }); },
  syncStats: () => engine.syncStats(Date.now(), true),
  report: ({ days } = {}) => engine.report([7, 28, 90].includes(days) ? days : 28),
  // Số liệu nhập tay cho kênh app chưa đọc được.
  saveStats: ({ id, followers, views }) => { const c = store.must('channels', id); if (engine.connected(c)) throw new Error('Kênh này app tự đọc số liệu.'); Object.assign(c.stats, { followers: count(followers), views: count(views) }); engine.snapshotDay(c, Date.now()); store.save(); },
  saveVideoStats: ({ id, ...n }) => { const v = store.must('videos', id); if (v.status !== 'dadang' || engine.connected(store.must('channels', v.channelId))) throw new Error('Video này không nhập số liệu tay được.');
    const m = { ...v.m }; for (const k of ['likes', 'comments', 'shares', 'avgSec']) if (n[k] === '' || n[k] == null) delete m[k]; else m[k] = count(n[k]); store.update('videos', id, { views: n.views === '' ? undefined : count(n.views), m, statsAt: Date.now() }); },
  // Mỗi kênh mỗi ngày một dòng; nhập lại là sửa, để trống hết là xóa.
  saveSale: ({ channelId, day, ...n }) => { store.must('channels', channelId); if (!/^\d{4}-\d\d-\d\d$/.test(day)) throw new Error('Ngày không hợp lệ.');
    const x = Object.fromEntries(['clicks', 'orders', 'commission'].filter(k => n[k] !== '' && n[k] != null).map(k => [k, count(n[k])])); const d = store.data; d.sales = d.sales.filter(y => !(y.channelId === channelId && y.day === day)); if (Object.keys(x).length) d.sales.push({ channelId, day, ...x }); store.save(); },
  exportReport: ({ days }) => { const dir = path.join(engine.videoDir, 'bao-cao'), dec = decimalComma() ? ',' : '.', t = sheets(api.report({ days }), dec), out = []; fs.mkdirSync(dir, { recursive: true });
    for (const k of ['kenh', 'video']) { const f = path.join(dir, `${R.dayKey()}-${days}-ngay-${k}.csv`); fs.writeFileSync(f, toCsv({ ...t[k], bom: true, sep: dec === ',' ? ';' : ',' })); out.push(f); } if (!TEST) shell.showItemInFolder(out[0]); return out; },
  forgetPerson: async name => { const k = String(name || '').trim(); if (!k) throw new Error('Anh nhập tên hiển thị của người yêu cầu.'); const n = store.data.comments.filter(x => x.from.trim().toLowerCase() === k.toLowerCase()).length; if (!n) return 0;
    return await confirm(`Xóa ${n} bình luận của "${k}" khỏi app?`, 'Tất cả người trùng tên này đều bị xóa khỏi app. Bình luận trên Facebook không bị ảnh hưởng.') ? engine.forget(k) : null; },
  crossDone: ({ key, done }) => { store.data.crossDone[key] = !!done; store.save(); },
};

app.whenReady().then(async () => {
  store = new Store(app.getPath('userData'), crypt); claude = new Claude(store); gemini = new Gemini(store);
  const videoDir = path.join(TEST || app.getPath('videos'), 'Tro Ly Kenh');
  engine = new Engine({ store, claude, gemini, notify, textPng, videoDir, fb: () => new Facebook({ version: store.data.settings.graphVersion }) });
  protocol.handle('clip', req => { const v = store.get('videos', new URL(req.url).hostname); return v?.file && fs.existsSync(v.file) ? net.fetch(pathToFileURL(v.file).href, { headers: req.headers }) : new Response('', { status: 404 }); });
  ipcMain.handle('call', async (e, name, arg) => {
    if (e.senderFrame !== win.webContents.mainFrame || !Object.hasOwn(api, name)) return { error: 'Lệnh không hợp lệ.' };
    try { return { ok: await api[name](arg) }; }
    catch (err) { return { error: err.status === 401 && !/Facebook/.test(err.message) ? 'Khóa API Claude không đúng.' : err.message }; }
  });
  win = new BrowserWindow({ width: 1280, height: 820, minWidth: 920, minHeight: 600, show: !process.argv.includes('--an'), title: 'Trợ Lý Kênh', backgroundColor: '#f6f5f1',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false } });
  win.removeMenu(); win.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); win.webContents.on('will-navigate', e => e.preventDefault());
  win.on('close', e => { if (!quitting && !TEST) { e.preventDefault(); win.hide(); } });
  let timer; store.listeners.push(() => { clearTimeout(timer); timer = setTimeout(() => !win.isDestroyed() && win.webContents.send('changed'), 150); });
  await win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  if (!TEST) {
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'ui', 'icon.png')).resize({ width: 16, height: 16 }));
    tray.setToolTip('Trợ Lý Kênh'); tray.on('click', () => win.show());
    tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Mở Trợ Lý Kênh', click: () => win.show() }, { label: 'Thoát (dừng đăng bài)', click: () => { quitting = true; app.quit(); } }]));
    setInterval(() => engine.tick(), 60000); setTimeout(() => engine.tick(), 5000);
  }
  if (TEST) global.__tlk = { store, engine, claude, gemini, win, api };
});
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => app.quit());
