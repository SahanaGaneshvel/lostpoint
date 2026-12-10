// Load test: N Socket.IO students tap randomly for a while; reports dropped taps and server memory.
//
// Local (server with AUTH_MODE=dev): node taps.js --url http://localhost:8080
//   creates its own class as a dev teacher.
// VM (Firebase auth):  node taps.js --url https://<ip>.sslip.io --code ABC234 --api-key <firebase web apiKey>
//   joins an existing class; each client signs in anonymously through the Firebase Auth REST API.
//
// Options: --clients 60  --minutes 5  --tap-every 8 (seconds, average per client)
import { io } from 'socket.io-client';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), [])
);
const URL_ = args.url || 'http://localhost:8080';
const CLIENTS = Number(args.clients || 60);
const MINUTES = Number(args.minutes || 5);
const TAP_EVERY = Number(args['tap-every'] || 8) * 1000;
const API_KEY = args['api-key'];

const stats = { sent: 0, acked: 0, rateLimited: 0, dropped: 0, connectErrors: 0, disconnects: 0, latencies: [] };
const mem = [];

async function token(i) {
  if (!API_KEY) return `dev:anonload${i}`;
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true })
  });
  if (!res.ok) throw new Error(`anonymous sign-in failed: ${res.status}`);
  return (await res.json()).idToken;
}

async function makeClass() {
  if (args.code) return args.code;
  const res = await fetch(`${URL_}/api/sessions`, {
    method: 'POST',
    headers: { authorization: 'Bearer dev:teacherload', 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Load test' })
  });
  if (!res.ok) throw new Error(`create class failed: ${res.status} (is the server in AUTH_MODE=dev? else pass --code)`);
  return (await res.json()).sessionCode;
}

async function sessionIdFor(code) {
  // The teacher socket learns the session id from session_state.
  return new Promise((resolve, reject) => {
    const t = io(URL_, { path: '/ws', auth: { token: 'dev:teacherload' }, transports: ['websocket'] });
    t.on('connect', () => t.emit('join', { sessionCode: code, role: 'teacher' }));
    t.on('session_state', (s) => resolve({ id: s.sessionId, teacher: t }));
    t.on('error', (e) => reject(new Error(e.message)));
    setTimeout(() => reject(new Error('teacher join timed out')), 8000);
  });
}

async function pollMemory() {
  try {
    const s = await (await fetch(`${URL_}/api/stats`)).json();
    mem.push(s);
  } catch { /* server busy or down: recorded as a gap */ }
}

async function main() {
  const code = await makeClass();
  let teacher = null;
  if (!args.code) {
    const { id, teacher: t } = await sessionIdFor(code);
    teacher = t;
    const kids = Array.from({ length: 10 }, (_, i) => `${i + 3} 0 R`).join(' ');
    let pdf = `%PDF-1.4\n1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj\n2 0 obj <</Type /Pages /Kids [${kids}] /Count 10>> endobj\n`;
    for (let i = 0; i < 10; i++) pdf += `${i + 3} 0 obj <</Type /Page /Parent 2 0 R /MediaBox [0 0 612 792]>> endobj\n`;
    const form = new FormData();
    form.append('pdf', new Blob([pdf + 'trailer <</Root 1 0 R>>\n%%EOF\n'], { type: 'application/pdf' }), 'load.pdf');
    const up = await fetch(`${URL_}/api/sessions/${id}/slides`, { method: 'POST', headers: { authorization: 'Bearer dev:teacherload' }, body: form });
    if (!up.ok) console.warn('slide upload failed', up.status, '(taps still work on slide 1)');
  }
  console.log(`class ${code}: ${CLIENTS} clients, ${MINUTES} min, a tap every ~${TAP_EVERY / 1000}s each`);

  let currentSlide = 1;
  const sockets = [];
  for (let i = 0; i < CLIENTS; i++) {
    const tok = await token(i);
    const s = io(URL_, { path: '/ws', auth: { token: tok }, transports: ['websocket'], reconnection: true });
    s.on('connect', () => s.emit('join', { sessionCode: code, role: 'student', prefs: { lang: ['en', 'ta', 'hi'][i % 3], mode: i % 2 ? 'simple' : 'normal', captions: true, audio: i % 4 === 0 } }));
    s.on('connect_error', () => { stats.connectErrors++; });
    s.on('disconnect', () => { stats.disconnects++; });
    s.on('slide_changed', ({ slide }) => { currentSlide = slide; });
    sockets.push(s);
  }

  const endAt = Date.now() + MINUTES * 60000;
  const memTimer = setInterval(pollMemory, 5000);
  await pollMemory();

  // Teacher moves a slide every 30 s.
  const slideTimer = teacher && setInterval(() => {
    teacher.emit('slide_change', { slide: (currentSlide % 10) + 1 });
  }, 30000);

  await Promise.all(sockets.map((s) => (async () => {
    while (Date.now() < endAt) {
      await new Promise((r) => setTimeout(r, Math.random() * TAP_EVERY * 2));
      if (!s.connected || Date.now() >= endAt) continue;
      const kind = Math.random() < 0.4 ? 'tap_lost' : 'tap_got_it';
      stats.sent++;
      const t0 = Date.now();
      try {
        const res = await s.timeout(5000).emitWithAck(kind, { slide: currentSlide });
        stats.acked++;
        stats.latencies.push(Date.now() - t0);
        if (!res.ok) stats.rateLimited++;
      } catch {
        stats.dropped++;
      }
    }
  })()));

  clearInterval(memTimer);
  if (slideTimer) clearInterval(slideTimer);
  await pollMemory();
  sockets.forEach((s) => s.disconnect());
  teacher?.disconnect();

  const lat = stats.latencies.sort((a, b) => a - b);
  const pct = (p) => lat[Math.min(lat.length - 1, Math.floor(lat.length * p))] ?? 0;
  const rss = mem.map((m) => m.rssMB);
  console.log('\n=== LostPoint load test ===');
  console.log(`taps sent        ${stats.sent}`);
  console.log(`acked            ${stats.acked}  (rate-limited by the 60 s rule: ${stats.rateLimited})`);
  console.log(`DROPPED          ${stats.dropped}  (${stats.sent ? ((stats.dropped / stats.sent) * 100).toFixed(2) : 0}%)`);
  console.log(`ack latency ms   p50 ${pct(0.5)}  p95 ${pct(0.95)}  max ${lat.at(-1) ?? 0}`);
  console.log(`connect errors   ${stats.connectErrors}   disconnects ${stats.disconnects}`);
  console.log(`server RSS MB    start ${rss[0] ?? '?'}  max ${rss.length ? Math.max(...rss) : '?'}  end ${rss.at(-1) ?? '?'}   (target: under 700)`);
  console.log(`server sockets   max ${mem.length ? Math.max(...mem.map((m) => m.sockets)) : '?'}`);
  process.exit(stats.dropped > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(2);
});
