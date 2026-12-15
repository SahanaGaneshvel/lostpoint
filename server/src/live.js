// In-memory state of live sessions. The source of truth during a lecture; flushed to the
// store every FLUSH_INTERVAL_MS. Rebuilt from the store if the server restarts mid-lecture.
import { config } from './config.js';
import { getStore } from './store.js';

const EMPTY_SLIDE = Object.freeze({ title: '', summary: '', keyTerms: [], diagramDescription: null });

// Board classes (no slides): each board page is a "slide", so taps, alerts, captions, recaps
// and notes work unchanged. A stroke is { id, c: '#rrggbb', w: width as a fraction of the
// board width, e: eraser?, p: [x0, y0, x1, y1, ...] as fractions of the board (0..1) }.
export const BOARD_COLORS = ['white', 'black'];
export const BOARD_LIMITS = Object.freeze({ pages: 60, strokesPerPage: 4000, pointsPerStroke: 6000 });
const HEX = /^#[0-9a-fA-F]{6}$/;
const STROKE_ID = /^[A-Za-z0-9_-]{1,24}$/;

/** Cleans one incoming stroke (or a continuation chunk of one). Returns null if unusable. */
export function cleanStroke(raw) {
  if (!raw || typeof raw !== 'object' || !STROKE_ID.test(String(raw.id || ''))) return null;
  if (raw.k === 't') {
    // Text typed on the board: one anchor point (top-left), font size as a fraction of the width.
    const tx = String(raw.tx || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    const x = Number(raw.p?.[0]);
    const y = Number(raw.p?.[1]);
    const fs = Number(raw.fs);
    if (!tx || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    return {
      id: String(raw.id), k: 't', c: HEX.test(raw.c) ? raw.c : '#111111', tx,
      fs: Number.isFinite(fs) ? Math.min(0.12, Math.max(0.012, fs)) : 0.03,
      p: [Math.round(Math.min(1, Math.max(0, x)) * 10000) / 10000, Math.round(Math.min(1, Math.max(0, y)) * 10000) / 10000]
    };
  }
  if (!Array.isArray(raw.p) || raw.p.length < 2 || raw.p.length % 2 !== 0 || raw.p.length > 2000) return null;
  const p = [];
  for (const v of raw.p) {
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    p.push(Math.round(Math.min(1.05, Math.max(-0.05, n)) * 10000) / 10000);
  }
  const w = Number(raw.w);
  const a = Number(raw.a);
  const out = {
    id: String(raw.id),
    c: HEX.test(raw.c) ? raw.c : '#111111',
    w: Number.isFinite(w) ? Math.min(0.08, Math.max(0.0008, w)) : 0.004,
    e: Boolean(raw.e),
    p
  };
  if (Number.isFinite(a) && a < 1) out.a = Math.max(0.1, Math.round(a * 100) / 100); // highlighter
  return out;
}

export class LiveSession {
  constructor(doc, slides = []) {
    this.id = doc.sessionId;
    this.code = doc.code;
    this.title = doc.title;
    this.teacherUid = doc.teacherUid;
    this.status = doc.status;
    this.totalSlides = doc.totalSlides || 0;
    this.pdfPath = doc.pdfPath || null;
    this.slide = doc.currentSlide || 1;
    this.slides = slides; // [{slide,title,summary,keyTerms,diagramDescription}]
    this.taps = new Map(); // slideNo -> Map(uid -> 'lost'|'gotIt')
    this.lastTap = new Map(); // `${uid}:${slide}:${kind}` -> ms
    this.students = new Map(); // uid -> {lang,mode,captions,audio,flaggedSlides:Set}
    this.sockets = new Map(); // uid -> count of connected student sockets
    this.alerted = new Set(); // slides currently in alert state
    this.captions = []; // final lines {slide,text,ts}
    this.lastQuestion = new Map(); // uid -> ms
    this.dirtyTaps = new Set();
    this.dirtyStudents = new Set();
    this.stt = null;
    this.catchUpCache = null; // {at, summary}
    this.board = BOARD_COLORS.includes(doc.board) ? doc.board : null; // 'white' | 'black' | null
    this.pages = this.board ? [[]] : []; // pages[n - 1] = strokes on board page n
    this.boardDirty = false;
    this.captures = Array.isArray(doc.captures) ? doc.captures : []; // [{ n, page, title, at }]
  }

  /** Turns this class into a board class with one empty page. */
  startBoard(color) {
    this.board = BOARD_COLORS.includes(color) ? color : 'white';
    this.pages = [[]];
    this.totalSlides = 1;
    this.slides = [];
    this.pdfPath = null;
    this.slide = 1;
    this.boardDirty = true;
  }

  /** Adds an empty page at the end; returns its number, or null at the limit. */
  addPage() {
    if (!this.board || this.pages.length >= BOARD_LIMITS.pages) return null;
    this.pages.push([]);
    this.totalSlides = this.pages.length;
    this.boardDirty = true;
    return this.totalSlides;
  }

  boardPage(n = this.slide) {
    return this.board ? (this.pages[n - 1] || []) : null;
  }

  /** Adds a stroke, or more points to a stroke already started. Returns the cleaned chunk or null. */
  drawStroke(page, raw) {
    const strokes = this.board && Number.isInteger(page) ? this.pages[page - 1] : null;
    const chunk = strokes && cleanStroke(raw);
    if (!chunk) return null;
    const existing = strokes.findLast((x) => x.id === chunk.id);
    if (existing) {
      if (existing.k === 't' || chunk.k === 't') return null;
      if (existing.p.length + chunk.p.length > BOARD_LIMITS.pointsPerStroke * 2) return null;
      existing.p.push(...chunk.p);
    } else {
      if (strokes.length >= BOARD_LIMITS.strokesPerPage) return null;
      strokes.push(chunk);
    }
    this.boardDirty = true;
    return chunk;
  }

  undoStroke(page) {
    const strokes = this.board && this.pages[page - 1];
    if (!strokes?.length) return false;
    strokes.pop();
    this.boardDirty = true;
    return true;
  }

  clearPage(page) {
    if (!this.board || !this.pages[page - 1]) return false;
    this.pages[page - 1] = [];
    this.boardDirty = true;
    return true;
  }

  /** Saves Gemini's description of one board page (same shape as a slide record). */
  setSlideRecord(rec) {
    this.slides = [...this.slides.filter((x) => x.slide !== rec.slide), rec].sort((a, b) => a.slide - b.slide);
  }

  slideTitles() {
    return (this.slides || []).map((s) => ({ slide: s.slide, title: s.title || '' }));
  }

  slideData(n = this.slide) {
    const s = this.slides.find((x) => x.slide === n);
    if (!s) return { ...EMPTY_SLIDE };
    return {
      title: s.title || '',
      summary: s.summary || '',
      keyTerms: s.keyTerms || [],
      diagramDescription: s.diagramDescription ?? null,
      ...(s.writing?.length ? { writing: s.writing } : {})
    };
  }

  state() {
    return {
      sessionId: this.id,
      title: this.title,
      slide: this.slide,
      totalSlides: this.totalSlides,
      slideData: this.slideData(),
      pdfUrl: this.pdfPath ? `/api/sessions/${this.id}/pdf` : null,
      slideTitles: this.slideTitles(),
      board: this.board,
      captures: this.captures.length,
      boardPage: this.board ? { page: this.slide, strokes: this.boardPage() } : null
    };
  }

  setSlide(n) {
    const max = Math.max(1, this.totalSlides || 1);
    this.slide = Math.min(max, Math.max(1, Math.trunc(n)));
    return this.slide;
  }

  addStudent(uid, prefs) {
    const prev = this.students.get(uid);
    const p = normalisePrefs(prefs);
    this.students.set(uid, { ...p, flaggedSlides: prev?.flaggedSlides || new Set() });
    this.sockets.set(uid, (this.sockets.get(uid) || 0) + 1);
    this.dirtyStudents.add(uid);
  }

  removeStudentSocket(uid) {
    const n = (this.sockets.get(uid) || 1) - 1;
    if (n <= 0) this.sockets.delete(uid);
    else this.sockets.set(uid, n);
  }

  get present() {
    return this.sockets.size;
  }

  /**
   * Records a tap. Returns true if counted, false if ignored by the rate limit.
   * Rule: one tap of each kind per student per slide per TAP_WINDOW_MS (default 60 s).
   * The student's latest tap on a slide wins, so "Lost" then "Got it" moves them across.
   */
  tap(uid, slide, kind, now = Date.now()) {
    if (kind !== 'lost' && kind !== 'gotIt') return false;
    if (!Number.isInteger(slide) || slide < 1 || slide > Math.max(1, this.totalSlides)) return false;
    const key = `${uid}:${slide}:${kind}`;
    const last = this.lastTap.get(key);
    if (last !== undefined && now - last < config.tapWindowMs) return false;
    this.lastTap.set(key, now);
    if (!this.taps.has(slide)) this.taps.set(slide, new Map());
    this.taps.get(slide).set(uid, kind);
    this.dirtyTaps.add(slide);
    if (kind === 'lost') {
      const st = this.students.get(uid);
      if (st && !st.flaggedSlides.has(slide)) {
        st.flaggedSlides.add(slide);
        this.dirtyStudents.add(uid);
      }
    }
    return true;
  }

  counts(slide = this.slide) {
    let lost = 0;
    let gotIt = 0;
    for (const kind of (this.taps.get(slide) || new Map()).values()) {
      if (kind === 'lost') lost += 1;
      else gotIt += 1;
    }
    return { slide, lost, gotIt, present: this.present };
  }

  /** Returns an alert payload when the slide crosses the threshold, else null. */
  checkAlert(slide = this.slide) {
    const c = this.counts(slide);
    const pct = c.present > 0 ? c.lost / c.present : 0;
    if (c.lost > 0 && pct >= config.alertThreshold) {
      if (this.alerted.has(slide)) return null;
      this.alerted.add(slide);
      return { slide, lostPct: Math.round(pct * 100) / 100, title: this.slideData(slide).title };
    }
    this.alerted.delete(slide);
    return null;
  }

  canAsk(uid, now = Date.now()) {
    const last = this.lastQuestion.get(uid);
    if (last !== undefined && now - last < 20000) return false;
    this.lastQuestion.set(uid, now);
    return true;
  }

  recentTranscript(ms = 5 * 60 * 1000, now = Date.now()) {
    return this.captions.filter((c) => now - c.ts <= ms).map((c) => c.text).join(' ');
  }

  allCounts() {
    const out = [];
    for (let s = 1; s <= this.totalSlides; s++) {
      const c = this.counts(s);
      out.push({ slide: s, lost: c.lost, gotIt: c.gotIt });
    }
    return out;
  }

  /** Writes changed taps and students to the store. */
  async flush() {
    const store = await getStore();
    const taps = [...this.dirtyTaps];
    const students = [...this.dirtyStudents];
    const board = this.boardDirty ? JSON.stringify({ color: this.board, pages: this.pages }) : null;
    this.dirtyTaps.clear();
    this.dirtyStudents.clear();
    this.boardDirty = false;
    await Promise.all([
      ...(board ? [store.saveBoard(this.id, board)] : []),
      ...taps.map((s) => {
        const { lost, gotIt } = this.counts(s);
        return store.saveTaps(this.id, s, { lost, gotIt });
      }),
      ...students.map((uid) => {
        const st = this.students.get(uid);
        return store.saveStudent(this.id, uid, {
          lang: st.lang, mode: st.mode, audio: st.audio, flaggedSlides: [...st.flaggedSlides].sort((a, b) => a - b)
        });
      })
    ]);
  }
}

export function normalisePrefs(p = {}) {
  return {
    lang: ['en', 'ta', 'hi'].includes(p?.lang) ? p.lang : 'en',
    mode: p?.mode === 'simple' ? 'simple' : 'normal',
    captions: p?.captions !== false,
    audio: Boolean(p?.audio)
  };
}

/* ---------------------------------------------------------------- registry */

const byId = new Map();

export function getLive(id) {
  return byId.get(id) || null;
}

export function allLive() {
  return [...byId.values()];
}

export function removeLive(id) {
  byId.delete(id);
}

/** Finds a live session by class code, loading it from the store if needed. */
export async function loadLiveByCode(code) {
  const clean = String(code || '').trim().toUpperCase();
  for (const s of byId.values()) if (s.code === clean && s.status === 'live') return s;
  const store = await getStore();
  const doc = await store.findLiveSessionByCode(clean);
  if (!doc) return null;
  return hydrate(doc);
}

export async function loadLiveById(id) {
  if (byId.has(id)) return byId.get(id);
  const store = await getStore();
  const doc = await store.getSession(id);
  if (!doc || doc.status !== 'live') return null;
  return hydrate(doc);
}

async function hydrate(doc) {
  if (byId.has(doc.sessionId)) return byId.get(doc.sessionId);
  const store = await getStore();
  const live = new LiveSession(doc, await store.getSlides(doc.sessionId));
  // Restore flagged slides so recaps survive a restart (tap counts restart from zero).
  for (const [uid, st] of await store.getStudents(doc.sessionId)) {
    live.students.set(uid, { ...normalisePrefs(st), flaggedSlides: new Set(st.flaggedSlides || []) });
  }
  live.captions = (await store.getCaptions(doc.sessionId)).map((c) => ({ ...c, ts: Number(c.ts) }));
  if (live.board) {
    // The board is saved with each flush; after a restart the teacher keeps drawing where they left off.
    try {
      const saved = JSON.parse((await store.readBoard(doc.sessionId)) || 'null');
      if (Array.isArray(saved?.pages) && saved.pages.length) live.pages = saved.pages;
    } catch { /* start from an empty page */ }
    live.totalSlides = Math.max(1, live.pages.length);
  }
  if (byId.has(live.id)) return byId.get(live.id); // another join hydrated it meanwhile
  byId.set(live.id, live);
  return live;
}

export function registerLive(live) {
  byId.set(live.id, live);
  return live;
}
