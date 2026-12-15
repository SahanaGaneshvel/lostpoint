// In-memory state of live sessions. The source of truth during a lecture; flushed to the
// store every FLUSH_INTERVAL_MS. Rebuilt from the store if the server restarts mid-lecture.
import { config } from './config.js';
import { getStore } from './store.js';

const EMPTY_SLIDE = Object.freeze({ title: '', summary: '', keyTerms: [], diagramDescription: null });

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
  }

  slideData(n = this.slide) {
    const s = this.slides.find((x) => x.slide === n);
    if (!s) return { ...EMPTY_SLIDE };
    return {
      title: s.title || '',
      summary: s.summary || '',
      keyTerms: s.keyTerms || [],
      diagramDescription: s.diagramDescription ?? null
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
      slideTitles: (this.slides || []).map((s) => ({ slide: s.slide, title: s.title || '' }))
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
    this.dirtyTaps.clear();
    this.dirtyStudents.clear();
    await Promise.all([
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
  if (byId.has(live.id)) return byId.get(live.id); // another join hydrated it meanwhile
  byId.set(live.id, live);
  return live;
}

export function registerLive(live) {
  byId.set(live.id, live);
  return live;
}
