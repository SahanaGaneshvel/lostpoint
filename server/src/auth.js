// Firebase ID token checks. In dev mode (local only) a token "dev:<uid>" is accepted.
import { config } from './config.js';

let adminAuth = null;

async function getAdminAuth() {
  if (!adminAuth) {
    const { initializeApp, getApps } = await import('firebase-admin/app');
    const { getAuth } = await import('firebase-admin/auth');
    if (!getApps().length) initializeApp({ projectId: config.projectId });
    adminAuth = getAuth();
  }
  return adminAuth;
}

/** Returns { uid, isAnonymous } or throws. */
export async function verifyToken(token) {
  if (!token || typeof token !== 'string') throw new Error('missing token');
  if (config.authMode === 'dev') {
    const m = /^dev:([A-Za-z0-9_-]{3,64})$/.exec(token);
    if (!m) throw new Error('bad dev token');
    return { uid: m[1], isAnonymous: m[1].startsWith('anon') };
  }
  const decoded = await (await getAdminAuth()).verifyIdToken(token);
  return {
    uid: decoded.uid,
    isAnonymous: decoded.firebase?.sign_in_provider === 'anonymous'
  };
}

/** Express middleware: sets req.user or answers 401. */
export function requireAuth(req, res, next) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  verifyToken(token)
    .then((user) => {
      req.user = user;
      next();
    })
    .catch(() => res.status(401).json({ code: 'unauthorized', message: 'Sign in again.' }));
}

/** Teachers must not be anonymous (they sign in with Google). */
export function requireTeacher(req, res, next) {
  requireAuth(req, res, () => {
    if (req.user.isAnonymous) {
      return res.status(403).json({ code: 'forbidden', message: 'Teacher sign-in required.' });
    }
    next();
  });
}
