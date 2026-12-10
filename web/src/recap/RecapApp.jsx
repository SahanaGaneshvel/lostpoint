import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useStrings, usePageTitle } from '../lib/i18n.jsx';
import { api, signInStudent } from '../lib/client.js';
import { DisplayMenu, Icon, Logo, Screen, spring, softSpring } from '../ui/components.jsx';

const POLL_MS = 3000;
const MAX_POLLS = 100;

export default function RecapApp() {
  const { t } = useStrings();
  usePageTitle('recap.pageTitle');
  const [sessionId] = useState(() => new URLSearchParams(location.search).get('s'));
  const [state, setState] = useState(() => (sessionId
    ? { status: 'loading', items: [], lang: 'en', error: '' }
    : { status: 'error', items: [], lang: 'en', error: 'recap.notFound' }));
  const headingRef = useRef(null);

  useEffect(() => {
    if (!sessionId) return undefined;
    let timer;
    let alive = true;
    async function poll(attempt) {
      try {
        const res = await api('student', 'GET', `/api/sessions/${encodeURIComponent(sessionId)}/recap`);
        if (!alive) return;
        if (res.status === 'ready') {
          setState({ status: 'ready', items: res.items, lang: res.lang || 'en', error: '' });
          return;
        }
        setState((s) => ({ ...s, status: 'pending' }));
      } catch (err) {
        if (!alive) return;
        if (err.status === 404) {
          setState((s) => ({ ...s, status: 'error', error: 'recap.notFound' }));
          return;
        }
      }
      if (attempt < MAX_POLLS) timer = setTimeout(() => poll(attempt + 1), POLL_MS);
      else setState((s) => ({ ...s, status: 'error', error: 'error.generic' }));
    }
    signInStudent()
      .then(() => poll(0))
      .catch(() => setState((s) => ({ ...s, status: 'error', error: 'error.signIn' })));
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [sessionId]);

  useEffect(() => {
    if (state.status === 'ready') headingRef.current?.focus();
  }, [state.status]);

  const { status, items, lang } = state;
  return (
    <Screen className="recap">
      <a className="skip-link" href="#main">{t('a11y.skip')}</a>
      <header className="r-top glass">
        <Logo label={t('app.name')} />
        <DisplayMenu />
      </header>
      <main id="main" tabIndex={-1} className="r-main">
        <div className="r-hero">
          <p className="eyebrow">{t('recap.pageTitle')}</p>
          <h1 className="display" ref={headingRef} tabIndex={-1}>{t('recap.heading')}</h1>
          <div role="status" aria-live="polite">
            <AnimatePresence mode="wait">
              <motion.p key={status} className="lead" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                {status === 'loading' && t('recap.loading')}
                {status === 'pending' && t('recap.pending')}
                {status === 'ready' && (items.length ? t(items.length === 1 ? 'recap.readyOne' : 'recap.ready', { n: items.length }) : t('recap.empty'))}
              </motion.p>
            </AnimatePresence>
          </div>
          {state.error && <p className="error-text" role="alert">{t(state.error)}</p>}
        </div>

        {(status === 'pending' || status === 'loading') && <Skeleton />}

        {status === 'ready' && items.length > 0 && (
          <ol className="r-list">
            {items.map((it, i) => (
              <motion.li key={it.slide} initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ ...softSpring, delay: i * 0.08 }}>
                <RecapCard item={it} lang={lang} defaultOpen={i === 0} />
              </motion.li>
            ))}
          </ol>
        )}

        <p className="r-back"><a className="btn tinted" href="/student/">{t('recap.back')}</a></p>
      </main>
    </Screen>
  );
}

function Skeleton() {
  return (
    <div className="r-skel" aria-hidden="true">
      {[0, 1].map((i) => (
        <div key={i} className="card skel-card">
          <span className="sk w40" /><span className="sk w90" /><span className="sk w75" /><span className="sk w60" />
        </div>
      ))}
    </div>
  );
}

function RecapCard({ item, lang, defaultOpen }) {
  const { t } = useStrings();
  const [open, setOpen] = useState(defaultOpen);
  const id = `recap-${item.slide}`;
  const paras = String(item.text || '').split(/\n+/).filter((p) => p.trim());
  return (
    <article className="card r-card" lang={lang} aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="r-card-h">
        <button type="button" className="r-toggle" aria-expanded={open} aria-controls={`${id}-body`} onClick={() => setOpen((o) => !o)}>
          <span className="r-num" aria-hidden="true">{item.slide}</span>
          <span className="r-title">
            <span className="eyebrow">{t('student.slideLabel', { n: item.slide })}</span>
            <span className="r-title-text">{item.title || t('student.slideLabel', { n: item.slide })}</span>
          </span>
          <motion.span className="r-chev" animate={{ rotate: open ? 90 : 0 }} aria-hidden="true"><Icon name="right" /></motion.span>
        </button>
      </h2>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div id={`${id}-body`} className="r-body-wrap" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={softSpring}>
            <div className="r-body">
              {item.audioUrl && <AudioPlayer src={item.audioUrl} />}
              <div className="r-text">{paras.map((p, i) => <p key={i}>{p}</p>)}</div>
              {item.check?.length > 0 && (
                <section className="r-check" aria-labelledby={`${id}-c`}>
                  <h3 id={`${id}-c`} className="eyebrow">{t('recap.checkHeading')}</h3>
                  <ol>{item.check.map((c, i) => <CheckItem key={i} n={i + 1} q={c.q} a={c.a} />)}</ol>
                </section>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </article>
  );
}

function CheckItem({ n, q, a }) {
  const { t } = useStrings();
  const [shown, setShown] = useState(false);
  return (
    <li className="q">
      <p className="q-text"><span className="q-n" aria-hidden="true">{n}</span>{q}</p>
      <button type="button" className="btn tinted small" aria-expanded={shown} onClick={() => setShown((s) => !s)}>
        {shown ? t('recap.hideAnswer') : t('recap.showAnswer')}
      </button>
      <AnimatePresence initial={false}>
        {shown && (
          <motion.p className="q-answer" initial={{ opacity: 0, height: 0, rotateX: -40 }} animate={{ opacity: 1, height: 'auto', rotateX: 0 }} exit={{ opacity: 0, height: 0 }} transition={spring}>
            {a}
          </motion.p>
        )}
      </AnimatePresence>
    </li>
  );
}

function fmt(s) {
  if (!Number.isFinite(s)) return '0:00';
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}

function AudioPlayer({ src }) {
  const { t } = useStrings();
  const ref = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [dur, setDur] = useState(0);
  return (
    <div className="player">
      <audio ref={ref} src={src} preload="metadata"
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)} onLoadedMetadata={(e) => setDur(e.currentTarget.duration)} />
      <motion.button type="button" className="play" aria-label={playing ? t('recap.pause') : t('recap.listen')}
        whileTap={{ scale: 0.9 }} onClick={() => (playing ? ref.current.pause() : ref.current.play())}>
        <AnimatePresence mode="wait" initial={false}>
          <motion.span key={playing ? 'p' : 'l'} initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0 }}>
            <Icon name={playing ? 'pause' : 'play'} size={22} />
          </motion.span>
        </AnimatePresence>
      </motion.button>
      <div className="player-track">
        <span className="player-label">{t('recap.listen')}</span>
        <input type="range" min="0" max={dur || 0} step="0.1" value={time} aria-label={t('recap.listen')}
          aria-valuetext={`${fmt(time)} / ${fmt(dur)}`}
          style={{ '--p': dur ? `${(time / dur) * 100}%` : '0%' }}
          onChange={(e) => { ref.current.currentTime = Number(e.target.value); setTime(Number(e.target.value)); }} />
      </div>
      <span className="player-time" aria-hidden="true">{fmt(time)} / {fmt(dur)}</span>
    </div>
  );
}
