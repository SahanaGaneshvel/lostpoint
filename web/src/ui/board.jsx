// Whiteboard / blackboard for classes without slides. One page = one "slide" on the server.
// Strokes are stored in board coordinates (0..1 across, 0..1 down a 16:9 page), so the same
// page looks the same on the teacher's laptop, a phone and the projector.
//
// Every tool produces an ordinary stroke, so syncing, undo, the projector and the picture
// Gemini reads all work the same for each tool:
//   pen, eraser          freehand polyline (eraser = background colour)
//   highlighter          wide freehand polyline drawn see-through (a: 0.35)
//   line (ruler), arrow,
//   rectangle, ellipse   polylines computed from the drag
//   text                 { k: 't', tx, fs, p: [x, y] }
import { useCallback, useEffect, useRef, useState } from 'react';

export const BOARD_THEMES = {
  white: { bg: '#ffffff', grid: 'rgba(0,0,0,0.05)', pens: ['#16181d', '#1d4ed8', '#c2410c', '#15803d', '#b91c1c'], hi: '#facc15' },
  black: { bg: '#1e2a23', grid: 'rgba(255,255,255,0.04)', pens: ['#f4f1e8', '#fde047', '#7dd3fc', '#fda4af', '#86efac'], hi: '#fde047' }
};
export const PEN_SIZES = [0.0025, 0.005, 0.011];
export const TEXT_SIZES = [0.022, 0.032, 0.048];
export const ERASER_SIZE = 0.035;
export const HIGHLIGHT = { width: 0.024, alpha: 0.35 };
export const BOARD_RATIO = 9 / 16;
export const TOOLS = ['pen', 'highlighter', 'line', 'arrow', 'rect', 'ellipse', 'text', 'eraser'];
export const TOOL_KEYS = { p: 'pen', h: 'highlighter', l: 'line', a: 'arrow', r: 'rect', o: 'ellipse', t: 'text', e: 'eraser' };
const FONT = "'Inter Variable', Inter, system-ui, 'Noto Sans Tamil', 'Noto Sans Devanagari', sans-serif";

const theme = (color) => BOARD_THEMES[color] || BOARD_THEMES.white;

function drawText(ctx, s, w, h) {
  ctx.fillStyle = s.c;
  ctx.textBaseline = 'top';
  ctx.font = `500 ${Math.max(8, s.fs * w)}px ${FONT}`;
  ctx.fillText(s.tx, s.p[0] * w, s.p[1] * h);
}

/** Draws part of a stroke (from point index `from`) onto a 2D context sized w × h. */
function strokePath(ctx, s, w, h, bg, from = 0) {
  if (s.k === 't') return drawText(ctx, s, w, h);
  const p = s.p;
  if (!p || p.length < 2) return;
  ctx.save();
  if (s.a) ctx.globalAlpha = s.a;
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
  ctx.restore();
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

/** A PNG of one page (for Gemini to read, and for captures). */
export function boardPng(color, strokes, width = 1600) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = Math.round(width * BOARD_RATIO);
  paintBoard(c.getContext('2d'), c.width, c.height, color, strokes);
  return new Promise((resolve) => c.toBlob(resolve, 'image/png'));
}

/* ------------------------------------------------------------ shape maths */

const SNAP = Math.PI / 12; // 15°

/** Ruler: straight line; snaps to 15° steps when Shift is held, and to flat/upright/45° when close. */
export function rulerEnd([x0, y0], [x1, y1], shift) {
  const dx = x1 - x0;
  const dy = (y1 - y0) * BOARD_RATIO; // work in true proportions
  const len = Math.hypot(dx, dy);
  const ang = Math.atan2(dy, dx);
  const near = Math.round(ang / (Math.PI / 4)) * (Math.PI / 4);
  let a = ang;
  if (shift) a = Math.round(ang / SNAP) * SNAP;
  else if (Math.abs(ang - near) < (4 * Math.PI) / 180) a = near;
  return [x0 + Math.cos(a) * len, y0 + (Math.sin(a) * len) / BOARD_RATIO];
}

/** Polyline points for a shape tool dragged from a to b. */
export function shapePoints(kind, a, b, shift) {
  const [x0, y0] = a;
  let [x1, y1] = b;
  if (kind === 'line' || kind === 'arrow') {
    [x1, y1] = rulerEnd(a, b, shift);
    if (kind === 'line') return [x0, y0, x1, y1];
    const dx = x1 - x0;
    const dy = (y1 - y0) * BOARD_RATIO;
    const len = Math.hypot(dx, dy) || 1e-6;
    const head = Math.min(0.03, len * 0.35);
    const ang = Math.atan2(dy, dx);
    const wing = (t) => [x1 - Math.cos(ang + t) * head, y1 - (Math.sin(ang + t) * head) / BOARD_RATIO];
    const [lx, ly] = wing(0.45);
    const [rx, ry] = wing(-0.45);
    return [x0, y0, x1, y1, lx, ly, x1, y1, rx, ry];
  }
  if (shift) { // square / circle
    const side = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0) * BOARD_RATIO);
    x1 = x0 + Math.sign(x1 - x0 || 1) * side;
    y1 = y0 + (Math.sign(y1 - y0 || 1) * side) / BOARD_RATIO;
  }
  if (kind === 'rect') return [x0, y0, x1, y0, x1, y1, x0, y1, x0, y0];
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const rx = Math.abs(x1 - x0) / 2;
  const ry = Math.abs(y1 - y0) / 2;
  const out = [];
  for (let i = 0; i <= 48; i++) {
    const t = (i / 48) * Math.PI * 2;
    out.push(cx + Math.cos(t) * rx, cy + Math.sin(t) * ry);
  }
  return out;
}

const round = (v) => Math.round(v * 10000) / 10000;

/* --------------------------------------------------------------- canvases */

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
 * The teacher's board. Draws locally at once and reports strokes in small chunks
 * (onChunk(stroke) every ~50 ms) so students see freehand writing appear while it is drawn;
 * shapes and text are sent once, when finished.
 * tool = { kind, color, size }. Mouse, touch, pen and drawing tablets all come in as pointer
 * events; once a pen is seen, touches are ignored so a resting palm does not draw.
 */
export function BoardEditor({ color, strokes, version, tool, label, textLabel, onChunk, onStrokeEnd }) {
  const ref = useRef(null);
  const live = useRef(null); // freehand: { stroke, sent, pointerId, drawn }; shape: { shape, from, pointerId }
  const penSeen = useRef(false);
  const timer = useRef(0);
  const [draft, setDraft] = useState(null); // text being typed: { x, y, value }
  const paint = useCallback(({ ctx, w, h }) => paintBoard(ctx, w, h, color, strokes),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [color, strokes, version]);
  useRedraw(ref, paint);

  const flush = useCallback(() => {
    const l = live.current;
    if (!l?.stroke || l.sent >= l.stroke.p.length) return;
    onChunk?.({ ...l.stroke, p: l.stroke.p.slice(l.sent) });
    l.sent = l.stroke.p.length;
  }, [onChunk]);

  function point(e) {
    const r = ref.current.getBoundingClientRect();
    return [round((e.clientX - r.left) / r.width), round((e.clientY - r.top) / r.height)];
  }

  function repaintWith(extra) {
    const { ctx, w, h } = fit(ref.current);
    paintBoard(ctx, w, h, color, strokes);
    if (extra) strokePath(ctx, extra, w, h, theme(color).bg);
  }

  function commit(stroke) {
    strokes.push(stroke);
    onChunk?.(stroke);
    onStrokeEnd?.();
  }

  function commitText() {
    const d = draft;
    setDraft(null);
    const tx = d?.value.replace(/\s+/g, ' ').trim();
    if (!tx) return;
    const s = { id: newId(), k: 't', c: tool.color, tx: tx.slice(0, 200), fs: tool.textSize, p: [d.x, d.y] };
    commit(s);
    repaintWith();
  }

  function onDown(e) {
    if (e.pointerType === 'pen') penSeen.current = true;
    if (e.pointerType === 'touch' && penSeen.current) return;
    if (e.button !== undefined && e.button > 0 && e.pointerType === 'mouse') return;
    if (live.current) return;
    const at = point(e);
    if (tool.kind === 'text') {
      e.preventDefault();
      if (draft) commitText();
      setDraft({ x: at[0], y: at[1], value: '' });
      return;
    }
    e.preventDefault();
    ref.current.setPointerCapture?.(e.pointerId);
    const kind = e.button === 5 ? 'eraser' : tool.kind; // pen's eraser end
    if (['line', 'arrow', 'rect', 'ellipse'].includes(kind)) {
      live.current = { shape: kind, from: at, pointerId: e.pointerId, last: at };
      return;
    }
    const stroke = kind === 'highlighter'
      ? { id: newId(), c: theme(color).hi, w: HIGHLIGHT.width, a: HIGHLIGHT.alpha, p: at }
      : { id: newId(), c: tool.color, w: kind === 'eraser' ? ERASER_SIZE : tool.size, e: kind === 'eraser', p: at };
    strokes.push(stroke);
    live.current = { stroke, sent: 0, pointerId: e.pointerId, drawn: 0 };
    draw();
    timer.current = setInterval(flush, 50);
  }

  function draw() {
    const l = live.current;
    if (!l?.stroke || !ref.current) return;
    if (l.stroke.a) { // see-through ink must be drawn in one pass, or overlaps darken
      const { ctx, w, h } = fit(ref.current);
      paintBoard(ctx, w, h, color, strokes);
      return;
    }
    const { ctx, w, h } = fit(ref.current);
    strokePath(ctx, l.stroke, w, h, theme(color).bg, l.drawn);
    l.drawn = l.stroke.p.length;
  }

  function onMove(e) {
    const l = live.current;
    if (!l || e.pointerId !== l.pointerId) return;
    if (l.shape) {
      l.last = point(e);
      l.shift = e.shiftKey;
      repaintWith({ c: tool.color, w: tool.size, p: shapePoints(l.shape, l.from, l.last, e.shiftKey) });
      return;
    }
    const events = e.getCoalescedEvents?.() || [e];
    for (const ev of events) l.stroke.p.push(...point(ev));
    draw();
  }

  function onUp(e) {
    const l = live.current;
    if (!l || e.pointerId !== l.pointerId) return;
    live.current = null;
    if (l.shape) {
      const end = e.type === 'pointerup' ? point(e) : l.last;
      const far = Math.hypot(end[0] - l.from[0], (end[1] - l.from[1]) * BOARD_RATIO) > 0.006;
      if (far) commit({ id: newId(), c: tool.color, w: tool.size, p: shapePoints(l.shape, l.from, end, e.shiftKey || l.shift).map(round) });
      repaintWith();
      return;
    }
    clearInterval(timer.current);
    live.current = l;
    flush();
    live.current = null;
    onStrokeEnd?.();
  }

  useEffect(() => () => clearInterval(timer.current), []);

  const cursor = { eraser: 'erasing', text: 'texting' }[tool.kind] || '';
  return (
    <>
      <canvas
        ref={ref} role="img" aria-label={label} className={`board-canvas editing ${cursor}`}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onLostPointerCapture={onUp}
        onContextMenu={(e) => e.preventDefault()}
      />
      {draft && (
        <input
          className="board-text-input" autoFocus aria-label={textLabel} value={draft.value} maxLength={200}
          style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%`, color: tool.color, '--fs': tool.textSize }}
          onChange={(e) => setDraft({ ...draft, value: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); commitText(); }
            if (e.key === 'Escape') { e.preventDefault(); setDraft(null); }
            e.stopPropagation();
          }}
          onBlur={commitText}
        />
      )}
    </>
  );
}
