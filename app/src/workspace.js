// Thư mục làm việc trên máy (affiliate-factory): file CSV sản phẩm, kho ảnh/clip, nhật ký đăng.
const fs = require('fs'), path = require('path');
const SEED = require('./seed.json');
const { isHttp } = require('./rules');
const COLS = ['product_id', 'channel_id', 'product_name', 'price_vnd', 'commission_est', 'media_folder', 'affiliate_url', 'status'];
const SUBS = ['raw_images', 'raw_clips', 'final_render'], VID = /\.(mp4|mov|m4v|webm|mkv)$/i, PART = /\.dang-dung\.mp4$/i;

// Đọc CSV cả kiểu dấu phẩy lẫn dấu chấm phẩy (Excel tiếng Việt hay lưu kiểu này).
function parseCsv(text) {
  const bom = text.startsWith('\ufeff'); text = text.replace(/^\ufeff/, ''); const sep = (text.split(/\r?\n/)[0].match(/;/g) || []).length > 2 ? ';' : ',';
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true; else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = (rows.shift() || []).map(h => h.trim());
  return { bom, sep, head, rows: rows.filter(r => r.some(x => x.trim())).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()]))) };
}
function toCsv({ bom, sep = ',', head, rows }) {
  const f = v => { v = String(v ?? ''); return v.includes(sep) || /["\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  return (bom ? '\ufeff' : '') + [head, ...rows.map(r => head.map(h => r[h]))].map(r => r.map(f).join(sep)).join('\r\n') + '\r\n';
}
function writeSafe(file, text) {
  const tmp = file + '.tmp';
  try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); }
  catch (e) { fs.rmSync(tmp, { force: true }); throw ['EBUSY', 'EPERM', 'EACCES'].includes(e.code) ? new Error(`Không ghi được ${path.basename(file)}. File có thể đang mở trong Excel, anh đóng lại rồi thử tiếp.`) : e; }
}

const PLATFORM = { facebook: 'Facebook Reels', tiktok: 'TikTok', youtube: 'YouTube Shorts', instagram: 'Instagram Reels' };
const platformOf = n => Object.keys(PLATFORM).find(k => String(n).toLowerCase().includes(k));
const fromRatio = r => ({ giatri: Math.round((r?.value_entertain_no_link ?? 0.6) * 100), review: Math.round((r?.review_comparison ?? 0.3) * 100), chotdon: Math.round((r?.direct_sales ?? 0.1) * 100) });
const toRatio = m => ({ value_entertain_no_link: m.giatri / 100, review_comparison: m.review / 100, direct_sales: m.chotdon / 100 });

class Workspace {
  constructor(store, addChannel) { this.store = store; this.addChannel = addChannel; this.seen = 0; this.seenJson = 0; }
  get root() { return this.store.data.settings.workspace; }
  p(...x) { return path.join(this.root, ...x); }
  get csv() { return this.p('00_config', 'affiliate_links.csv'); }
  get json() { return this.p('00_config', 'channels.json'); }
  inside(rel) { const a = path.resolve(this.root, String(rel || '').replace(/[\\/]+/g, path.sep)); return a.startsWith(path.resolve(this.root) + path.sep) ? a : null; }

  // Tạo khung thư mục. Không ghi đè file đã có.
  setup(root) {
    const s = this.store;
    for (const d of ['00_config', '01_media_assets', '02_published_logs']) fs.mkdirSync(path.join(root, d), { recursive: true });
    s.data.settings.workspace = root; this.seen = 0; this.seenJson = 0;
    if (!fs.existsSync(this.csv)) fs.writeFileSync(this.csv, SEED.csv.replace(/\n/g, '\r\n'));
    if (!fs.existsSync(this.json)) fs.writeFileSync(this.json, JSON.stringify({ ...SEED.config, project_root: root.replace(/\\/g, '/') }, null, 2));
    s.save(); this.sync(true);
  }
  read() { return parseCsv(fs.readFileSync(this.csv, 'utf8')); }

  // CSV -> app khi file thay đổi; rồi đếm kho và cập nhật trạng thái -> CSV.
  sync(force) {
    if (!this.root) return; const s = this.store;
    if (!fs.existsSync(this.csv)) throw new Error('Không thấy 00_config/affiliate_links.csv trong thư mục làm việc.');
    this.syncChannels(force);
    const m = fs.statSync(this.csv).mtimeMs;
    if (force || m !== this.seen) {
      const t = this.read(), miss = COLS.filter(c => !t.head.includes(c));
      if (miss.length) throw new Error('affiliate_links.csv thiếu cột: ' + miss.join(', '));
      const ids = new Set();
      for (const r of t.rows) {
        if (!r.product_id || ids.has(r.product_id)) continue; ids.add(r.product_id);
        const dir = this.inside(r.media_folder); if (dir) for (const x of SUBS) fs.mkdirSync(path.join(dir, x), { recursive: true });
        const q = { code: r.product_id, channelCode: r.channel_id, name: r.product_name, price: r.price_vnd, commission: r.commission_est, link: isHttp(r.affiliate_url) ? r.affiliate_url : '', status: r.status || 'DRAFT', folder: r.media_folder, mediaDir: dir || '', hidden: false };
        const o = s.data.products.find(p => p.code === r.product_id);
        if (o) Object.assign(o, q); else s.add('products', { notes: '', channelIds: [], ...q });
      }
      for (const p of s.data.products) if (p.code && !ids.has(p.code)) p.hidden = true; // dòng bị bỏ khỏi CSV thì ẩn, không xóa ghi chú
      this.seen = m; s.save();
    }
    this.statuses();
  }
  finals(p) { const d = p.mediaDir && path.join(p.mediaDir, 'final_render'); try { return fs.readdirSync(d).filter(f => VID.test(f) && !PART.test(f)).map(f => path.join(d, f)); } catch { return []; } }
  counts(p) { const n = x => { try { return fs.readdirSync(path.join(p.mediaDir, x)).filter(f => !f.startsWith('.')).length; } catch { return 0; } }; return { images: n('raw_images'), clips: n('raw_clips'), finals: this.finals(p).length }; }
  statuses() {
    const s = this.store, change = [];
    for (const p of s.data.products.filter(p => p.code && !p.hidden)) {
      const vids = s.data.videos.filter(v => v.productId === p.id), posted = new Set(vids.filter(v => v.status === 'dadang').map(v => v.file));
      const next = this.finals(p).some(f => !posted.has(f)) ? 'READY_TO_POST' : vids.some(v => v.status === 'dadang') ? 'PUBLISHED' : p.status === 'READY_TO_POST' ? 'READY' : p.status;
      if (next !== p.status) change.push([p, next]);
    }
    if (change.length) this.write(rows => { for (const [p, st] of change) { const r = rows.find(r => r.product_id === p.code); if (r) r.status = st; } }, () => change.forEach(([p, st]) => { p.status = st; }));
  }
  // Luôn đọc bản mới nhất rồi mới sửa đúng dòng cần sửa, giữ nguyên các cột anh tự thêm.
  write(edit, after) { const t = this.read(); t.rows = edit(t.rows) || t.rows; writeSafe(this.csv, toCsv(t)); after?.(); this.seen = fs.statSync(this.csv).mtimeMs; this.store.save(); }
  saveProduct(p, q) {
    const code = String(q.code || p?.code || '').trim(); if (!/^[\w-]+$/.test(code)) throw new Error('Mã sản phẩm chỉ gồm chữ không dấu, số, gạch dưới, ví dụ P003.');
    if (!q.channelCode) throw new Error('Anh chọn hệ kênh cho sản phẩm.');
    if (p?.code && p.code !== code) throw new Error('Không đổi được mã sản phẩm đã tạo.');
    const slug = q.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
    this.write(rows => {
      let r = rows.find(r => r.product_id === code);
      if (r && !p) throw new Error('Mã sản phẩm này đã có.');
      if (!r) { r = { product_id: code, media_folder: `01_media_assets/${q.channelCode}/${code}_${slug}`, status: 'DRAFT' }; rows.push(r); }
      Object.assign(r, { channel_id: q.channelCode, product_name: q.name, price_vnd: q.price || '', commission_est: q.commission || '', affiliate_url: q.link || '', ...(q.status && { status: q.status }) });
    });
    this.sync(true); const o = this.store.data.products.find(x => x.code === code); o.notes = q.notes || ''; this.store.save(); return o;
  }
  removeProduct(p) { this.write(rows => rows.filter(r => r.product_id !== p.code)); }
  // ---- channels.json: nguồn chung cho mọi trang cùng hệ kênh ----
  readConfig() { try { return JSON.parse(fs.readFileSync(this.json, 'utf8').replace(/^\ufeff/, '')); } catch (e) { throw new Error(e.code === 'ENOENT' ? 'Không thấy 00_config/channels.json.' : 'File channels.json bị lỗi định dạng, app không đọc được.'); } }
  syncChannels(force) {
    const m = fs.existsSync(this.json) ? fs.statSync(this.json).mtimeMs : -1; if (!force && m === this.seenJson) return;
    const s = this.store, cfg = this.readConfig(), time = t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
    for (const e of cfg.channels || []) {
      if (!/^[\w-]+$/.test(e.channel_id || '')) continue;
      const shared = { code: e.channel_id, name: e.name, topic: e.niche, audience: e.target_audience, hook: e.hook_style, hashtags: e.default_hashtags || [], mix: fromRatio(e.content_ratio_rule || cfg.content_ratio_rule), slots: (e.best_post_times || []).filter(time) };
      if (!shared.slots.length) shared.slots = ['19:30'];
      const plats = [...new Set((e.platforms || ['Facebook']).map(platformOf).filter(Boolean))];
      plats.forEach((platform, i) => {
        const c = s.data.channels.find(c => c.code === e.channel_id && c.platform === platform);
        // Mỗi hệ chỉ một trang chính tự làm video, các trang còn lại nhận lại video đã duyệt.
        if (c) Object.assign(c, shared); else this.addChannel({ ...shared, platform, autoContent: i === 0 });
      });
      fs.mkdirSync(this.p('01_media_assets', e.channel_id), { recursive: true });
    }
    this.seenJson = m; s.save();
  }
  writeConfig(edit) { const cfg = this.readConfig(); cfg.channels ||= []; edit(cfg); writeSafe(this.json, JSON.stringify(cfg, null, 2)); this.syncChannels(true); }
  saveChannel(c) {
    this.writeConfig(cfg => {
      let e = cfg.channels.find(e => e.channel_id === c.code); if (!e) cfg.channels.push(e = { channel_id: c.code, platforms: [] });
      Object.assign(e, { name: c.name, niche: c.topic, target_audience: c.audience, best_post_times: c.slots, hook_style: c.hook, default_hashtags: c.hashtags || [] });
      if (!(e.platforms ||= []).some(p => platformOf(p) === c.platform)) e.platforms.push(PLATFORM[c.platform]);
      if (JSON.stringify(fromRatio(cfg.content_ratio_rule)) !== JSON.stringify(c.mix)) e.content_ratio_rule = toRatio(c.mix); else delete e.content_ratio_rule;
    });
  }
  removeChannel(c) { this.writeConfig(cfg => { const e = cfg.channels.find(e => e.channel_id === c.code); if (!e) return; e.platforms = (e.platforms || []).filter(p => platformOf(p) !== c.platform); if (!e.platforms.length) cfg.channels = cfg.channels.filter(x => x !== e); }); }
  logPublished(v, c, p) {
    const d = new Date(v.publishedAt), z = n => String(n).padStart(2, '0'), file = this.p('02_published_logs', `published_${d.getFullYear()}-${z(d.getMonth() + 1)}.csv`);
    const head = ['published_at', 'channel_id', 'platform', 'page_name', 'product_id', 'content_type', 'title', 'post_url', 'video_file', 'status'];
    const row = { published_at: `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`, channel_id: c.code, platform: c.platform, page_name: c.name, product_id: p?.code, content_type: v.kind, title: v.title, post_url: v.url, video_file: v.file && path.basename(v.file), status: 'PUBLISHED' };
    const text = toCsv({ head, rows: [row] });
    fs.appendFileSync(file, fs.existsSync(file) ? text.slice(text.indexOf('\r\n') + 2) : text);
  }
}
module.exports = { Workspace, parseCsv, toCsv };
