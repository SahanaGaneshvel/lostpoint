// Board classes (no slides): the teacher draws, students see strokes live, each page is
// described by (mock) Gemini, taps and recaps work per page exactly as for slides.
import { once, wait } from './helpers.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io as connect } from 'socket.io-client';
import { cleanStroke, LiveSession } from '../src/live.js';

const { createServer } = await import('../src/index.js');

let srv;
let base;
const sockets = [];

before(async () => {
  srv = createServer();
  await new Promise((r) => srv.server.listen(0, r));
  base = `http://localhost:${srv.server.address().port}`;
});

after(async () => {
  for (const s of sockets) s.disconnect();
  await srv.close();
});

function client(uid) {
  const s = connect(base, { path: '/ws', auth: { token: `dev:${uid}` }, transports: ['websocket'], forceNew: true });
  sockets.push(s);
  return s;
}

async function api(method, path, uid, body, headers = {}) {
  const res = await fetch(base + path, { method, headers: { authorization: `Bearer dev:${uid}`, ...headers }, body });
  return { status: res.status, body: res.headers.get('content-type')?.includes('json') ? await res.json() : null };
}
const json = (o) => [JSON.stringify(o), { 'content-type': 'application/json' }];

// Smallest valid PNG header is enough: mock AI does not decode it.
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

test('cleanStroke keeps good strokes and rejects bad ones', () => {
  const s = cleanStroke({ id: 'a1', c: '#ff0000', w: 0.004, p: [0.1, 0.2, 0.3333333, 0.4] });
  assert.deepEqual(s, { id: 'a1', c: '#ff0000', w: 0.004, e: false, p: [0.1, 0.2, 0.3333, 0.4] });
  assert.equal(cleanStroke({ id: 'bad id!', p: [0, 0] }), null);
  assert.equal(cleanStroke({ id: 'a', p: [0, 0, 1] }), null, 'odd number of coordinates');
  assert.equal(cleanStroke({ id: 'a', p: [0, 'x'] }), null);
  assert.equal(cleanStroke({ id: 'a', c: 'red', w: 9, p: [5, -5] }).c, '#111111');
  assert.equal(cleanStroke({ id: 'a', w: 9, p: [5, -5] }).w, 0.08);
  // Highlighter keeps its transparency; text strokes keep one anchor point and the text.
  assert.equal(cleanStroke({ id: 'h', a: 0.35, p: [0, 0] }).a, 0.35);
  assert.equal(cleanStroke({ id: 'h', a: 1, p: [0, 0] }).a, undefined);
  assert.deepEqual(cleanStroke({ id: 't1', k: 't', c: '#ffffff', tx: '  x² + 1  ', fs: 0.04, p: [0.5, 2] }),
    { id: 't1', k: 't', c: '#ffffff', tx: 'x² + 1', fs: 0.04, p: [0.5, 1] });
  assert.equal(cleanStroke({ id: 't2', k: 't', tx: '   ', p: [0, 0] }), null);
});

test('strokes continue by id; undo, clear and pages', () => {
  const live = new LiveSession({ sessionId: 's', code: 'ABCDEF', title: 't', status: 'live' });
  live.startBoard('black');
  assert.equal(live.totalSlides, 1);
  live.drawStroke(1, { id: 'x', p: [0, 0, 0.1, 0.1] });
  live.drawStroke(1, { id: 'x', p: [0.2, 0.2] });
  assert.deepEqual(live.boardPage(1)[0].p, [0, 0, 0.1, 0.1, 0.2, 0.2]);
  assert.equal(live.drawStroke(2, { id: 'y', p: [0, 0] }), null, 'page 2 does not exist yet');
  assert.equal(live.addPage(), 2);
  live.drawStroke(2, { id: 'y', p: [0, 0] });
  assert.ok(live.undoStroke(2));
  assert.equal(live.boardPage(2).length, 0);
  live.drawStroke(1, { id: 'tx', k: 't', tx: 'hello', p: [0.1, 0.1] });
  assert.equal(live.drawStroke(1, { id: 'tx', k: 't', tx: 'again', p: [0.1, 0.1] }), null, 'text cannot be continued');
  assert.ok(live.clearPage(1));
  assert.equal(live.boardPage(1).length, 0);
  assert.equal(live.state().board, 'black');
});

test('board lecture: draw, sync, describe, tap, recap', async () => {
  const created = await api('POST', '/api/sessions', 'teacherB', ...json({ title: 'Maths on the board' }));
  const { sessionId, sessionCode } = created.body;

  const teacher = client('teacherB');
  teacher.emit('join', { sessionCode, role: 'teacher' });
  await once(teacher, 'session_state');

  // A student cannot start the board; the teacher can, and the room hears about it.
  assert.equal((await api('POST', `/api/sessions/${sessionId}/board`, 'anonB1', ...json({ color: 'black' }))).status, 403);
  const stateP = once(teacher, 'session_state');
  const started = await api('POST', `/api/sessions/${sessionId}/board`, 'teacherB', ...json({ color: 'black' }));
  assert.equal(started.status, 200);
  assert.deepEqual(started.body, { totalSlides: 1, board: 'black' });
  const st = await stateP;
  assert.equal(st.board, 'black');
  assert.deepEqual(st.boardPage, { page: 1, strokes: [] });

  // Slides cannot be uploaded into a board class.
  const form = new FormData();
  form.append('pdf', new Blob([Buffer.from('%PDF-1.4')]), 'x.pdf');
  assert.equal((await api('POST', `/api/sessions/${sessionId}/slides`, 'teacherB', form)).status, 409);

  const student = client('anonB1');
  student.emit('join', { sessionCode, role: 'student', prefs: { lang: 'ta', mode: 'simple' } });
  const sst = await once(student, 'session_state');
  assert.equal(sst.board, 'black');

  // Live strokes reach the student in chunks.
  const drawn = once(student, 'board_draw');
  teacher.emit('board_draw', { page: 1, stroke: { id: 's1', c: '#ffffff', w: 0.005, p: [0.1, 0.1, 0.2, 0.2] } });
  assert.deepEqual((await drawn).stroke.p, [0.1, 0.1, 0.2, 0.2]);
  // Students cannot draw.
  student.emit('board_draw', { page: 1, stroke: { id: 'evil', p: [0, 0] } });

  // New page: everyone moves to page 2 and sees an empty page.
  const studentState = once(student, 'session_state');
  const ack = await teacher.emitWithAck('board_add_page', {});
  assert.deepEqual(ack, { ok: true, page: 2, totalSlides: 2 });
  const s2 = await studentState;
  assert.equal(s2.slide, 2);
  assert.equal(s2.totalSlides, 2);
  assert.deepEqual(s2.boardPage.strokes, []);

  // Back on page 1 the student gets that page's strokes (only the teacher's one).
  const changed = once(student, 'slide_changed');
  teacher.emit('slide_change', { slide: 1 });
  const ch = await changed;
  assert.equal(ch.boardPage.strokes.length, 1);
  const got = await teacher.emitWithAck('board_get', { page: 1 });
  assert.equal(got.strokes[0].id, 's1');

  // The teacher's page sends a picture of page 1; everyone gets its description.
  const info = once(student, 'slide_info');
  const img = new FormData();
  img.append('image', new Blob([PNG], { type: 'image/png' }), 'page.png');
  const described = await api('POST', `/api/sessions/${sessionId}/board/1/describe`, 'teacherB', img);
  assert.equal(described.status, 200);
  const inf = await info;
  assert.equal(inf.slide, 1);
  assert.match(inf.slideData.summary, /board page 1/);
  assert.equal(inf.slideData.writing[0].say, '[mock] x squared plus 2 x plus 1 equals 0', 'equations come with a spoken form');
  assert.equal(inf.slideTitles[0].slide, 1);
  const bad = new FormData();
  bad.append('image', new Blob([Buffer.from('nope')]), 'x.png');
  assert.equal((await api('POST', `/api/sessions/${sessionId}/board/1/describe`, 'teacherB', bad)).status, 400);

  // The teacher captures page 1: everyone is told, and only real pages and PNGs are accepted.
  const captured = once(student, 'capture_added');
  const cap = new FormData();
  cap.append('image', new Blob([PNG], { type: 'image/png' }), 'page.png');
  const capRes = await api('POST', `/api/sessions/${sessionId}/board/1/capture`, 'teacherB', cap);
  assert.equal(capRes.status, 201);
  assert.deepEqual(await captured, capRes.body);
  assert.equal(capRes.body.n, 1);
  const cap9 = new FormData();
  cap9.append('image', new Blob([PNG], { type: 'image/png' }), 'page.png');
  assert.equal((await api('POST', `/api/sessions/${sessionId}/board/9/capture`, 'teacherB', cap9)).status, 400);
  const imgRes = await fetch(`${base}/api/sessions/${sessionId}/captures/1.png`, { headers: { authorization: 'Bearer dev:anonB1' } });
  assert.equal(imgRes.status, 200);
  assert.equal(imgRes.headers.get('content-type'), 'image/png');
  assert.equal((await fetch(`${base}/api/sessions/${sessionId}/captures/2.png`, { headers: { authorization: 'Bearer dev:anonB1' } })).status, 404);
  assert.equal((await fetch(`${base}/api/sessions/${sessionId}/captures/1.png`)).status, 401);

  // Lost on page 1 → after class the student gets a Tamil recap of that page and notes.
  assert.deepEqual(await student.emitWithAck('tap_lost', { slide: 1 }), { ok: true });
  await wait(250);
  const ended = once(student, 'session_ended');
  teacher.emit('end_session', {});
  await ended;
  let recap;
  for (let i = 0; i < 40; i++) {
    recap = (await api('GET', `/api/sessions/${sessionId}/recap`, 'anonB1')).body;
    if (recap.status === 'ready') break;
    await wait(100);
  }
  assert.equal(recap.status, 'ready');
  assert.equal(recap.items.length, 1);
  assert.equal(recap.items[0].slide, 1);
  assert.match(recap.items[0].text, /Tamil, simple/);
  assert.match(recap.items[0].text, /board page 1/);
  assert.ok(recap.notes?.sections?.length);
  // The capture is in the recap, titled with the page's description.
  assert.equal(recap.captures.length, 1);
  assert.equal(recap.captures[0].title, '[mock] Board page 1');
  assert.equal(recap.captures[0].url, `/api/sessions/${sessionId}/captures/1.png`);
});
