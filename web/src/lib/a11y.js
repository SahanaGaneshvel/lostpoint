// Display preferences (high contrast, dyslexia-friendly text, larger text), saved per device.
import { useCallback, useEffect, useRef, useState } from 'react';

const KEY = 'lp.a11y';
const DEFAULTS = { contrast: false, dyslexia: false, large: false };

function read() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

export function useDisplayPrefs() {
  const [prefs, setPrefs] = useState(read);
  useEffect(() => {
    const cl = document.documentElement.classList;
    cl.toggle('lp-contrast', prefs.contrast);
    cl.toggle('lp-dyslexia', prefs.dyslexia);
    cl.toggle('lp-large', prefs.large);
    localStorage.setItem(KEY, JSON.stringify(prefs));
  }, [prefs]);
  const toggle = useCallback((k) => setPrefs((p) => ({ ...p, [k]: !p[k] })), []);
  return [prefs, toggle];
}

/** Polite screen-reader announcements through one shared live region. */
export function useAnnouncer() {
  const [msg, setMsg] = useState('');
  const timer = useRef(null);
  const announce = useCallback((text) => {
    setMsg('');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMsg(text), 60);
  }, []);
  return [msg, announce];
}

/** True when a key press should not trigger page shortcuts. */
export function isTyping(e) {
  const el = e.target;
  const tag = el?.tagName;
  return e.altKey || e.ctrlKey || e.metaKey || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable;
}

export const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
