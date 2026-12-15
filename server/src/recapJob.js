// After-class job: recaps for flagged slides, cached per (slide, language, mode), plus audio
// and the BigQuery export. Runs once when the teacher ends the session.
import { getStore, recapKey } from './store.js';
import { makeLectureNotes, makeRecap } from './gemini.js';
import { synthesize } from './tts.js';
import { exportSlideStats } from './bigquery.js';

const LANGUAGE_NAMES = { en: 'English', ta: 'Tamil', hi: 'Hindi' };
const CONCURRENCY = 6;

export function slideText(s) {
  if (!s) return '';
  return [
    s.title && `Title: ${s.title}`,
    s.summary && `Summary: ${s.summary}`,
    s.keyTerms?.length && `Key terms: ${s.keyTerms.join(', ')}`,
    s.diagramDescription && `Diagram: ${s.diagramDescription}`,
    s.writing?.length && `Written on the board:\n${s.writing.map((w) => `- ${w.text}${w.say ? ` (read as: ${w.say})` : ''}`).join('\n')}`,
    s.text
  ].filter(Boolean).join('\n');
}

/** Unique (slide, lang, mode) jobs, and whether any student in that group wants audio. */
export function planRecaps(students) {
  const jobs = new Map();
  for (const st of students.values()) {
    for (const slide of st.flaggedSlides || []) {
      const k = `${slide}|${st.lang}|${st.mode}`;
      const job = jobs.get(k) || { slide, lang: st.lang, mode: st.mode, audio: false };
      job.audio = job.audio || Boolean(st.audio);
      jobs.set(k, job);
    }
  }
  return [...jobs.values()];
}

/** Unique (lang, mode) pairs among all students: one set of lecture notes per pair. */
export function planNotes(students) {
  const pairs = new Map();
  for (const st of students.values()) pairs.set(`${st.lang}|${st.mode}`, { lang: st.lang, mode: st.mode });
  return [...pairs.values()];
}

async function pool(items, limit, fn) {
  const results = [];
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await fn(items[idx]).then(
        (v) => ({ ok: true, v }),
        (e) => ({ ok: false, e })
      );
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * @param {import('./live.js').LiveSession} live  ended session (still in memory)
 * @returns {{recaps:number, failed:number, rows:number, ms:number}}
 */
export async function runRecapJob(live, log = console) {
  const started = Date.now();
  const store = await getStore();
  await store.updateSession(live.id, { recapStatus: 'pending' });

  const students = new Map(
    [...live.students].map(([uid, st]) => [uid, { ...st, flaggedSlides: [...st.flaggedSlides] }])
  );
  const jobs = planRecaps(students);

  const results = await pool(jobs, CONCURRENCY, async (job) => {
    const key = recapKey(live.id, job.slide, job.lang, job.mode);
    let recap = await store.getRecap(key);
    if (!recap) {
      const s = live.slides.find((x) => x.slide === job.slide);
      const transcript = live.captions.filter((c) => c.slide === job.slide).map((c) => c.text).join(' ');
      recap = await makeRecap({
        slideText: slideText(s) || `Slide ${job.slide}`,
        transcript,
        language: LANGUAGE_NAMES[job.lang],
        mode: job.mode
      });
      await store.saveRecap(key, recap);
    }
    if (job.audio && !recap.audioPath) {
      const audio = await synthesize(`${recap.title}. ${recap.text}`, job.lang);
      const audioPath = await store.saveAudio(`${key}.mp3`, audio);
      await store.saveRecap(key, { audioPath });
    }
    return key;
  });

  // Downloadable lecture notes from all slides + all captions, one per (language, style) in use.
  const slidesText = (live.slides || []).map((x) => `Slide ${x.slide}\n${slideText(x)}`).join('\n\n');
  const fullTranscript = live.captions.map((c) => c.text).join(' ');
  const noteResults = (slidesText || fullTranscript)
    ? await pool(planNotes(students), CONCURRENCY, async ({ lang, mode }) => {
      const key = recapKey(live.id, 'notes', lang, mode);
      if (await store.getRecap(key)) return key;
      const notes = await makeLectureNotes({ slidesText, transcript: fullTranscript, language: LANGUAGE_NAMES[lang], mode });
      await store.saveRecap(key, { notes });
      return key;
    })
    : [];

  const failed = [...results, ...noteResults].filter((r) => !r.ok);
  for (const f of failed) log.error('[recap] job failed:', f.e?.message || f.e);

  const date = new Date().toISOString().slice(0, 10);
  const rows = Array.from({ length: live.totalSlides }, (_, i) => {
    const c = live.counts(i + 1);
    return {
      session_id: live.id, title: live.title, date, slide: i + 1,
      slide_title: live.slideData(i + 1).title || null,
      lost: c.lost, got_it: c.gotIt, present: live.students.size
    };
  });
  let exported = 0;
  try {
    exported = await exportSlideStats(rows);
  } catch (e) {
    log.error('[recap] BigQuery export failed:', e.message);
  }

  await store.updateSession(live.id, { recapStatus: 'ready', recapFailed: failed.length });
  const ms = Date.now() - started;
  log.info?.(`[recap] ${live.id}: ${jobs.length - failed.length}/${jobs.length} recaps, ${exported} rows, ${ms} ms`);
  return { recaps: jobs.length - failed.length, failed: failed.length, rows: exported, ms };
}
