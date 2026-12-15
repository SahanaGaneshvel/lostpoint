// End to end over real HTTP + Socket.IO: create, upload, join, slide sync, taps, counts,
// alert, question, captions, catch me up, end, recap.
import { tinyPdf, once, wait } from './helpers.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io as connect } from 'socket.io-client';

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
  const res = await fetch(base + path, {
    method,
    headers: { authorization: `Bearer dev:${uid}`, ...headers },
    body
  });
  return { status: res.status, body: res.headers.get('content-type')?.includes('json') ? await res.json() : null };
}

test('GET /api/health', async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
});

test('strings are served', async () => {
  for (const p of ['/content/strings.json']) {
    const res = await fetch(base + p);
    assert.equal(res.status, 200, p);
  }
});

test('socket without a token is refused', async () => {
  const s = connect(base, { path: '/ws', transports: ['websocket'], forceNew: true });
  sockets.push(s);
  const err = await once(s, 'connect_error');
  assert.equal(err.message, 'unauthorized');
});

test('REST needs auth, teachers cannot be anonymous', async () => {
  assert.equal((await api('POST', '/api/sessions', 'bad token!')).status, 401);
  const r = await api('POST', '/api/sessions', 'anon1', JSON.stringify({ title: 'x' }), { 'content-type': 'application/json' });
  assert.equal(r.status, 403);
});

test('full lecture flow', async () => {
  // Teacher creates a session.
  const created = await api('POST', '/api/sessions', 'teacher1', JSON.stringify({ title: 'Data Structures' }), { 'content-type': 'application/json' });
  assert.equal(created.status, 201);
  const { sessionId, sessionCode } = created.body;
  assert.match(sessionCode, /^[A-Z2-9]{6}$/);

  // Wrong code and wrong teacher are refused.
  const intruder = client('teacher2');
  intruder.emit('join', { sessionCode, role: 'teacher' });
  assert.equal((await once(intruder, 'error')).code, 'forbidden');
  const lostSoul = client('anonX');
  lostSoul.emit('join', { sessionCode: 'ZZZZZZ', role: 'student' });
  assert.equal((await once(lostSoul, 'error')).code, 'bad_code');

  // Teacher and two students join before slides exist.
  const teacher = client('teacher1');
  teacher.emit('join', { sessionCode, role: 'teacher' });
  const t0 = await once(teacher, 'session_state');
  assert.equal(t0.totalSlides, 0);
  assert.equal(t0.pdfUrl, null);

  const s1 = client('anonS1');
  const s2 = client('anonS2');
  s1.emit('join', { sessionCode: sessionCode.toLowerCase(), role: 'student', prefs: { lang: 'ta', mode: 'simple', captions: true, audio: true } });
  s2.emit('join', { sessionCode, role: 'student', prefs: { lang: 'en', mode: 'normal', captions: false, audio: false } });
  await Promise.all([once(s1, 'session_state'), once(s2, 'session_state')]);

  // Upload: everyone receives a fresh session_state with the PDF.
  const form = new FormData();
  form.append('pages', '3');
  form.append('pdf', new Blob([tinyPdf(3)], { type: 'application/pdf' }), 'deck.pdf');
  const pushed = once(s1, 'session_state');
  const up = await api('POST', `/api/sessions/${sessionId}/slides`, 'teacher1', form);
  assert.equal(up.status, 200);
  assert.deepEqual(up.body, { totalSlides: 3 });
  const st = await pushed;
  assert.equal(st.totalSlides, 3);
  assert.equal(st.pdfUrl, `/api/sessions/${sessionId}/pdf`);
  assert.deepEqual(Object.keys(st.slideData).sort(), ['diagramDescription', 'keyTerms', 'summary', 'title']);

  const bad = new FormData();
  bad.append('pdf', new Blob(['not a pdf']), 'x.pdf');
  assert.equal((await api('POST', `/api/sessions/${sessionId}/slides`, 'teacher1', bad)).status, 400);

  const pdf = await fetch(`${base}${st.pdfUrl}`, { headers: { authorization: 'Bearer dev:anonS1' } });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');

  // Slide sync.
  const changed = once(s2, 'slide_changed');
  teacher.emit('slide_change', { slide: 2 });
  const sc = await changed;
  assert.equal(sc.slide, 2);
  assert.ok('summary' in sc.slideData);
  s1.emit('slide_change', { slide: 3 }); // students may not change slides
  assert.equal((await once(s1, 'error')).code, 'forbidden');

  // Taps with acks; second identical tap is rate-limited. Listen for the alert first so it can't be missed.
  const alertP = once(teacher, 'alert');
  assert.deepEqual(await s1.emitWithAck('tap_lost', { slide: 2 }), { ok: true });
  assert.deepEqual(await s1.emitWithAck('tap_lost', { slide: 2 }), { ok: false });
  assert.deepEqual(await s2.emitWithAck('tap_got_it', { slide: 2 }), { ok: true });

  // Counts arrive every interval; 1 of 2 lost = 50% => alert.
  const alert = await alertP;
  assert.deepEqual({ slide: alert.slide, lostPct: alert.lostPct }, { slide: 2, lostPct: 0.5 });
  let counts;
  do counts = await once(teacher, 'counts'); while (counts.slide !== 2);
  assert.deepEqual(counts, { slide: 2, lost: 1, gotIt: 1, present: 2 });

  // Anonymous question reaches the teacher without any student id.
  const q = once(teacher, 'question');
  s2.emit('question', { slide: 2, text: '  Why   is it O(log n)?  ' });
  assert.deepEqual(await q, { slide: 2, text: 'Why is it O(log n)?' });

  // Mock captions: ~2 s of audio produces one final caption, only for captions-on students.
  const cap = once(s1, 'caption');
  for (let i = 0; i < 21; i++) teacher.emit('audio_chunk', new ArrayBuffer(3200));
  const c = await cap;
  assert.equal(c.isFinal, true);
  assert.equal(c.slide, 2);

  const up2 = await s1.emitWithAck('catch_me_up', {});
  assert.equal(typeof up2.summary, 'string');
  assert.ok(up2.summary.length > 0);

  // End: everyone gets the recap URL; recap becomes ready.
  const ended = once(s1, 'session_ended');
  teacher.emit('end_session', {});
  const { recapUrl } = await ended;
  assert.equal(recapUrl, `/recap/?s=${sessionId}`);

  let recap;
  for (let i = 0; i < 50; i++) {
    recap = (await api('GET', `/api/sessions/${sessionId}/recap`, 'anonS1')).body;
    if (recap.status === 'ready') break;
    await wait(50);
  }
  assert.equal(recap.status, 'ready');
  assert.equal(recap.items.length, 1);
  assert.equal(recap.items[0].slide, 2);
  assert.equal(recap.items[0].check.length, 3);
  assert.match(recap.items[0].text, /Tamil, simple/);
  assert.ok(recap.items[0].audioUrl, 'audio for a student who asked for it');
  const audio = await fetch(base + recap.items[0].audioUrl);
  assert.equal(audio.status, 200);

  const other = (await api('GET', `/api/sessions/${sessionId}/recap`, 'anonS2')).body;
  assert.equal(other.status, 'ready');
  assert.deepEqual(other.items, [], 'student who never tapped lost gets no recap items');
  assert.ok(other.notes?.sections?.length, 'every student gets downloadable lecture notes');
  assert.match(other.notes.title, /English, normal/);
  assert.match(recap.notes.title, /Tamil, simple/, 'notes follow the student\'s language and style');

  // The code no longer joins a live class.
  const late = client('anonLate');
  late.emit('join', { sessionCode, role: 'student' });
  assert.equal((await once(late, 'error')).code, 'bad_code');
});
