// Nhập gói nội dung trong app thật, không khóa nào: theo dõi bài Ngân An đăng, app tự đăng video và ảnh, và chặn gói hỏng.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'), http = require('http');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tlk-goi-')); process.env.TLK_TEST_DIR = dir;
const { app } = require('electron'), shots = process.env.TLK_SHOTS; require('../src/main.js');
const wait = async (f, ms) => { const t = Date.now(); for (;;) { const r = await f(); if (r) return r; if (Date.now() - t > ms) throw new Error('Quá giờ: ' + f); await new Promise(r => setTimeout(r, 200)); } };
(async () => {
  const { store, engine, win, api } = await wait(() => global.__tlk, 20000), { run } = require('../src/video'), { Facebook } = require('../src/facebook'), js = c => win.webContents.executeJavaScript(c), H = 3600000;
  const shot = async n => { if (!shots) return; await new Promise(r => setTimeout(r, 900)); fs.writeFileSync(path.join(shots, n + '.png'), (await win.webContents.capturePage()).toPNG()); };
  let pack = process.env.TLK_GOI, json;
  if (!pack) { pack = path.join(dir, 'goi'); fs.mkdirSync(pack); await run(['-f', 'lavfi', '-i', 'testsrc=s=108x192:r=10:d=5', '-pix_fmt', 'yuv420p', path.join(pack, 'a.mp4')]); await run(['-f', 'lavfi', '-i', 'testsrc=s=108x135', '-frames:v', '1', path.join(pack, 'b.jpg')]);
    fs.writeFileSync(path.join(pack, 'noi-dung.json'), '\uFEFF' + JSON.stringify({ kenh: 'Nguyễn Vân', link: 'https://www.facebook.com/x', chuDe: 'Nhà gọn', bai: [{ file: 'a.mp4', gio: new Date(Date.now() + 24 * H).toISOString(), tieuDe: 'Video A', caption: 'Lời A', hashtags: ['a'] }, { file: 'b.jpg', gio: new Date(Date.now() + 30 * H).toISOString(), tieuDe: 'Ảnh B', caption: 'Lời B' }] })); }
  json = JSON.parse(fs.readFileSync(path.join(pack, 'noi-dung.json'), 'utf8').replace(/^\uFEFF/, '')); const N = json.bai.length;
  // gói hỏng thì từ chối và không để lại gì
  const bad = path.join(dir, 'hong'); fs.mkdirSync(bad); await assert.rejects(api.viewPack(bad), /noi-dung\.json/);
  for (const file of ['../goi/a.mp4', 'khong-co.mp4']) { fs.writeFileSync(path.join(bad, 'noi-dung.json'), JSON.stringify({ kenh: 'X', bai: [{ file, gio: '2027-01-01T10:00:00+07:00', tieuDe: 'x' }] })); await assert.rejects(api.importPack({ dir: bad }), /thiếu file/); }
  assert.equal(store.data.channels.length, 0);
  // qua giao diện, Ngân An đăng
  api.pickFolder = async () => pack; await wait(() => js(`!!document.querySelector('[data-act=pack]')`), 10000); await js(`document.querySelector('[data-act=pack]').click()`); await wait(() => js(`document.querySelector('#dlg').open`), 5000);
  assert.match(await js(`document.querySelector('#dlg').innerText`), new RegExp(`${N} bài`)); await shot('goi-1-hop-thoai'); await js(`document.querySelector('#dlg form').requestSubmit()`); await wait(() => js(`!document.querySelector('#dlg').open`), 60000); await shot('goi-2-lich');
  const V = store.data.videos, c = store.data.channels[0]; assert.equal(V.length, N); assert.equal(c.name, json.kenh); assert.equal(c.autoContent, false); assert.ok(V.every(v => v.tay && v.status === 'dalich' && fs.existsSync(v.file)));
  assert.deepEqual(V.map(v => v.scheduledAt), json.bai.map(b => Date.parse(b.gio))); assert.ok(V.every(v => v.photo ? v.seconds === 0 : v.seconds >= 3 && v.seconds <= 90)); await assert.rejects(api.importPack({ dir: pack, tay: true }), /đã có/);
  await js(`document.querySelector('[data-tab=videos]').click();document.querySelector('[data-act=filter][data-id=lich]').click()`);
  await wait(() => js(`[...document.querySelectorAll('#main .v img')].some(i=>i.naturalWidth>0)`), 8000); await wait(() => js(`document.querySelector('#main video')?.videoWidth>0`), 8000); await shot('goi-3-video');
  // tới giờ: app nhắc chứ không đăng, kể cả khi kênh đã kết nối
  const calls = [], srv = http.createServer((q, r) => { const b = []; q.on('data', d => b.push(d)); q.on('end', () => { const body = Buffer.concat(b); calls.push({ m: q.method, p: q.url, t: q.headers['content-type'] || '', body }); r.setHeader('content-type', 'application/json');
    r.end(JSON.stringify(/\/photos$/.test(q.url) ? { id: 'P1', post_id: 'PG1_77' } : /video_reels/.test(q.url) ? { video_id: 'V1', upload_url: `http://127.0.0.1:${srv.address().port}/up` } : {})); }); }); await new Promise(r => srv.listen(0, '127.0.0.1', r));
  engine.fb = () => new Facebook({ graph: `http://127.0.0.1:${srv.address().port}` }); c.pageId = 'PG1'; store.setSecret('page_PG1', 'TOK'); engine.last.stats = Date.now() * 2;
  const sorted = [...V].sort((a, b) => a.scheduledAt - b.scheduledAt); await engine.tick(sorted[0].scheduledAt + 60000); assert.equal(sorted[0].status, 'chotay'); assert.ok(sorted[0].finalCaption.includes(sorted[0].caption)); assert.equal(sorted[1].status, 'dalich'); assert.equal(calls.filter(x => x.m === 'POST').length, 0);
  await js(`document.querySelector('[data-act=filter][data-id=can]').click()`); await shot('goi-4-nhac'); api.markPosted({ id: sorted[0].id, url: 'https://www.facebook.com/1' }); assert.equal(sorted[0].status, 'dadang');
  // app tự đăng: phải duyệt trước, rồi đăng cả video lẫn ảnh
  store.data.videos = []; assert.equal((await api.importPack({ dir: pack, tay: false })).n, N); const W = store.data.videos; assert.ok(W.every(v => v.status === 'choduyet' && !v.tay));
  const ph = W.find(v => v.photo), vi = W.find(v => !v.photo); api.approve([ph.id, vi.id]); await engine.publish(ph); await engine.publish(vi);
  assert.equal(ph.status, 'dadang', ph.error); assert.equal(ph.url, 'https://www.facebook.com/PG1_77'); assert.equal(vi.status, 'dadang', vi.error); const up = calls.find(x => /\/photos$/.test(x.p)); assert.match(up.t, /multipart/); assert.ok(up.body.includes(Buffer.from(ph.caption.split('\n')[0])) && up.body.includes(fs.readFileSync(ph.file)));
  srv.close(); console.log(`NHẬP GÓI ĐẠT (${N} bài)`); app.exit(0);
})().catch(e => { console.error('HỎNG', e); app.exit(1); });
