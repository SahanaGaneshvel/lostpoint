// Socket.IO events. Every event name and payload matches docs/CONTRACTS.md section 1.
import { verifyToken } from './auth.js';
import { config } from './config.js';
import { getStore } from './store.js';
import { allLive, getLive, loadLiveByCode, removeLive } from './live.js';
import { createCaptionStream } from './stt.js';
import { summariseTranscript } from './gemini.js';
import { runRecapJob } from './recapJob.js';

const rooms = (id) => ({ all: id, teachers: `${id}:teachers`, students: `${id}:students`, captions: `${id}:captions` });

function sendError(socket, code, message) {
  socket.emit('error', { code, message });
}

const log = { info: (...a) => console.log(...a), error: (...a) => console.error(...a) };

/** Ends a live session: stops captions, saves state, tells everyone, starts the recap job. */
export async function endSession(io, live) {
  if (live.status !== 'live') return;
  live.status = 'ended';
  live.stt?.close();
  live.stt = null;
  const store = await getStore();
  await live.flush();
  await store.updateSession(live.id, { status: 'ended', currentSlide: live.slide, endedAt: new Date().toISOString() });
  io.to(rooms(live.id).all).emit('session_ended', { recapUrl: `/recap/?s=${encodeURIComponent(live.id)}` });
  runRecapJob(live, log)
    .catch((e) => {
      log.error('[recap] failed:', e);
      return store.updateSession(live.id, { recapStatus: 'ready', recapFailed: -1 });
    })
    .finally(() => removeLive(live.id));
}

function captionStreamFor(io, live) {
  const phrases = [...new Set(live.slides.flatMap((s) => s.keyTerms || []))];
  return createCaptionStream({
    phrases,
    onCaption: ({ text, isFinal }) => {
      const r = rooms(live.id);
      const payload = { slide: live.slide, text, isFinal };
      io.to(r.captions).to(r.teachers).emit('caption', payload);
      if (isFinal) {
        const line = { slide: live.slide, text, ts: Date.now() };
        live.captions.push(line);
        getStore().then((s) => s.addCaption(live.id, line)).catch((e) => log.error('[stt] save failed:', e.message));
      }
    },
    onError: (err) => {
      log.error('[stt]', err.message);
      io.to(rooms(live.id).teachers).emit('error', { code: 'captions_failed', message: 'Captions paused: ' + err.message });
    }
  });
}

export function attachSockets(io) {
  io.use((socket, next) => {
    verifyToken(socket.handshake.auth?.token)
      .then((user) => {
        socket.data.user = user;
        next();
      })
      .catch(() => next(new Error('unauthorized')));
  });

  io.on('connection', (socket) => {
    const uid = socket.data.user.uid;
    const current = () => {
      const live = getLive(socket.data.sessionId);
      return live && live.status === 'live' ? live : null;
    };

    socket.on('join', async (msg = {}) => {
      try {
        const live = await loadLiveByCode(msg.sessionCode);
        if (!live) return sendError(socket, 'bad_code', 'No live class with that code.');
        const r = rooms(live.id);
        if (socket.data.sessionId && socket.data.sessionId !== live.id) {
          return sendError(socket, 'already_joined', 'This connection is already in another class.');
        }
        if (msg.role === 'teacher') {
          if (live.teacherUid !== uid) return sendError(socket, 'forbidden', 'Only the teacher who created this class can present it.');
          socket.data.role = 'teacher';
          socket.join([r.all, r.teachers]);
        } else {
          socket.data.role = 'student';
          socket.join([r.all, r.students]);
          if (socket.data.sessionId !== live.id) live.addStudent(uid, msg.prefs);
          if (live.students.get(uid).captions) socket.join(r.captions);
          else socket.leave(r.captions);
        }
        socket.data.sessionId = live.id;
        socket.emit('session_state', live.state());
        if (socket.data.role === 'teacher') {
          socket.emit('counts', live.counts());
        }
      } catch (e) {
        log.error('[join]', e);
        sendError(socket, 'server_error', 'Could not join. Try again.');
      }
    });

    socket.on('slide_change', (msg = {}) => {
      const live = current();
      if (!live || socket.data.role !== 'teacher') return sendError(socket, 'forbidden', 'Teacher only.');
      if (!Number.isFinite(msg.slide)) return sendError(socket, 'bad_request', 'slide must be a number.');
      const slide = live.setSlide(msg.slide);
      const r = rooms(live.id);
      io.to(r.students).emit('slide_changed', {
        slide, slideData: live.slideData(),
        ...(live.board ? { boardPage: { page: slide, strokes: live.boardPage(slide) } } : {})
      });
      io.to(r.teachers).emit('counts', live.counts());
      getStore().then((s) => s.updateSession(live.id, { currentSlide: slide })).catch(() => {});
    });

    /* ------------------------------------------------------------- board */
    const teacherBoard = () => {
      const live = current();
      return live && live.board && socket.data.role === 'teacher' ? live : null;
    };
    // Strokes arrive in small chunks while the teacher draws, so students see them appear live.
    socket.on('board_draw', (msg = {}) => {
      const live = teacherBoard();
      if (!live) return;
      const page = Number(msg.page);
      const chunk = live.drawStroke(page, msg.stroke);
      if (chunk) socket.to(rooms(live.id).students).emit('board_draw', { page, stroke: chunk });
    });
    const sendPage = (live, page) => io.to(rooms(live.id).students).emit('board_page', { page, strokes: live.boardPage(page) });
    socket.on('board_undo', (msg = {}) => {
      const live = teacherBoard();
      if (live && live.undoStroke(Number(msg.page))) sendPage(live, Number(msg.page));
    });
    socket.on('board_clear', (msg = {}) => {
      const live = teacherBoard();
      if (live && live.clearPage(Number(msg.page))) sendPage(live, Number(msg.page));
    });
    socket.on('board_add_page', (_msg, ack) => {
      const live = teacherBoard();
      const page = live?.addPage();
      if (!page) return typeof ack === 'function' && ack({ ok: false });
      live.setSlide(page);
      io.to(rooms(live.id).all).emit('session_state', live.state());
      getStore().then((st) => st.updateSession(live.id, { totalSlides: live.totalSlides, currentSlide: page })).catch(() => {});
      if (typeof ack === 'function') ack({ ok: true, page, totalSlides: live.totalSlides });
    });
    // The teacher's page asks for a page it has not drawn in this browser (e.g. after a reload).
    socket.on('board_get', (msg = {}, ack) => {
      const live = teacherBoard();
      if (typeof ack === 'function') ack({ page: Number(msg.page), strokes: live?.boardPage(Number(msg.page)) || [] });
    });

    const onTap = (kind) => (msg = {}, ack) => {
      const live = current();
      const ok = Boolean(live && socket.data.role === 'student' && live.tap(uid, Number(msg.slide), kind));
      if (typeof ack === 'function') ack({ ok });
    };
    socket.on('tap_lost', onTap('lost'));
    socket.on('tap_got_it', onTap('gotIt'));

    socket.on('audio_chunk', (chunk) => {
      const live = current();
      if (!live || socket.data.role !== 'teacher') return;
      if (!(chunk instanceof Buffer || chunk instanceof ArrayBuffer) || chunk.byteLength > 64000) return;
      if (!live.stt) live.stt = captionStreamFor(io, live);
      live.stt.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)).catch((e) => log.error('[stt]', e.message));
    });

    socket.on('catch_me_up', async (_msg, ack) => {
      if (typeof ack !== 'function') return;
      const live = current();
      if (!live) return ack({ summary: '' });
      const now = Date.now();
      // Many students press it at once after a hard slide: share one summary for 30 s.
      if (live.catchUpCache && now - live.catchUpCache.at < 30000) return ack({ summary: live.catchUpCache.summary });
      const transcript = live.recentTranscript(5 * 60 * 1000, now);
      let summary = transcript;
      try {
        summary = (await summariseTranscript(transcript)) ?? transcript;
      } catch (e) {
        log.error('[catch_me_up]', e.message);
      }
      live.catchUpCache = { at: now, summary };
      ack({ summary });
    });

    socket.on('question', (msg = {}) => {
      const live = current();
      if (!live || socket.data.role !== 'student') return;
      const text = String(msg.text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!text) return;
      if (!live.canAsk(uid)) return sendError(socket, 'rate_limited', 'Please wait a little before asking again.');
      const slide = Number.isInteger(msg.slide) ? msg.slide : live.slide;
      io.to(rooms(live.id).teachers).emit('question', { slide, text });
    });

    socket.on('end_session', () => {
      const live = current();
      if (!live || socket.data.role !== 'teacher') return sendError(socket, 'forbidden', 'Teacher only.');
      endSession(io, live).catch((e) => log.error('[end]', e));
    });

    socket.on('disconnect', () => {
      const live = getLive(socket.data.sessionId);
      if (live && socket.data.role === 'student') live.removeStudentSocket(uid);
    });
  });

  // Counts + alerts every COUNTS_INTERVAL_MS, store flush every FLUSH_INTERVAL_MS.
  const countsTimer = setInterval(() => {
    for (const live of allLive()) {
      if (live.status !== 'live') continue;
      const r = rooms(live.id);
      io.to(r.teachers).emit('counts', live.counts());
      const alert = live.checkAlert();
      if (alert) io.to(r.teachers).emit('alert', alert);
    }
  }, config.countsIntervalMs);
  const flushTimer = setInterval(() => {
    for (const live of allLive()) {
      if (live.status === 'live') live.flush().catch((e) => log.error('[flush]', e.message));
    }
  }, config.flushIntervalMs);
  countsTimer.unref();
  flushTimer.unref();
  return () => {
    clearInterval(countsTimer);
    clearInterval(flushTimer);
  };
}
