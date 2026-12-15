import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import QRCode from 'qrcode';
import { useStrings, usePageTitle } from '../lib/i18n.jsx';
import { isTyping } from '../lib/a11y.js';
import {
  api, connectSocket, currentUser, devMode, loadPdf, signInTeacher, signOut, startMic
} from '../lib/client.js';
import {
  AnimatedNumber, DisplayMenu, Icon, LivePill, Logo, Screen, SlideCanvas, spring, softSpring
} from '../ui/components.jsx';

const SESSION_KEY = 'lp.teacherSession';
// The teacher decides when the class starts; remembered per session so a refresh mid-class stays in the presenter.
const startedKey = (id) => `lp.started.${id}`;
const isStarted = (id) => !!id && sessionStorage.getItem(startedKey(id)) === '1';

export default function TeacherApp() {
  const { t } = useStrings();
  usePageTitle('teacher.pageTitle');
  const [view, setView] = useState('boot'); // boot | signin | create | lobby | present | ended
  const [user, setUser] = useState(null);
  const [error, setError] = useState('');
  const [sess, setSess] = useState(null); // {sessionId, code, title}
  const [state, setState] = useState({ slide: 1, totalSlides: 0, slideData: null });
  const [pdf, setPdf] = useState(null);
  const [online, setOnline] = useState(true);
  const [counts, setCounts] = useState({ lost: 0, gotIt: 0, present: 0 });
  const [history, setHistory] = useState({}); // slide -> {lost, gotIt}
  const [alert, setAlert] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [caption, setCaption] = useState('');
  const [captionsError, setCaptionsError] = useState(false);
  const socketRef = useRef(null);
  const [socket, setSocket] = useState(null);
  const sessRef = useRef(null);
  const pdfUrlRef = useRef(null);
  const slideRef = useRef(1);

  useEffect(() => { document.body.classList.add('theme-dark'); }, []);
  useEffect(() => { sessRef.current = sess; }, [sess]);

  /* -------------------------------------------------------------- socket */
  const ensureSocket = useCallback(() => {
    if (socketRef.current) return socketRef.current;
    const s = connectSocket('teacher');
    socketRef.current = s;
    setSocket(s);
    s.on('connect', () => {
      setOnline(true);
      if (sessRef.current) s.emit('join', { sessionCode: sessRef.current.code, role: 'teacher' });
    });
    s.on('disconnect', () => setOnline(false));
    s.on('connect_error', () => setOnline(false));
    s.on('session_state', (st) => {
      setSess((p) => (p ? { ...p, title: st.title } : p));
      slideRef.current = st.slide;
      setState({ slide: st.slide, totalSlides: st.totalSlides, slideData: st.slideData });
      if (st.totalSlides && st.pdfUrl && st.pdfUrl !== pdfUrlRef.current) {
        pdfUrlRef.current = st.pdfUrl;
        loadPdf(st.pdfUrl, 'teacher').then(setPdf).catch(() => setError(t('teacher.errPdfLoad')));
      }
      setView(st.totalSlides && isStarted(sessRef.current?.sessionId) ? 'present' : 'lobby');
    });
    s.on('counts', (c) => {
      setHistory((h) => ({ ...h, [c.slide]: { lost: c.lost, gotIt: c.gotIt } }));
      setCounts((prev) => (c.slide === slideRef.current ? c : { ...prev, present: c.present }));
    });
    s.on('alert', (a) => setAlert({ ...a, id: Date.now() }));
    s.on('caption', ({ text }) => setCaption(text));
    s.on('question', (q) => setQuestions((list) => [{ ...q, id: crypto.randomUUID() }, ...list].slice(0, 50)));
    s.on('session_ended', () => {
      sessionStorage.removeItem(SESSION_KEY);
      setView('ended');
    });
    s.on('error', ({ code }) => {
      if (code === 'bad_code' || code === 'forbidden') {
        sessionStorage.removeItem(SESSION_KEY);
        setSess(null);
        setError(t('teacher.errSessionGone'));
        setView('create');
      } else if (code === 'captions_failed') {
        setCaptionsError(true);
      }
    });
    return s;
  }, [t]);

  const join = useCallback((s) => {
    sessRef.current = s;
    setSess(s);
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
    const sock = ensureSocket();
    if (sock.connected) sock.emit('join', { sessionCode: s.code, role: 'teacher' });
  }, [ensureSocket]);

  /* ---------------------------------------------------------------- boot */
  useEffect(() => {
    let live = true;
    currentUser('teacher').catch(() => null).then((u) => {
      if (!live) return;
      setUser(u);
      if (!u) return setView('signin');
      const saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null');
      if (saved?.code) join(saved);
      else setView('create');
    });
    return () => { live = false; };
  }, [join]);

  useEffect(() => () => socketRef.current?.disconnect(), []);

  async function onSignIn() {
    setError('');
    try {
      const u = await signInTeacher();
      setUser(u);
      setView('create');
    } catch {
      setError(t('error.signIn'));
    }
  }

  async function onSignOut() {
    socketRef.current?.disconnect();
    socketRef.current = null;
    setSocket(null);
    sessionStorage.removeItem(SESSION_KEY);
    setSess(null);
    await signOut();
    setUser(null);
    setView('signin');
  }

  async function onCreate(title) {
    setError('');
    const res = await api('teacher', 'POST', '/api/sessions', { title });
    setHistory({});
    setQuestions([]);
    setPdf(null);
    pdfUrlRef.current = null;
    join({ sessionId: res.sessionId, code: res.sessionCode, title });
  }

  const stateRef = useRef(state);
  const historyRef = useRef(history);
  useEffect(() => { stateRef.current = state; }, [state]);
  useEffect(() => { historyRef.current = history; }, [history]);

  const goTo = useCallback((n) => {
    const st = stateRef.current;
    const target = Math.min(Math.max(1, n), Math.max(1, st.totalSlides));
    if (target === st.slide) return;
    socketRef.current?.emit('slide_change', { slide: target });
    slideRef.current = target;
    stateRef.current = { ...st, slide: target };
    setState(stateRef.current);
    setAlert(null);
    const c = historyRef.current[target] || { lost: 0, gotIt: 0 };
    setCounts((prev) => ({ ...prev, lost: c.lost, gotIt: c.gotIt }));
  }, []);

  /* -------------------------------------------------------------- render */
  return (
    <>
      <a className="skip-link" href="#main">{t('a11y.skip')}</a>
      <AnimatePresence mode="wait" initial={false}>
        {view === 'signin' && <SignIn key="signin" onSignIn={onSignIn} error={error} />}
        {view === 'create' && <Create key="create" user={user} onCreate={onCreate} onSignOut={onSignOut} error={error} setError={setError} />}
        {view === 'lobby' && sess && (
          <Lobby key="lobby" sess={sess} present={counts.present} online={online} onSignOut={onSignOut}
            totalSlides={state.totalSlides}
            onStart={() => { sessionStorage.setItem(startedKey(sess.sessionId), '1'); setView('present'); }}
            onUploaded={(localPdf) => { setPdf(localPdf); pdfUrlRef.current = `/api/sessions/${sess.sessionId}/pdf`; }} />
        )}
        {view === 'present' && sess && (
          <Present
            key="present" sess={sess} state={state} pdf={pdf} online={online} counts={counts} history={history}
            alert={alert} setAlert={setAlert} questions={questions} caption={caption} captionsError={captionsError}
            setCaptionsError={setCaptionsError} goTo={goTo} socket={socket} error={error}
          />
        )}
        {view === 'ended' && (
          <Ended key="ended" history={history} total={state.totalSlides}
            onNew={() => { setSess(null); setError(''); setView('create'); }} />
        )}
      </AnimatePresence>
    </>
  );
}

/* ================================================================ chrome */

function TopBar({ children, onSignOut }) {
  const { t } = useStrings();
  return (
    <header className="t-top">
      <Logo label={t('app.name')} />
      <div className="t-top-mid">{children}</div>
      <div className="t-top-actions">
        <DisplayMenu hint={t('teacher.shortcuts')} />
        {onSignOut && (
          <button type="button" className="btn ghost small" onClick={onSignOut}>
            <Icon name="logout" /> <span className="hide-sm">{t('teacher.signOut')}</span>
          </button>
        )}
      </div>
    </header>
  );
}

function Mesh() {
  return (
    <div className="mesh" aria-hidden="true">
      <motion.span className="blob b1" animate={{ x: [0, 60, 0], y: [0, 40, 0] }} transition={{ duration: 18, repeat: Infinity, ease: 'easeInOut' }} />
      <motion.span className="blob b2" animate={{ x: [0, -50, 0], y: [0, 30, 0] }} transition={{ duration: 22, repeat: Infinity, ease: 'easeInOut' }} />
      <motion.span className="blob b3" animate={{ x: [0, 30, 0], y: [0, -40, 0] }} transition={{ duration: 26, repeat: Infinity, ease: 'easeInOut' }} />
    </div>
  );
}

/* =============================================================== sign in */

function SignIn({ onSignIn, error }) {
  const { t } = useStrings();
  const [busy, setBusy] = useState(false);
  return (
    <Screen className="t-screen signin">
      <Mesh />
      <TopBar />
      <main id="main" tabIndex={-1} className="signin-main">
        <div className="signin-copy">
          <motion.p className="eyebrow" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.1 }}>{t('teacher.role')}</motion.p>
          <h1 className="display">{t('teacher.signInHeading')}</h1>
          <p className="lead">{t('teacher.signInText')}</p>
          <div className="signin-actions">
            <motion.button type="button" className="btn" whileTap={{ scale: 0.97 }} disabled={busy}
              onClick={async () => { setBusy(true); await onSignIn(); setBusy(false); }}>
              {busy ? <span className="spinner" aria-hidden="true" /> : <GoogleMark />}
              {t('teacher.signIn')}
            </motion.button>
          </div>
          {devMode && <p className="muted small-note">{t('teacher.devMode')}</p>}
          {error && <p className="error-text" role="alert">{error}</p>}
        </div>
        <DemoRadar />
      </main>
    </Screen>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.2-2.1 3.5-5.1 3.5-8.7z" />
      <path fill="#34A853" d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.2-4 1.2-3.1 0-5.7-2.1-6.6-4.9H1.4v3.1A12 12 0 0 0 12 24z" />
      <path fill="#FBBC05" d="M5.4 14.4a7.2 7.2 0 0 1 0-4.7V6.6h-4a12 12 0 0 0 0 10.9l4-3.1z" />
      <path fill="#EA4335" d="M12 4.8c1.7 0 3.3.6 4.5 1.8l3.4-3.4A12 12 0 0 0 1.4 6.6l4 3.1C6.3 6.9 8.9 4.8 12 4.8z" />
    </svg>
  );
}

/** Decorative product preview on the sign-in screen. */
function DemoRadar() {
  const bars = [0.1, 0.25, 0.15, 0.7, 0.35, 0.2, 0.1, 0.45];
  return (
    <motion.div className="demo card glass" aria-hidden="true" initial={{ opacity: 0, y: 30, rotate: -2 }} animate={{ opacity: 1, y: 0, rotate: 0 }} transition={{ ...softSpring, delay: 0.2 }}>
      <div className="demo-ring">
        <Ring lost={0.42} gotIt={0.38} size={150} />
        <div className="demo-ring-label"><strong>42%</strong><span>lost</span></div>
      </div>
      <div className="demo-bars">
        {bars.map((b, i) => (
          <motion.span key={i} className={b > 0.4 ? 'hot' : ''} initial={{ height: 4 }} animate={{ height: `${Math.max(8, b * 100)}%` }} transition={{ ...spring, delay: 0.4 + i * 0.06 }} />
        ))}
      </div>
    </motion.div>
  );
}

/* ================================================================ create */

function Create({ user, onCreate, onSignOut, error, setError }) {
  const { t } = useStrings();
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(false);
  async function submit(e) {
    e.preventDefault();
    if (!title.trim()) {
      setInvalid(true);
      document.getElementById('class-title')?.focus();
      return;
    }
    setBusy(true);
    try {
      await onCreate(title.trim());
    } catch (err) {
      setError(t(err.code === 'offline' ? 'error.offline' : 'error.generic'));
      setBusy(false);
    }
  }
  return (
    <Screen className="t-screen create">
      <Mesh />
      <TopBar onSignOut={onSignOut}>{user?.name && <span className="muted hide-sm">{user.name}</span>}</TopBar>
      <main id="main" tabIndex={-1} className="center-main">
        <motion.form className="create-card card glass" onSubmit={submit} initial={{ scale: 0.97 }} animate={{ scale: 1 }}>
          <h1 className="title-xl">{t('teacher.createHeading')}</h1>
          <div className="field">
            <label className="field-label" htmlFor="class-title">{t('teacher.titleLabel')}</label>
            <input id="class-title" className="input big" value={title} maxLength={120} autoComplete="off" autoFocus
              placeholder={t('teacher.titlePlaceholder')} aria-invalid={invalid || undefined} aria-describedby="title-hint"
              onChange={(e) => { setTitle(e.target.value); setInvalid(false); }} />
            <p className="field-hint" id="title-hint">{t('teacher.titleHint')}</p>
          </div>
          {error && <p className="error-text" role="alert">{error}</p>}
          <motion.button type="submit" className="btn block" disabled={busy} whileTap={{ scale: 0.98 }}>
            {busy && <span className="spinner" aria-hidden="true" />}{t('teacher.create')} <Icon name="right" />
          </motion.button>
        </motion.form>
      </main>
    </Screen>
  );
}

/* ================================================================= lobby */

function Lobby({ sess, present, online, onSignOut, onUploaded, totalSlides, onStart }) {
  const { t } = useStrings();
  const url = `${location.origin}/student/?code=${sess.code}`;
  const [qr, setQr] = useState('');
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [status, setStatus] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0b0b0f', light: '#ffffff' } })
      .then(setQr).catch(() => setQr(''));
  }, [url]);

  async function upload(file) {
    setErr('');
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) return setErr(t('teacher.errTooLarge'));
    setBusy(true);
    setStatus(t('teacher.analysing'));
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let local;
      try {
        local = await loadPdf(bytes.slice(), 'teacher');
      } catch {
        throw Object.assign(new Error('bad'), { code: 'bad_pdf' });
      }
      onUploaded(local);
      const form = new FormData();
      form.append('pages', String(local.numPages));
      form.append('pdf', file, file.name);
      const { totalSlides } = await api('teacher', 'POST', `/api/sessions/${sess.sessionId}/slides`, form);
      setStatus(t('teacher.analysed', { n: totalSlides }));
    } catch (e) {
      const map = {
        prompt_missing: 'teacher.errPromptMissing', bad_json: 'teacher.errGemini', gemini_failed: 'teacher.errGemini',
        too_large: 'teacher.errTooLarge', budget_exceeded: 'teacher.errBudget', bad_pdf: 'teacher.errBadPdf', offline: 'error.offline'
      };
      setStatus('');
      setErr(t(map[e.code] || 'error.generic'));
      setBusy(false);
    }
  }

  return (
    <Screen className="t-screen lobby">
      <TopBar onSignOut={onSignOut}><LivePill online={online} /></TopBar>
      <main id="main" tabIndex={-1} className="lobby-main">
        <section className="join-panel card" aria-labelledby="code-h">
          <p className="eyebrow">{sess.title}</p>
          <h1 id="code-h" className="sr-only">{t('teacher.codeHeading')}</h1>
          <div className="big-code" aria-label={`${t('teacher.codeHeading')}: ${sess.code.split('').join(' ')}`}>
            {sess.code.split('').map((c, i) => (
              <motion.span key={i} aria-hidden="true" initial={{ opacity: 0, y: 20, rotateX: -60 }} animate={{ opacity: 1, y: 0, rotateX: 0 }} transition={{ ...spring, delay: 0.05 * i }}>{c}</motion.span>
            ))}
          </div>
          <div className="join-row">
            <div className="qr" role="img" aria-label={t('teacher.qrAlt', { url })} dangerouslySetInnerHTML={{ __html: qr }} />
            <div className="join-meta">
              <p className="muted">{t('teacher.scan')}</p>
              <p className="join-url">{t('teacher.joinAt')} <a href={url} target="_blank" rel="noreferrer">{url.replace(/^https?:\/\//, '')}</a></p>
              <motion.p className="joined" key={present} initial={{ scale: 0.9, opacity: 0.4 }} animate={{ scale: 1, opacity: 1 }} role="status">
                <span className="joined-dot" aria-hidden="true" />{present === 1 ? t('teacher.studentsWaitingOne') : t('teacher.studentsWaiting', { n: present })}
              </motion.p>
            </div>
          </div>
        </section>

        {totalSlides > 0 ? (
          <ReadyPanel totalSlides={totalSlides} present={present} onStart={onStart} />
        ) : (
        <section className="upload-panel" aria-labelledby="upload-h">
          <h2 id="upload-h" className="title-l">{t('teacher.uploadHeading')}</h2>
          <p className="muted upload-sub">{t('teacher.lobbyHint')}</p>
          <motion.label
            htmlFor="pdf-input" className={`drop ${drag ? 'drag' : ''} ${busy ? 'busy' : ''}`}
            animate={{ scale: drag ? 1.02 : 1 }} transition={spring}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); if (!busy) upload(e.dataTransfer.files[0]); }}
          >
            <AnimatePresence mode="wait">
              {busy ? (
                <motion.div key="busy" className="drop-inner" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  <SlideStack reading />
                  <div className="drop-text">
                    <p className="drop-title">{t('teacher.analysing')}</p>
                    <p className="muted">{t('teacher.analysingHint')}</p>
                  </div>
                </motion.div>
              ) : (
                <motion.div key="idle" className="drop-inner" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  <SlideStack lifted={drag} />
                  <div className="drop-text">
                    <p className="drop-lead">{t('teacher.dropOr')}</p>
                    <span className="btn drop-btn" aria-hidden="true">{t('teacher.chooseFile')}</span>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
            <input id="pdf-input" ref={inputRef} type="file" accept="application/pdf,.pdf" className="sr-only" disabled={busy}
              aria-describedby="pdf-hint" aria-label={t('teacher.pdfLabel')} onChange={(e) => upload(e.target.files[0])} />
          </motion.label>
          <p className="sr-only" id="pdf-hint">{t('teacher.pdfHint')}</p>
          <div className="next-steps">
            <p className="next-h">{t('teacher.nextHeading')}</p>
            <ol>
              <li>{t('teacher.next1')}</li>
              <li>{t('teacher.next2')}</li>
              <li>{t('teacher.next3')}</li>
            </ol>
          </div>
          <p role="status" aria-live="polite" className="sr-only">{status}</p>
          {err && <p className="error-text" role="alert">{err}</p>}
        </section>
        )}
      </main>
    </Screen>
  );
}

function ReadyPanel({ totalSlides, present, onStart }) {
  const { t } = useStrings();
  const btnRef = useRef(null);
  useEffect(() => { btnRef.current?.focus(); }, []);
  return (
    <motion.section className="upload-panel ready-panel" aria-labelledby="ready-h"
      initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring}>
      <h2 id="ready-h" className="title-l">{t('teacher.readyHeading')}</h2>
      <p className="muted upload-sub">{t('teacher.readyHint')}</p>
      <div className="ready-card">
        <SlideStack />
        <div className="drop-text">
          <p className="drop-title"><Icon name="check" /> {t('teacher.slidesReady', { n: totalSlides })}</p>
          <p className="muted">{t('teacher.slidesReadySub')}</p>
        </div>
      </div>
      <div className="start-row">
        <p className="start-count" role="status">
          <span className="joined-dot" aria-hidden="true" />
          {present === 1 ? t('teacher.studentsWaitingOne') : t('teacher.studentsWaiting', { n: present })}
        </p>
        <motion.button ref={btnRef} type="button" className="btn start-btn" onClick={onStart} whileTap={{ scale: 0.97 }}>
          {t('teacher.startClass')} <Icon name="right" />
        </motion.button>
      </div>
    </motion.section>
  );
}

/* A small stack of paper slides: reads as "your lecture", not as a generic upload icon. */
function SlideStack({ lifted = false, reading = false }) {
  return (
    <svg className="slide-stack" viewBox="0 0 120 92" width="120" height="92" aria-hidden="true">
      <rect x="22" y="6" width="84" height="58" rx="6" className="sheet back" transform="rotate(6 64 35)" />
      <rect x="16" y="12" width="84" height="58" rx="6" className="sheet mid" transform="rotate(-4 58 41)" />
      <motion.g animate={reading ? { y: [0, -5, 0] } : { y: lifted ? -8 : 0 }}
        transition={reading ? { duration: 1.6, repeat: Infinity, ease: 'easeInOut' } : spring}>
        <rect x="10" y="22" width="88" height="60" rx="6" className="sheet front" />
        <rect x="20" y="32" width="40" height="7" rx="3.5" className="ink-accent" />
        <rect x="20" y="46" width="66" height="4" rx="2" className="ink" />
        <rect x="20" y="55" width="58" height="4" rx="2" className="ink" />
        <rect x="20" y="64" width="44" height="4" rx="2" className="ink" />
      </motion.g>
    </svg>
  );
}

/* =============================================================== present */

function Ring({ lost, gotIt, size = 200 }) {
  const r1 = 44;
  const r2 = 33;
  const c1 = 2 * Math.PI * r1;
  const c2 = 2 * Math.PI * r2;
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className="ring-svg" aria-hidden="true">
      <circle cx="50" cy="50" r={r1} className="ring-track" />
      <circle cx="50" cy="50" r={r2} className="ring-track" />
      <motion.circle cx="50" cy="50" r={r1} className="ring-lost" strokeDasharray={c1}
        initial={false} animate={{ strokeDashoffset: c1 * (1 - Math.min(1, lost)) }} transition={softSpring} />
      <motion.circle cx="50" cy="50" r={r2} className="ring-ok" strokeDasharray={c2}
        initial={false} animate={{ strokeDashoffset: c2 * (1 - Math.min(1, gotIt)) }} transition={softSpring} />
    </svg>
  );
}

function Present({ sess, state, pdf, online, counts, history, alert, setAlert, questions, caption, captionsError, setCaptionsError, goTo, socket, error }) {
  const { t } = useStrings();
  const { slide, totalSlides } = state;
  const [confirming, setConfirming] = useState(false);
  const lostPct = counts.present ? counts.lost / counts.present : 0;
  const okPct = counts.present ? counts.gotIt / counts.present : 0;

  useEffect(() => {
    const onKey = (e) => {
      if (isTyping(e) || confirming) return;
      if (e.key === ' ' && e.target.tagName === 'BUTTON') return;
      const map = { ArrowRight: 1, PageDown: 1, ' ': 1, ArrowLeft: -1, PageUp: -1 };
      if (e.key in map) { e.preventDefault(); goTo(slide + map[e.key]); }
      else if (e.key === 'Home') { e.preventDefault(); goTo(1); }
      else if (e.key === 'End') { e.preventDefault(); goTo(totalSlides); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [goTo, slide, totalSlides, confirming]);

  return (
    <Screen className="t-screen present">
      <header className="t-top">
        <Logo label={t('app.name')} />
        <div className="t-top-mid">
          <span className="class-name">{sess.title}</span>
          <span className="code-chip" aria-label={`${t('teacher.codeHeading')}: ${sess.code.split('').join(' ')}`}>{sess.code}</span>
          <LivePill online={online} />
        </div>
        <div className="t-top-actions">
          <DisplayMenu hint={t('teacher.shortcuts')} />
          <motion.button type="button" className="btn danger small" whileTap={{ scale: 0.96 }} onClick={() => setConfirming(true)}>{t('teacher.end')}</motion.button>
        </div>
      </header>

      <AlertToast alert={alert} onClose={() => setAlert(null)} />

      <main id="main" tabIndex={-1} className="present-main">
        <h1 className="sr-only">{t('teacher.presentHeading')}</h1>
        <section className="stage">
          {error && <p className="error-text" role="alert">{error}</p>}
          <div className="stage-frame">
            {pdf && <SlideCanvas pdf={pdf} slide={slide} label={t('student.slideAlt', { n: slide, title: state.slideData?.title || '' })} />}
            <button type="button" className="stage-hit left" aria-label={t('teacher.prev')} disabled={slide <= 1} onClick={() => goTo(slide - 1)}><Icon name="left" size={28} /></button>
            <button type="button" className="stage-hit right" aria-label={t('teacher.next')} disabled={slide >= totalSlides} onClick={() => goTo(slide + 1)}><Icon name="right" size={28} /></button>
          </div>
          <nav className="stage-nav" aria-label={t('teacher.slideNav')}>
            <motion.button type="button" className="btn tinted icon" aria-label={t('teacher.prev')} aria-keyshortcuts="ArrowLeft" disabled={slide <= 1} onClick={() => goTo(slide - 1)} whileTap={{ scale: 0.92 }}><Icon name="left" /></motion.button>
            <p className="stage-pos" aria-live="polite">{t('student.slidePos', { n: slide, total: totalSlides })}</p>
            <motion.button type="button" className="btn tinted icon" aria-label={t('teacher.next')} aria-keyshortcuts="ArrowRight" disabled={slide >= totalSlides} onClick={() => goTo(slide + 1)} whileTap={{ scale: 0.92 }}><Icon name="right" /></motion.button>
          </nav>
          <Timeline total={totalSlides} current={slide} history={history} present={counts.present} goTo={goTo} />
        </section>

        <aside className="side">
          <section className="card side-card radar" aria-labelledby="radar-h">
            <div className="side-head">
              <h2 id="radar-h" className="eyebrow">{t('radar.heading')}</h2>
              <span className="muted small">{t('radar.slide')} {slide}</span>
            </div>
            <div className="radar-body">
              <div className="radar-ring">
                <Ring lost={lostPct} gotIt={okPct} size={176} />
                <div className="radar-center">
                  <AnimatedNumber value={counts.present} className="radar-num" />
                  <span className="muted small">{t('radar.present')}</span>
                </div>
              </div>
              <dl className="radar-legend">
                <div className="lg lost"><dt><i />{t('radar.lost')}</dt><dd><AnimatedNumber value={counts.lost} /></dd></div>
                <div className="lg ok"><dt><i />{t('radar.gotIt')}</dt><dd><AnimatedNumber value={counts.gotIt} /></dd></div>
              </dl>
              <p className="sr-only" role="status">{`${t('radar.present')} ${counts.present}, ${t('radar.lost')} ${counts.lost}, ${t('radar.gotIt')} ${counts.gotIt}`}</p>
            </div>
          </section>

          <MicCard socket={socket} caption={caption} captionsError={captionsError} setCaptionsError={setCaptionsError} />

          <section className="card side-card questions" aria-labelledby="q-h">
            <div className="side-head">
              <h2 id="q-h" className="eyebrow">{t('teacher.questionsHeading')}</h2>
              {questions.length > 0 && <span className="badge">{questions.length}</span>}
            </div>
            {questions.length === 0 ? (
              <p className="muted small q-empty">{t('teacher.noQuestions')}</p>
            ) : (
              <ol className="q-list" aria-live="polite" aria-relevant="additions">
                <AnimatePresence initial={false}>
                  {questions.map((q) => (
                    <motion.li key={q.id} layout initial={{ opacity: 0, x: 24, scale: 0.96 }} animate={{ opacity: 1, x: 0, scale: 1 }} transition={spring}>
                      <span className="q-slide">{t('radar.slide')} {q.slide}</span>
                      <p>{q.text}</p>
                    </motion.li>
                  ))}
                </AnimatePresence>
              </ol>
            )}
          </section>
        </aside>
      </main>

      <AnimatePresence>
        {confirming && <ConfirmEnd onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); socket?.emit('end_session', {}); }} />}
      </AnimatePresence>
    </Screen>
  );
}

function Timeline({ total, current, history, present, goTo }) {
  const { t } = useStrings();
  if (!total) return null;
  return (
    <section className="timeline" aria-labelledby="tl-h">
      <div className="tl-head">
        <h2 id="tl-h" className="eyebrow">{t('teacher.timeline')}</h2>
        <span className="muted small">{t('teacher.timelineHint')}</span>
      </div>
      <div className="tl-bars">
        {Array.from({ length: total }, (_, i) => {
          const n = i + 1;
          const h = history[n] || { lost: 0, gotIt: 0 };
          const denom = Math.max(present, h.lost + h.gotIt, 1);
          const lost = h.lost / denom;
          const ok = h.gotIt / denom;
          return (
            <button key={n} type="button" className={`tl-bar ${n === current ? 'current' : ''} ${lost >= 0.3 ? 'hot' : ''}`}
              aria-label={`${t('radar.slide')} ${n}: ${t('radar.lost')} ${h.lost}, ${t('radar.gotIt')} ${h.gotIt}`}
              aria-current={n === current ? 'true' : undefined} onClick={() => goTo(n)}>
              <span className="tl-stack" aria-hidden="true">
                <motion.span className="tl-ok" initial={false} animate={{ height: `${ok * 100}%` }} transition={softSpring} />
                <motion.span className="tl-lost" initial={false} animate={{ height: `${lost * 100}%` }} transition={softSpring} />
              </span>
              <span className="tl-n" aria-hidden="true">{n}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function AlertToast({ alert, onClose }) {
  const { t } = useStrings();
  useEffect(() => {
    if (!alert) return undefined;
    const id = setTimeout(onClose, 15000);
    return () => clearTimeout(id);
  }, [alert, onClose]);
  return (
    <div className="toast-wrap" role="alert" aria-live="assertive">
      <AnimatePresence>
        {alert && (
          <motion.div key={alert.id} className="alert-toast" initial={{ opacity: 0, y: -40, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -24, scale: 0.95 }} transition={spring}>
            <motion.span className="alert-pulse" aria-hidden="true" animate={{ scale: [1, 1.6], opacity: [0.6, 0] }} transition={{ duration: 1.4, repeat: Infinity }} />
            <span className="alert-dot" aria-hidden="true" />
            <div className="alert-text">
              <strong>{t('teacher.alert', { pct: Math.round(alert.lostPct * 100), n: alert.slide, title: alert.title || '' })}</strong>
              <span>{alert.title ? `${alert.title} · ` : ''}{t('teacher.alertHint')}</span>
            </div>
            <button type="button" className="btn icon small alert-close" aria-label={t('teacher.dismiss')} onClick={onClose}><Icon name="x" /></button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function MicCard({ socket, caption, captionsError, setCaptionsError }) {
  const { t } = useStrings();
  const [on, setOn] = useState(false);
  const [msg, setMsg] = useState('');
  const [level, setLevel] = useState(0);
  const stopRef = useRef(null);

  const stop = useCallback(async () => {
    const s = stopRef.current;
    stopRef.current = null;
    setOn(false);
    setLevel(0);
    if (s) await s().catch(() => {});
  }, []);

  useEffect(() => () => { stopRef.current?.(); }, []);
  useEffect(() => {
    // Stop the mic cleanly when the class ends (the socket is told by the server).
    if (!socket) return undefined;
    const onEnd = () => { stop(); };
    socket.on('session_ended', onEnd);
    return () => socket.off('session_ended', onEnd);
  }, [socket, stop]);

  async function toggle() {
    if (on) {
      await stop();
      setMsg(t('teacher.micOff'));
      return;
    }
    setCaptionsError(false);
    try {
      stopRef.current = await startMic((buf, lvl) => {
        if (socket?.connected) socket.emit('audio_chunk', buf);
        setLevel(lvl);
      });
      setOn(true);
      setMsg(t('teacher.micOn'));
    } catch {
      setMsg(t('teacher.micDenied'));
    }
  }

  const bars = useMemo(() => [0.5, 0.8, 1, 0.7, 0.45], []);
  return (
    <section className="card side-card mic" aria-labelledby="mic-h">
      <div className="side-head"><h2 id="mic-h" className="eyebrow">{t('teacher.captionsHeading')}</h2></div>
      <div className="mic-row">
        <motion.button type="button" className={`mic-btn ${on ? 'on' : ''}`} aria-pressed={on} onClick={toggle} whileTap={{ scale: 0.92 }}>
          <Icon name="mic" size={22} />
          <span>{on ? t('teacher.micStop') : t('teacher.micStart')}</span>
        </motion.button>
        <div className="meter" aria-hidden="true">
          {bars.map((b, i) => (
            <motion.span key={i} animate={{ scaleY: on ? Math.max(0.15, Math.min(1, level * 3 * b)) : 0.15 }} transition={{ type: 'spring', stiffness: 600, damping: 30 }} />
          ))}
        </div>
      </div>
      <p className="muted small" role="status" aria-live="polite">{captionsError ? t('teacher.micFailed') : msg}</p>
      <AnimatePresence mode="wait">
        {caption && (
          <motion.p key={caption.slice(0, 12)} className="caption-preview" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>“{caption}”</motion.p>
        )}
      </AnimatePresence>
    </section>
  );
}

function ConfirmEnd({ onCancel, onConfirm }) {
  const { t } = useStrings();
  const confirmRef = useRef(null);
  const boxRef = useRef(null);
  useEffect(() => {
    const prev = document.activeElement;
    confirmRef.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') onCancel();
      if (e.key === 'Tab') {
        const f = boxRef.current.querySelectorAll('button');
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [onCancel]);
  return (
    <motion.div className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onCancel}>
      <motion.div ref={boxRef} className="dialog card" role="dialog" aria-modal="true" aria-labelledby="end-h"
        initial={{ scale: 0.92, y: 20, opacity: 0 }} animate={{ scale: 1, y: 0, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
        onClick={(e) => e.stopPropagation()}>
        <h2 id="end-h" className="title-l">{t('teacher.endConfirm')}</h2>
        <div className="dialog-actions">
          <button type="button" className="btn tinted" onClick={onCancel}>{t('teacher.cancel')}</button>
          <button type="button" ref={confirmRef} className="btn danger" onClick={onConfirm}>{t('teacher.end')}</button>
        </div>
      </motion.div>
    </motion.div>
  );
}

/* ================================================================= ended */

function Ended({ history, total, onNew }) {
  const { t } = useStrings();
  const ref = useRef(null);
  useEffect(() => { ref.current?.focus(); }, []);
  const top = Object.entries(history)
    .map(([n, h]) => ({ n: Number(n), ...h }))
    .filter((h) => h.lost > 0)
    .sort((a, b) => b.lost - a.lost)
    .slice(0, 3);
  const max = Math.max(1, ...top.map((h) => h.lost));
  return (
    <Screen className="t-screen ended-t">
      <Mesh />
      <TopBar />
      <main id="main" className="center-main">
        <div className="create-card card glass">
          <h1 className="title-xl" ref={ref} tabIndex={-1}>{t('teacher.endedHeading')}</h1>
          <p className="lead">{t('teacher.endedText')}</p>
          {top.length > 0 && (
            <div className="top-slides">
              <p className="eyebrow">{t('teacher.timeline')}</p>
              <ul>
                {top.map((h, i) => (
                  <li key={h.n}>
                    <span>{t('radar.slide')} {h.n}<span className="muted"> / {total}</span></span>
                    <span className="top-bar" aria-hidden="true"><motion.i initial={{ width: 0 }} animate={{ width: `${(h.lost / max) * 100}%` }} transition={{ ...softSpring, delay: 0.2 + i * 0.1 }} /></span>
                    <strong>{h.lost} {t('radar.lost')}</strong>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <button type="button" className="btn block" onClick={onNew}>{t('teacher.newClass')}</button>
        </div>
      </main>
    </Screen>
  );
}
