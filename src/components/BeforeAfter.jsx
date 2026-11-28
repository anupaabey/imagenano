import { useState } from 'react';

// Original on the left, cutout on the right, over a checkerboard.
export default function BeforeAfter({ before, after }) {
  const [pos, setPos] = useState(50);
  return (
    <div className="checker relative aspect-square w-full select-none overflow-hidden rounded-xl border border-neutral-200 dark:border-neutral-800">
      <img src={after} alt="Cutout" draggable={false} className="absolute inset-0 h-full w-full object-contain" />
      <img
        src={before}
        alt="Original"
        draggable={false}
        className="absolute inset-0 h-full w-full bg-neutral-200 object-contain dark:bg-neutral-800"
        style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
      />
      <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,.35)]" style={{ left: `${pos}%` }}>
        <div className="absolute left-1/2 top-1/2 h-8 w-8 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow ring-1 ring-black/20" />
      </div>
      <span className="pointer-events-none absolute left-2 top-2 rounded bg-black/60 px-2 py-0.5 text-xs text-white">Original</span>
      <span className="pointer-events-none absolute right-2 top-2 rounded bg-black/60 px-2 py-0.5 text-xs text-white">Cutout</span>
      <input
        type="range" min="0" max="100" value={pos}
        onChange={(e) => setPos(+e.target.value)}
        aria-label="Compare original and cutout"
        className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
      />
    </div>
  );
}
