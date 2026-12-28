// Dựng thật một video hai cảnh có nhạc, trong thư mục có dấu cách và dấu tiếng Việt. Chạy được cả trên Windows.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { render, run, duration } = require('../src/video');
test('ghép nhiều cảnh, có nhạc, đường dẫn có dấu', { timeout: 110000 }, async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tlk-')), 'Tro Ly Kênh'); fs.mkdirSync(dir);
  const png = path.join(dir, 'chu.png'), music = path.join(dir, 'nhạc.wav'), outFile = path.join(dir, 'video 1.mp4'), workDir = path.join(dir, '.tam-1');
  await run(['-f', 'lavfi', '-i', 'color=c=red@0.3:s=1080x1920,format=rgba', '-frames:v', '1', png]); await run(['-f', 'lavfi', '-i', 'sine=d=2', music]);
  const r = await render({ scenes: [{ text: 'a' }, { text: 'b', aiFile: png }], workDir, outFile, music, speak: async () => null, textPng: async () => fs.readFileSync(png) });
  assert.equal(r.file, outFile); assert.ok(fs.existsSync(outFile)); assert.ok(Math.abs(await duration(outFile) - 5) < 0.3); assert.ok(!fs.existsSync(workDir));
});
