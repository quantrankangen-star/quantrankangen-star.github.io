const fs = require('fs'), path = require('path'), { execFile } = require('child_process');

const PS = `
param([string]$TextFile,[string]$OutFile)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Media.SpeechSynthesis.SpeechSynthesizer,Windows.Media.SpeechSynthesis,ContentType=WindowsRuntime]
$null=[Windows.Media.SpeechSynthesis.SpeechSynthesisStream,Windows.Media.SpeechSynthesis,ContentType=WindowsRuntime]
$voice=[Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.Language -like 'vi*' } | Select-Object -First 1
if(-not $voice){ exit 3 }
$s=New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
$s.Voice=$voice
$text=[System.IO.File]::ReadAllText($TextFile,[System.Text.Encoding]::UTF8)
$asTask=([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
$task=$asTask.MakeGenericMethod([Windows.Media.SpeechSynthesis.SpeechSynthesisStream]).Invoke($null,@($s.SynthesizeTextToStreamAsync($text)))
$task.Wait()
$in=[System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($task.Result)
$out=[System.IO.File]::Create($OutFile)
$in.CopyTo($out); $out.Close(); $in.Close()
`;

// Trả về đường dẫn file âm thanh, hoặc null nếu người dùng chọn không giọng đọc.
async function speak(text, base, settings, googleKey, gemini) {
  if (settings.tts === 'none' || !text.trim()) return null;
  if (settings.tts === 'gemini') { fs.writeFileSync(base + '.wav', await gemini.speak(text)); return base + '.wav'; }
  if (settings.tts === 'google') {
    if (!googleKey) throw new Error('Chưa có khóa Google Cloud Text-to-Speech trong Cài đặt.');
    const res = await fetch('https://texttospeech.googleapis.com/v1/text:synthesize', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': googleKey }, signal: AbortSignal.timeout(60000),
      body: JSON.stringify({ input: { text }, voice: { languageCode: settings.googleVoice.slice(0, 5), name: settings.googleVoice }, audioConfig: { audioEncoding: 'MP3', speakingRate: 1.05 } }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.audioContent) throw new Error(`Google TTS báo lỗi: ${j.error?.message || res.status}`);
    fs.writeFileSync(base + '.mp3', Buffer.from(j.audioContent, 'base64'));
    return base + '.mp3';
  }
  if (process.platform !== 'win32') throw new Error('Giọng đọc Windows chỉ dùng được trên Windows. Hãy chọn Google hoặc Không giọng đọc.');
  const ps = path.join(path.dirname(base), 'doc.ps1'), txt = base + '.txt', out = base + '.wav';
  fs.writeFileSync(ps, '\ufeff' + PS); fs.writeFileSync(txt, text, 'utf8');
  await new Promise((ok, no) => execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps, txt, out],
    { windowsHide: true, timeout: 90000 }, (e, _o, err) => !e ? ok() : no(new Error(e.code === 3
      ? 'Máy chưa có giọng đọc tiếng Việt. Vào Windows: Cài đặt > Thời gian & ngôn ngữ > Giọng nói > Thêm giọng nói > Tiếng Việt.'
      : 'Giọng đọc Windows lỗi: ' + String(err || e.message).slice(0, 300)))));
  return out;
}
module.exports = { speak };
