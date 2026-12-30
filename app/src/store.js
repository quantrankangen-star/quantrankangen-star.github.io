const fs = require('fs'), path = require('path'), crypto = require('crypto');

const DEFAULTS = () => ({
  settings: {
    model: 'claude-opus-5-6', autopilot: false, dailyBudgetUsd: 3, queueDays: 3, workspace: '', minStock: 5,
    tts: 'windows', googleVoice: 'vi-VN-Neural2-A', musicFile: '',
    disclosure: '(Link tiếp thị liên kết: kênh có thể nhận hoa hồng khi bạn mua qua link này.)',
    aiLabel: true, aiLabelText: 'Video có dùng giọng đọc hoặc hình minh họa tạo bằng AI.',
    geminiImages: true, geminiImagesPerDay: 40, geminiImageModel: 'gemini-nano-banana-2.1', geminiTtsModel: 'gemini-3.8-flash-tts', geminiVoice: 'Kore',
    crossEvery: 5, graphVersion: 'v27.0', openAtLogin: false,
  },
  channels: [], products: [], videos: [], comments: [], log: [], usage: {}, geminiImages: {}, chat: [], crossDone: {}, sales: [], forgotten: [], skipPosts: [],
});

const CHANNEL = () => ({
  platform: 'facebook', code: '', hook: '', hashtags: [], mix: { giatri: 60, review: 30, chotdon: 10 }, kpi: { followers: 100, views: 10000 }, history: [], name: '', url: '', topic: '', audience: '', tone: 'Thân thiện, thật, dễ hiểu',
  pageId: '', slots: ['11:00', '19:30'], autoContent: true, autoPost: false, autoReply: false, trial: 3, approved: 0, voice: '',
  linkRule: { minFollowers: 1000, minPosts: 20, minViews: 10000, minDays: 14 }, linkOverride: '',
  stats: { followers: 0, posts: 0, views: 0 }, kit: null,
});

class Store {
  constructor(dir, crypt) {
    this.dir = dir; this.file = path.join(dir, 'du-lieu.json'); this.secretFile = path.join(dir, 'khoa.bin');
    this.crypt = crypt; this.listeners = [];
    fs.mkdirSync(dir, { recursive: true });
    this.data = DEFAULTS(); this.secrets = {};
    const raw = this.readJson(this.file);
    if (raw) { this.data = { ...DEFAULTS(), ...raw, settings: { ...DEFAULTS().settings, ...raw.settings } }; }
    if (fs.existsSync(this.secretFile)) {
      try { this.secrets = JSON.parse(crypt.decrypt(fs.readFileSync(this.secretFile))); }
      catch { this.log('Không giải mã được các khóa đã lưu, anh cần nhập lại trong Cài đặt.', 'loi'); }
    }
  }
  readJson(f) {
    if (!fs.existsSync(f)) return null;
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch {
      // File hỏng: giữ lại bản hỏng để cứu dữ liệu, dùng bản sao lưu gần nhất.
      fs.copyFileSync(f, f + '.hong-' + Date.now());
      try { return JSON.parse(fs.readFileSync(f + '.bak', 'utf8')); } catch { return null; }
    }
  }
  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    if (fs.existsSync(this.file)) fs.copyFileSync(this.file, this.file + '.bak');
    fs.renameSync(tmp, this.file);
    for (const l of this.listeners) l();
  }
  setSecret(k, v) {
    if (v) this.secrets[k] = v; else delete this.secrets[k];
    fs.writeFileSync(this.secretFile, this.crypt.encrypt(JSON.stringify(this.secrets)), { mode: 0o600 });
  }
  log(text, level = 'tin') {
    this.data.log.unshift({ t: Date.now(), text: String(text).slice(0, 600), level });
    this.data.log.length = Math.min(this.data.log.length, 1000);
    this.save();
  }
  add(kind, obj) { const o = { id: crypto.randomUUID().slice(0, 8), createdAt: Date.now(), ...obj }; this.data[kind].push(o); this.save(); return o; }
  get(kind, id) { return this.data[kind].find(x => x.id === id); }
  must(kind, id) { const o = this.get(kind, id); if (!o) throw new Error(`Không tìm thấy mục có mã ${id}`); return o; }
  update(kind, id, patch) { const o = this.must(kind, id); Object.assign(o, patch); this.save(); return o; }
  remove(kind, id) { this.data[kind] = this.data[kind].filter(x => x.id !== id); this.save(); }
}
module.exports = { Store, CHANNEL };
