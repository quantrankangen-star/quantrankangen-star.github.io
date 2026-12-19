// Tiện ích dùng chung cho trang khách & trang quản trị
(function (global) {
  'use strict';

  const fmt = new Intl.NumberFormat('vi-VN');
  /** 45000 -> "45.000đ" */
  function vnd(n) {
    return `${fmt.format(Math.round(Number(n) || 0)).replace(/,/g, '.')}đ`;
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  const TZ = 'Asia/Ho_Chi_Minh';
  function fmtDateTime(iso, opts = {}) {
    if (!iso) return '';
    return new Date(iso).toLocaleString('vi-VN', {
      timeZone: TZ, hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', ...opts,
    });
  }
  function fmtTime(iso) {
    return iso ? new Date(iso).toLocaleTimeString('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }) : '';
  }
  /** Ngày hiện tại theo giờ VN: YYYY-MM-DD */
  function todayVN(offsetDays = 0) {
    const d = new Date(Date.now() + 7 * 3600 * 1000 + offsetDays * 86400000);
    return d.toISOString().slice(0, 10);
  }

  async function api(path, { method = 'GET', body, token, raw = false, form } = {}) {
    const headers = {};
    if (body !== undefined && !form) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(path, { method, headers, body: form || (body !== undefined ? JSON.stringify(body) : undefined) });
    if (raw && res.ok) return res;
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* không phải JSON */
    }
    if (!res.ok) {
      const err = new Error((data && data.error) || `Lỗi ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  let toastTimer;
  function toast(msg, type = 'info') {
    let el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.className = `toast show ${type}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.className = 'toast'), 2600);
  }

  async function copyText(text, label = 'Đã sao chép') {
    try {
      await navigator.clipboard.writeText(String(text));
    } catch {
      const ta = document.createElement('textarea');
      ta.value = String(text);
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast(`${label}: ${text}`, 'success');
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  /**
   * Nén ảnh ngay trên trình duyệt: thu nhỏ cạnh dài tối đa `maxSize`px, xuất WebP (hoặc JPEG nếu không hỗ trợ).
   * Giúp ảnh nhẹ (thường 60-200KB) => menu tải nhanh trên 4G.
   */
  async function compressImage(file, { maxSize = 1200, quality = 0.82 } = {}) {
    if (!file.type.startsWith('image/')) throw new Error('Vui lòng chọn file ảnh');
    if (file.type === 'image/gif') return file;
    const url = URL.createObjectURL(file);
    try {
      const img = await loadImage(url);
      const scale = Math.min(1, maxSize / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * scale);
      const h = Math.round(img.naturalHeight * scale);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const toBlob = (type) => new Promise((r) => canvas.toBlob(r, type, quality));
      let blob = await toBlob('image/webp');
      if (!blob || blob.type !== 'image/webp') blob = await toBlob('image/jpeg');
      if (!blob) return file;
      // Nếu ảnh gốc đã nhỏ hơn bản nén (và hợp lệ) thì giữ ảnh gốc
      if (blob.size >= file.size && scale === 1 && ['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return file;
      const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
      return new File([blob], `${(file.name || 'anh').replace(/\.[^.]+$/, '')}.${ext}`, { type: blob.type });
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function debounce(fn, ms = 250) {
    let t;
    return (...a) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...a), ms);
    };
  }

  function normalizeVN(s) {
    return String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase();
  }

  global.Common = { vnd, esc, fmtDateTime, fmtTime, todayVN, api, toast, copyText, downloadBlob, loadImage, compressImage, debounce, normalizeVN };
})(window);
