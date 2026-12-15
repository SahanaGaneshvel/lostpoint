// Projector view: a second window that shows only the slide (or the join code before class).
// The teacher's dashboard window drives it over a BroadcastChannel in the same browser, so it
// needs no sign-in, no second download of the PDF, and slide changes are instant.
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import QRCode from 'qrcode';
import { useStrings, usePageTitle } from '../lib/i18n.jsx';
import { loadPdf } from '../lib/client.js';
import { Logo, SlideCanvas } from '../ui/components.jsx';
import { BoardView } from '../ui/board.jsx';

export const projectorChannel = (sessionId) => `raise-projector-${sessionId}`;

/** Opens the projector window, on the second screen when Chrome lets us know where it is. */
export async function openProjector(sessionId) {
  const url = `/teacher/?projector=${encodeURIComponent(sessionId)}`;
  let features = 'popup,width=1280,height=720';
  try {
    if ('getScreenDetails' in window) {
      const details = await window.getScreenDetails();
      const other = details.screens.find((s) => s !== details.currentScreen);
      if (other) features = `popup,left=${other.availLeft},top=${other.availTop},width=${other.availWidth},height=${other.availHeight}`;
    }
  } catch {
    // Permission refused or not supported: a normal window the teacher drags to the projector.
  }
  return window.open(url, `raise-projector-${sessionId}`, features);
}

export default function ProjectorApp({ sessionId }) {
  const { t } = useStrings();
  usePageTitle('projector.pageTitle');
  const [st, setSt] = useState(null); // {slide, totalSlides, started, code, title, joinUrl, present, ended}
  const [pdf, setPdf] = useState(null);
  const [board, setBoard] = useState(null); // {color, page, strokes, v}
  const [qr, setQr] = useState('');
  const [hint, setHint] = useState(true);
  const chanRef = useRef(null);
  const pdfKeyRef = useRef('');

  useEffect(() => {
    document.body.classList.add('projector-body');
    const ch = new BroadcastChannel(projectorChannel(sessionId));
    chanRef.current = ch;
    ch.onmessage = (e) => {
      const m = e.data || {};
      if (m.type === 'state') setSt(m.state);
      if (m.type === 'board') setBoard((b) => ({ color: m.color, page: m.page, strokes: m.strokes || [], v: (b?.v || 0) + 1 }));
      if (m.type === 'pdf' && m.bytes && m.key !== pdfKeyRef.current) {
        pdfKeyRef.current = m.key;
        loadPdf(new Uint8Array(m.bytes), 'teacher').then(setPdf).catch(() => {});
      }
    };
    ch.postMessage({ type: 'hello' });
    const again = setInterval(() => ch.postMessage({ type: 'hello' }), 3000);
    return () => { clearInterval(again); ch.close(); };
  }, [sessionId]);

  // Once the dashboard has answered, stop asking.
  useEffect(() => {
    if (st && (pdf || board)) chanRef.current?.postMessage({ type: 'ready' });
  }, [st, pdf, board]);

  useEffect(() => {
    if (!st?.joinUrl) return;
    QRCode.toString(st.joinUrl, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0b0b0f', light: '#ffffff' } })
      .then(setQr).catch(() => setQr(''));
  }, [st?.joinUrl]);

  useEffect(() => {
    const id = setTimeout(() => setHint(false), 5000);
    const onKey = (e) => {
      const map = { ArrowRight: 1, PageDown: 1, ' ': 1, Enter: 1, ArrowLeft: -1, PageUp: -1, Backspace: -1 };
      if (e.key in map) { e.preventDefault(); chanRef.current?.postMessage({ type: 'nav', delta: map[e.key] }); }
      else if (e.key === 'f' || e.key === 'F') { e.preventDefault(); toggleFullscreen(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { clearTimeout(id); document.removeEventListener('keydown', onKey); };
  }, []);

  const showBoard = st && st.started && st.board && board && !st.ended;
  const showSlides = st && st.started && !st.board && pdf && st.totalSlides > 0 && !st.ended;
  return (
    <main className="projector" onDoubleClick={toggleFullscreen}>
      {!st && <p className="pj-wait">{t('projector.waiting')}</p>}

      {st?.ended && (
        <div className="pj-center"><Logo label={t('app.name')} /><p className="pj-big">{t('projector.ended')}</p></div>
      )}

      {st && !st.ended && !showSlides && !showBoard && (
        <div className="pj-join">
          <div className="pj-join-text">
            <Logo label={t('app.name')} />
            <p className="pj-class">{st.title}</p>
            <p className="pj-step">{t('projector.scan')}</p>
            <p className="pj-url">{t('projector.joinAt')} <strong>{st.joinUrl.replace(/^https?:\/\//, '').replace(/\/\?code=.*$/, '')}</strong></p>
            <p className="pj-code" aria-label={st.code.split('').join(' ')}>{st.code}</p>
            <p className="pj-count"><span className="joined-dot" aria-hidden="true" />{t(st.present === 1 ? 'teacher.studentsWaitingOne' : 'teacher.studentsWaiting', { n: st.present || 0 })}</p>
          </div>
          {qr && <div className="pj-qr" role="img" aria-label={t('teacher.qrAlt', { url: st.joinUrl })} dangerouslySetInnerHTML={{ __html: qr }} />}
        </div>
      )}

      {showBoard && (
        <div className="pj-stage">
          <BoardView color={board.color} strokes={board.strokes} version={board.v} label={t('board.alt', { n: board.page, title: '' })} />
          <span className="pj-code-chip">{st.code}</span>
        </div>
      )}

      {showSlides && (
        <div className="pj-stage">
          <SlideCanvas pdf={pdf} slide={st.slide} label={t('student.slideLabel', { n: st.slide })} />
          <span className="pj-code-chip">{st.code}</span>
        </div>
      )}

      <AnimatePresence>
        {hint && (
          <motion.p className="pj-hint" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            {t('projector.keys')}
          </motion.p>
        )}
      </AnimatePresence>
    </main>
  );
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen().catch(() => {});
}
