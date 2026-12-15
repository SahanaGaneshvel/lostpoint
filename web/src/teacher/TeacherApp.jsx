import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import QRCode from 'qrcode';
import { openProjector, projectorChannel } from './Projector.jsx';
import { useStrings, usePageTitle } from '../lib/i18n.jsx';
import { isTyping } from '../lib/a11y.js';
import {
  api, connectSocket, currentUser, devMode, loadPdf, signInTeacher, signOut, startMic
} from '../lib/client.js';
import {
  AnimatedNumber, DisplayMenu, Icon, LivePill, Logo, RevealHeading, Screen, SlideCanvas, spring, softSpring
} from '../ui/components.jsx';
import { BOARD_THEMES, BoardEditor, PEN_SIZES, TEXT_SIZES, TOOLS, TOOL_KEYS, boardPng } from '../ui/board.jsx';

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
  const [state, setState] = useState({ slide: 1, totalSlides: 0, slideData: null, board: null });
  // Board classes: page number -> strokes. Arrays are drawn into in place; setBoardPages is for new pages.
  const [boardPages, setBoardPages] = useState({});
  const [boardVer, setBoardVer] = useState(0);
  const [ending, setEnding] = useState(false);
  const [captureCount, setCaptureCount] = useState(0);
  const [pdf, setPdf] = useState(null);
  const [online, setOnline] = useState(true);
  const [counts, setCounts] = useState({ lost: 0, gotIt: 0, present: 0 });
  const [history, setHistory] = useState({}); // slide -> {lost, gotIt}
  const [titles, setTitles] = useState({}); // slide -> title, learned as the teacher moves through the deck
  const [alert, setAlert] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [caption, setCaption] = useState('');
  const [captionsError, setCaptionsError] = useState(false);
  const socketRef = useRef(null);
  const [socket, setSocket] = useState(null);
  const sessRef = useRef(null);
  const pdfUrlRef = useRef(null);
  const slideRef = useRef(1);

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
      setState({ slide: st.slide, totalSlides: st.totalSlides, slideData: st.slideData, board: st.board || null });
      if (st.board) setCaptureCount(st.captures || 0);
      if (st.boardPage) {
        setBoardPages((pages) => ({ ...pages, [st.boardPage.page]: st.boardPage.strokes }));
        setBoardVer((v) => v + 1);
      }
      if (st.slideTitles?.length) setTitles(Object.fromEntries(st.slideTitles.map((x) => [x.slide, x.title])));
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
    s.on('slide_info', ({ slide, slideData, slideTitles }) => {
      if (slideTitles?.length) setTitles(Object.fromEntries(slideTitles.map((x) => [x.slide, x.title])));
      setState((p) => (p.slide === slide ? { ...p, slideData } : p));
    });
    s.on('capture_added', (c) => setCaptureCount((n) => Math.max(n, c.n)));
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
    setBoardPages({});
    setEnding(false);
    setCaptureCount(0);
    setPdf(null);
    pdfUrlRef.current = null;
    join({ sessionId: res.sessionId, code: res.sessionCode, title });
  }

  const stateRef = useRef(state);
  const historyRef = useRef(history);
  const boardPagesRef = useRef(boardPages);
  const describeRef = useRef(null);
  useEffect(() => { stateRef.current = state; }, [state]);
  useEffect(() => { historyRef.current = history; }, [history]);
  useEffect(() => { boardPagesRef.current = boardPages; }, [boardPages]);

  const goTo = useCallback((n) => {
    const st = stateRef.current;
    const target = Math.min(Math.max(1, n), Math.max(1, st.totalSlides));
    if (target === st.slide) return;
    if (st.board) {
      describeRef.current?.(st.slide);
      if (!boardPagesRef.current[target]) {
        // Not drawn in this browser (e.g. after a reload): start empty, then fill from the server.
        const local = [];
        boardPagesRef.current = { ...boardPagesRef.current, [target]: local };
        setBoardPages(boardPagesRef.current);
        socketRef.current?.emitWithAck('board_get', { page: target }).then(({ strokes }) => {
          if (local.length || !strokes?.length) return;
          local.push(...strokes);
          setBoardVer((v) => v + 1);
        }).catch(() => {});
      }
    }
    socketRef.current?.emit('slide_change', { slide: target });
    slideRef.current = target;
    stateRef.current = { ...st, slide: target };
    setState(stateRef.current);
    setAlert(null);
    const c = historyRef.current[target] || { lost: 0, gotIt: 0 };
    setCounts((prev) => ({ ...prev, lost: c.lost, gotIt: c.gotIt }));
  }, []);

  /* ---------------------------------------------------------------- board */
  // Each page is described by Gemini from a picture of it when the teacher moves on, after a
  // pause in drawing, and before the class ends, so students get "About this slide" and the
  // recap job has text for every page.
  const editsRef = useRef({}); // page -> number of edits
  const describedRef = useRef({}); // page -> edits count when last described
  const idleRef = useRef(0);
  const describe = useCallback(async (page) => {
    const st = stateRef.current;
    const s = sessRef.current;
    const strokes = boardPagesRef.current[page];
    if (!st.board || !s || !strokes?.length) return;
    const edits = editsRef.current[page] || 0;
    if (describedRef.current[page] === edits) return;
    describedRef.current[page] = edits;
    try {
      const form = new FormData();
      form.append('image', await boardPng(st.board, strokes), `page-${page}.png`);
      await api('teacher', 'POST', `/api/sessions/${s.sessionId}/board/${page}/describe`, form);
    } catch {
      delete describedRef.current[page]; // try again next time
    }
  }, []);
  useEffect(() => { describeRef.current = describe; }, [describe]);
  const markEdited = useCallback(() => {
    const page = slideRef.current;
    editsRef.current[page] = (editsRef.current[page] || 0) + 1;
    clearTimeout(idleRef.current);
    idleRef.current = setTimeout(() => describe(page), 12000);
  }, [describe]);
  useEffect(() => () => clearTimeout(idleRef.current), []);

  const startBoard = useCallback(async (color) => {
    const s = sessRef.current;
    await api('teacher', 'POST', `/api/sessions/${s.sessionId}/board`, { color });
  }, []);
  const boardOps = useMemo(() => ({
    chunk: (stroke) => {
      socketRef.current?.emit('board_draw', { page: slideRef.current, stroke });
      sendProjectorBoardRef.current?.();
    },
    strokeEnd: () => markEdited(),
    undo: () => {
      const page = slideRef.current;
      const strokes = boardPagesRef.current[page];
      if (!strokes?.length) return;
      strokes.pop();
      socketRef.current?.emit('board_undo', { page });
      setBoardVer((v) => v + 1);
      markEdited();
    },
    clear: () => {
      const page = slideRef.current;
      if (!boardPagesRef.current[page]?.length) return;
      setBoardPages((pages) => ({ ...pages, [page]: [] }));
      socketRef.current?.emit('board_clear', { page });
      setBoardVer((v) => v + 1);
      markEdited();
    },
    capture: async () => {
      const page = slideRef.current;
      const st = stateRef.current;
      const form = new FormData();
      form.append('image', await boardPng(st.board, boardPagesRef.current[page] || []), `page-${page}.png`);
      const c = await api('teacher', 'POST', `/api/sessions/${sessRef.current.sessionId}/board/${page}/capture`, form);
      setCaptureCount(c.n);
      describe(page); // a capture is a moment worth describing for students now
      return c;
    },
    addPage: () => {
      describe(slideRef.current);
      socketRef.current?.emit('board_add_page', {});
    }
  }), [describe, markEdited]);

  const endClass = useCallback(async () => {
    setEnding(true);
    if (stateRef.current.board) {
      clearTimeout(idleRef.current);
      const pages = Object.keys(boardPagesRef.current).map(Number);
      await Promise.race([Promise.all(pages.map((p) => describe(p))), new Promise((r) => setTimeout(r, 30000))]);
    }
    socketRef.current?.emit('end_session', {});
  }, [describe]);

  /* ----------------------------------------------------- projector window */
  // The projector window (Projector.jsx) shows only the slide; this window keeps the dashboard.
  const chanRef = useRef(null);
  const projRef = useRef({});
  useEffect(() => { projRef.current = { sess, view, state, pdf, present: counts.present, boardPages }; });
  const sendProjectorBoardRef = useRef(null);
  const sendProjectorState = useCallback(() => {
    const { sess: s, view: v, state: st, present } = projRef.current;
    if (!chanRef.current || !s) return;
    chanRef.current.postMessage({
      type: 'state',
      state: {
        slide: st.slide, totalSlides: st.totalSlides, started: v === 'present', ended: v === 'ended', board: st.board,
        code: s.code, title: s.title, joinUrl: `${location.origin}/student/?code=${s.code}`, present
      }
    });
  }, []);
  const sendProjectorPdf = useCallback(async () => {
    const { pdf: doc } = projRef.current;
    if (!chanRef.current || !doc) return;
    const bytes = await doc.getData();
    chanRef.current?.postMessage({ type: 'pdf', key: `${doc.fingerprints?.[0] || ''}:${doc.numPages}`, bytes: bytes.buffer });
  }, []);
  const sendProjectorBoard = useCallback(() => {
    const { state: st, boardPages: pages } = projRef.current;
    if (!chanRef.current || !st?.board) return;
    chanRef.current.postMessage({ type: 'board', color: st.board, page: st.slide, strokes: pages?.[st.slide] || [] });
  }, []);
  useEffect(() => { sendProjectorBoardRef.current = sendProjectorBoard; }, [sendProjectorBoard]);
  useEffect(() => { sendProjectorBoard(); }, [state.slide, state.board, boardVer, boardPages, sendProjectorBoard]);
  useEffect(() => {
    if (!sess?.sessionId) return undefined;
    const ch = new BroadcastChannel(projectorChannel(sess.sessionId));
    chanRef.current = ch;
    ch.onmessage = (e) => {
      const m = e.data || {};
      if (m.type === 'hello') { sendProjectorState(); sendProjectorPdf(); sendProjectorBoard(); }
      if (m.type === 'nav' && projRef.current.view === 'present') goTo(stateRef.current.slide + (m.delta || 0));
    };
    return () => { ch.close(); chanRef.current = null; };
  }, [sess?.sessionId, sendProjectorState, sendProjectorPdf, sendProjectorBoard, goTo]);
  useEffect(() => { sendProjectorState(); }, [view, state.slide, state.totalSlides, counts.present, sess?.title, sendProjectorState]);
  useEffect(() => { sendProjectorPdf(); }, [pdf, sendProjectorPdf]);
  const onProjector = useCallback(() => { if (sess) openProjector(sess.sessionId); }, [sess]);

  /* -------------------------------------------------------------- render */
  return (
    <>
      <a className="skip-link" href="#main">{t('a11y.skip')}</a>
      <AnimatePresence mode="wait" initial={false}>
        {view === 'signin' && <SignIn key="signin" onSignIn={onSignIn} error={error} />}
        {view === 'create' && <Create key="create" user={user} onCreate={onCreate} onSignOut={onSignOut} error={error} setError={setError} />}
        {view === 'lobby' && sess && (
          <Lobby key="lobby" sess={sess} present={counts.present} online={online} onSignOut={onSignOut} onProjector={onProjector}
            totalSlides={state.totalSlides} board={state.board} onBoard={startBoard}
            onStart={() => { sessionStorage.setItem(startedKey(sess.sessionId), '1'); setView('present'); }}
            onUploaded={(localPdf) => { setPdf(localPdf); pdfUrlRef.current = `/api/sessions/${sess.sessionId}/pdf`; }} />
        )}
        {view === 'present' && sess && (
          <Present
            key="present" sess={sess} state={state} pdf={pdf} online={online} counts={counts} history={history} titles={titles} onProjector={onProjector}
            alert={alert} setAlert={setAlert} questions={questions} caption={caption} captionsError={captionsError}
            setCaptionsError={setCaptionsError} goTo={goTo} socket={socket} error={error}
            boardStrokes={state.board ? boardPages[state.slide] || null : null} boardVer={boardVer} boardOps={boardOps}
            onEnd={endClass} ending={ending} captureCount={captureCount}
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

/* =============================================================== sign in */

function SignIn({ onSignIn, error }) {
  const { t } = useStrings();
  const [busy, setBusy] = useState(false);
  return (
    <Screen className="t-screen signin">
      <main id="main" tabIndex={-1} className="signin-main">
        <div className="signin-form">
          <div className="signin-top"><Logo label={t('app.name')} /><DisplayMenu hint={t('teacher.shortcuts')} /></div>
          <div className="signin-copy">
            <RevealHeading className="signin-h" text={t('teacher.signInHeading')} />
            <p className="signin-lead">{t('teacher.signInText')}</p>
          </div>
          <div className="signin-box">
            <motion.button type="button" className="btn block google-btn" whileTap={{ scale: 0.98 }} disabled={busy}
              onClick={async () => { setBusy(true); await onSignIn(); setBusy(false); }}>
              {busy ? <span className="spinner" aria-hidden="true" /> : <GoogleMark />}
              {t('teacher.signIn')}
            </motion.button>
            <p className="signin-note">{t('teacher.signInNote')}</p>
            {devMode && <p className="muted small-note">{t('teacher.devMode')}</p>}
            {error && <p className="error-text" role="alert">{error}</p>}
          </div>
          <p className="signin-student">{t('teacher.studentLinkLead')} <a href="/student/">{t('teacher.studentLink')}</a></p>
        </div>
        <ProductFilm />
      </main>
    </Screen>
  );
}

/*
 * A short looping "film" of the real product, drawn with the app's own components' look:
 * a student taps I'm lost → the teacher's dashboard reacts → the student gets a Tamil recap.
 * Decorative only (aria-hidden); with reduced motion it holds on the dashboard frame.
 */
const FILM = [
  { phone: 'live', lost: 1, tap: false, caption: 'To delete a node with two children, we first find…' },
  { phone: 'live', lost: 1, tap: true, caption: '…its in-order successor, the smallest value on the right.' },
  { phone: 'live', lost: 6, tap: false, caption: 'Then we copy that value up and delete the successor.' },
  { phone: 'live', lost: 9, tap: false, caption: 'Then we copy that value up and delete the successor.' },
  { phone: 'recap', lost: 9, tap: false, caption: '' },
  { phone: 'recap', lost: 9, tap: false, caption: '' }
];

function ProductFilm() {
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [step, setStep] = useState(reduce ? 3 : 0);
  useEffect(() => {
    if (reduce) return undefined;
    const id = setInterval(() => setStep((n) => (n + 1) % FILM.length), 2200);
    return () => clearInterval(id);
  }, [reduce]);
  const f = FILM[step];
  const present = 24;
  const got = Math.min(present - f.lost, 5 + step);
  const high = f.lost / present >= 0.3;
  return (
    <div className="film" aria-hidden="true">
      <p className="film-title">A lecture with Raise</p>
      <div className="film-stage">
        <div className="film-laptop">
          <div className="fl-bar"><span /><span /><span /><em>raiseclass.duckdns.org/teacher</em></div>
          <div className="fl-body">
            <div className="fl-slide">
              <p className="fs-kicker">CS201 · Binary search trees</p>
              <p className="fs-title">Deletion: three cases</p>
              <ol className="fs-cases">
                <li>Leaf node: just remove it</li>
                <li>One child: link the child up</li>
                <li>Two children: swap with in-order successor</li>
              </ol>
              <div className="fs-tree">
                <i style={{ left: '46%', top: 0 }}>50</i>
                <i style={{ left: '22%', top: '42%' }}>30</i>
                <i style={{ left: '70%', top: '42%' }}>70</i>
                <i style={{ left: '58%', top: '84%' }} className="hl">60</i>
                <i style={{ left: '82%', top: '84%' }}>80</i>
              </div>
              <AnimatePresence mode="wait">
                {f.caption && (
                  <motion.p key={f.caption} className="fs-caption" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                    {f.caption}
                  </motion.p>
                )}
              </AnimatePresence>
            </div>
            <div className={`fl-now ${high ? 'high' : ''}`}>
              <p className="fn-h">Right now · Slide 6</p>
              <p className="fn-s"><motion.strong key={f.lost} initial={{ opacity: 0.3 }} animate={{ opacity: 1 }}>{f.lost} of {present}</motion.strong> students are lost</p>
              <div className="fn-bar">
                <motion.span className="lost" animate={{ width: `${(f.lost / present) * 100}%` }} transition={softSpring} />
                <motion.span className="ok" animate={{ width: `${(got / present) * 100}%` }} transition={softSpring} />
              </div>
              <AnimatePresence>
                {high && (
                  <motion.p className="fn-tip" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
                    Try explaining it another way.
                  </motion.p>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>

        <motion.div className="film-phone" animate={{ y: [0, -4, 0] }} transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}>
          <div className="fp-notch" />
          <AnimatePresence mode="wait">
            {f.phone === 'live' ? (
              <motion.div key="live" className="fp-screen" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <p className="fp-k">Slide 6 of 8</p>
                <div className="fp-slide"><span /><span /><span /></div>
                <p className="fp-about">About this slide</p>
                <p className="fp-text">Three ways to delete a node, depending on how many children it has.</p>
                <div className="fp-dock">
                  <motion.span className="fp-lost" animate={f.tap ? { scale: [1, 0.92, 1] } : { scale: 1 }} transition={{ duration: 0.4 }}>
                    I'm lost
                    <AnimatePresence>{f.tap && <motion.i className="fp-ripple" initial={{ scale: 0, opacity: 0.6 }} animate={{ scale: 3, opacity: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.9 }} />}</AnimatePresence>
                  </motion.span>
                  <span className="fp-got">Got it</span>
                </div>
              </motion.div>
            ) : (
              <motion.div key="recap" className="fp-screen recap" lang="ta" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }}>
                <p className="fp-k">உங்கள் ரீகேப்</p>
                <p className="fp-rt">ஸ்லைடு 6 · நீக்குதல் (deletion)</p>
                <p className="fp-text">இரண்டு குழந்தைகள் உள்ள node-ஐ நீக்க, வலது பக்கத்தில் உள்ள சிறிய மதிப்பை (in-order successor) மேலே கொண்டு வாருங்கள்.</p>
                <span className="fp-listen">▶ கேளுங்கள்</span>
                <span className="fp-dl">Download notes</span>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      </div>
      <div className="film-steps">
        {['Student taps', 'Teacher sees it', 'Recap in Tamil'].map((label, i) => {
          const active = (i === 0 && step <= 1) || (i === 1 && (step === 2 || step === 3)) || (i === 2 && step >= 4);
          return <span key={label} className={active ? 'on' : ''}>{label}</span>;
        })}
      </div>
    </div>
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
      <TopBar onSignOut={onSignOut}>{user?.name && <span className="muted hide-sm">{user.name}</span>}</TopBar>
      <main id="main" tabIndex={-1} className="center-main">
        <div className="create-wrap">
        <Steps current={1} />
        <motion.form className="create-card card glass" onSubmit={submit} initial={{ scale: 0.97 }} animate={{ scale: 1 }}>
          <RevealHeading className="title-xl" text={t('teacher.createHeading')} />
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
        </div>
      </main>
    </Screen>
  );
}

/* ================================================================= lobby */

function Lobby({ sess, present, online, onSignOut, onUploaded, totalSlides, onStart, onProjector, board, onBoard }) {
  const { t } = useStrings();
  const url = `${location.origin}/student/?code=${sess.code}`;
  const [qr, setQr] = useState('');
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [status, setStatus] = useState('');
  const [converting, setConverting] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0b0b0f', light: '#ffffff' } })
      .then(setQr).catch(() => setQr(''));
  }, [url]);

  async function upload(file) {
    setErr('');
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) return setErr(t('teacher.errTooLarge'));
    const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
    const isOffice = /\.(pptx|ppt|odp|ppsx|pps)$/i.test(file.name);
    if (!isPdf && !isOffice) return setErr(t('teacher.errBadPdf'));
    setBusy(true);
    setConverting(isOffice);
    setStatus(t(isOffice ? 'teacher.converting' : 'teacher.analysing'));
    try {
      const form = new FormData();
      if (isPdf) {
        // PDFs show instantly from the local copy; PowerPoints come back from the server as a PDF.
        const bytes = new Uint8Array(await file.arrayBuffer());
        let local;
        try {
          local = await loadPdf(bytes.slice(), 'teacher');
        } catch {
          throw Object.assign(new Error('bad'), { code: 'bad_pdf' });
        }
        onUploaded(local);
        form.append('pages', String(local.numPages));
      }
      form.append('pdf', file, file.name);
      const { totalSlides } = await api('teacher', 'POST', `/api/sessions/${sess.sessionId}/slides`, form);
      setStatus(t('teacher.analysed', { n: totalSlides }));
    } catch (e) {
      const map = {
        prompt_missing: 'teacher.errPromptMissing', bad_json: 'teacher.errGemini', gemini_failed: 'teacher.errGemini',
        too_large: 'teacher.errTooLarge', budget_exceeded: 'teacher.errBudget', bad_pdf: 'teacher.errBadPdf',
        convert_failed: 'teacher.errConvert', offline: 'error.offline'
      };
      setStatus('');
      setErr(t(map[e.code] || 'error.generic'));
      setBusy(false);
      setConverting(false);
    }
  }

  return (
    <Screen className="t-screen lobby">
      <TopBar onSignOut={onSignOut}><LivePill online={online} /></TopBar>
      <main id="main" tabIndex={-1} className="lobby-main rise">
        <Steps current={totalSlides > 0 ? 3 : 2} />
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
              <button type="button" className="btn tinted small proj-btn" onClick={onProjector}>
                <Icon name="cast" /> {t('teacher.projectorLobby')}
              </button>
              <motion.p className="joined" key={present} initial={{ scale: 0.9, opacity: 0.4 }} animate={{ scale: 1, opacity: 1 }} role="status">
                <span className="joined-dot" aria-hidden="true" />{present === 1 ? t('teacher.studentsWaitingOne') : t('teacher.studentsWaiting', { n: present })}
              </motion.p>
            </div>
          </div>
        </section>

        {totalSlides > 0 ? (
          <ReadyPanel totalSlides={totalSlides} present={present} onStart={onStart} board={board} />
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
                    <p className="drop-title">{t(converting ? 'teacher.converting' : 'teacher.analysing')}</p>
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
            <input id="pdf-input" ref={inputRef} type="file" accept=".pdf,.pptx,.ppt,.odp,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.ms-powerpoint" className="sr-only" disabled={busy}
              aria-describedby="pdf-hint" aria-label={t('teacher.pdfLabel')} onChange={(e) => upload(e.target.files[0])} />
          </motion.label>
          <p className="sr-only" id="pdf-hint">{t('teacher.pdfHint')}</p>
          <div className="board-choice">
            <div className="board-choice-text">
              <p className="board-choice-h">{t('teacher.boardOr')}</p>
              <p className="muted">{t('teacher.boardHint')}</p>
            </div>
            <div className="board-choice-btns">
              {['white', 'black'].map((c) => (
                <button key={c} type="button" className={`board-pick board-pick-${c}`} disabled={busy}
                  onClick={async () => {
                    setErr('');
                    setBusy(true);
                    try { await onBoard(c); } catch { setErr(t('teacher.errBoard')); setBusy(false); }
                  }}>
                  <span className={`board-swatch board-swatch-${c}`} aria-hidden="true"><i /></span>
                  {t(c === 'white' ? 'teacher.whiteboard' : 'teacher.blackboard')}
                </button>
              ))}
            </div>
          </div>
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

function ReadyPanel({ totalSlides, present, onStart, board }) {
  const { t } = useStrings();
  const btnRef = useRef(null);
  useEffect(() => { btnRef.current?.focus(); }, []);
  return (
    <motion.section className="upload-panel ready-panel" aria-labelledby="ready-h"
      initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring}>
      <h2 id="ready-h" className="title-l">{t(board ? 'teacher.boardReadyHeading' : 'teacher.readyHeading')}</h2>
      <p className="muted upload-sub">{t('teacher.readyHint')}</p>
      <div className="ready-card">
        {board ? <span className={`board-swatch board-swatch-${board}`} aria-hidden="true"><i /></span> : <SlideStack />}
        <div className="drop-text">
          <p className="drop-title"><Icon name="check" /> {board ? t(board === 'black' ? 'teacher.blackboard' : 'teacher.whiteboard') : t('teacher.slidesReady', { n: totalSlides })}</p>
          <p className="muted">{t(board ? 'teacher.boardReadySub' : 'teacher.slidesReadySub')}</p>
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

/** Where the teacher is in setting up a class: name it → students join + slides → teach. */
function Steps({ current }) {
  const { t } = useStrings();
  const steps = [t('teacher.step1'), t('teacher.step2'), t('teacher.step3')];
  return (
    <ol className="steps" aria-label={t('teacher.stepsLabel')}>
      {steps.map((label, i) => {
        const n = i + 1;
        const state = n < current ? 'done' : n === current ? 'now' : 'todo';
        return (
          <li key={n} className={`step ${state}`} aria-current={state === 'now' ? 'step' : undefined}>
            <span className="step-dot" aria-hidden="true">{state === 'done' ? <Icon name="check" size={14} /> : n}</span>
            <span className="step-label">{label}</span>
            {n < steps.length && <span className="step-line" aria-hidden="true"><motion.i initial={{ width: 0 }} animate={{ width: n < current ? '100%' : '0%' }} transition={softSpring} /></span>}
          </li>
        );
      })}
    </ol>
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

/** "Right now" card: one plain sentence and one bar, so the teacher reads it in a glance. */
function NowCard({ slide, counts, title }) {
  const { t } = useStrings();
  const { present, lost, gotIt } = counts;
  const noTap = Math.max(0, present - lost - gotIt);
  const total = Math.max(present, lost + gotIt, 1);
  const high = present > 0 && lost / present >= 0.3;
  let sentence;
  if (!present) sentence = t('teacher.nowEmpty');
  else if (!lost) sentence = t('teacher.nowNobody');
  else sentence = t('teacher.nowLost', { lost, present });
  return (
    <section className={`card side-card now ${high ? 'high' : ''}`} aria-labelledby="now-h">
      <div className="side-head">
        <h2 id="now-h" className="side-title">{t('teacher.nowHeading', { n: slide })}</h2>
      </div>
      {title && <p className="now-slide-title">{title}</p>}
      <p className="now-sentence" role="status" aria-live="polite">{sentence}</p>
      <div className="now-bar" aria-hidden="true">
        <motion.span className="seg lost" initial={false} animate={{ width: `${(lost / total) * 100}%` }} transition={softSpring} />
        <motion.span className="seg ok" initial={false} animate={{ width: `${(gotIt / total) * 100}%` }} transition={softSpring} />
      </div>
      <ul className="now-legend">
        <li><i className="dot lost" aria-hidden="true" /><AnimatedNumber value={lost} /> {t('teacher.legendLost')}</li>
        <li><i className="dot ok" aria-hidden="true" /><AnimatedNumber value={gotIt} /> {t('teacher.legendGot')}</li>
        <li><i className="dot none" aria-hidden="true" /><AnimatedNumber value={noTap} /> {t('teacher.legendNoTap')}</li>
      </ul>
      {high && <p className="now-tip">{t('teacher.nowHigh')}</p>}
    </section>
  );
}

function Present({ sess, state, pdf, online, counts, history, titles, onProjector, alert, setAlert, questions, caption, captionsError, setCaptionsError, goTo, socket, error, boardStrokes, boardVer, boardOps, onEnd, ending, captureCount }) {
  const { t } = useStrings();
  const { slide, totalSlides } = state;
  const [confirming, setConfirming] = useState(false);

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
          <button type="button" className="btn tinted small" onClick={onProjector} title={t('teacher.projectorHint')}>
            <Icon name="cast" /> <span className="hide-sm">{t('teacher.projector')}</span>
          </button>
          <DisplayMenu hint={t('teacher.shortcuts')} />
          <motion.button type="button" className="btn danger small" whileTap={{ scale: 0.96 }} disabled={ending} onClick={() => setConfirming(true)}>
            {ending ? <><span className="spinner" aria-hidden="true" /> {t(state.board ? 'teacher.savingBoard' : 'teacher.end')}</> : t('teacher.end')}
          </motion.button>
        </div>
      </header>

      <AlertToast alert={alert} onClose={() => setAlert(null)} />

      <main id="main" tabIndex={-1} className="present-main">
        <h1 className="sr-only">{t('teacher.presentHeading')}</h1>
        <section className="stage">
          {error && <p className="error-text" role="alert">{error}</p>}
          {state.board ? (
            <BoardStage color={state.board} strokes={boardStrokes} version={boardVer} slide={slide} total={totalSlides}
              title={titles[slide] || ''} ops={boardOps} goTo={goTo} captures={captureCount} />
          ) : (<>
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
          </>)}
          <HardSlides total={totalSlides} current={slide} history={history} titles={titles} goTo={goTo} />
        </section>

        <aside className="side rise">
          <NowCard slide={slide} counts={counts} title={titles[slide]} />

          
          <section className="card side-card questions" aria-labelledby="q-h">
            <div className="side-head">
              <h2 id="q-h" className="side-title">{t('teacher.questionsHeading')}</h2>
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
          <MicCard socket={socket} caption={caption} captionsError={captionsError} setCaptionsError={setCaptionsError} />
        </aside>
      </main>

      <AnimatePresence>
        {confirming && <ConfirmEnd onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); onEnd(); }} />}
      </AnimatePresence>
    </Screen>
  );
}

/**
 * The teacher's whiteboard or blackboard: the drawing surface, then one row with the tools on
 * the left and page controls on the right (same height as the slide controls, so the
 * dashboard still fits one screen).
 */
function BoardStage({ color, strokes, version, slide, total, title, ops, goTo, captures }) {
  const { t } = useStrings();
  const pens = BOARD_THEMES[color]?.pens || BOARD_THEMES.white.pens;
  const [kind, setKind] = useState('pen');
  const [pen, setPen] = useState(0);
  const [size, setSize] = useState(1);
  const [styleOpen, setStyleOpen] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [capMsg, setCapMsg] = useState('');
  const tool = { kind, color: pens[pen] || pens[0], size: PEN_SIZES[size], textSize: TEXT_SIZES[size] };

  useEffect(() => {
    const onKey = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); ops.undo(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = TOOL_KEYS[e.key.toLowerCase()];
      if (k) setKind(k);
      if (e.key === 'Escape') setStyleOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [ops]);

  async function capture() {
    setCapturing(true);
    setCapMsg('');
    try {
      const c = await ops.capture();
      setCapMsg(t('teacher.captured', { n: c.n, page: c.page }));
    } catch {
      setCapMsg(t('teacher.captureFailed'));
    }
    setCapturing(false);
  }

  const toolLabel = (k) => t(`board.tool.${k}`);
  const keyOf = (k) => Object.entries(TOOL_KEYS).find(([, v]) => v === k)?.[0].toUpperCase();
  return (
    <>
      <div className={`stage-frame board-frame board-${color}`}>
        {strokes && (
          <BoardEditor color={color} strokes={strokes} version={`${slide}:${version}`} tool={tool}
            label={t('board.alt', { n: slide, title })} textLabel={t('board.textInput')}
            onChunk={ops.chunk} onStrokeEnd={ops.strokeEnd} />
        )}
      </div>
      <div className="stage-nav board-nav">
        <div className="board-tools" role="toolbar" aria-label={t('teacher.boardTools')}>
          <div className="tool-group" role="radiogroup" aria-label={t('teacher.boardTools')}>
            {TOOLS.map((k) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} aria-label={toolLabel(k)}
                title={`${toolLabel(k)} (${keyOf(k)})`} className={`tool-btn ${kind === k ? 'on' : ''}`} onClick={() => setKind(k)}>
                <Icon name={k === 'eraser' ? 'eraser' : k} size={18} />
              </button>
            ))}
          </div>
          <div className="style-wrap">
            <button type="button" className="tool-btn style-btn" aria-expanded={styleOpen} aria-label={t('teacher.penStyle')}
              title={t('teacher.penStyle')} onClick={() => setStyleOpen((x) => !x)}>
              <span className="style-dot" style={{ '--sw': tool.color, '--sz': `${6 + size * 4}px` }} aria-hidden="true" />
            </button>
            {styleOpen && (
              <div className="style-pop card" role="group" aria-label={t('teacher.penStyle')}>
                <div className="pen-swatches" role="radiogroup" aria-label={t('teacher.pen')}>
                  {pens.map((c, i) => (
                    <button key={c} type="button" role="radio" aria-checked={pen === i} aria-label={t('teacher.penColor', { n: i + 1 })}
                      className={`swatch ${pen === i ? 'on' : ''}`} style={{ '--sw': c }}
                      onClick={() => { setPen(i); if (kind === 'eraser' || kind === 'highlighter') setKind('pen'); }} />
                  ))}
                </div>
                <div className="pen-sizes" role="radiogroup" aria-label={t('teacher.penSizeLabel')}>
                  {PEN_SIZES.map((_, i) => (
                    <button key={i} type="button" role="radio" aria-checked={size === i} aria-label={t('teacher.penSize', { n: i + 1 })}
                      className={`size-dot ${size === i ? 'on' : ''}`} onClick={() => setSize(i)}>
                      <i style={{ width: 4 + i * 5, height: 4 + i * 5 }} />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <button type="button" className="tool-btn" aria-label={t('teacher.undo')} title={`${t('teacher.undo')} (Ctrl+Z)`}
            aria-keyshortcuts="Control+Z" onClick={ops.undo}><Icon name="undo" size={18} /></button>
          <button type="button" className="btn ghost small tool-text" onClick={ops.clear}>{t('teacher.clearPage')}</button>
          <button type="button" className="btn tinted small capture-btn" onClick={capture} disabled={capturing}
            title={t('teacher.captureHint')}>
            {capturing ? <span className="spinner" aria-hidden="true" /> : <Icon name="camera" size={18} />}
            {t('teacher.capture')}{captures > 0 && <span className="cap-count">{captures}</span>}
          </button>
          <span className="sr-only" role="status" aria-live="polite">{capMsg}</span>
        </div>
        <nav className="board-pages" aria-label={t('teacher.slideNav')}>
          <motion.button type="button" className="btn tinted icon" aria-label={t('teacher.prev')} disabled={slide <= 1} onClick={() => goTo(slide - 1)} whileTap={{ scale: 0.92 }}><Icon name="left" /></motion.button>
          <p className="stage-pos" aria-live="polite">{t('board.pagePos', { n: slide, total })}</p>
          <motion.button type="button" className="btn tinted icon" aria-label={t('teacher.next')} disabled={slide >= total} onClick={() => goTo(slide + 1)} whileTap={{ scale: 0.92 }}><Icon name="right" /></motion.button>
          <motion.button type="button" className="btn small new-page" onClick={ops.addPage} whileTap={{ scale: 0.96 }}><Icon name="plus" /> {t('teacher.newPage')}</motion.button>
        </nav>
      </div>
      <AnimatePresence>
        {capMsg && (
          <motion.p key={capMsg} className="cap-toast" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
            onAnimationComplete={() => setTimeout(() => setCapMsg(''), 2600)} aria-hidden="true">
            <Icon name="check" size={16} /> {capMsg}
          </motion.p>
        )}
      </AnimatePresence>
    </>
  );
}

/** Slides students tapped "I'm lost" on, most first: a plain list instead of an abstract chart. */
function HardSlides({ total, current, history, titles, goTo }) {
  const { t } = useStrings();
  if (!total) return null;
  const rows = Object.entries(history)
    .map(([n, h]) => ({ n: Number(n), lost: h.lost || 0 }))
    .filter((r) => r.lost > 0 && r.n <= total)
    .sort((a, b) => b.lost - a.lost || a.n - b.n);
  const max = Math.max(1, ...rows.map((r) => r.lost));
  return (
    <section className="hard" aria-labelledby="hard-h">
      <div className="hard-head">
        <h2 id="hard-h" className="side-title">{t('teacher.hardHeading')}</h2>
        {rows.length > 0 && <p className="muted small">{t('teacher.hardHint')}</p>}
      </div>
      {rows.length === 0 ? (
        <p className="muted hard-empty">{t('teacher.hardEmpty')}</p>
      ) : (
        <ol className="hard-list">
          <AnimatePresence initial={false}>
            {rows.map((r) => (
              <motion.li key={r.n} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring}>
                <button type="button" className={`hard-row ${r.n === current ? 'current' : ''}`} onClick={() => goTo(r.n)}
                  aria-current={r.n === current ? 'true' : undefined}>
                  <span className="hard-n">{t('radar.slide')} {r.n}</span>
                  <span className="hard-title">{titles[r.n] || ''}</span>
                  <span className="hard-meter" aria-hidden="true"><motion.i initial={false} animate={{ width: `${(r.lost / max) * 100}%` }} transition={softSpring} /></span>
                  <span className="hard-count">{t('teacher.hardLost', { n: r.lost })}</span>
                </button>
              </motion.li>
            ))}
          </AnimatePresence>
        </ol>
      )}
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
      <div className="side-head"><h2 id="mic-h" className="side-title">{t('teacher.captionsHeading')}</h2></div>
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
      <TopBar />
      <main id="main" className="center-main">
        <div className="create-card card glass">
          <h1 className="sr-only" ref={ref} tabIndex={-1}>{t('teacher.endedHeading')}</h1>
          <RevealHeading as="p" className="title-xl" text={t('teacher.endedHeading')} />
          <p className="lead">{t('teacher.endedText')}</p>
          {top.length > 0 && (
            <div className="top-slides">
              <p className="side-title">{t('teacher.hardHeading')}</p>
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
