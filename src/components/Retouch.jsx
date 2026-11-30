import { useEffect, useRef, useState } from 'react';
import { Eraser, Brush, Undo2, Check, X, RotateCcw } from 'lucide-react';

const load = (u) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = u; });

// Erase = remove parts of the cutout. Restore = paint original pixels back.
export default function Retouch({ origUrl, baseUrl, onSave, onReset, onClose }) {
  const cv = useRef(null), origCv = useRef(null), hist = useRef([]), last = useRef(null);
  const [tool, setTool] = useState('erase');
  const [size, setSize] = useState(24);
  const [guide, setGuide] = useState(true);
  const [dim, setDim] = useState(null);
  const [ring, setRing] = useState(null);

  useEffect(() => {
    let dead = false;
    Promise.all([load(origUrl), load(baseUrl)]).then(([o, b]) => {
      if (dead) return;
      const w = b.naturalWidth, h = b.naturalHeight;
      const oc = document.createElement('canvas'); oc.width = w; oc.height = h;
      oc.getContext('2d').drawImage(o, 0, 0, w, h);
      origCv.current = oc;
      cv.current.width = w; cv.current.height = h;
      cv.current.getContext('2d').drawImage(b, 0, 0);
      hist.current = [];
      setDim({ w, h });
    });
    return () => { dead = true; };
  }, [origUrl, baseUrl]);

  const pos = (e) => {
    const r = cv.current.getBoundingClientRect(), s = cv.current.width / r.width;
    return { x: (e.clientX - r.left) * s, y: (e.clientY - r.top) * s, s };
  };
  const stroke = (a, b) => {
    const ctx = cv.current.getContext('2d');
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.lineWidth = size * b.s;
    ctx.globalCompositeOperation = tool === 'erase' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = tool === 'erase' ? '#000' : ctx.createPattern(origCv.current, 'no-repeat');
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
  };
  const down = (e) => {
    if (!dim) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    hist.current.push(cv.current.getContext('2d').getImageData(0, 0, dim.w, dim.h));
    if (hist.current.length > 20) hist.current.shift();
    last.current = pos(e);
    stroke(last.current, last.current);
  };
  const move = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    setRing({ x: e.clientX - r.left, y: e.clientY - r.top });
    if (last.current) { const p = pos(e); stroke(last.current, p); last.current = p; }
  };
  const undo = () => { const s = hist.current.pop(); if (s) cv.current.getContext('2d').putImageData(s, 0, 0); };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-label="Retouch cutout">
      <div className="flex max-h-full w-full max-w-4xl flex-col gap-3 overflow-auto rounded-2xl bg-white p-4 text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100">
        <div className="flex flex-wrap items-center gap-2">
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-neutral-200 p-1 dark:bg-neutral-800">
            {[['erase', Eraser, 'Erase'], ['restore', Brush, 'Restore']].map(([v, Icon, l]) => (
              <button key={v} onClick={() => setTool(v)}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ${tool === v ? 'bg-white shadow dark:bg-neutral-950' : 'text-neutral-500'}`}>
                <Icon size={15} /> {l}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm">Brush
            <input type="range" min="4" max="120" value={size} onChange={(e) => setSize(+e.target.value)} className="accent-accent" />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={guide} onChange={(e) => setGuide(e.target.checked)} className="accent-accent" /> Show original faintly
          </label>
          <div className="ml-auto flex gap-2">
            <button className="btn btn-ghost" onClick={undo}><Undo2 size={16} /> Undo</button>
            <button className="btn btn-ghost" onClick={() => { onReset(); onClose(); }}><RotateCcw size={16} /> Reset edits</button>
            <button className="btn btn-ghost" onClick={onClose}><X size={16} /> Cancel</button>
            <button className="btn btn-primary" disabled={!dim} onClick={() => cv.current.toBlob((b) => { onSave(b); onClose(); }, 'image/png')}><Check size={16} /> Apply</button>
          </div>
        </div>
        <p className="text-xs text-neutral-500">Erase removes leftover background. Restore paints the original pixels back where the AI cut too much.</p>
        <div className="checker relative mx-auto overflow-hidden rounded-lg border border-neutral-300 dark:border-neutral-700"
          style={{ aspectRatio: dim ? `${dim.w}/${dim.h}` : '1', width: dim ? `min(100%, calc(65vh * ${dim.w / dim.h}))` : '100%' }}>
          {guide && <img src={origUrl} alt="" className="pointer-events-none absolute inset-0 h-full w-full opacity-30" />}
          <canvas ref={cv} className="absolute inset-0 h-full w-full cursor-none touch-none"
            onPointerDown={down} onPointerMove={move} onPointerUp={() => { last.current = null; }}
            onPointerLeave={() => setRing(null)} />
          {ring && <div className="pointer-events-none absolute rounded-full border border-white shadow-[0_0_0_1px_rgba(0,0,0,.6)]"
            style={{ width: size, height: size, left: ring.x - size / 2, top: ring.y - size / 2 }} />}
        </div>
      </div>
    </div>
  );
}
