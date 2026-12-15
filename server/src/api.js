// REST API (docs/CONTRACTS.md section 2).
import express from 'express';
import multer from 'multer';
import { requireAuth, requireTeacher } from './auth.js';
import { getStore, recapKey } from './store.js';
import { BOARD_COLORS, LiveSession, getLive, loadLiveById, registerLive } from './live.js';
import { analyseBoardPage, analyseSlides, PromptError } from './gemini.js';
import { endSession } from './sockets.js';
import { budgetReport, BudgetError } from './budget.js';
import { ConvertError, detectSlidesType, officeToPdf } from './convert.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 1 }
});

/** Counts pages in an uncompressed page tree; 0 when the PDF hides them in object streams. */
export function countPdfPages(buf) {
  const m = buf.toString('latin1').match(/\/Type\s*\/Page(?![a-zA-Z])/g);
  return m ? m.length : 0;
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function createApi(io) {
  const api = express.Router();
  api.use(express.json({ limit: '32kb' }));

  api.get('/health', (_req, res) => res.json({ ok: true }));

  // Used by the load test to watch memory; no personal data.
  api.get('/stats', (_req, res) => {
    const mem = process.memoryUsage();
    res.json({
      rssMB: Math.round(mem.rss / 1048576),
      heapMB: Math.round(mem.heapUsed / 1048576),
      sockets: io.engine.clientsCount,
      uptimeS: Math.round(process.uptime()),
      budget: budgetReport()
    });
  });

  api.post('/sessions', requireTeacher, wrap(async (req, res) => {
    const title = String(req.body?.title || '').trim().slice(0, 120);
    if (!title) return res.status(400).json({ code: 'bad_request', message: 'A class title is required.' });
    const store = await getStore();
    const doc = await store.createSession({ title, teacherUid: req.user.uid });
    registerLive(new LiveSession(doc));
    res.status(201).json({ sessionId: doc.sessionId, sessionCode: doc.code });
  }));

  async function ownedLive(req, res) {
    const live = await loadLiveById(req.params.id);
    if (!live) {
      res.status(404).json({ code: 'not_found', message: 'No live class with that id.' });
      return null;
    }
    if (live.teacherUid !== req.user.uid) {
      res.status(403).json({ code: 'forbidden', message: 'Only the teacher who created this class can do that.' });
      return null;
    }
    return live;
  }

  api.post('/sessions/:id/slides', requireTeacher, upload.single('pdf'), wrap(async (req, res) => {
    const live = await ownedLive(req, res);
    if (!live) return;
    if (live.board) return res.status(409).json({ code: 'has_board', message: 'This class is using a board.' });
    let buf = req.file?.buffer;
    const kind = detectSlidesType(buf, req.file?.originalname);
    if (!kind) return res.status(400).json({ code: 'bad_pdf', message: 'Please upload a PDF or PowerPoint file.' });
    if (kind === 'office') {
      try {
        buf = await officeToPdf(buf, req.file.originalname);
      } catch (e) {
        console.error('[slides] convert', e.message);
        return res.status(422).json({ code: e instanceof ConvertError ? e.code : 'convert_failed', message: 'Could not convert this PowerPoint file.' });
      }
    }
    const store = await getStore();
    const pdfPath = await store.savePdf(live.id, buf);
    const hint = Number(req.body?.pages);
    const pages = countPdfPages(buf) || (kind === 'pdf' && Number.isInteger(hint) && hint > 0 && hint <= 500 ? hint : 0);
    let slides;
    try {
      const uri = store.pdfUri(live.id);
      slides = await analyseSlides({ uri, bytes: buf }, pages);
    } catch (e) {
      const code = e instanceof PromptError || e instanceof BudgetError ? e.code : 'gemini_failed';
      console.error('[slides]', code, e.message);
      const status = { prompt_missing: 503, budget_exceeded: 429 }[code] || 502;
      return res.status(status).json({ code, message: e.message });
    }
    const totalSlides = Math.max(pages, ...slides.map((s) => s.slide));
    slides = slides.filter((s) => s.slide <= totalSlides);
    await store.saveSlides(live.id, slides);
    await store.updateSession(live.id, { totalSlides, pdfPath });
    live.slides = slides;
    live.totalSlides = totalSlides;
    live.pdfPath = pdfPath;
    live.setSlide(1);
    // Everyone already in the room gets the slides without rejoining.
    io.to(live.id).emit('session_state', live.state());
    res.json({ totalSlides });
  }));

  // No slides: teach on a whiteboard or blackboard instead. Board pages act as slides.
  api.post('/sessions/:id/board', requireTeacher, wrap(async (req, res) => {
    const live = await ownedLive(req, res);
    if (!live) return;
    const color = BOARD_COLORS.includes(req.body?.color) ? req.body.color : 'white';
    if (live.totalSlides > 0 && !live.board) {
      return res.status(409).json({ code: 'has_slides', message: 'This class already has slides.' });
    }
    if (!live.board) live.startBoard(color);
    else live.board = color;
    const store = await getStore();
    await store.updateSession(live.id, { board: live.board, totalSlides: live.totalSlides, pdfPath: null });
    await live.flush();
    io.to(live.id).emit('session_state', live.state());
    res.json({ totalSlides: live.totalSlides, board: live.board });
  }));

  // The teacher's page sends a PNG of a board page when the teacher moves on; Gemini describes
  // it so students get "About this slide", and recaps and notes have something to work from.
  api.post('/sessions/:id/board/:page/describe', requireTeacher, upload.single('image'), wrap(async (req, res) => {
    const live = await ownedLive(req, res);
    if (!live) return;
    const page = Number(req.params.page);
    const png = req.file?.buffer;
    if (!live.board || !Number.isInteger(page) || page < 1 || page > live.totalSlides) {
      return res.status(400).json({ code: 'bad_request', message: 'No such board page.' });
    }
    if (!png || png.length < 8 || png.readUInt32BE(0) !== 0x89504e47) {
      return res.status(400).json({ code: 'bad_image', message: 'Send the page as a PNG image.' });
    }
    const transcript = live.captions.filter((c) => c.slide === page).map((c) => c.text).join(' ');
    let rec;
    try {
      rec = await analyseBoardPage({ png, page, transcript });
    } catch (e) {
      const code = e instanceof PromptError || e instanceof BudgetError ? e.code : 'gemini_failed';
      console.error('[board]', code, e.message);
      return res.status(code === 'budget_exceeded' ? 429 : 502).json({ code, message: e.message });
    }
    const store = await getStore();
    await store.saveSlides(live.id, [rec]);
    live.setSlideRecord(rec);
    io.to(live.id).emit('slide_info', { slide: page, slideData: live.slideData(page), slideTitles: live.slideTitles() });
    res.json({ slide: page, title: rec.title });
  }));

  // Capture: the teacher saves a picture of a board page for students. It is announced in class
  // and listed in every student's recap, where it can be viewed and downloaded.
  const MAX_CAPTURES = 40;
  api.post('/sessions/:id/board/:page/capture', requireTeacher, upload.single('image'), wrap(async (req, res) => {
    const live = await ownedLive(req, res);
    if (!live) return;
    const page = Number(req.params.page);
    const png = req.file?.buffer;
    if (!live.board || !Number.isInteger(page) || page < 1 || page > live.totalSlides) {
      return res.status(400).json({ code: 'bad_request', message: 'No such board page.' });
    }
    if (!png || png.length < 8 || png.readUInt32BE(0) !== 0x89504e47 || png.length > 8 * 1024 * 1024) {
      return res.status(400).json({ code: 'bad_image', message: 'Send the page as a PNG image.' });
    }
    if (live.captures.length >= MAX_CAPTURES) {
      return res.status(429).json({ code: 'too_many', message: `At most ${MAX_CAPTURES} captures per class.` });
    }
    const n = live.captures.length + 1;
    const store = await getStore();
    await store.saveCapture(live.id, n, png);
    const capture = { n, page, title: live.slideData(page).title || '', at: new Date().toISOString() };
    live.captures.push(capture);
    await store.updateSession(live.id, { captures: live.captures });
    io.to(live.id).emit('capture_added', capture);
    res.status(201).json(capture);
  }));

  api.get('/sessions/:id/captures/:n.png', requireAuth, wrap(async (req, res) => {
    const n = Number(req.params.n);
    if (!Number.isInteger(n) || n < 1 || n > MAX_CAPTURES) return res.status(400).end();
    const store = await getStore();
    const session = getLive(req.params.id) || (await store.getSession(req.params.id));
    if (!session || !(session.captures || []).some((c) => c.n === n)) return res.status(404).end();
    try {
      const buf = await store.readCapture(req.params.id, n);
      res.set('Cache-Control', 'private, max-age=86400').type('image/png').send(buf);
    } catch {
      res.status(404).end();
    }
  }));

  api.get('/sessions/:id/pdf', requireAuth, wrap(async (req, res) => {
    const store = await getStore();
    const doc = getLive(req.params.id) || (await store.getSession(req.params.id));
    if (!doc || !doc.pdfPath) return res.status(404).json({ code: 'not_found', message: 'No slides yet.' });
    const buf = await store.readPdf(req.params.id);
    res.set('Cache-Control', 'private, max-age=3600').type('application/pdf').send(buf);
  }));

  api.post('/sessions/:id/end', requireTeacher, wrap(async (req, res) => {
    const live = await ownedLive(req, res);
    if (!live) return;
    await endSession(io, live);
    res.json({ ok: true });
  }));

  /** The teacher's board captures, titled with the page description Gemini wrote (often later than the capture). */
  async function capturesFor(session) {
    const list = session.captures || [];
    if (!list.length) return [];
    const store = await getStore();
    const titles = new Map((await store.getSlides(session.sessionId)).map((s) => [s.slide, s.title]));
    return list.map((c) => ({
      n: c.n, page: c.page, title: titles.get(c.page) || c.title || '', at: c.at,
      url: `/api/sessions/${encodeURIComponent(session.sessionId)}/captures/${c.n}.png`
    }));
  }

  api.get('/sessions/:id/recap', requireAuth, wrap(async (req, res) => {
    const store = await getStore();
    const session = await store.getSession(req.params.id);
    if (!session) return res.status(404).json({ code: 'not_found', message: 'No class with that id.' });
    if (session.recapStatus !== 'ready') return res.json({ status: 'pending', items: [] });
    const live = getLive(req.params.id);
    const st = live?.students.get(req.user.uid) || (await store.getStudents(req.params.id)).get(req.user.uid);
    if (!st) return res.json({ status: 'ready', items: [], classTitle: session.title, captures: await capturesFor(session) });
    const flagged = [...(st.flaggedSlides || [])].sort((a, b) => a - b);
    const items = [];
    for (const slide of flagged) {
      const r = await store.getRecap(recapKey(req.params.id, slide, st.lang, st.mode));
      if (!r) continue;
      const item = { slide, title: r.title, text: r.text, check: r.check || [] };
      if (st.audio && r.audioPath) item.audioUrl = `/api/audio/${encodeURIComponent(recapKey(req.params.id, slide, st.lang, st.mode))}.mp3`;
      items.push(item);
    }
    const notesDoc = await store.getRecap(recapKey(req.params.id, 'notes', st.lang, st.mode));
    res.json({ status: 'ready', lang: st.lang, items, notes: notesDoc?.notes || null, classTitle: session.title, captures: await capturesFor(session) });
  }));

  // Audio files are named by an unguessable session id, so <audio src> works without headers.
  api.get('/audio/:name', wrap(async (req, res) => {
    const name = req.params.name;
    if (!/^[A-Za-z0-9_-]+\.mp3$/.test(name)) return res.status(400).end();
    const store = await getStore();
    try {
      const buf = await store.readAudio(name);
      res.set('Cache-Control', 'private, max-age=86400').type('audio/mpeg').send(buf);
    } catch {
      res.status(404).end();
    }
  }));

  api.use((err, _req, res, _next) => {
    if (err instanceof multer.MulterError) {
      const tooBig = err.code === 'LIMIT_FILE_SIZE';
      return res.status(tooBig ? 413 : 400).json({ code: tooBig ? 'too_large' : 'bad_upload', message: tooBig ? 'The PDF must be 20 MB or smaller.' : err.message });
    }
    console.error('[api]', err);
    res.status(500).json({ code: 'server_error', message: 'Something went wrong on the server.' });
  });

  return api;
}
