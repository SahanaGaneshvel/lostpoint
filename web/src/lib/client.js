// Auth, API, socket, mic and PDF helpers shared by the three pages.
import { io } from 'socket.io-client';
import { firebaseConfig } from './firebase-config.js';
import workletUrl from './pcm-worklet.js?worker&url';

/* -------------------------------------------------------------------- auth */

// Local testing without Firebase: build with VITE_AUTH_MODE=dev (the server must also run AUTH_MODE=dev).
export const devMode = !firebaseConfig || import.meta.env.VITE_AUTH_MODE === 'dev';
let fb = null;

async function firebaseAuth() {
  if (!fb) {
    const [{ initializeApp }, mod] = await Promise.all([import('firebase/app'), import('firebase/auth')]);
    const auth = mod.getAuth(initializeApp(firebaseConfig));
    await auth.authStateReady();
    fb = { auth, mod };
  }
  return fb;
}

function devUid(role) {
  const key = `lp.devUid.${role}`;
  let uid = localStorage.getItem(key);
  if (!uid) {
    uid = (role === 'teacher' ? 'teacher' : 'anon') + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
    localStorage.setItem(key, uid);
  }
  return uid;
}

/** Current user or null. Teachers use Google sign-in; students sign in anonymously. */
export async function currentUser(role) {
  if (devMode) {
    if (role === 'teacher' && !sessionStorage.getItem('lp.devTeacher')) return null;
    return { uid: devUid(role), name: role === 'teacher' ? 'Dev teacher' : '', photo: null };
  }
  const { auth } = await firebaseAuth();
  const u = auth.currentUser;
  if (!u || (role === 'teacher' && u.isAnonymous)) return null;
  return { uid: u.uid, name: u.displayName || u.email || '', photo: u.photoURL };
}

export async function signInTeacher() {
  if (devMode) {
    sessionStorage.setItem('lp.devTeacher', '1');
    return currentUser('teacher');
  }
  const { auth, mod } = await firebaseAuth();
  await mod.signInWithPopup(auth, new mod.GoogleAuthProvider());
  return currentUser('teacher');
}

export async function signInStudent() {
  if (devMode) return currentUser('student');
  const { auth, mod } = await firebaseAuth();
  if (!auth.currentUser) await mod.signInAnonymously(auth);
  return currentUser('student');
}

export async function signOut() {
  sessionStorage.removeItem('lp.devTeacher');
  if (!devMode) {
    const { auth, mod } = await firebaseAuth();
    await mod.signOut(auth);
  }
}

export async function getToken(role) {
  if (devMode) return `dev:${devUid(role)}`;
  const { auth } = await firebaseAuth();
  return auth.currentUser ? auth.currentUser.getIdToken() : '';
}

/* --------------------------------------------------------------------- api */

/** Fetches a signed-in file (e.g. a board capture) and returns an object URL for <img> / download. */
export async function fetchBlobUrl(role, path) {
  const res = await fetch(path, { headers: { authorization: `Bearer ${await getToken(role)}` } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return URL.createObjectURL(await res.blob());
}

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.message || `HTTP ${status}`);
    this.status = status;
    this.code = body?.code || `http_${status}`;
  }
}

export async function api(role, method, path, body) {
  const headers = { authorization: `Bearer ${await getToken(role)}` };
  let payload = body;
  if (body && !(body instanceof FormData)) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, { method, headers, body: payload });
  } catch {
    throw new ApiError(0, { code: 'offline' });
  }
  const json = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw new ApiError(res.status, json);
  return json;
}

/* ------------------------------------------------------------------ socket */

/** Socket.IO on /ws. The token is fetched again on every reconnect. */
export function connectSocket(role) {
  return io(window.location.origin, {
    path: '/ws',
    transports: ['websocket', 'polling'],
    auth: (cb) => getToken(role).then((token) => cb({ token }), () => cb({ token: '' }))
  });
}

/* --------------------------------------------------------------------- mic */

/** Streams the mic as ~100 ms LINEAR16 16 kHz frames. onChunk(ArrayBuffer, level 0..1). Returns stop(). */
export async function startMic(onChunk) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
  });
  const ctx = new AudioContext();
  await ctx.audioWorklet.addModule(workletUrl);
  const source = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, 'pcm-16k');
  node.port.onmessage = (e) => onChunk(e.data.pcm, e.data.level);
  source.connect(node);
  // A muted gain keeps the worklet pulled by the graph without echoing the mic.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  node.connect(mute).connect(ctx.destination);
  return async function stop() {
    node.port.onmessage = null;
    stream.getTracks().forEach((tr) => tr.stop());
    source.disconnect();
    node.disconnect();
    await ctx.close();
  };
}

/* --------------------------------------------------------------------- pdf */

let pdfjsPromise = null;
function pdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url')
    ]).then(([lib, worker]) => {
      lib.GlobalWorkerOptions.workerSrc = worker.default;
      return lib;
    });
  }
  return pdfjsPromise;
}

export async function loadPdf(urlOrBytes, role) {
  const lib = await pdfjs();
  const src = typeof urlOrBytes === 'string'
    ? { url: urlOrBytes, httpHeaders: { authorization: `Bearer ${await getToken(role)}` } }
    : { data: urlOrBytes };
  return lib.getDocument(src).promise;
}

/** Renders page n to the canvas at the canvas's CSS width, sharp on high-DPI screens. */
export async function renderPage(pdf, n, canvas) {
  const page = await pdf.getPage(Math.min(Math.max(1, n), pdf.numPages));
  const width = canvas.parentElement?.clientWidth || 800;
  const base = page.getViewport({ scale: 1 });
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const vp = page.getViewport({ scale: (width / base.width) * dpr });
  if (canvas._task) canvas._task.cancel();
  canvas.width = Math.floor(vp.width);
  canvas.height = Math.floor(vp.height);
  canvas._task = page.render({ canvasContext: canvas.getContext('2d'), viewport: vp });
  try {
    await canvas._task.promise;
  } catch (e) {
    if (e?.name !== 'RenderingCancelledException') throw e;
  }
}
