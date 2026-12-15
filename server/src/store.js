// Firestore + Cloud Storage helpers, with an in-memory/local-disk fallback for laptops.
// Data layout follows docs/CONTRACTS.md section 3.
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I

export function newSessionCode() {
  const bytes = randomBytes(6);
  let code = '';
  for (const b of bytes) code += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return code;
}

export function newId() {
  return randomBytes(12).toString('base64url');
}

export function recapKey(sessionId, slide, lang, mode) {
  return `${sessionId}_${slide}_${lang}_${mode}`;
}

/* ------------------------------------------------------------------ memory */

function createMemoryStore() {
  const sessions = new Map(); // id -> doc
  const slides = new Map(); // id -> SlideRecord[]
  const taps = new Map(); // id -> Map(slideNo -> {lost, gotIt})
  const students = new Map(); // id -> Map(uid -> doc)
  const captions = new Map(); // id -> [{slide,text,ts}]
  const recaps = new Map(); // key -> {title,text,check,audioPath}
  const fileDir = path.join(config.dataDir, 'files');

  async function putFile(rel, buf) {
    const full = path.join(fileDir, rel);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, buf);
    return rel;
  }

  return {
    kind: 'memory',
    async createSession({ title, teacherUid }) {
      let code;
      do code = newSessionCode();
      while ([...sessions.values()].some((s) => s.code === code && s.status === 'live'));
      const id = newId();
      const doc = {
        code, title, teacherUid, status: 'live', totalSlides: 0, pdfPath: null,
        createdAt: new Date().toISOString(), recapStatus: null
      };
      sessions.set(id, doc);
      return { sessionId: id, ...doc };
    },
    async getSession(id) {
      const s = sessions.get(id);
      return s ? { sessionId: id, ...s } : null;
    },
    async findLiveSessionByCode(code) {
      for (const [id, s] of sessions) if (s.code === code && s.status === 'live') return { sessionId: id, ...s };
      return null;
    },
    async updateSession(id, patch) {
      const s = sessions.get(id);
      if (s) Object.assign(s, patch);
    },
    async savePdf(id, buf) {
      return putFile(`slides/${id}.pdf`, buf);
    },
    async readPdf(id) {
      return readFile(path.join(fileDir, `slides/${id}.pdf`));
    },
    pdfUri() {
      return null; // memory store: Gemini gets the bytes inline
    },
    async saveSlides(id, list) {
      // Merge by slide number: board pages are described one at a time.
      const byNo = new Map((slides.get(id) || []).map((x) => [x.slide, x]));
      for (const x of list) byNo.set(x.slide, x);
      slides.set(id, [...byNo.values()].sort((a, b) => a.slide - b.slide));
    },
    async saveCapture(id, n, buf) {
      await putFile(`captures/${id}/${n}.png`, buf);
    },
    async readCapture(id, n) {
      return readFile(path.join(fileDir, `captures/${id}/${n}.png`));
    },
    async saveBoard(id, json) {
      await putFile(`boards/${id}.json`, Buffer.from(json));
    },
    async readBoard(id) {
      try {
        return (await readFile(path.join(fileDir, `boards/${id}.json`))).toString('utf8');
      } catch {
        return null;
      }
    },
    async getSlides(id) {
      return slides.get(id) || [];
    },
    async saveTaps(id, slideNo, counts) {
      if (!taps.has(id)) taps.set(id, new Map());
      taps.get(id).set(slideNo, { ...counts, updatedAt: new Date().toISOString() });
    },
    async getTaps(id) {
      return taps.get(id) || new Map();
    },
    async saveStudent(id, uid, doc) {
      if (!students.has(id)) students.set(id, new Map());
      students.get(id).set(uid, { ...doc });
    },
    async getStudents(id) {
      return students.get(id) || new Map();
    },
    async addCaption(id, line) {
      if (!captions.has(id)) captions.set(id, []);
      captions.get(id).push(line);
    },
    async getCaptions(id) {
      return captions.get(id) || [];
    },
    async getRecap(key) {
      return recaps.get(key) || null;
    },
    async saveRecap(key, doc) {
      recaps.set(key, { ...(recaps.get(key) || {}), ...doc });
    },
    async saveAudio(name, buf) {
      return putFile(`audio/${name}`, buf);
    },
    async readAudio(name) {
      return readFile(path.join(fileDir, `audio/${name}`));
    }
  };
}

/* --------------------------------------------------------------------- gcp */

async function createGcpStore() {
  const { initializeApp, getApps } = await import('firebase-admin/app');
  const { getFirestore, FieldValue } = await import('firebase-admin/firestore');
  const { getStorage } = await import('firebase-admin/storage');
  if (!getApps().length) initializeApp({ projectId: config.projectId });
  const db = getFirestore();
  const bucket = getStorage().bucket(config.bucket);
  const sessionRef = (id) => db.collection('sessions').doc(id);

  return {
    kind: 'gcp',
    async createSession({ title, teacherUid }) {
      let code;
      for (let i = 0; i < 5; i++) {
        code = newSessionCode();
        const clash = await db.collection('sessions')
          .where('code', '==', code).where('status', '==', 'live').limit(1).get();
        if (clash.empty) break;
      }
      const ref = db.collection('sessions').doc();
      const doc = {
        code, title, teacherUid, status: 'live', totalSlides: 0, pdfPath: null,
        createdAt: new Date().toISOString(), recapStatus: null
      };
      await ref.set(doc);
      return { sessionId: ref.id, ...doc };
    },
    async getSession(id) {
      const snap = await sessionRef(id).get();
      return snap.exists ? { sessionId: id, ...snap.data() } : null;
    },
    async findLiveSessionByCode(code) {
      const q = await db.collection('sessions')
        .where('code', '==', code).where('status', '==', 'live').limit(1).get();
      if (q.empty) return null;
      return { sessionId: q.docs[0].id, ...q.docs[0].data() };
    },
    async updateSession(id, patch) {
      await sessionRef(id).set(patch, { merge: true });
    },
    async savePdf(id, buf) {
      const name = `slides/${id}.pdf`;
      await bucket.file(name).save(buf, { contentType: 'application/pdf', resumable: false });
      return name;
    },
    async readPdf(id) {
      const [buf] = await bucket.file(`slides/${id}.pdf`).download();
      return buf;
    },
    pdfUri(id) {
      return `gs://${config.bucket}/slides/${id}.pdf`;
    },
    async saveSlides(id, list) {
      const batch = db.batch();
      for (const s of list) {
        batch.set(sessionRef(id).collection('slides').doc(String(s.slide)), {
          title: s.title, summary: s.summary, keyTerms: s.keyTerms,
          diagramDescription: s.diagramDescription, text: s.text || '', writing: s.writing || []
        });
      }
      await batch.commit();
    },
    async saveCapture(id, n, buf) {
      await bucket.file(`captures/${id}/${n}.png`).save(buf, { contentType: 'image/png', resumable: false });
    },
    async readCapture(id, n) {
      const [buf] = await bucket.file(`captures/${id}/${n}.png`).download();
      return buf;
    },
    async saveBoard(id, json) {
      await bucket.file(`boards/${id}.json`).save(json, { contentType: 'application/json', resumable: false });
    },
    async readBoard(id) {
      try {
        const [buf] = await bucket.file(`boards/${id}.json`).download();
        return buf.toString('utf8');
      } catch {
        return null;
      }
    },
    async getSlides(id) {
      const q = await sessionRef(id).collection('slides').get();
      return q.docs.map((d) => ({ slide: Number(d.id), ...d.data() })).sort((a, b) => a.slide - b.slide);
    },
    async saveTaps(id, slideNo, counts) {
      await sessionRef(id).collection('taps').doc(String(slideNo))
        .set({ lost: counts.lost, gotIt: counts.gotIt, updatedAt: FieldValue.serverTimestamp() });
    },
    async getTaps(id) {
      const q = await sessionRef(id).collection('taps').get();
      return new Map(q.docs.map((d) => [Number(d.id), d.data()]));
    },
    async saveStudent(id, uid, doc) {
      await sessionRef(id).collection('students').doc(uid).set(doc, { merge: true });
    },
    async getStudents(id) {
      const q = await sessionRef(id).collection('students').get();
      return new Map(q.docs.map((d) => [d.id, d.data()]));
    },
    async addCaption(id, line) {
      await sessionRef(id).collection('captions').add(line);
    },
    async getCaptions(id) {
      const q = await sessionRef(id).collection('captions').orderBy('ts').get();
      return q.docs.map((d) => d.data());
    },
    async getRecap(key) {
      const snap = await db.collection('recaps').doc(key).get();
      return snap.exists ? snap.data() : null;
    },
    async saveRecap(key, doc) {
      await db.collection('recaps').doc(key).set(doc, { merge: true });
    },
    async saveAudio(name, buf) {
      const objectName = `recaps/audio/${name}`;
      await bucket.file(objectName).save(buf, { contentType: 'audio/mpeg', resumable: false });
      return objectName;
    },
    async readAudio(name) {
      const [buf] = await bucket.file(`recaps/audio/${name}`).download();
      return buf;
    }
  };
}

let storePromise = null;

/** The configured store (memory or gcp), created once. */
export function getStore() {
  if (!storePromise) storePromise = config.store === 'gcp' ? createGcpStore() : Promise.resolve(createMemoryStore());
  return storePromise;
}

/** Tests only. */
export function resetStoreForTests() {
  storePromise = null;
}
