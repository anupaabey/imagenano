async function post(body) {
  const r = await fetch('/api/gemini', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j;
}

const fileToImage = (file) =>
  new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); res(img); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Could not decode image')); };
    img.src = url;
  });
const dataImage = (src) =>
  new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Bad mask from Gemini')); i.src = src; });
const smooth = (v) => { const t = Math.min(1, Math.max(0, (v - 108) / 40)); return t * t * (3 - 2 * t); };

// Gemini segments the product; we apply its mask to the ORIGINAL pixels, so product detail is untouched.
export async function geminiCutout(file) {
  const img = await fileToImage(file);
  const w = img.naturalWidth, h = img.naturalHeight;
  const s = Math.min(1, 1024 / Math.max(w, h));
  const small = document.createElement('canvas');
  small.width = Math.round(w * s); small.height = Math.round(h * s);
  small.getContext('2d').drawImage(img, 0, 0, small.width, small.height);
  const base64 = small.toDataURL('image/jpeg', 0.9).split(',')[1];

  const { masks } = await post({ task: 'cutout', image: base64, mime: 'image/jpeg' });
  if (!Array.isArray(masks) || !masks.length) throw new Error('Gemini could not find the product in this image.');

  const alpha = new Float32Array(w * h);
  for (const m of masks) {
    if (!m.mask || !m.box_2d) continue;
    const [y0, x0, y1, x1] = m.box_2d;
    const bx = Math.max(0, Math.round((x0 / 1000) * w)), by = Math.max(0, Math.round((y0 / 1000) * h));
    const bw = Math.min(w, Math.round((x1 / 1000) * w)) - bx, bh = Math.min(h, Math.round((y1 / 1000) * h)) - by;
    if (bw < 2 || bh < 2) continue;
    const mi = await dataImage(m.mask.startsWith('data:') ? m.mask : `data:image/png;base64,${m.mask}`);
    const c = document.createElement('canvas'); c.width = bw; c.height = bh;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(mi, 0, 0, bw, bh);
    const d = ctx.getImageData(0, 0, bw, bh).data;
    for (let y = 0; y < bh; y++)
      for (let x = 0; x < bw; x++) {
        const i = (by + y) * w + bx + x, a = smooth(d[(y * bw + x) * 4]);
        if (a > alpha[i]) alpha[i] = a;
      }
  }

  const out = document.createElement('canvas'); out.width = w; out.height = h;
  const octx = out.getContext('2d', { willReadFrequently: true });
  octx.drawImage(img, 0, 0);
  const data = octx.getImageData(0, 0, w, h);
  for (let i = 0; i < alpha.length; i++) data.data[i * 4 + 3] = Math.round(alpha[i] * 255);
  octx.putImageData(data, 0, 0);
  return new Promise((res) => out.toBlob(res, 'image/png'));
}

const RATIOS = [['1:1', 1], ['3:4', 0.75], ['4:3', 4 / 3], ['2:3', 2 / 3], ['3:2', 1.5], ['9:16', 9 / 16], ['16:9', 16 / 9]];

// Generates an empty backdrop; your real product is composited on top later.
export async function geminiBackground(prompt, width, height) {
  const r = width / height;
  const aspect = RATIOS.reduce((b, c) => (Math.abs(Math.log(c[1] / r)) < Math.abs(Math.log(b[1] / r)) ? c : b))[0];
  const { image, mime } = await post({ task: 'background', prompt, aspect });
  const bin = atob(image), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}
