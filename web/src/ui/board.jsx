// Whiteboard / blackboard for classes without slides. One page = one "slide" on the server.
// Strokes are stored in board coordinates (0..1 across, 0..1 down a 16:9 page), so the same
// page looks the same on the teacher's laptop, a phone and the projector.
import { useCallback, useEffect, useRef } from 'react';

export const BOARD_THEMES = {
  white: { bg: '#ffffff', grid: 'rgba(0,0,0,0.05)', pens: ['#16181d', '#1d4ed8', '#c2410c', '#15803d', '#b91c1c'] },
  black: { bg: '#1e2a23', grid: 'rgba(255,255,255,0.04)', pens: ['#f4f1e8', '#fde047', '#7dd3fc', '#fda4af', '#86efac'] }
};
export const PEN_SIZES = [0.0025, 0.005, 0.011];
export const ERASER_SIZE = 0.035;
export const BOARD_RATIO = 9 / 16;

const theme = (color) => BOARD_THEMES[color] || BOARD_THEMES.white;

/** Draws part of a stroke (from point index `from`) onto a 2D context sized w × h. */
function strokePath(ctx, s, w, h, bg, from = 0) {
  const p = s.p;
  if (!p || p.length < 2) return;
  ctx.strokeStyle = s.e ? bg : s.c;
  ctx.lineWidth = Math.max(1, s.w * w);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  const start = Math.max(0, from - 2);
  ctx.moveTo(p[start] * w, p[start + 1] * h);
  if (p.length - start === 2) ctx.lineTo(p[start] * w + 0.01, p[start + 1] * h); // a dot
  for (let i = start + 2; i < p.length; i += 2) ctx.lineTo(p[i] * w, p[i + 1] * h);
  ctx.stroke();
}

/** Paints a whole page: background, faint grid, every stroke. */
export function paintBoard(ctx, w, h, color, strokes) {
  const th = theme(color);
  ctx.fillStyle = th.bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = th.grid;
  ctx.lineWidth = 1;
  const step = w / 32;
  ctx.beginPath();
  for (let x = step; x < w; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
  for (let y = step; y < h; y += step) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
  ctx.stroke();
  for (const s of strokes || []) strokePath(ctx, s, w, h, th.bg);
}

/** A PNG of one page, for Gemini to read. */
export function boardPng(color, strokes, width = 1280) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = Math.round(width * BOARD_RATIO);
  paintBoard(c.getContext('2d'), c.width, c.height, color, strokes);
  return new Promise((resolve) => c.toBlob(resolve, 'image/png'));
}

/** Sizes the canvas to its box (sharp on high-DPI screens); returns CSS width and height. */
function fit(canvas) {
  const box = canvas.parentElement;
  const w = box.clientWidth || 640;
  const h = Math.round(w * BOARD_RATIO);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(w * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

function useRedraw(ref, paint) {
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    let raf = 0;
    const run = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => paint(fit(canvas))); };
    run();
    const ro = new ResizeObserver(run);
    ro.observe(canvas.parentElement);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [ref, paint]);
}

/** Read-only board (students, projector). `version` changes whenever `strokes` changes. */
export function BoardView({ color, strokes, version, label, className = '' }) {
  const ref = useRef(null);
  const paint = useCallback(({ ctx, w, h }) => paintBoard(ctx, w, h, color, strokes),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [color, strokes, version]);
  useRedraw(ref, paint);
  return <canvas ref={ref} role="img" aria-label={label} className={`board-canvas ${className}`} />;
}

let seq = 0;
const newId = () => `${Date.now().toString(36)}${(seq++).toString(36)}`.slice(-24);

/**
 * The teacher's board. Draws locally at once and reports each stroke in small chunks
 * (onChunk(stroke) every ~50 ms) so students see it appear while it is being drawn.
 * tool = { color, size, eraser }. Mouse, touch, pen and drawing tablets all come in as
 * pointer events; once a pen is seen, touches are ignored so a resting palm does not draw.
 */
export function BoardEditor({ color, strokes, version, tool, label, onChunk, onStrokeEnd }) {
  const ref = useRef(null);
  const live = useRef(null); // { stroke, sent, pointerId }
  const penSeen = useRef(false);
  const timer = useRef(0);
  const paint = useCallback(({ ctx, w, h }) => paintBoard(ctx, w, h, color, strokes),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [color, strokes, version]);
  useRedraw(ref, paint);

  const flush = useCallback(() => {
    const l = live.current;
    if (!l || l.sent >= l.stroke.p.length) return;
    onChunk?.({ ...l.stroke, p: l.stroke.p.slice(l.sent) });
    l.sent = l.stroke.p.length;
  }, [onChunk]);

  function point(e) {
    const r = ref.current.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  }

  function onDown(e) {
    if (e.pointerType === 'pen') penSeen.current = true;
    if (e.pointerType === 'touch' && penSeen.current) return;
    if (e.button !== undefined && e.button > 0 && e.pointerType === 'mouse') return;
    if (live.current) return;
    e.preventDefault();
    ref.current.setPointerCapture?.(e.pointerId);
    const eraser = tool.eraser || e.button === 5; // pen's eraser end
    const stroke = { id: newId(), c: tool.color, w: eraser ? ERASER_SIZE : tool.size, e: eraser, p: point(e) };
    strokes.push(stroke);
    live.current = { stroke, sent: 0, pointerId: e.pointerId, drawn: 0 };
    draw();
    timer.current = setInterval(flush, 50);
  }

  function draw() {
    const l = live.current;
    const canvas = ref.current;
    if (!l || !canvas) return;
    const { ctx, w, h } = fit(canvas);
    strokePath(ctx, l.stroke, w, h, theme(color).bg, l.drawn);
    l.drawn = l.stroke.p.length;
  }

  function onMove(e) {
    const l = live.current;
    if (!l || e.pointerId !== l.pointerId) return;
    const events = e.getCoalescedEvents?.() || [e];
    for (const ev of events) l.stroke.p.push(...point(ev));
    draw();
  }

  function onUp(e) {
    const l = live.current;
    if (!l || e.pointerId !== l.pointerId) return;
    clearInterval(timer.current);
    flush();
    live.current = null;
    onStrokeEnd?.();
  }

  useEffect(() => () => clearInterval(timer.current), []);

  return (
    <canvas
      ref={ref} role="img" aria-label={label} className={`board-canvas editing ${tool.eraser ? 'erasing' : ''}`}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onLostPointerCapture={onUp}
      onContextMenu={(e) => e.preventDefault()}
    />
  );
}
