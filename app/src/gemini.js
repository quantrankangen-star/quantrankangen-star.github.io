// Google Gemini: tạo ảnh minh họa và giọng đọc.
const { dayKey } = require('./rules');

class Gemini {
  constructor(store, base = 'https://generativelanguage.googleapis.com/v1beta') { this.store = store; this.base = base; }
  get ready() { return !!this.store.secrets.gemini; }
  async req(path, body) {
    if (!this.ready) throw new Error('Chưa có khóa Gemini trong Cài đặt.');
    const res = await fetch(`${this.base}/${path}`, { method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(120000), body: body && JSON.stringify(body),
      headers: { 'x-goog-api-key': this.store.secrets.gemini, 'Content-Type': 'application/json' } });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Gemini báo lỗi: ${j.error?.message || 'HTTP ' + res.status}`);
    return j;
  }
  data(j, kind) {
    const c = j.candidates?.[0], p = c?.content?.parts?.find(p => p.inlineData?.data && !p.thought && p.inlineData.mimeType?.startsWith(kind));
    if (!p) throw new Error(`Gemini không trả về kết quả (${j.promptFeedback?.blockReason || c?.finishReason || 'trống'}).`);
    return { buf: Buffer.from(p.inlineData.data, 'base64'), mime: p.inlineData.mimeType };
  }
  imagesToday() { return this.store.data.geminiImages[dayKey()] || 0; }
  async image(prompt, aspectRatio = '9:16') {
    const s = this.store.data; if (this.imagesToday() >= s.settings.geminiImagesPerDay) throw new Error(`Đã đủ ${s.settings.geminiImagesPerDay} ảnh Gemini hôm nay (đổi trong Cài đặt).`);
    s.geminiImages[dayKey()] = this.imagesToday() + 1; this.store.save();
    const j = await this.req(`models/${s.settings.geminiImageModel}:generateContent`, { contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio } } });
    return this.data(j, 'image/');
  }
  // Ảnh cho cảnh video: chỉ là hình minh họa bối cảnh, không được giả làm ảnh thật của sản phẩm.
  scene(prompt) {
    return this.image(`Ảnh minh họa dọc cho video ngắn, ánh sáng tự nhiên, bối cảnh Việt Nam. ${prompt}\nKhông có chữ, logo, nhãn hiệu, giá tiền. Không vẽ người nổi tiếng. Không vẽ cận cảnh sản phẩm đang bán, chỉ thể hiện bối cảnh hoặc vấn đề. Chừa phần dưới ảnh thoáng để đặt chữ.`);
  }
  async speak(text) {
    const s = this.store.data.settings;
    const j = await this.req(`models/${s.geminiTtsModel}:generateContent`, { contents: [{ parts: [{ text }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: s.geminiVoice } } } } });
    const { buf, mime } = this.data(j, 'audio/'); if (/wav/i.test(mime)) return buf;
    if (!/L16|pcm/i.test(mime)) throw new Error('Gemini trả về định dạng âm thanh lạ: ' + mime);
    const rate = +(/rate=(\d+)/.exec(mime)?.[1] || 24000), h = Buffer.alloc(44); // PCM 16-bit mono -> WAV
    h.write('RIFF', 0); h.writeUInt32LE(36 + buf.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
    h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(buf.length, 40);
    return Buffer.concat([h, buf]);
  }
  async check() { const s = this.store.data.settings; for (const m of [s.geminiImageModel, s.geminiTtsModel]) await this.req('models/' + m); return 'Kết nối Gemini tốt.'; }
}
module.exports = { Gemini };
