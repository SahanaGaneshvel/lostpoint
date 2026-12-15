import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion, useSpring, useTransform, MotionConfig } from 'motion/react';
import { useStrings } from '../lib/i18n.jsx';
import { useDisplayPrefs } from '../lib/a11y.js';
import { renderPage } from '../lib/client.js';

export const spring = { type: 'spring', stiffness: 420, damping: 34, mass: 0.8 };
export const softSpring = { type: 'spring', stiffness: 220, damping: 28 };

/** Respects the OS "reduce motion" setting for every animation below it. */
export function MotionRoot({ children }) {
  useSpotlight();
  return <MotionConfig reducedMotion="user" transition={spring}>{children}</MotionConfig>;
}

/** Cards glow softly where the pointer is (Linear-style). One listener for the whole page. */
function useSpotlight() {
  useEffect(() => {
    if (matchMedia('(pointer: coarse)').matches) return undefined;
    let last = null;
    const onMove = (e) => {
      const card = e.target.closest?.('.card');
      if (last && last !== card) last.classList.remove('spot-on');
      last = card;
      if (!card) return;
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${e.clientX - r.left}px`);
      card.style.setProperty('--my', `${e.clientY - r.top}px`);
      card.classList.add('spot-on');
    };
    const onLeave = () => { last?.classList.remove('spot-on'); last = null; };
    document.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerleave', onLeave);
    return () => { document.removeEventListener('pointermove', onMove); document.removeEventListener('pointerleave', onLeave); };
  }, []);
}

/**
 * A heading whose words rise in one by one, with a hand-drawn underline that draws itself
 * under one word (the longest, so it works in English, Tamil and Hindi).
 */
export function RevealHeading({ text, className = '', as = 'h1', id }) {
  const H = as;
  const words = String(text).split(' ');
  const mark = words.reduce((best, w, i) => (w.replace(/[^\p{L}]/gu, '').length > words[best].replace(/[^\p{L}]/gu, '').length ? i : best), 0);
  return (
    <H className={`reveal-h ${className}`} id={id} aria-label={text}>
      {words.map((w, i) => (
        <Fragment key={i}>
        <span className="rw-wrap" aria-hidden="true">
          <motion.span className={`rw ${i === mark ? 'rw-mark' : ''}`} initial={{ y: '110%', opacity: 0 }} animate={{ y: 0, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 260, damping: 26, delay: 0.08 + i * 0.06 }}>
            {w}
            {i === mark && (
              <svg className="rw-line" viewBox="0 0 200 14" preserveAspectRatio="none" aria-hidden="true">
                <motion.path d="M3 9 C 40 3, 90 3, 120 7 S 180 12, 197 5" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round"
                  initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.9, ease: [0.65, 0, 0.35, 1], delay: 0.5 + words.length * 0.06 }} />
              </svg>
            )}
          </motion.span>
        </span>
        {i < words.length - 1 ? ' ' : ''}
        </Fragment>
      ))}
    </H>
  );
}

/** Fade-and-rise container for each screen. */
export function Screen({ children, className = '', as = 'section', ...rest }) {
  const C = motion[as];
  return (
    <C
      className={className}
      initial={{ opacity: 0, y: 16, filter: 'blur(6px)' }}
      animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      exit={{ opacity: 0, y: -8, filter: 'blur(4px)', transition: { duration: 0.18 } }}
      transition={{ ...softSpring, opacity: { duration: 0.35 } }}
      {...rest}
    >
      {children}
    </C>
  );
}

export function Logo({ label }) {
  // A raised hand: the quiet "I didn't get that" every student knows. It waves once on load.
  return (
    <span className="logo">
      <svg className="logo-mark" viewBox="0 0 64 64" aria-hidden="true">
        <rect width="64" height="64" rx="15" fill="#F0561D" />
        <motion.g
          fill="#fff"
          initial={{ rotate: -10 }}
          animate={{ rotate: [-10, -22, -2, -14, -10] }}
          transition={{ duration: 1.1, delay: 0.3, ease: 'easeInOut' }}
          style={{ transformOrigin: '32px 50px' }}
        >
          <rect x="19.5" y="13" width="7.6" height="26" rx="3.8" />
          <rect x="28.4" y="8" width="7.6" height="30" rx="3.8" />
          <rect x="37.3" y="11" width="7.6" height="27" rx="3.8" />
          <rect x="46.2" y="18" width="7" height="21" rx="3.5" />
          <path d="M19.5 30 H53.2 V41 C53.2 50.5 46 57 37 57 H34 C28 57 24.5 54.5 21.5 50 L11.5 36.5 C10 34.4 10.6 31.6 12.8 30.4 C14.7 29.4 17 29.9 18.3 31.6 L19.5 33.2 Z" />
        </motion.g>
      </svg>
      <span className="logo-text">{label}</span>
    </span>
  );
}

/** The Raise hand, waving now and then, with soft rings: "a raised hand, noticed". Decorative. */
export function HandSignal({ size = 76 }) {
  return (
    <span className="hand-signal" style={{ '--hs': `${size}px` }} aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <motion.i key={i} className="hs-ring" initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: [0.8, 2.1], opacity: [0.45, 0] }}
          transition={{ duration: 2.8, repeat: Infinity, delay: i * 0.93, ease: 'easeOut' }} />
      ))}
      <motion.svg className="hs-mark" viewBox="0 0 64 64" initial={{ y: 12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={softSpring}>
        <rect width="64" height="64" rx="18" fill="#F0561D" />
        <motion.g fill="#fff" style={{ transformOrigin: '32px 50px' }}
          animate={{ rotate: [-10, -22, -2, -14, -10, -10] }}
          transition={{ duration: 3.2, times: [0, 0.1, 0.2, 0.3, 0.4, 1], repeat: Infinity, repeatDelay: 1.5, ease: 'easeInOut' }}>
          <rect x="19.5" y="13" width="7.6" height="26" rx="3.8" />
          <rect x="28.4" y="8" width="7.6" height="30" rx="3.8" />
          <rect x="37.3" y="11" width="7.6" height="27" rx="3.8" />
          <rect x="46.2" y="18" width="7" height="21" rx="3.5" />
          <path d="M19.5 30 H53.2 V41 C53.2 50.5 46 57 37 57 H34 C28 57 24.5 54.5 21.5 50 L11.5 36.5 C10 34.4 10.6 31.6 12.8 30.4 C14.7 29.4 17 29.9 18.3 31.6 L19.5 33.2 Z" />
        </motion.g>
      </motion.svg>
    </span>
  );
}

/** Radio group styled as an iOS segmented control with a sliding thumb. */
export function Segmented({ legend, name, value, onChange, options, hideLegend = false }) {
  const id = useId();
  return (
    <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
      <legend className={hideLegend ? 'sr-only' : 'field-label'} style={{ marginBottom: 8 }}>{legend}</legend>
      <div className="seg">
        {options.map((o) => (
          <label key={o.value} className="seg-opt">
            <input
              type="radio" name={name} value={o.value} checked={value === o.value}
              onChange={() => onChange(o.value)}
            />
            {value === o.value && <motion.span className="seg-thumb" layoutId={`${id}-thumb`} transition={spring} aria-hidden="true" />}
            <span className="seg-text" lang={o.lang}>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** A full-width row with a label, hint and an iOS switch (role="switch"). */
export function SwitchRow({ title, hint, checked, onChange }) {
  const id = useId();
  return (
    <div className="switch-row" onClick={() => onChange(!checked)}>
      <span className="switch-text">
        <span className="switch-title" id={`${id}-t`}>{title}</span>
        {hint && <span className="switch-hint" id={`${id}-h`}>{hint}</span>}
      </span>
      <button
        type="button" role="switch" className="switch" aria-checked={checked}
        aria-labelledby={`${id}-t`} aria-describedby={hint ? `${id}-h` : undefined}
        onClick={(e) => { e.stopPropagation(); onChange(!checked); }}
      >
        <motion.span className="switch-knob" animate={{ x: checked ? 20 : 0 }} transition={spring} />
      </button>
    </div>
  );
}

/** "Display" popover: high contrast, dyslexia-friendly text, larger text. */
export function DisplayMenu({ hint }) {
  const { t } = useStrings();
  const [prefs, toggle] = useDisplayPrefs();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const btn = useRef(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        btn.current?.focus();
      }
    };
    const onDown = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  return (
    <div className="dm" ref={ref}>
      <button
        ref={btn} type="button" className="btn tinted small" aria-expanded={open} aria-controls={panelId} aria-label={t('a11y.menu')}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="sliders" /> <span className="dm-label">{t('a11y.menu')}</span>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            id={panelId} className="dm-panel" role="group" aria-label={t('a11y.menu')}
            initial={{ opacity: 0, scale: 0.94, y: -6 }} animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -4, transition: { duration: 0.12 } }}
          >
            <Segmented legend={t('a11y.theme')} name="lp-theme" value={prefs.theme} onChange={(v) => toggle('theme', v)}
              options={[{ value: 'auto', label: t('a11y.themeAuto') }, { value: 'light', label: t('a11y.themeLight') }, { value: 'dark', label: t('a11y.themeDark') }]} />
            <SwitchRow title={t('a11y.contrast')} checked={prefs.contrast} onChange={() => toggle('contrast')} />
            <SwitchRow title={t('a11y.dyslexia')} checked={prefs.dyslexia} onChange={() => toggle('dyslexia')} />
            <SwitchRow title={t('a11y.large')} checked={prefs.large} onChange={() => toggle('large')} />
            {hint && <p className="dm-hint">{hint}</p>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function LivePill({ online }) {
  const { t } = useStrings();
  return (
    <span className={`live-pill ${online ? '' : 'off'}`} role="status">
      <span className="live-dot" aria-hidden="true" />
      {online ? t('status.online') : t('status.reconnecting')}
    </span>
  );
}

/** Number that springs to its new value. */
export function AnimatedNumber({ value, className }) {
  const s = useSpring(value, { stiffness: 180, damping: 24 });
  const text = useTransform(s, (v) => Math.round(v).toString());
  useEffect(() => { s.set(value); }, [s, value]);
  return <motion.span className={className} aria-hidden="true">{text}</motion.span>;
}

/** Renders one PDF page; crossfades between slides; re-renders on resize. */
export function SlideCanvas({ pdf, slide, label, className = '' }) {
  const ref = useRef(null);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const canvas = ref.current;
    if (!pdf || !canvas) return undefined;
    let cancelled = false;
    const draw = () => renderPage(pdf, slide, canvas).then(() => { if (!cancelled) setShown(slide); }).catch(() => {});
    draw();
    let timer;
    const ro = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(draw, 150);
    });
    ro.observe(canvas.parentElement);
    return () => {
      cancelled = true;
      ro.disconnect();
      clearTimeout(timer);
    };
  }, [pdf, slide]);
  return (
    <motion.canvas
      ref={ref} role="img" aria-label={label} className={className}
      initial={false}
      animate={{ opacity: shown === slide ? 1 : 0.35, scale: shown === slide ? 1 : 0.985 }}
      transition={{ duration: 0.25 }}
    />
  );
}

const PATHS = {
  left: 'M15 18l-6-6 6-6',
  right: 'M9 18l6-6-6-6',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  x: 'M6 6l12 12M18 6L6 18',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  download: 'M12 4v12M7 11l5 5 5-5M4 20h16',
  plus: 'M12 5v14M5 12h14',
  undo: 'M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  eraser: 'M4.5 15.5l9-9a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L11 19H7.5zM9 11l5 5M13 19h7',
  board: 'M3 5h18v11H3zM8 20l4-4 4 4',
  pen: 'M4 20l4.5-1L19 8.5 15.5 5 5 15.5zM13.5 7l3.5 3.5',
  highlighter: 'M8 14l-4 4v2h6l2-2M8 14l8-10 4 4-8 10zM8 14l4 4',
  line: 'M3 17L17 3l4 4L7 21zM7.5 12.5l2 2M10.5 9.5l2 2M13.5 6.5l2 2',
  arrow: 'M5 19L19 5M10 5h9v9',
  rect: 'M4 6h16v12H4z',
  ellipse: 'M12 5c4.4 0 8 3.1 8 7s-3.6 7-8 7-8-3.1-8-7 3.6-7 8-7z',
  text: 'M5 7V5h14v2M12 5v14M9 19h6',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  cast: 'M3 8V6a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-6M3 12a7 7 0 0 1 7 7M3 16a3 3 0 0 1 3 3',
  upload: 'M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3',
  sliders: 'M4 7h10M18 7h2M4 17h4M12 17h8M14 5v4M8 15v4',
  spark: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6',
  question: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9.5a2.5 2.5 0 1 1 3.3 2.4c-.5.2-.8.7-.8 1.2v.4M12 16.5v.01',
  captions: 'M4 6h16v12H4zM8 11h3M8 14h6M13 11h3',
  rewind: 'M3 12a9 9 0 1 0 3-6.7M3 4v4h4',
  play: 'M8 5v14l11-7z',
  pause: 'M8 5h3v14H8zM13 5h3v14h-3z',
  logout: 'M15 4h4v16h-4M10 16l-4-4 4-4M6 12h10',
  send: 'M5 12h13M13 6l6 6-6 6'
};

export function Icon({ name, size = 20 }) {
  const fill = name === 'play' || name === 'pause';
  return (
    <svg
      viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false"
      fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'}
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/** Visually hidden polite live region. */
export function Announcer({ message }) {
  return <div className="sr-only" role="status" aria-live="polite">{message}</div>;
}
