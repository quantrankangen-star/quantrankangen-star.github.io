/* Chuông báo đơn "Tiểu nhị... tiểu nhị... tiểu nhị" cho trang quản trị.
 * - Đọc giọng nói tiếng Việt (Web Speech) hoặc phát file ghi âm chủ quán tải lên
 * - Âm báo + rung điện thoại, lặp lại đến khi nhân viên bấm "Đã nhận"
 * - Trình duyệt chỉ cho phát âm thanh sau khi người dùng chạm/bấm 1 lần → hiện nút "Bật chuông"
 */
(function (global) {
  'use strict';
  const { esc, vnd, fmtTime } = global.Common;

  const R = {
    cfg: { text: 'Tiểu nhị... tiểu nhị... tiểu nhị... Có đơn hàng mới!', audio: '', repeat_seconds: 6 },
    unlocked: false,
    queue: [],
    timer: null,
    ctx: null,
    audioEl: null,
    viVoice: null,
    onAck: null,
    onChange: null,
  };

  function pickVoice() {
    if (!('speechSynthesis' in global)) return;
    const voices = speechSynthesis.getVoices();
    R.viVoice = voices.find((v) => /^vi(-|_|$)/i.test(v.lang)) || null;
  }
  if ('speechSynthesis' in global) {
    pickVoice();
    speechSynthesis.onvoiceschanged = pickVoice;
  }

  function chime(times = 1) {
    try {
      R.ctx = R.ctx || new (global.AudioContext || global.webkitAudioContext)();
      const t0 = R.ctx.currentTime;
      for (let k = 0; k < times; k++) {
        [988, 1319, 1568, 1319].forEach((f, i) => {
          const o = R.ctx.createOscillator();
          const g = R.ctx.createGain();
          const t = t0 + k * 0.9 + i * 0.16;
          o.type = 'triangle';
          o.frequency.value = f;
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
          o.connect(g).connect(R.ctx.destination);
          o.start(t);
          o.stop(t + 0.32);
        });
      }
    } catch {
      /* không hỗ trợ */
    }
  }

  function speak(text) {
    if (!('speechSynthesis' in global) || !R.viVoice) return false;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.voice = R.viVoice;
    u.lang = R.viVoice.lang;
    u.rate = 0.95;
    u.volume = 1;
    speechSynthesis.speak(u);
    return true;
  }

  function playOnce() {
    chime(1);
    if (navigator.vibrate) navigator.vibrate([400, 150, 400, 150, 800]);
    setTimeout(() => {
      if (!R.queue.length) return;
      if (R.cfg.audio) {
        R.audioEl = R.audioEl || new Audio();
        if (R.audioEl.src !== new URL(R.cfg.audio, location.href).href) R.audioEl.src = R.cfg.audio;
        R.audioEl.currentTime = 0;
        R.audioEl.play().catch(() => speak(R.cfg.text) || chime(2));
      } else if (!speak(R.cfg.text)) {
        chime(2); // máy không có giọng tiếng Việt → chuông 2 lần
      }
    }, 750);
  }

  /** Gọi trong sự kiện click/chạm để trình duyệt cho phép phát âm thanh. */
  function unlock() {
    try {
      R.ctx = R.ctx || new (global.AudioContext || global.webkitAudioContext)();
      if (R.ctx.state === 'suspended') R.ctx.resume();
      const b = R.ctx.createBuffer(1, 1, 22050);
      const s = R.ctx.createBufferSource();
      s.buffer = b;
      s.connect(R.ctx.destination);
      s.start(0);
    } catch {
      /* bỏ qua */
    }
    if ('speechSynthesis' in global) {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      speechSynthesis.speak(u);
    }
    if (R.cfg.audio) {
      R.audioEl = R.audioEl || new Audio(R.cfg.audio);
      R.audioEl.muted = true;
      R.audioEl.play().then(() => { R.audioEl.pause(); R.audioEl.muted = false; }).catch(() => { R.audioEl.muted = false; });
    }
    R.unlocked = true;
    R.onChange?.();
  }
  ['click', 'touchend', 'keydown'].forEach((ev) =>
    document.addEventListener(ev, () => { if (!R.unlocked || R.ctx?.state === 'suspended') unlock(); }, { passive: true })
  );

  function overlay() {
    let el = document.getElementById('ring-overlay');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ring-overlay';
      el.className = 'ring-overlay';
      el.setAttribute('role', 'alertdialog');
      el.setAttribute('aria-live', 'assertive');
      document.body.appendChild(el);
      el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-ring]');
        if (!b) return;
        if (b.dataset.ring === 'ack') ack(true);
        if (b.dataset.ring === 'mute') ack(false);
      });
    }
    return el;
  }

  function draw() {
    const el = overlay();
    if (!R.queue.length) {
      el.classList.remove('show');
      return;
    }
    el.innerHTML = `<div class="ring-box">
      <div class="ring-bell" aria-hidden="true">🔔</div>
      <h2>Tiểu nhị... tiểu nhị... tiểu nhị!</h2>
      <div class="ring-list">${R.queue
        .slice(-5)
        .reverse()
        .map((o) => `<div class="ring-item"><b>${esc(o.title)}</b><div>${esc(o.short || '')}</div><div class="small muted">${fmtTime(o.created_at)}${o.total ? ` · ${vnd(o.total)}` : ''}</div></div>`)
        .join('')}</div>
      ${R.queue.length > 5 ? `<div class="small muted">+${R.queue.length - 5} thông báo khác</div>` : ''}
      <button class="btn btn-primary btn-lg btn-block" data-ring="ack">✅ Đã nhận – xem đơn</button>
      <button class="btn btn-block" data-ring="mute">🔕 Tắt chuông</button>
      ${R.unlocked ? '' : '<div class="small" style="color:#fff">Chạm vào màn hình để nghe chuông</div>'}
    </div>`;
    el.classList.add('show');
  }

  let titleTimer;
  function flashTitle(on) {
    clearInterval(titleTimer);
    if (!on) return;
    const orig = document.title;
    let f = false;
    titleTimer = setInterval(() => {
      document.title = (f = !f) ? '🔔 TIỂU NHỊ! ĐƠN MỚI' : orig;
      if (!R.queue.length) {
        clearInterval(titleTimer);
        document.title = orig;
      }
    }, 900);
  }

  function ring(brief) {
    if (brief.id && R.queue.some((q) => q.id === brief.id && q.event === brief.event)) return;
    R.queue.push(brief);
    draw();
    if (!R.timer) {
      playOnce();
      R.timer = setInterval(playOnce, Math.max(3, Number(R.cfg.repeat_seconds) || 6) * 1000);
      flashTitle(true);
    }
    // Thông báo hệ thống khi đang ở tab khác (nếu chưa có Web Push)
    if (document.hidden && 'Notification' in global && Notification.permission === 'granted' && !R.pushActive) {
      try {
        new Notification(brief.title, { body: brief.short, tag: `order-${brief.code}`, requireInteraction: true, icon: '/icons/icon-192.png' });
      } catch {
        /* một số trình duyệt di động chỉ cho phép qua service worker */
      }
    }
  }

  function ack(goToOrders) {
    clearInterval(R.timer);
    R.timer = null;
    R.queue = [];
    if ('speechSynthesis' in global) speechSynthesis.cancel();
    R.audioEl?.pause();
    if (navigator.vibrate) navigator.vibrate(0);
    draw();
    R.onAck?.(goToOrders);
  }

  global.Ringer = {
    configure(cfg) {
      Object.assign(R.cfg, cfg || {});
      if (R.audioEl && !R.cfg.audio) R.audioEl = null;
    },
    ring,
    ack,
    unlock,
    get unlocked() {
      return R.unlocked && R.ctx?.state !== 'suspended';
    },
    get hasVietnameseVoice() {
      return !!R.viVoice;
    },
    set pushActive(v) {
      R.pushActive = v;
    },
    set onAck(fn) {
      R.onAck = fn;
    },
    set onChange(fn) {
      R.onChange = fn;
    },
    preview() {
      chime(1);
      setTimeout(() => {
        if (R.cfg.audio) new Audio(R.cfg.audio).play().catch(() => {});
        else if (!speak(R.cfg.text)) chime(2);
      }, 750);
    },
  };
})(window);
