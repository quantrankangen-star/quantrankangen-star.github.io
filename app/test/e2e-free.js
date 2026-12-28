// Chạy thử miễn phí: app thật, không khóa nào, dựng đủ 3 video mẫu.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tlk-free-')); process.env.TLK_TEST_DIR = dir;
const { app } = require('electron'), shots = process.env.TLK_SHOTS; require('../src/main.js');
const wait = async (f, ms) => { const t = Date.now(); for (;;) { const r = await f(); if (r) return r; if (Date.now() - t > ms) throw new Error('Quá giờ: ' + f); await new Promise(r => setTimeout(r, 200)); } };
(async () => {
  const { store, engine, win, api } = await wait(() => global.__tlk, 20000), { run } = require('../src/video'), js = c => win.webContents.executeJavaScript(c);
  engine.speak = async (t, b) => { if (/^(Hai|Ba), /.test(t)) throw new Error('Máy chưa có giọng đọc'); await run(['-f', 'lavfi', '-i', 'sine=frequency=330:duration=2.6', b + '.wav']); return b + '.wav'; };
  assert.throws(() => api.addScripts({ text: 'linh tinh' }), /định dạng/); assert.throws(() => api.addScripts({ text: '[{"title":"x"}]' }), /thiếu cảnh/); assert.equal(store.data.channels.length, 0);
  const T = Date.now(); await wait(() => js(`!!document.querySelector('[data-act=freeVideo]')`), 10000);
  await js(`document.querySelector('[data-act=freeVideo]').click()`); await new Promise(r => setTimeout(r, 300)); if (shots) fs.writeFileSync(path.join(shots, 'mien-phi.png'), (await win.webContents.capturePage()).toPNG());
  await js(`document.querySelector('#dlg form').requestSubmit()`); await wait(() => store.data.videos.length === 3, 5000);
  const V = store.data.videos, cid = V[0].channelId; assert.equal(store.get('channels', cid).autoContent, false);
  await wait(() => V.every(v => ['choduyet', 'loi'].includes(v.status)), 100000); console.log('dựng 3 video', Math.round((Date.now() - T) / 1000), 'giây,', V.map(v => v.seconds + 's').join(' '));
  assert.deepEqual(V.map(v => v.status + v.error), ['choduyet', 'choduyet', 'choduyet']); assert.ok(V.every(v => v.seconds >= 14 && v.seconds <= 90 && v.scenes.every(x => fs.existsSync(x.aiFile))));
  assert.ok(store.data.log.some(l => /không có giọng đọc/.test(JSON.stringify(l)))); assert.throws(() => api.addScripts({ channelId: cid }), /đã có/);
  if (shots) V.forEach((v, i) => fs.copyFileSync(v.file, path.join(shots, `thu-${i + 1}.mp4`)));
  const [one] = engine.addScripts(cid, '```json\n[{"title":"Dán vào","scenes":[{"voice":"a","text":"b","art":"../../x"}]}]\n```'); assert.equal(store.get('videos', one).scenes[0].art, '');
  api.approve([V[0].id]); assert.equal(V[0].status, 'dalich'); console.log('MIỄN PHÍ ĐẠT'); app.exit(0);
})().catch(e => { console.error('HỎNG', e); app.exit(1); });
