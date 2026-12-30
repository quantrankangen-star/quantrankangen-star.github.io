const fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const W = 1080, H = 1920, FPS = 30;
const IMG = /\.(jpe?g|png|webp)$/i, VID = /\.(mp4|mov|m4v|webm|mkv)$/i;

const ffmpegPath = () => {
  const packed = process.resourcesPath && path.join(process.resourcesPath, 'ffmpeg', 'ffmpeg.exe');
  return packed && fs.existsSync(packed) ? packed : require('@ffmpeg-installer/ffmpeg').path;
};

function run(args, { timeout = 10 * 60000, cwd } = {}) {
  return new Promise((ok, no) => {
    const p = spawn(ffmpegPath(), ['-hide_banner', '-nostdin', '-y', ...args], { windowsHide: true, cwd });
    let err = ''; const t = setTimeout(() => p.kill('SIGKILL'), timeout);
    p.stderr.on('data', d => { err = (err + d).slice(-8000); });
    p.on('error', e => { clearTimeout(t); no(e); });
    p.on('close', c => { clearTimeout(t); c === 0 ? ok(err) : no(new Error('Dựng video lỗi: ' + err.trim().split('\n').slice(-3).join(' | '))); });
  });
}
async function duration(file) {
  const err = await run(['-i', file, '-f', 'null', '-']);
  const m = [...err.matchAll(/time=(\d+):(\d+):([\d.]+)/g)].pop();
  return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0;
}
// Nhận cả thư mục phẳng lẫn thư mục có raw_images / raw_clips.
function listMedia(dir) {
  if (!dir) return [];
  const ls = d => { try { return fs.readdirSync(path.join(dir, d)).filter(f => IMG.test(f) || VID.test(f)).map(f => d ? `${d}/${f}` : f); } catch { return []; } };
  return [...ls(''), ...ls('raw_images'), ...ls('raw_clips')].slice(0, 100);
}

// scenes: [{voice, text, media}]; textPng(scene, i) trả Buffer PNG 1080x1920 (chữ, và nền nếu không có ảnh)
async function render({ scenes, mediaDir, workDir, outFile, speak, textPng, music, onStep }) {
  fs.rmSync(workDir, { recursive: true, force: true }); fs.mkdirSync(workDir, { recursive: true });
  const allowed = new Set(listMedia(mediaDir)), segs = []; let hasVoice = false;
  try {
    for (let i = 0; i < scenes.length; i++) {
      const s = scenes[i]; onStep?.(i + 1, scenes.length);
      const base = path.join(workDir, `c${i}`);
      const media = allowed.has(s.media) ? path.join(mediaDir, s.media) : s.aiFile && fs.existsSync(s.aiFile) ? s.aiFile : null; // chỉ nhận file có thật trong thư mục sản phẩm
      const voice = await speak(s.voice || '', base); if (voice) hasVoice = true;
      const dur = Math.min(60, Math.max(2.5, voice ? await duration(voice) + 0.4 : (s.voice || s.text || '').length / 15)).toFixed(3);
      const png = base + '.png'; fs.writeFileSync(png, await textPng(s, i, !media));
      const args = [], isVid = media && VID.test(media);
      if (isVid) args.push('-stream_loop', '-1', '-i', media);
      else if (media) args.push('-i', media); // ảnh chỉ giải nén một lần, zoompan tự nhân ra đủ khung hình
      else args.push('-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=${FPS}`);
      args.push('-i', png);
      args.push(...(voice ? ['-i', voice] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']));
      const cover = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1`;
      const bg = media && !isVid
        ? `scale=${W * 1.5}:${H * 1.5}:force_original_aspect_ratio=increase,crop=${W * 1.5}:${H * 1.5},zoompan=z='${i % 2 ? '1.12-0.0006*on' : '1+0.0006*on'}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${60 * FPS + 30}:s=${W}x${H}:fps=${FPS},setsar=1`
        : `${cover},fps=${FPS}`;
      const seg = path.join(workDir, `seg${i}.mp4`);
      await run([...args, '-filter_complex',
        `[0:v]${bg}[b];[1:v]format=rgba[t];[b][t]overlay=0:0:eof_action=repeat,format=yuv420p[v];[2:a]aresample=48000,aformat=channel_layouts=stereo,apad[a]`,
        '-map', '[v]', '-map', '[a]', '-t', dur, '-r', String(FPS), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-g', '60',
        '-c:a', 'aac', '-b:a', '160k', '-video_track_timescale', '30000', seg]);
      segs.push(seg);
    }
    // ffmpeg trên Windows không tách được thư mục có dấu \ của file danh sách, nên chạy ngay trong thư mục tạm và chỉ dùng tên file.
    fs.writeFileSync(path.join(workDir, 'list.txt'), segs.map((_, i) => `file 'seg${i}.mp4'`).join('\n'));
    const args = ['-f', 'concat', '-safe', '0', '-i', 'list.txt'], useMusic = music && fs.existsSync(music);
    if (useMusic) args.push('-stream_loop', '-1', '-i', music, '-filter_complex', `[1:a]volume=${hasVoice ? 0.12 : 0.6}[m];[0:a][m]amix=inputs=2:duration=first:dropout_transition=0,volume=2[a]`, '-map', '0:v', '-map', '[a]');
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    const part = path.resolve(outFile).replace(/\.mp4$/, '.dang-dung.mp4');
    await run([...args, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-shortest', '-movflags', '+faststart', part], { cwd: workDir });
    fs.renameSync(part, outFile);
    return { file: outFile, hasVoice, seconds: Math.round(await duration(outFile)) };
  } finally { fs.rmSync(workDir, { recursive: true, force: true }); }
}
module.exports = { render, listMedia, duration, run, ffmpegPath };
