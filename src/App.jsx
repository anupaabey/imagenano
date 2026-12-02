import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Upload, Download, Moon, Sun, Trash2, Loader2, AlertTriangle, Archive, Cpu, X, ImagePlus, Sparkles, Brush, Link2, Unlink } from 'lucide-react';
import JSZip from 'jszip';
import { removeBackground } from '@imgly/background-removal';
import { renderOutput, recoverProduct, MIME } from './lib/pipeline';
import Retouch from './components/Retouch';
import { geminiCutout, geminiBackground } from './lib/gemini';
import BeforeAfter from './components/BeforeAfter';

const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp'];
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
const baseName = (n) => n.replace(/\.[^.]+$/, '');
const detectWebGPU = async () => {
  try { return !!navigator.gpu && !!(await navigator.gpu.requestAdapter()); } catch { return false; }
};
let uid = 0;
const clampDim = (v) => Math.min(4096, Math.max(16, Math.round(+v) || 800));
const field = 'w-full rounded-lg border border-neutral-300 bg-transparent px-2 py-1.5 text-sm dark:border-neutral-700';

export default function App() {
  const [items, setItems] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [errors, setErrors] = useState([]);
  const [backend, setBackend] = useState('detecting…');
  const [dark, setDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  const [dragging, setDragging] = useState(false);
  const [zipping, setZipping] = useState(false);

  const [mode, setMode] = useState('contain');
  const [padding, setPadding] = useState(5);
  const [trim, setTrim] = useState(false);
  const [bgKind, setBgKind] = useState('transparent'); // transparent | #ffffff | #000000 | custom
  const [customBg, setCustomBg] = useState('#f4d35e');
  const [quality, setQuality] = useState(90);
  const [solid, setSolid] = useState(0);
  const [recover, setRecover] = useState(true);
  const [outW, setOutW] = useState('800');
  const [outH, setOutH] = useState('800');
  const [lock, setLock] = useState(true);
  const [format, setFormat] = useState('webp');
  const [bgImg, setBgImg] = useState(null);
  const [editing, setEditing] = useState(false);
  const bgInputRef = useRef(null);
  const [geminiBusy, setGeminiBusy] = useState(null);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const W = clampDim(outW), H = clampDim(outH);
  const ext = { webp: 'webp', png: 'png', jpeg: 'jpg' }[format];

  const bg = bgKind === 'transparent' || bgKind === 'image' ? null : bgKind === 'custom' ? customBg : bgKind;
  const settings = useMemo(
    () => ({ mode, padding, trim, bg, bgImage: bgKind === 'image' ? bgImg?.img : null, quality: quality / 100, solid: solid / 100, width: W, height: H, format }),
    [mode, padding, trim, bg, bgKind, bgImg, quality, solid, W, H, format]
  );

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const busy = useRef(false);
  const gpu = useRef(null);
  const inputRef = useRef(null);

  const patch = useCallback((id, p) => setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...p } : i))), []);

  useEffect(() => { document.documentElement.classList.toggle('dark', dark); }, [dark]);

  // ---- add files (picker, drop, paste) ----
  const addFiles = useCallback((fileList) => {
    const added = [], bad = [];
    for (const f of Array.from(fileList)) {
      if (!ACCEPTED.includes(f.type)) { bad.push(`“${f.name}” isn’t supported. Use PNG, JPG or WebP.`); continue; }
      added.push({ id: ++uid, file: f, name: f.name, origUrl: URL.createObjectURL(f), status: 'queued', progress: 0, stage: 'Waiting' });
    }
    if (bad.length) setErrors((e) => [...e, ...bad]);
    if (added.length) {
      setItems((p) => [...p, ...added]);
      setSelectedId((s) => s ?? added[0].id);
    }
  }, []);

  useEffect(() => {
    const onPaste = (e) => {
      const files = Array.from(e.clipboardData?.files || []).map((f, i) =>
        f.name && f.name !== 'image.png' ? f : new File([f], `pasted-${Date.now()}-${i}.${(f.type.split('/')[1] || 'png')}`, { type: f.type })
      );
      if (files.length) { e.preventDefault(); addFiles(files); }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [addFiles]);

  // ---- sequential AI queue ----
  useEffect(() => {
    if (busy.current) return;
    const next = items.find((i) => i.status === 'queued');
    if (!next) return;
    busy.current = true;
    patch(next.id, { status: 'processing', stage: 'Loading model', progress: 0 });
    (async () => {
      try {
        if (gpu.current === null) {
          gpu.current = await detectWebGPU();
          setBackend(gpu.current ? 'WebGPU' : 'WebAssembly');
        }
        const run = (device) =>
          removeBackground(next.file, {
            model: 'isnet',
            device,
            output: { format: 'image/png', quality: 1 },
            progress: (key, cur, tot) =>
              patch(next.id, {
                progress: tot ? cur / tot : 0,
                stage: key.startsWith('fetch') ? 'Downloading model (first run only)' : 'Removing background',
              }),
          });
        let blob;
        if (gpu.current) {
          try { blob = await run('gpu'); }
          catch { gpu.current = false; setBackend('WebAssembly (WebGPU failed)'); blob = await run('cpu'); }
        } else blob = await run('cpu');
        let fixed = blob;
        try { fixed = await recoverProduct(next.file, blob, 18, 2); } catch { /* keep AI result */ }
        patch(next.id, {
          status: 'done', cutBlob: blob, fixedBlob: fixed,
          cutUrl: URL.createObjectURL(blob),
          fixedUrl: fixed === blob ? null : URL.createObjectURL(fixed),
          progress: 1, stage: 'Done',
        });
      } catch (err) {
        patch(next.id, { status: 'error', error: err?.message || 'Processing failed' });
      } finally {
        busy.current = false;
      }
    })();
  }, [items, patch]);

  // ---- re-render outputs whenever settings change (debounced) ----
  const editKey = items.map((i) => i.editUrl || '').join('|');
  const doneKey = items.filter((i) => i.status === 'done').map((i) => i.id).join(',');
  useEffect(() => {
    let dead = false;
    const t = setTimeout(async () => {
      for (const it of itemsRef.current) {
        if (it.status !== 'done') continue;
        try {
          const blob = await renderOutput(it.editBlob || (recover ? it.fixedBlob || it.cutBlob : it.cutBlob), settings);
          if (dead) return;
          const old = itemsRef.current.find((x) => x.id === it.id)?.outUrl;
          if (old) URL.revokeObjectURL(old);
          patch(it.id, { outBlob: blob, outUrl: URL.createObjectURL(blob), notWebp: blob.type !== MIME[format] });
        } catch (err) {
          patch(it.id, { error: err.message });
        }
      }
    }, 150);
    return () => { dead = true; clearTimeout(t); };
  }, [settings, doneKey, editKey, patch, recover]);

  // ---- cleanup ----
  const revokeItem = (i) => [i.origUrl, i.cutUrl, i.fixedUrl, i.editUrl, i.outUrl].forEach((u) => u && URL.revokeObjectURL(u));
  useEffect(() => () => itemsRef.current.forEach(revokeItem), []);

  const removeItem = (id) => {
    const it = items.find((i) => i.id === id);
    if (it) revokeItem(it);
    setItems((p) => p.filter((i) => i.id !== id));
    setSelectedId((s) => (s === id ? null : s));
  };
  const reset = () => { items.forEach(revokeItem); setItems([]); setSelectedId(null); setErrors([]); };

  // ---- optional background image ----
  const bgRef = useRef(null);
  bgRef.current = bgImg;
  useEffect(() => () => { if (bgRef.current) URL.revokeObjectURL(bgRef.current.url); }, []);
  const onBgFile = (f) => {
    if (!f) return;
    if (!ACCEPTED.includes(f.type)) { setErrors((e) => [...e, `“${f.name}” isn’t supported as a background. Use PNG, JPG or WebP.`]); return; }
    const url = URL.createObjectURL(f), img = new Image();
    img.onload = () => { if (bgRef.current) URL.revokeObjectURL(bgRef.current.url); setBgImg({ url, img }); setBgKind('image'); };
    img.onerror = () => { URL.revokeObjectURL(url); setErrors((e) => [...e, 'Could not read that background image.']); };
    img.src = url;
  };
  const clearBgImg = () => { if (bgImg) URL.revokeObjectURL(bgImg.url); setBgImg(null); if (bgKind === 'image') setBgKind('transparent'); };

  // ---- Gemini ----
  const runCutout = async (it) => {
    setGeminiBusy(it.id);
    try {
      const blob = await geminiCutout(it.file);
      if (it.editUrl) URL.revokeObjectURL(it.editUrl);
      patch(it.id, { editBlob: blob, editUrl: URL.createObjectURL(blob) });
    } catch (e) { setErrors((p) => [...p, `Gemini cutout failed: ${e.message}`]); }
    finally { setGeminiBusy(null); }
  };
  const runBackground = async () => {
    setAiBusy(true);
    try {
      const blob = await geminiBackground(aiPrompt, W, H);
      onBgFile(new File([blob], 'ai-background.png', { type: blob.type }));
    } catch (e) { setErrors((p) => [...p, `Gemini background failed: ${e.message}`]); }
    finally { setAiBusy(false); }
  };

  // ---- downloads ----
  const outName = (it) => `${baseName(it.name)}-${W}x${H}.${ext}`;
  const downloadOne = (it) => {
    const a = document.createElement('a');
    a.href = it.outUrl; a.download = outName(it); a.click();
  };
  const ready = items.filter((i) => i.status === 'done' && i.outBlob);
  const downloadZip = async () => {
    setZipping(true);
    try {
      const zip = new JSZip(), seen = {};
      for (const it of ready) {
        let n = outName(it);
        if (seen[n]) n = n.replace(/\.(\w+)$/, `-${seen[n]++}.$1`); else seen[n] = 1;
        zip.file(n, it.outBlob);
      }
      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'cutouts.zip'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } finally { setZipping(false); }
  };

  const selected = items.find((i) => i.id === selectedId) || items.find((i) => i.status === 'done') || items[0];
  const queueActive = items.some((i) => i.status === 'queued' || i.status === 'processing');

  const swatch = (value, label, style) => (
    <button
      key={value} type="button" onClick={() => setBgKind(value)} aria-label={label} title={label}
      className={`h-8 w-8 rounded-full border-2 transition ${bgKind === value ? 'border-accent' : 'border-neutral-300 dark:border-neutral-600'} ${value === 'transparent' ? 'checker' : ''}`}
      style={style}
    />
  );

  return (
    <div className="min-h-screen bg-neutral-50 font-sans text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <header className="flex items-center justify-between border-b border-neutral-200 px-5 py-3 dark:border-neutral-800">
        <div>
          <h1 className="text-lg font-bold tracking-tight">Cutout Studio</h1>
          <p className="text-xs text-neutral-500">Remove backgrounds, fit to {W}×{H}, export. Runs entirely in your browser.</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden items-center gap-1.5 rounded-full border border-neutral-300 px-2.5 py-1 text-xs dark:border-neutral-700 sm:inline-flex">
            <Cpu size={13} /> {backend}
          </span>
          <button className="btn btn-ghost" onClick={() => setDark((d) => !d)} aria-label="Toggle theme">
            {dark ? <Sun size={16} /> : <Moon size={16} />}
          </button>
        </div>
      </header>

      <div className="mx-auto grid max-w-7xl gap-6 p-5 lg:grid-cols-[320px_1fr]">
        {/* ---------- settings ---------- */}
        <aside className="space-y-6 lg:sticky lg:top-5 lg:self-start">
          <section>
            <h2 className="mb-2 text-sm font-semibold">Export size</h2>
            <div className="flex items-center gap-2">
              <input type="number" min="16" max="4096" value={outW} aria-label="Width in pixels" className={field}
                onChange={(e) => { setOutW(e.target.value); if (lock) setOutH(e.target.value); }} />
              <button className="btn btn-ghost px-2" onClick={() => setLock((l) => !l)} aria-label="Link width and height" title="Link width and height">
                {lock ? <Link2 size={16} /> : <Unlink size={16} />}
              </button>
              <input type="number" min="16" max="4096" value={outH} aria-label="Height in pixels" className={field}
                onChange={(e) => { setOutH(e.target.value); if (lock) setOutW(e.target.value); }} />
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[500, 800, 1000, 1200, 2000].map((n) => (
                <button key={n} onClick={() => { setOutW(String(n)); setOutH(String(n)); }}
                  className="rounded-full border border-neutral-300 px-2.5 py-0.5 text-xs hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800">{n}</button>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-3 gap-1 rounded-lg bg-neutral-200 p-1 dark:bg-neutral-800" role="radiogroup" aria-label="Format">
              {[['webp', 'WebP'], ['png', 'PNG'], ['jpeg', 'JPG']].map(([v, l]) => (
                <button key={v} role="radio" aria-checked={format === v} onClick={() => setFormat(v)}
                  className={`rounded-md py-1.5 text-sm font-medium ${format === v ? 'bg-white shadow dark:bg-neutral-950' : 'text-neutral-500'}`}>{l}</button>
              ))}
            </div>
            {format === 'jpeg' && <p className="mt-1 text-xs text-neutral-500">JPG has no transparency, so empty areas become white unless you choose a background.</p>}
          </section>

          <section>
            <h2 className="mb-2 text-sm font-semibold">Fit to {W}×{H}</h2>
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-neutral-200 p-1 dark:bg-neutral-800" role="radiogroup">
              {[['contain', 'Contain'], ['cover', 'Cover'], ['stretch', 'Stretch']].map(([v, l]) => (
                <button key={v} role="radio" aria-checked={mode === v} onClick={() => setMode(v)}
                  className={`rounded-md py-1.5 text-sm font-medium transition ${mode === v ? 'bg-white shadow dark:bg-neutral-950' : 'text-neutral-500'}`}>
                  {l}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-neutral-500">
              {mode === 'contain' && 'Scales the whole subject to fit and centers it. Nothing is cropped.'}
              {mode === 'cover' && 'Fills the square and crops the overflow from the center.'}
              {mode === 'stretch' && 'Forces exact dimensions. Proportions will change.'}
            </p>
            {mode === 'contain' && (
              <div className="mt-3 space-y-3">
                <label className="block text-sm">
                  <span className="flex justify-between"><span>Padding</span><span className="tabular-nums text-neutral-500">{padding}%</span></span>
                  <input type="range" min="0" max="20" value={padding} onChange={(e) => setPadding(+e.target.value)} className="w-full accent-accent" />
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={trim} onChange={(e) => setTrim(e.target.checked)} className="accent-accent" />
                  Trim empty space around the subject first
                </label>
              </div>
            )}
          </section>

          <section>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" checked={recover} onChange={(e) => setRecover(e.target.checked)} className="accent-accent" />
              Recover white product areas
            </label>
            <p className="mt-1 text-xs text-neutral-500">Restores product parts the AI removed. Works best on plain white backgrounds.</p>
          </section>

          <section>
            <label className="block text-sm font-semibold">
              <span className="flex justify-between"><span>Solidify</span><span className="tabular-nums text-neutral-500">{solid}%</span></span>
              <input type="range" min="0" max="100" value={solid} onChange={(e) => setSolid(+e.target.value)} className="mt-2 w-full accent-accent" />
            </label>
            <p className="mt-1 text-xs text-neutral-500">Makes see-through parts opaque. Leave at 0 unless the product still looks faded.</p>
          </section>

          <section>
            <h2 className="mb-2 text-sm font-semibold">Background</h2>
            <div className="flex items-center gap-2">
              {swatch('transparent', 'Transparent')}
              {swatch('#ffffff', 'White', { backgroundColor: '#fff' })}
              {swatch('#000000', 'Black', { backgroundColor: '#000' })}
              <button type="button" onClick={() => setBgKind('custom')} aria-label="Custom color"
                className={`h-8 w-8 rounded-full border-2 ${bgKind === 'custom' ? 'border-accent' : 'border-neutral-300 dark:border-neutral-600'}`}
                style={{ backgroundColor: customBg }} />
              <input type="color" value={customBg} onChange={(e) => { setCustomBg(e.target.value); setBgKind('custom'); }}
                aria-label="Pick custom color" className="h-8 w-10 cursor-pointer rounded bg-transparent" />
              <span className="font-mono text-xs text-neutral-500">{bgKind === 'custom' ? customBg : bgKind === 'transparent' ? 'none' : bgKind}</span>
            </div>
          </section>

          <section>
            <h2 className="mb-2 text-sm font-semibold">Background image <span className="font-normal text-neutral-500">(optional)</span></h2>
            <div className="flex items-center gap-2">
              <button className="btn btn-ghost" onClick={() => bgInputRef.current?.click()}><ImagePlus size={16} /> {bgImg ? 'Replace' : 'Upload'}</button>
              {bgImg && (
                <button onClick={() => setBgKind('image')} aria-label="Use background image"
                  className={`h-9 w-9 overflow-hidden rounded-lg border-2 ${bgKind === 'image' ? 'border-accent' : 'border-neutral-300 dark:border-neutral-600'}`}>
                  <img src={bgImg.url} alt="" className="h-full w-full object-cover" />
                </button>
              )}
              {bgImg && <button className="btn btn-ghost" onClick={clearBgImg}>Remove</button>}
            </div>
            <input ref={bgInputRef} type="file" accept={ACCEPTED.join(',')} hidden onChange={(e) => { onBgFile(e.target.files[0]); e.target.value = ''; }} />
          </section>

          <section>
            <h2 className="mb-2 text-sm font-semibold">AI background <span className="font-normal text-neutral-500">(Gemini)</span></h2>
            <textarea rows="2" value={aiPrompt} onChange={(e) => setAiPrompt(e.target.value)}
              placeholder="e.g. clean wooden desk, soft morning light" className={field} />
            <button className="btn btn-ghost mt-2 w-full" disabled={aiBusy || !aiPrompt.trim()} onClick={runBackground}>
              {aiBusy ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />} Generate background
            </button>
            <p className="mt-1 text-xs text-neutral-500">Creates an empty scene at your export ratio. Your product is placed on top untouched.</p>
          </section>

          <section>
            <label className="block text-sm font-semibold">
              <span className="flex justify-between"><span>Quality{format === 'png' ? ' (n/a for PNG)' : ''}</span><span className="tabular-nums text-neutral-500">{quality}%</span></span>
              <input type="range" min="50" max="100" value={quality} disabled={format === 'png'} onChange={(e) => setQuality(+e.target.value)} className="mt-2 w-full accent-accent" />
            </label>
          </section>

          <section className="flex flex-wrap gap-2">
            <button className="btn btn-primary flex-1" disabled={ready.length < 2 || zipping} onClick={downloadZip}>
              {zipping ? <Loader2 size={16} className="animate-spin" /> : <Archive size={16} />} Download all as ZIP{ready.length > 1 ? ` (${ready.length})` : ''}
            </button>
            <button className="btn btn-ghost" disabled={!items.length} onClick={reset}><Trash2 size={16} /> Clear</button>
          </section>
        </aside>

        {/* ---------- main ---------- */}
        <main className="min-w-0 space-y-5">
          <div
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}
            onClick={() => inputRef.current?.click()}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
            role="button" tabIndex={0}
            className={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-6 py-8 text-center transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${dragging ? 'border-accent bg-accent/10' : 'border-neutral-300 dark:border-neutral-700'}`}
          >
            <Upload size={22} className="text-accent" />
            <p className="font-semibold">Drop images here, click to browse, or paste with Ctrl/⌘+V</p>
            <p className="text-sm text-neutral-500">PNG, JPG or WebP. Add as many as you like.</p>
            <input ref={inputRef} type="file" multiple accept={ACCEPTED.join(',')} hidden
              onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
          </div>

          {errors.map((m, i) => (
            <div key={i} className="flex items-start gap-2 rounded-lg border border-amber-400/50 bg-amber-100 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" /> <span className="flex-1">{m}</span>
              <button aria-label="Dismiss" onClick={() => setErrors((e) => e.filter((_, j) => j !== i))}><X size={16} /></button>
            </div>
          ))}

          {selected && (
            <section className="grid gap-5 md:grid-cols-2">
              <div>
                <h2 className="mb-2 text-sm font-semibold">Edge check <span className="font-normal text-neutral-500">· drag to compare</span></h2>
                {selected.cutUrl ? (
                  <BeforeAfter before={selected.origUrl} after={selected.editUrl || (recover && selected.fixedUrl) || selected.cutUrl} />
                ) : (
                  <div className="checker flex aspect-square items-center justify-center rounded-xl border border-neutral-200 dark:border-neutral-800">
                    <ProgressCard item={selected} />
                  </div>
                )}
              </div>
              <div>
                <h2 className="mb-2 text-sm font-semibold">Result · {W}×{H} {ext.toUpperCase()}</h2>
                <div className="checker aspect-square overflow-hidden rounded-xl border border-neutral-200 dark:border-neutral-800">
                  {selected.outUrl && <img src={selected.outUrl} alt="Result" className="h-full w-full object-contain" />}
                </div>
                {selected.outBlob && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm">
                      <span className="font-semibold tabular-nums">{kb(selected.outBlob.size)}</span>
                      <span className="text-neutral-500"> vs {kb(selected.file.size)} original ({Math.round((1 - selected.outBlob.size / selected.file.size) * 100)}% smaller)</span>
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button className="btn btn-ghost" disabled={geminiBusy === selected.id} onClick={() => runCutout(selected)} title="Use Gemini to find the product">
                        {geminiBusy === selected.id ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />} Gemini cutout
                      </button>
                      <button className="btn btn-ghost" onClick={() => setEditing(true)}><Brush size={16} /> Retouch</button>
                      <button className="btn btn-primary" onClick={() => downloadOne(selected)}><Download size={16} /> Download {ext.toUpperCase()}</button>
                    </div>
                  </div>
                )}
                {selected.notWebp && (
                  <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">This browser can’t encode this format and produced {selected.outBlob.type || 'another format'} instead. Try Chrome, Edge or Firefox.</p>
                )}
              </div>
            </section>
          )}

          {items.length > 0 && (
            <section>
              <h2 className="mb-2 text-sm font-semibold">Queue {queueActive && <Loader2 size={13} className="inline animate-spin" />}</h2>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
                {items.map((it) => (
                  <li key={it.id} className={`group relative overflow-hidden rounded-lg border ${selected?.id === it.id ? 'border-accent' : 'border-neutral-200 dark:border-neutral-800'}`}>
                    <button className="block w-full text-left" onClick={() => setSelectedId(it.id)}>
                      <div className="checker aspect-square">
                        <img src={it.outUrl || it.origUrl} alt={it.name} className="h-full w-full object-contain" />
                      </div>
                      <div className="px-2 py-1.5">
                        <p className="truncate text-xs font-medium">{it.name}</p>
                        <p className="truncate text-xs text-neutral-500">
                          {it.status === 'done' && it.outBlob ? kb(it.outBlob.size) : it.status === 'error' ? 'Failed' : `${it.stage} ${it.status === 'processing' ? Math.round(it.progress * 100) + '%' : ''}`}
                        </p>
                      </div>
                      {it.status === 'processing' && (
                        <div className="absolute inset-x-0 bottom-0 h-1 bg-neutral-300/60"><div className="h-full bg-accent transition-all" style={{ width: `${it.progress * 100}%` }} /></div>
                      )}
                    </button>
                    <button onClick={() => removeItem(it.id)} aria-label={`Remove ${it.name}`}
                      className="absolute right-1 top-1 rounded-full bg-black/60 p-1 text-white opacity-0 transition focus:opacity-100 group-hover:opacity-100">
                      <X size={12} />
                    </button>
                    {it.status === 'error' && <p className="px-2 pb-2 text-xs text-red-500">{it.error}</p>}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </main>
      </div>
      {editing && selected?.cutUrl && (
        <Retouch
          origUrl={selected.origUrl}
          baseUrl={selected.editUrl || (recover && selected.fixedUrl) || selected.cutUrl}
          onClose={() => setEditing(false)}
          onSave={(blob) => {
            if (selected.editUrl) URL.revokeObjectURL(selected.editUrl);
            patch(selected.id, { editBlob: blob, editUrl: URL.createObjectURL(blob) });
          }}
          onReset={() => {
            if (selected.editUrl) URL.revokeObjectURL(selected.editUrl);
            patch(selected.id, { editBlob: null, editUrl: null });
          }}
        />
      )}
    </div>
  );
}

function ProgressCard({ item }) {
  if (item.status === 'error') return <p className="max-w-[80%] text-center text-sm text-red-500">{item.error}</p>;
  const pct = Math.round(item.progress * 100);
  return (
    <div className="w-4/5 rounded-lg bg-white/90 p-4 shadow dark:bg-neutral-900/90">
      <p className="mb-2 flex items-center gap-2 text-sm font-medium"><Loader2 size={14} className="animate-spin" /> {item.stage}</p>
      <div className="h-2 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-700">
        <div className="h-full bg-accent transition-all" style={{ width: `${item.status === 'queued' ? 0 : pct}%` }} />
      </div>
      <p className="mt-1 text-right text-xs tabular-nums text-neutral-500">{item.status === 'queued' ? 'Queued' : `${pct}%`}</p>
    </div>
  );
}
