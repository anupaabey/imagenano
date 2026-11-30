export const MIME = { webp: 'image/webp', png: 'image/png', jpeg: 'image/jpeg' };

const loadImage = (blob) =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not decode image')); };
    img.src = url;
  });

// Bounding box of non-transparent pixels (used by "Trim to subject").
function subjectBounds(img) {
  const w = img.naturalWidth, h = img.naturalHeight;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return { sx: 0, sy: 0, sw: w, sh: h };
  return { sx: x0, sy: y0, sw: x1 - x0 + 1, sh: y1 - y0 + 1 };
}

/**
 * opts: { mode, padding, bg, bgImage, quality, trim, solid, width, height, format: 'webp'|'png'|'jpeg' }
 */
export async function renderOutput(cutBlob, { mode, padding, bg, bgImage, quality, trim, solid = 0, width = 800, height = 800, format = 'webp' }) {
  const img = await loadImage(cutBlob);
  const full = { sx: 0, sy: 0, sw: img.naturalWidth, sh: img.naturalHeight };
  const { sx, sy, sw, sh } = trim && mode === 'contain' ? subjectBounds(img) : full;

  const layer = document.createElement('canvas');
  layer.width = width; layer.height = height;
  const lctx = layer.getContext('2d', { willReadFrequently: true });
  lctx.imageSmoothingEnabled = true;
  lctx.imageSmoothingQuality = 'high';

  if (mode === 'stretch') {
    lctx.drawImage(img, sx, sy, sw, sh, 0, 0, width, height);
  } else if (mode === 'cover') {
    const s = Math.max(width / sw, height / sh);
    const cw = width / s, ch = height / s;
    lctx.drawImage(img, sx + (sw - cw) / 2, sy + (sh - ch) / 2, cw, ch, 0, 0, width, height);
  } else {
    const avail = 1 - (2 * padding) / 100;
    const s = Math.min((width * avail) / sw, (height * avail) / sh);
    const dw = sw * s, dh = sh * s;
    lctx.drawImage(img, sx, sy, sw, sh, (width - dw) / 2, (height - dh) / 2, dw, dh);
  }

  if (solid > 0) {
    const data = lctx.getImageData(0, 0, width, height);
    const px = data.data, k = 1 / (1 - 0.8 * solid);
    for (let i = 3; i < px.length; i += 4) if (px[i]) px[i] = Math.min(255, px[i] * k);
    lctx.putImageData(data, 0, 0);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (bgImage) {
    const s = Math.max(width / bgImage.naturalWidth, height / bgImage.naturalHeight);
    const dw = bgImage.naturalWidth * s, dh = bgImage.naturalHeight * s;
    ctx.drawImage(bgImage, (width - dw) / 2, (height - dh) / 2, dw, dh);
  } else if (bg || format === 'jpeg') {
    ctx.fillStyle = bg || '#ffffff'; ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(layer, 0, 0);

  const blob = await new Promise((res) => canvas.toBlob(res, MIME[format], quality));
  if (!blob) throw new Error('Canvas export failed');
  return blob;
}

// Restores product pixels the AI removed, for photos on a plain, uniform background.
export async function recoverProduct(originalBlob, cutBlob, tol = 18, erode = 2) {
  const [orig, cut] = await Promise.all([loadImage(originalBlob), loadImage(cutBlob)]);
  const w = cut.naturalWidth, h = cut.naturalHeight;
  const grab = (img) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, w, h);
    return { c, x, d: x.getImageData(0, 0, w, h) };
  };
  const o = grab(orig), k = grab(cut);
  const od = o.d.data, kd = k.d.data;

  const corners = [0, (w - 1) * 4, (h - 1) * w * 4, ((h - 1) * w + w - 1) * 4];
  const ref = [0, 1, 2].map((c) => corners.reduce((s, i) => s + od[i + c], 0) / 4);
  for (const i of corners) for (let c = 0; c < 3; c++) if (Math.abs(od[i + c] - ref[c]) > 20) return cutBlob;

  const isBg = (p) =>
    Math.abs(od[p] - ref[0]) <= tol && Math.abs(od[p + 1] - ref[1]) <= tol && Math.abs(od[p + 2] - ref[2]) <= tol;

  const bg = new Uint8Array(w * h);
  const stack = [];
  const push = (x, y) => {
    const n = y * w + x;
    if (!bg[n] && isBg(n * 4)) { bg[n] = 1; stack.push(n); }
  };
  for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
  while (stack.length) {
    const n = stack.pop(), x = n % w, y = (n / w) | 0;
    if (x > 0) push(x - 1, y);
    if (x < w - 1) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y < h - 1) push(x, y + 1);
  }
  let count = 0;
  for (let i = 0; i < bg.length; i++) count += bg[i];
  if (count < w * h * 0.05) return cutBlob;

  let fg = new Uint8Array(w * h);
  for (let i = 0; i < fg.length; i++) fg[i] = bg[i] ? 0 : 1;
  for (let r = 0; r < erode; r++) {
    const next = fg.slice();
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const n = y * w + x;
        if (fg[n] && (!fg[n - 1] || !fg[n + 1] || !fg[n - w] || !fg[n + w])) next[n] = 0;
      }
    }
    fg = next;
  }

  for (let n = 0; n < fg.length; n++) {
    const p = n * 4;
    if (fg[n] && kd[p + 3] < 255) {
      kd[p] = od[p]; kd[p + 1] = od[p + 1]; kd[p + 2] = od[p + 2]; kd[p + 3] = 255;
    }
  }
  k.x.putImageData(k.d, 0, 0);
  return new Promise((res) => k.c.toBlob(res, 'image/png'));
}
