const { BrowserWindow } = require('electron');
let win;
// Vẽ chữ bằng Chromium để tiếng Việt có dấu luôn đúng.
async function textPng(scene, i, background) {
  if (!win || win.isDestroyed()) {
    win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
    await win.loadURL('data:text/html,<meta charset=utf-8>');
  }
  const url = await win.webContents.executeJavaScript(`(${draw})(${JSON.stringify([scene.text || '', i, background])})`);
  return Buffer.from(url.split(',')[1], 'base64');
}
function draw([text, i, background]) {
  const c = document.createElement('canvas'); c.width = 1080; c.height = 1920; const x = c.getContext('2d');
  if (background) {
    const [a, b] = [['#0f3d3e', '#1f7a6c'], ['#3b1f4a', '#8a3f6b'], ['#1c2f57', '#3f6fae'], ['#4a2a12', '#b0632a']][i % 4];
    const g = x.createLinearGradient(0, 0, 1080, 1920); g.addColorStop(0, a); g.addColorStop(1, b); x.fillStyle = g; x.fillRect(0, 0, 1080, 1920);
  }
  let size = background ? 104 : 78, lines;
  const wrap = () => { x.font = `800 ${size}px "Segoe UI","Noto Sans","DejaVu Sans",sans-serif`; lines = []; let l = '';
    for (const w of text.trim().split(/\s+/)) { const n = l ? l + ' ' + w : w; if (x.measureText(n).width > 880 && l) { lines.push(l); l = w; } else l = n; } if (l) lines.push(l); };
  wrap(); while ((lines.length > 5 || lines.some(l => x.measureText(l).width > 900)) && size > 36) { size -= 6; wrap(); }
  if (text.trim()) {
    const lh = size * 1.3, h = lines.length * lh, top = background ? (1920 - h) / 2 : 1330 - h; x.textAlign = 'center'; x.textBaseline = 'middle';
    if (!background) { const w = Math.max(...lines.map(l => x.measureText(l).width)) + 80; x.fillStyle = 'rgba(0,0,0,.62)'; x.beginPath(); x.roundRect(540 - w / 2, top - 28, w, h + 56, 32); x.fill(); }
    x.fillStyle = '#fff'; lines.forEach((l, k) => x.fillText(l, 540, top + lh * (k + .5)));
  }
  return c.toDataURL('image/png');
}
module.exports = { textPng };
