export const SIZE = 800;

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
 * Resize a transparent PNG cutout into a 500x500 WebP.
 * opts: { mode: 'contain'|'cover'|'stretch', padding: 0-20 (%), bg: null|'#rrggbb', quality: 0.5-1, trim: bool }
 */
export async function renderOutput(cutBlob, { mode, padding, bg, quality, trim }) {
  const img = await loadImage(cutBlob);
  const full = { sx: 0, sy: 0, sw: img.naturalWidth, sh: img.naturalHeight };
  const { sx, sy, sw, sh } = trim && mode === 'contain' ? subjectBounds(img) : full;

  const canvas = document.createElement('canvas');
  canvas.width = SIZE; canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, SIZE, SIZE); }

  if (mode === 'stretch') {
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, SIZE, SIZE);
  } else if (mode === 'cover') {
    const s = Math.max(SIZE / sw, SIZE / sh);
    const cw = SIZE / s, ch = SIZE / s;
    ctx.drawImage(img, sx + (sw - cw) / 2, sy + (sh - ch) / 2, cw, ch, 0, 0, SIZE, SIZE);
  } else {
    const avail = SIZE * (1 - (2 * padding) / 100);
    const s = Math.min(avail / sw, avail / sh);
    const dw = sw * s, dh = sh * s;
    ctx.drawImage(img, sx, sy, sw, sh, (SIZE - dw) / 2, (SIZE - dh) / 2, dw, dh);
  }

  const blob = await new Promise((res) => canvas.toBlob(res, 'image/webp', quality));
  if (!blob) throw new Error('Canvas export failed');
  return blob; // blob.type !== 'image/webp' means the browser can't encode WebP (e.g. Safari)
}
