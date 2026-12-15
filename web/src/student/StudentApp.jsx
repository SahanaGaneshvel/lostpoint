import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useStrings, usePageTitle } from '../lib/i18n.jsx';
import { isTyping, useAnnouncer } from '../lib/a11y.js';
import { connectSocket, loadPdf, signInStudent } from '../lib/client.js';
import { downloadText } from '../lib/download.js';
import {
  Announcer, DisplayMenu, HandSignal, Icon, LivePill, Logo, RevealHeading, Screen, Segmented, SlideCanvas, SwitchRow, spring
} from '../ui/components.jsx';
import { BoardView } from '../ui/board.jsx';

const PREFS_KEY = 'lp.studentPrefs';
const CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;
const DEFAULT_PREFS = { lang: 'en', mode: 'normal', captions: true, audio: false };

function loadPrefs() {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export default function StudentApp() {
  const { t, setLang } = useStrings();
  usePageTitle('student.pageTitle');
  const [view, setView] = useState('join'); // join | live | ended
  const [prefs, setPrefs] = useState(loadPrefs);
  const [code, setCode] = useState(() => (new URLSearchParams(location.search).get('code') || '').toUpperCase().slice(0, 6));
  const [joinError, setJoinError] = useState('');
  const [joining, setJoining] = useState(false);
  const [online, setOnline] = useState(true);
  const [session, setSession] = useState(null); // {sessionId,title,slide,totalSlides,slideData,pdfUrl}
  const [pdf, setPdf] = useState(null);
  const [board, setBoard] = useState(null); // board classes: { page, strokes, v } for the page on screen
  const boardRef = useRef(null);
  const [lastCapture, setLastCapture] = useState(null); // { n, page } the teacher saved for everyone
  const [captions, setCaptions] = useState([]);
  const [interim, setInterim] = useState('');
  const [recapUrl, setRecapUrl] = useState('/recap/');
  const [taps, setTaps] = useState({}); // slide -> 'lost' | 'gotIt'
  const [tapMsg, setTapMsg] = useState(null); // {kind, text, id}
  const [msg, announce] = useAnnouncer();
  const [askStatus, setAskStatus] = useState('');
  const socketRef = useRef(null);
  const [socket, setSocket] = useState(null);
  const joinRef = useRef(null);
  const pdfUrlRef = useRef(null);
  const joinedRef = useRef(false);

  useEffect(() => { setLang(prefs.lang); }, [prefs.lang, setLang]);
  useEffect(() => { document.body.classList.toggle('simple', prefs.mode === 'simple'); }, [prefs.mode]);

  const showBoardPage = useCallback((page, strokes) => {
    const next = { page, strokes: (strokes || []).map((x) => ({ ...x, p: [...x.p] })), v: (boardRef.current?.v || 0) + 1 };
    boardRef.current = next;
    setBoard(next);
  }, []);

  /* ---------------------------------------------------------------- socket */
  const ensureSocket = useCallback(() => {
    if (socketRef.current) return socketRef.current;
    const s = connectSocket('student');
    socketRef.current = s;
    setSocket(s);
    s.on('connect', () => {
      setOnline(true);
      if (joinRef.current) s.emit('join', joinRef.current);
    });
    s.on('disconnect', () => setOnline(false));
    s.on('connect_error', () => setOnline(false));
    s.on('session_state', (st) => {
      setJoining(false);
      if (!joinedRef.current) announce(t('student.joined', { title: st.title }));
      joinedRef.current = true;
      setSession(st);
      setView('live');
      if (st.boardPage) showBoardPage(st.boardPage.page, st.boardPage.strokes);
      if (st.pdfUrl && st.pdfUrl !== pdfUrlRef.current) {
        pdfUrlRef.current = st.pdfUrl;
        loadPdf(st.pdfUrl, 'student').then(setPdf).catch(() => setPdf(null));
      }
    });
    s.on('slide_changed', ({ slide, slideData, boardPage }) => {
      setSession((prev) => (prev ? { ...prev, slide, slideData } : prev));
      if (boardPage) showBoardPage(boardPage.page, boardPage.strokes);
      setTapMsg(null);
    });
    // Board classes: strokes arrive in small chunks while the teacher draws.
    s.on('board_draw', ({ page, stroke }) => {
      const b = boardRef.current;
      if (!b || b.page !== page || !stroke) return;
      const existing = b.strokes.findLast((x) => x.id === stroke.id);
      if (existing) existing.p.push(...stroke.p);
      else b.strokes.push({ ...stroke, p: [...stroke.p] });
      setBoard({ ...b, v: b.v + 1 });
      boardRef.current = { ...b, v: b.v + 1 };
    });
    s.on('board_page', ({ page, strokes }) => {
      if (boardRef.current?.page === page) showBoardPage(page, strokes);
    });
    s.on('capture_added', (c) => {
      setLastCapture(c);
      announce(t('student.captured', { page: c.page }));
    });
    // A board page's description arrives once the teacher moves on from it.
    s.on('slide_info', ({ slide, slideData, slideTitles }) => {
      setSession((prev) => (prev ? {
        ...prev, slideTitles, slideData: prev.slide === slide ? slideData : prev.slideData
      } : prev));
    });
    s.on('caption', ({ text, isFinal }) => {
      if (isFinal) {
        setCaptions((c) => [...c.slice(-80), { id: crypto.randomUUID(), text }]);
        setInterim('');
      } else {
        setInterim(text);
      }
    });
    s.on('session_ended', ({ recapUrl: url }) => {
      setRecapUrl(url);
      setView('ended');
      joinRef.current = null;
      s.disconnect();
    });
    s.on('error', ({ code: c }) => {
      if (c === 'bad_code') {
        setJoining(false);
        joinRef.current = null;
        joinedRef.current = false;
        setSession(null);
        setView('join');
        setJoinError(t('join.codeWrong'));
      } else if (c === 'rate_limited') {
        setAskStatus(t('ask.wait'));
      }
    });
    return s;
  }, [announce, t, showBoardPage]);

  useEffect(() => () => socketRef.current?.disconnect(), []);

  async function onJoin(e) {
    e.preventDefault();
    setJoinError('');
    if (!CODE_RE.test(code)) {
      setJoinError(t('join.codeInvalid'));
      return;
    }
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    setJoining(true);
    try {
      await signInStudent();
    } catch {
      setJoining(false);
      setJoinError(t('error.signIn'));
      return;
    }
    joinRef.current = { sessionCode: code, role: 'student', prefs };
    const s = ensureSocket();
    if (s.connected) s.emit('join', joinRef.current);
    else s.connect();
  }

  /* ------------------------------------------------------------------ taps */
  const tap = useCallback(async (kind) => {
    const s = socketRef.current;
    if (!s?.connected || !session) {
      setTapMsg({ kind: 'warn', text: t('tap.offline'), id: Date.now() });
      return;
    }
    const slide = session.slide;
    try {
      const res = await s.timeout(5000).emitWithAck(kind === 'lost' ? 'tap_lost' : 'tap_got_it', { slide });
      if (res?.ok) {
        setTaps((m) => ({ ...m, [slide]: kind }));
        setTapMsg({ kind, text: t(kind === 'lost' ? 'tap.sentLost' : 'tap.sentGotIt'), id: Date.now() });
        navigator.vibrate?.(kind === 'lost' ? [20, 40, 20] : 25);
      } else {
        setTapMsg({ kind: 'warn', text: t('tap.wait'), id: Date.now() });
      }
    } catch {
      setTapMsg({ kind: 'warn', text: t('tap.offline'), id: Date.now() });
    }
  }, [session, t]);

  useEffect(() => {
    if (!tapMsg) return undefined;
    const id = setTimeout(() => setTapMsg(null), 3500);
    return () => clearTimeout(id);
  }, [tapMsg]);

  /* --------------------------------------------------------------- render */
  return (
    <>
      <a className="skip-link" href="#main">{t('a11y.skip')}</a>
      <AnimatePresence mode="wait" initial={false}>
        {view === 'join' && (
          <JoinView
            key="join" code={code} setCode={setCode} prefs={prefs} setPrefs={setPrefs}
            error={joinError} joining={joining} onSubmit={onJoin}
          />
        )}
        {view === 'live' && session && (
          <LiveView
            key="live" session={session} pdf={pdf} board={board} lastCapture={lastCapture} prefs={prefs} online={online}
            captions={captions} interim={interim} taps={taps} tapMsg={tapMsg} onTap={tap}
            socket={socket} askStatus={askStatus} setAskStatus={setAskStatus}
          />
        )}
        {view === 'ended' && <EndedView key="ended" recapUrl={recapUrl} />}
      </AnimatePresence>
      <Announcer message={msg} />
    </>
  );
}

/* ================================================================== join */

function CodeInput({ value, onChange, invalid, describedBy }) {
  const { t } = useStrings();
  const [focused, setFocused] = useState(false);
  const chars = value.padEnd(6, ' ').split('');
  return (
    <div className="code-wrap">
      <label htmlFor="code" className="field-label">{t('join.codeLabel')}</label>
      <div className={`code-boxes ${focused ? 'focused' : ''} ${invalid ? 'invalid' : ''}`}>
        <input
          id="code" className="code-input" value={value} inputMode="text" autoComplete="one-time-code"
          autoCapitalize="characters" spellCheck="false" maxLength={6} aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          onChange={(e) => onChange(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
        />
        {chars.map((c, i) => {
          const active = focused && (i === value.length || (value.length === 6 && i === 5));
          return (
            <div key={i} className={`code-box ${active ? 'active' : ''} ${c.trim() ? 'filled' : ''}`} aria-hidden="true">
              <AnimatePresence mode="popLayout">
                {c.trim() && (
                  <motion.span key={c + i} initial={{ scale: 0.4, opacity: 0, y: 6 }} animate={{ scale: 1, opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.6 }}>
                    {c}
                  </motion.span>
                )}
              </AnimatePresence>
              {active && !c.trim() && <span className="caret" />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function JoinView({ code, setCode, prefs, setPrefs, error, joining, onSubmit }) {
  const { t } = useStrings();
  const set = (k) => (v) => setPrefs((p) => ({ ...p, [k]: v }));
  const langs = useMemo(() => [
    { value: 'en', label: t('lang.en'), lang: 'en' },
    { value: 'ta', label: t('lang.ta'), lang: 'ta' },
    { value: 'hi', label: t('lang.hi'), lang: 'hi' }
  ], [t]);
  return (
    <Screen className="join">
      <header className="s-top">
        <Logo label={t('app.name')} />
        <DisplayMenu />
      </header>
      <main id="main" tabIndex={-1} className="join-main">
        <div className="join-hero">
          <HandSignal size={64} />
          <p className="eyebrow">{t('app.tagline')}</p>
          <RevealHeading className="display" text={t('join.heading')} />
          <p className="lead">{t('join.sub')}</p>
        </div>

        <form id="join-form" className="join-form" onSubmit={onSubmit} noValidate>
          <div className="field">
            <CodeInput value={code} onChange={setCode} invalid={Boolean(error)} describedBy="code-hint join-error" />
            <p className="field-hint" id="code-hint">{t('join.codeHint')}</p>
            <AnimatePresence>
              {error && (
                <motion.p id="join-error" className="error-text" role="alert"
                  initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto', x: [0, -6, 6, -4, 4, 0] }} exit={{ opacity: 0, height: 0 }}>
                  {error}
                </motion.p>
              )}
            </AnimatePresence>
          </div>

          <Segmented legend={t('join.langLabel')} name="lang" value={prefs.lang} onChange={set('lang')} options={langs} />
          <Segmented
            legend={t('join.modeLabel')} name="mode" value={prefs.mode} onChange={set('mode')}
            options={[{ value: 'normal', label: t('join.modeNormal') }, { value: 'simple', label: t('join.modeSimple') }]}
          />

          <div className="card options" role="group" aria-label={t('join.optionsLabel')}>
            <SwitchRow title={t('join.captions')} hint={t('join.captionsHint')} checked={prefs.captions} onChange={set('captions')} />
            <SwitchRow title={t('join.audio')} hint={t('join.audioHint')} checked={prefs.audio} onChange={set('audio')} />
          </div>

          <p className="privacy"><LockIcon /> {t('join.privacy')}</p>
        </form>
      </main>
      <div className="dock glass">
        <motion.button type="submit" form="join-form" className="btn block" disabled={joining} whileTap={{ scale: 0.97 }}>
          {joining ? <span className="spinner" aria-hidden="true" /> : null}
          {t('join.button')}
        </motion.button>
      </div>
    </Screen>
  );
}

function LockIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

/* ================================================================== live */

function LiveView({ session, pdf, board, lastCapture, prefs, online, captions, interim, taps, tapMsg, onTap, socket, askStatus, setAskStatus }) {
  const { t } = useStrings();
  const { slide, totalSlides, slideData = {}, title } = session;
  const [tab, setTab] = useState(prefs.captions ? 'captions' : 'catchup');
  const [catchUp, setCatchUp] = useState({ state: 'idle', text: '' });
  const [saved, setSaved] = useState([]); // every catch-up summary this class, for "Save"
  const saveCatchUps = () => {
    const text = saved.map((x) => `${x.time} · ${t('student.slideLabel', { n: x.slide })}\n${x.text}\n`).join('\n');
    downloadText(`raise-catch-up-${new Date().toISOString().slice(0, 10)}.txt`, text);
  };
  const headingRef = useRef(null);
  const current = taps[slide];

  useEffect(() => { headingRef.current?.focus(); }, []);

  const runCatchUp = useCallback(async () => {
    setTab('catchup');
    if (!socket?.connected) return;
    setCatchUp({ state: 'loading', text: '' });
    try {
      const { summary } = await socket.timeout(20000).emitWithAck('catch_me_up', {});
      setCatchUp({ state: 'done', text: summary || t('catchup.empty') });
      if (summary) {
        const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setSaved((list) => [...list, { time, slide, text: summary }]);
      }
    } catch {
      setCatchUp({ state: 'done', text: t('error.generic') });
    }
  }, [socket, t, slide]);

  useEffect(() => {
    const onKey = (e) => {
      if (isTyping(e)) return;
      const k = e.key.toLowerCase();
      if (k === 'l') { e.preventDefault(); onTap('lost'); }
      else if (k === 'g') { e.preventDefault(); onTap('gotIt'); }
      else if (k === 'c') { e.preventDefault(); runCatchUp(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onTap, runCatchUp]);

  const tabs = [
    prefs.captions && { id: 'captions', label: t('student.tabCaptions'), icon: 'captions' },
    { id: 'catchup', label: t('student.tabCatchUp'), icon: 'rewind' },
    { id: 'ask', label: t('student.tabAsk'), icon: 'question' }
  ].filter(Boolean);

  return (
    <Screen className="live">
      <header className="live-top glass">
        <div className="live-top-text">
          <h1 className="live-title" ref={headingRef} tabIndex={-1}>{title}</h1>
          {totalSlides > 0 && (
            <motion.p key={slide} className="live-sub" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }}>
              {t(session.board ? 'board.pagePos' : 'student.slidePos', { n: slide, total: totalSlides })}
            </motion.p>
          )}
        </div>
        <LivePill online={online} />
        <DisplayMenu hint={t('student.shortcuts')} />
      </header>

      <main id="main" tabIndex={-1} className="live-main">
        <div className="slide-card card">
          {session.board && board ? (
            <BoardView color={session.board} strokes={board.strokes} version={board.v} label={t('board.alt', { n: slide, title: slideData.title || '' })} />
          ) : pdf ? (
            <SlideCanvas pdf={pdf} slide={slide} label={t('student.slideAlt', { n: slide, title: slideData.title || '' })} />
          ) : (
            <div className="slide-wait">
              <motion.span className="wait-dot" animate={{ scale: [1, 1.4, 1], opacity: [0.5, 1, 0.5] }} transition={{ duration: 1.6, repeat: Infinity }} aria-hidden="true" />
              <p>{t('student.waitingSlides')}</p>
            </div>
          )}
          <AnimatePresence>
            {lastCapture && (
              <motion.p key={lastCapture.n} className="cap-note" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} aria-hidden="true">
                <Icon name="camera" size={15} /> {t('student.captured', { page: lastCapture.page })}
              </motion.p>
            )}
          </AnimatePresence>
        </div>

        {totalSlides > 0 && (
          <section className="about card" aria-labelledby="about-h">
            <h2 id="about-h" className="eyebrow">{t('student.descHeading')}</h2>
            {/* Read aloud on every slide change for screen-reader users. */}
            <div aria-live="polite" aria-atomic="true">
              <AnimatePresence mode="wait">
                <motion.div key={slide} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.25 }}>
                  <h3 className="title-l about-title">
                    <span className="sr-only">{t('student.slideLabel', { n: slide })}. </span>{slideData.title || t('student.slideLabel', { n: slide })}
                  </h3>
                  {slideData.summary && <p className="about-summary">{slideData.summary}</p>}
                  {session.board && !slideData.summary && <p className="muted about-summary">{t('student.boardWait')}</p>}
                  {slideData.writing?.length > 0 && (
                    <div className="board-writing">
                      <h4 className="bw-h">{t('student.onBoard')}</h4>
                      <ol>
                        {slideData.writing.map((w, i) => (
                          <li key={i}>
                            <span className="bw-text" aria-hidden={w.say ? 'true' : undefined}>{w.text}</span>
                            {w.say && <span className="sr-only">{w.say}</span>}
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                  {slideData.diagramDescription && (
                    <p className="about-diagram"><strong>{t(session.board ? 'student.drawing' : 'student.diagram')}: </strong>{slideData.diagramDescription}</p>
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
            {slideData.keyTerms?.length > 0 && (
              <ul className="chips" aria-label={t('student.keyTerms')}>
                {slideData.keyTerms.map((k) => <li key={k} className="chip">{k}</li>)}
              </ul>
            )}
          </section>
        )}

        <section className="panel card" aria-label={t('student.descHeading')}>
          <div className="tabs" role="tablist">
            {tabs.map((tb) => (
              <button
                key={tb.id} type="button" role="tab" id={`tab-${tb.id}`} aria-selected={tab === tb.id}
                aria-controls={`panel-${tb.id}`} tabIndex={tab === tb.id ? 0 : -1} className="tab"
                onClick={() => setTab(tb.id)}
                onKeyDown={(e) => {
                  const i = tabs.findIndex((x) => x.id === tab);
                  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                    const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
                    setTab(n.id);
                    document.getElementById(`tab-${n.id}`)?.focus();
                  }
                }}
              >
                {tab === tb.id && <motion.span className="tab-bg" layoutId="tab-bg" transition={spring} />}
                <span className="tab-label"><Icon name={tb.icon} size={18} /> {tb.label}</span>
              </button>
            ))}
          </div>

          <div className="tab-panels">
            {prefs.captions && (
              <div role="tabpanel" id="panel-captions" aria-labelledby="tab-captions" hidden={tab !== 'captions'} className="tab-panel">
                <CaptionsLog captions={captions} interim={interim} />
              </div>
            )}
            <div role="tabpanel" id="panel-catchup" aria-labelledby="tab-catchup" hidden={tab !== 'catchup'} className="tab-panel">
              <h3 className="title-l">{t('catchup.heading')}</h3>
              <p className="muted">{t('catchup.text')}</p>
              <motion.button type="button" className="btn tinted" onClick={runCatchUp} disabled={catchUp.state === 'loading'} whileTap={{ scale: 0.97 }} aria-keyshortcuts="C">
                {catchUp.state === 'loading' ? <span className="spinner" aria-hidden="true" /> : <Icon name="rewind" />}
                {t('btn.catchMeUp')}
              </motion.button>
              <div role="status" aria-live="polite">
                <AnimatePresence>
                  {catchUp.state !== 'idle' && (
                    <motion.p className="catchup-text" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
                      {catchUp.state === 'loading' ? t('catchup.loading') : catchUp.text}
                    </motion.p>
                  )}
                </AnimatePresence>
              </div>
              {saved.length > 0 && (
                <button type="button" className="btn ghost small catchup-save" onClick={saveCatchUps}>
                  <Icon name="download" /> {t('catchup.save', { n: saved.length })}
                </button>
              )}
            </div>
            <div role="tabpanel" id="panel-ask" aria-labelledby="tab-ask" hidden={tab !== 'ask'} className="tab-panel">
              <AskForm socket={socket} slide={slide} status={askStatus} setStatus={setAskStatus} />
            </div>
          </div>
        </section>
        <div className="dock-spacer" aria-hidden="true" />
      </main>

      <div className="tap-dock glass">
        <div className="tap-msg-slot" role="status" aria-live="polite">
          <AnimatePresence>
            {tapMsg && (
              <motion.p key={tapMsg.id} className={`tap-msg ${tapMsg.kind}`}
                initial={{ opacity: 0, y: 12, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6 }}>
                {tapMsg.text}
              </motion.p>
            )}
          </AnimatePresence>
        </div>
        <div className="tap-row" role="group" aria-label={t('student.tapHeading')}>
          <TapButton kind="lost" label={t('btn.lost')} active={current === 'lost'} onTap={onTap} shortcut="L" />
          <TapButton kind="gotIt" label={t('btn.gotIt')} active={current === 'gotIt'} onTap={onTap} shortcut="G" />
        </div>
      </div>
    </Screen>
  );
}

function TapButton({ kind, label, active, onTap, shortcut }) {
  const [burst, setBurst] = useState(0);
  return (
    <motion.button
      type="button" className={`tap-btn ${kind} ${active ? 'active' : ''}`} aria-pressed={active}
      aria-keyshortcuts={shortcut}
      whileTap={{ scale: 0.94 }} whileHover={{ y: -2 }}
      onClick={() => { setBurst((b) => b + 1); onTap(kind); }}
    >
      <AnimatePresence>
        {burst > 0 && (
          <motion.span key={burst} className="tap-ripple" aria-hidden="true"
            initial={{ scale: 0, opacity: 0.45 }} animate={{ scale: 2.4, opacity: 0 }} transition={{ duration: 0.6, ease: 'easeOut' }} />
        )}
      </AnimatePresence>
      <span className="tap-icon" aria-hidden="true">
        {kind === 'lost' ? (
          <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
            <circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.3 2.4c-.5.2-.8.7-.8 1.2v.4M12 16.5v.01" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <motion.path d="M5 12.5l4.5 4.5L19 7.5" initial={false} animate={{ pathLength: active ? [0, 1] : 1 }} transition={{ duration: 0.4 }} />
          </svg>
        )}
      </span>
      <span className="tap-label">{label}</span>
    </motion.button>
  );
}

function CaptionsLog({ captions, interim }) {
  const { t } = useStrings();
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [captions, interim]);
  return (
    <div className="captions">
      <div ref={ref} className="captions-log" role="log" aria-live="polite" aria-relevant="additions" tabIndex={0} aria-label={t('student.captionsHeading')}>
        {captions.length === 0 && !interim && <p className="muted captions-empty">{t('student.captionsEmpty')}</p>}
        {captions.map((c) => (
          <motion.p key={c.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>{c.text}</motion.p>
        ))}
        {interim && <p className="caption-interim" aria-hidden="true">{interim}</p>}
      </div>
    </div>
  );
}

function AskForm({ socket, slide, status, setStatus }) {
  const { t } = useStrings();
  const [text, setText] = useState('');
  function submit(e) {
    e.preventDefault();
    const q = text.trim();
    if (!q || !socket?.connected) return;
    socket.emit('question', { slide, text: q });
    setText('');
    setStatus(t('ask.sent'));
  }
  return (
    <form className="ask" onSubmit={submit}>
      <label htmlFor="ask-text" className="field-label">{t('ask.label')}</label>
      <textarea
        id="ask-text" className="input" maxLength={200} value={text} placeholder={t('ask.placeholder')}
        aria-describedby="ask-hint" onChange={(e) => { setText(e.target.value); setStatus(''); }}
      />
      <div className="ask-row">
        <p className="field-hint" id="ask-hint">{t('ask.hint')} <span aria-hidden="true">· {t('ask.count', { n: text.length, max: 200 })}</span></p>
        <motion.button type="submit" className="btn small" disabled={!text.trim()} whileTap={{ scale: 0.95 }}>
          {t('ask.send')} <Icon name="send" />
        </motion.button>
      </div>
      <p role="status" aria-live="polite" className="ask-status">{status}</p>
    </form>
  );
}

/* ================================================================= ended */

function EndedView({ recapUrl }) {
  const { t } = useStrings();
  const ref = useRef(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <Screen className="ended">
      <header className="s-top"><Logo label={t('app.name')} /><DisplayMenu /></header>
      <main id="main" className="ended-main">
        <div className="ended-art" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <motion.span key={i} className="ring" initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 0.22 + i * 0.36 }}
              transition={{ ...spring, delay: 0.1 + i * 0.12 }} style={{ inset: `${i * 28}px` }} />
          ))}
          <motion.svg viewBox="0 0 24 24" className="ended-check" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <motion.path d="M5 12.5l4.5 4.5L19 7.5" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ delay: 0.5, duration: 0.5 }} />
          </motion.svg>
        </div>
        <h1 className="title-xl" ref={ref} tabIndex={-1}>{t('student.endedHeading')}</h1>
        <p className="lead">{t('student.endedText')}</p>
        <motion.a className="btn" href={recapUrl} whileTap={{ scale: 0.97 }}>{t('student.openRecap')} <Icon name="right" /></motion.a>
      </main>
    </Screen>
  );
}
