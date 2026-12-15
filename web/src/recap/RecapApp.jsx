import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useStrings, usePageTitle } from '../lib/i18n.jsx';
import { api, fetchBlobUrl, signInStudent } from '../lib/client.js';
import { DisplayMenu, HandSignal, Icon, Logo, RevealHeading, Screen, spring, softSpring } from '../ui/components.jsx';
import { downloadText, fileSlug, notesToText } from '../lib/download.js';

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
          setState({ status: 'ready', items: res.items, lang: res.lang || 'en', notes: res.notes || null, classTitle: res.classTitle || '', captures: res.captures || [], error: '' });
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

  const { status, items, lang, notes, classTitle } = state;
  const captures = useCaptureImages(state.captures);
  const date = new Date().toLocaleDateString(lang === 'en' ? 'en-IN' : `${lang}-IN`, { day: 'numeric', month: 'long', year: 'numeric' });
  const hasContent = status === 'ready' && (notes || items.length > 0 || captures.length > 0);

  function saveText() {
    const text = notesToText({
      classTitle, date, notes, items,
      labels: {
        notes: t('recap.notesHeading'), keyTerms: t('recap.keyTerms'), yourSlides: t('recap.yourSlides'),
        check: t('recap.checkHeading'), slide: (n) => t('student.slideLabel', { n })
      }
    });
    downloadText(`${fileSlug(classTitle, 'raise')}-notes.txt`, text);
  }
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
          <h1 className="sr-only" ref={headingRef} tabIndex={-1}>{t('recap.heading')}</h1>
          <HandSignal size={56} />
          <RevealHeading as="p" className="display" text={t('recap.heading')} />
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

        {hasContent && (
          <section className="r-download card" aria-labelledby="dl-h">
            <div>
              <h2 id="dl-h" className="r-dl-h">{t('recap.downloadHeading')}</h2>
              <p className="muted">{t('recap.downloadText')}</p>
            </div>
            <div className="r-dl-actions">
              <button type="button" className="btn" onClick={() => window.print()}><Icon name="download" /> {t('recap.downloadPdf')}</button>
              <button type="button" className="btn tinted" onClick={saveText}>{t('recap.downloadTxt')}</button>
            </div>
          </section>
        )}

        {status === 'ready' && notes && <NotesCard notes={notes} lang={lang} />}

        {status === 'ready' && items.length > 0 && <h2 className="r-section-h">{t('recap.yourSlides')}</h2>}

        {status === 'ready' && items.length > 0 && (
          <ol className="r-list">
            {items.map((it, i) => (
              <motion.li key={it.slide} initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ ...softSpring, delay: i * 0.08 }}>
                <RecapCard item={it} lang={lang} defaultOpen={i === 0} />
              </motion.li>
            ))}
          </ol>
        )}

        {status === 'ready' && captures.length > 0 && <Captures captures={captures} classTitle={classTitle} />}

        <p className="r-back"><a className="btn tinted" href="/student/">{t('recap.back')}</a></p>
      </main>
      {hasContent && <PrintDoc classTitle={classTitle} date={date} notes={notes} items={items} lang={lang} captures={captures} />}
    </Screen>
  );
}

function NotesCard({ notes, lang }) {
  const { t } = useStrings();
  const [open, setOpen] = useState(false);
  const sections = open ? notes.sections : notes.sections.slice(0, 2);
  return (
    <section className="card r-notes" lang={lang} aria-labelledby="notes-h">
      <p className="eyebrow">{t('recap.notesHeading')}</p>
      <h2 id="notes-h" className="r-notes-title">{notes.title || t('recap.notesHeading')}</h2>
      {notes.overview && <p className="r-notes-overview">{notes.overview}</p>}
      {sections.map((sec, i) => (
        <div key={i} className="r-notes-sec">
          <h3>{sec.heading}</h3>
          <ul>{sec.points.map((p, j) => <li key={j}>{p}</li>)}</ul>
        </div>
      ))}
      {open && notes.keyTerms?.length > 0 && (
        <div className="r-notes-sec">
          <h3>{t('recap.keyTerms')}</h3>
          <dl className="r-terms">{notes.keyTerms.map((k, i) => <div key={i}><dt>{k.term}</dt><dd>{k.meaning}</dd></div>)}</dl>
        </div>
      )}
      {(notes.sections.length > 2 || notes.keyTerms?.length > 0) && (
        <button type="button" className="btn tinted small" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? t('recap.showLess') : t('recap.showAll')}
        </button>
      )}
    </section>
  );
}

/** Print-only document: what "Download PDF" saves. Everything expanded, no buttons. */
/** Loads each board capture through the signed-in API and keeps an object URL for it. */
function useCaptureImages(list) {
  const [srcs, setSrcs] = useState({});
  useEffect(() => {
    if (!list?.length) return undefined;
    let alive = true;
    const made = [];
    Promise.all(list.map((c) => fetchBlobUrl('student', c.url).then((u) => { made.push(u); return [c.n, u]; }, () => [c.n, null])))
      .then((pairs) => { if (alive) setSrcs(Object.fromEntries(pairs)); });
    return () => { alive = false; made.forEach((u) => URL.revokeObjectURL(u)); };
  }, [list]);
  return useMemo(() => (list || []).map((c) => ({ ...c, src: srcs[c.n] || null })), [list, srcs]);
}

/** Board pages the teacher captured in class: view, download one, or all of them in the PDF. */
function Captures({ captures, classTitle }) {
  const { t } = useStrings();
  return (
    <section className="r-captures" aria-labelledby="cap-h">
      <h2 id="cap-h" className="r-section-h">{t('recap.capturesHeading')}</h2>
      <p className="muted r-cap-sub">{t('recap.capturesText')}</p>
      <ul className="cap-grid">
        {captures.map((c) => {
          const label = `${t('board.pageLabel', { n: c.page })}${c.title ? ` · ${c.title}` : ''}`;
          return (
            <li key={c.n} className="cap-card card">
              <a className="cap-img" href={c.src || undefined} target="_blank" rel="noreferrer" aria-label={t('recap.openCapture', { label })}>
                {c.src ? <img src={c.src} alt={label} /> : <span className="cap-loading" aria-hidden="true" />}
              </a>
              <div className="cap-meta">
                <p className="cap-title">{label}</p>
                <a className={`btn tinted small ${c.src ? '' : 'disabled'}`} href={c.src || undefined}
                  download={`${fileSlug(classTitle, 'raise')}-page-${c.page}-${c.n}.png`} aria-disabled={!c.src}>
                  <Icon name="download" size={16} /> {t('recap.downloadImage')}
                </a>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function PrintDoc({ classTitle, date, notes, items, lang, captures }) {
  const { t } = useStrings();
  return (
    <article className="print-doc" lang={lang} aria-hidden="true">
      <header className="pd-head">
        <p className="pd-brand">Raise · {t('recap.notesHeading')}</p>
        <h1>{classTitle || notes?.title}</h1>
        <p className="pd-date">{date}</p>
      </header>
      {notes && (
        <section>
          {notes.title && notes.title !== classTitle && <h2>{notes.title}</h2>}
          {notes.overview && <p className="pd-overview">{notes.overview}</p>}
          {notes.sections.map((sec, i) => (
            <div key={i} className="pd-sec"><h3>{sec.heading}</h3><ul>{sec.points.map((p, j) => <li key={j}>{p}</li>)}</ul></div>
          ))}
          {notes.keyTerms?.length > 0 && (
            <div className="pd-sec"><h3>{t('recap.keyTerms')}</h3>
              <dl>{notes.keyTerms.map((k, i) => <div key={i}><dt>{k.term}</dt><dd>{k.meaning}</dd></div>)}</dl>
            </div>
          )}
        </section>
      )}
      {captures?.some((c) => c.src) && (
        <section className="pd-captures">
          <h2>{t('recap.capturesHeading')}</h2>
          {captures.filter((c) => c.src).map((c) => (
            <figure key={c.n}>
              <img src={c.src} alt="" />
              <figcaption>{t('board.pageLabel', { n: c.page })}{c.title ? ` · ${c.title}` : ''}</figcaption>
            </figure>
          ))}
        </section>
      )}
      {items.length > 0 && (
        <section className="pd-yours">
          <h2>{t('recap.yourSlides')}</h2>
          {items.map((it) => (
            <div key={it.slide} className="pd-sec">
              <h3>{t('student.slideLabel', { n: it.slide })}: {it.title}</h3>
              {String(it.text || '').split(/\n+/).filter(Boolean).map((p, i) => <p key={i}>{p}</p>)}
              {it.check?.length > 0 && (
                <ol className="pd-check">{it.check.map((c, i) => <li key={i}><strong>{c.q}</strong><br />{c.a}</li>)}</ol>
              )}
            </div>
          ))}
        </section>
      )}
    </article>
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
