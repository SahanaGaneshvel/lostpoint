import './helpers.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { LiveSession, normalisePrefs } = await import('../src/live.js');
const { parseJsonReply, validateSlideAnalysis, validateRecap, PromptError } = await import('../src/gemini.js');
const { planRecaps, slideText } = await import('../src/recapJob.js');
const { countPdfPages } = await import('../src/api.js');
const { clipToBytes } = await import('../src/tts.js');
const { newSessionCode } = await import('../src/store.js');
const { downsample, floatTo16 } = await import('../../web/src/lib/pcm.js');
const { tinyPdf } = await import('./helpers.js');

function session(totalSlides = 5) {
  return new LiveSession({ sessionId: 's1', code: 'ABC234', title: 'T', teacherUid: 't', status: 'live', totalSlides });
}

test('session codes are 6 unambiguous characters', () => {
  for (let i = 0; i < 50; i++) assert.match(newSessionCode(), /^[A-HJ-NP-Z2-9]{6}$/);
});

test('one tap per student per slide per kind per 60 s', () => {
  const s = session();
  s.addStudent('u1', {});
  assert.equal(s.tap('u1', 1, 'lost', 1000), true);
  assert.equal(s.tap('u1', 1, 'lost', 30000), false, 'repeat within 60 s ignored');
  assert.equal(s.tap('u1', 1, 'lost', 61001), true, 'allowed again after 60 s');
  assert.equal(s.tap('u1', 2, 'lost', 1000), true, 'other slide is separate');
});

test('latest tap wins: lost then got it moves the student across', () => {
  const s = session();
  s.addStudent('u1', {});
  s.addStudent('u2', {});
  s.tap('u1', 1, 'lost', 0);
  s.tap('u2', 1, 'lost', 0);
  assert.deepEqual(s.counts(1), { slide: 1, lost: 2, gotIt: 0, present: 2 });
  s.tap('u1', 1, 'gotIt', 5000);
  assert.deepEqual(s.counts(1), { slide: 1, lost: 1, gotIt: 1, present: 2 });
  assert.deepEqual([...s.students.get('u1').flaggedSlides], [1], 'slide stays flagged for the recap');
});

test('taps on invalid slides are ignored', () => {
  const s = session(3);
  s.addStudent('u1', {});
  assert.equal(s.tap('u1', 0, 'lost'), false);
  assert.equal(s.tap('u1', 4, 'lost'), false);
  assert.equal(s.tap('u1', 1.5, 'lost'), false);
  assert.equal(s.tap('u1', 1, 'other'), false);
});

test('alert fires once when lost/present crosses the threshold, re-arms below it', () => {
  const s = session();
  for (const u of ['a', 'b', 'c', 'd']) s.addStudent(u, {});
  s.tap('a', 1, 'lost', 0);
  assert.equal(s.checkAlert(1), null, '25% is below 30%');
  s.tap('b', 1, 'lost', 0);
  assert.deepEqual(s.checkAlert(1), { slide: 1, lostPct: 0.5, title: '' });
  assert.equal(s.checkAlert(1), null, 'no repeat while still above');
  s.tap('a', 1, 'gotIt', 0);
  s.tap('b', 1, 'gotIt', 0);
  assert.equal(s.checkAlert(1), null);
  s.tap('c', 1, 'lost', 0);
  s.tap('d', 1, 'lost', 0);
  assert.ok(s.checkAlert(1), 'fires again after dropping below');
});

test('present counts unique students with an open socket', () => {
  const s = session();
  s.addStudent('u1', {});
  s.addStudent('u1', {}); // second tab
  s.addStudent('u2', {});
  assert.equal(s.present, 2);
  s.removeStudentSocket('u1');
  assert.equal(s.present, 2);
  s.removeStudentSocket('u1');
  assert.equal(s.present, 1);
});

test('prefs are normalised', () => {
  assert.deepEqual(normalisePrefs({ lang: 'xx', mode: 'weird', captions: false, audio: 1 }),
    { lang: 'en', mode: 'normal', captions: false, audio: true });
  assert.deepEqual(normalisePrefs(undefined), { lang: 'en', mode: 'normal', captions: true, audio: false });
});

test('question rate limit is 20 s', () => {
  const s = session();
  assert.equal(s.canAsk('u', 0), true);
  assert.equal(s.canAsk('u', 10000), false);
  assert.equal(s.canAsk('u', 20001), true);
});

test('parseJsonReply handles fences and surrounding text', () => {
  assert.deepEqual(parseJsonReply('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJsonReply('Here you go: {"a":2} thanks'), { a: 2 });
  assert.throws(() => parseJsonReply('nope'), PromptError);
});

test('slide analysis validation fills gaps and rejects bad shapes', () => {
  const out = validateSlideAnalysis({ slides: [{ title: 'A', summary: 'S', keyTerms: ['x', 3, ''], diagramDescription: '' }] });
  assert.deepEqual(out, [{ slide: 1, title: 'A', summary: 'S', keyTerms: ['x'], diagramDescription: null }]);
  assert.throws(() => validateSlideAnalysis({}), /slides/);
  assert.throws(() => validateSlideAnalysis({ slides: [] }), /slides/);
});

test('recap validation keeps at most 3 check questions', () => {
  const r = validateRecap({ title: 't', text: 'body', check: [1, 2, 3, 4].map((n) => ({ q: `q${n}`, a: `a${n}` })) });
  assert.equal(r.check.length, 3);
  assert.throws(() => validateRecap({ title: 'x' }), /text/);
});

test('prompt files: placeholders are filled, missing file is a clear error', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'lp-prompts-'));
  writeFileSync(path.join(dir, 'recap.md'), 'Explain {{slide_text}} in {{ language }}; keep {{unknown}}.');
  process.env.PROMPTS_DIR = dir;
  const { config } = await import('../src/config.js');
  const prev = config.promptsDir;
  config.promptsDir = dir;
  const { loadPrompt } = await import('../src/gemini.js');
  assert.equal(await loadPrompt('recap', { slide_text: 'X', language: 'Tamil' }), 'Explain X in Tamil; keep {{unknown}}.');
  await assert.rejects(loadPrompt('slide_analysis'), (e) => e.code === 'prompt_missing');
  config.promptsDir = prev;
});

test('recap plan groups students by (slide, lang, mode)', () => {
  const students = new Map([
    ['a', { lang: 'ta', mode: 'simple', audio: false, flaggedSlides: [2, 3] }],
    ['b', { lang: 'ta', mode: 'simple', audio: true, flaggedSlides: [2] }],
    ['c', { lang: 'en', mode: 'normal', audio: false, flaggedSlides: [2] }]
  ]);
  const plan = planRecaps(students).map((j) => `${j.slide}${j.lang}${j.mode}${j.audio}`).sort();
  assert.deepEqual(plan, ['2ennormalfalse', '2tasimpletrue', '3tasimplefalse']);
  assert.match(slideText({ title: 'T', summary: 'S', keyTerms: ['k'] }), /Title: T\nSummary: S\nKey terms: k/);
});

test('PDF page counter', () => {
  assert.equal(countPdfPages(tinyPdf(4)), 4);
  assert.equal(countPdfPages(Buffer.from('%PDF-1.7 compressed')), 0);
});

test('TTS input is clipped on a character boundary', () => {
  const tamil = 'தமிழ்'.repeat(1000);
  const out = clipToBytes(tamil, 100);
  assert.ok(Buffer.byteLength(out) <= 100);
  assert.ok(tamil.startsWith(out));
});

test('audio: 48 kHz float to 16 kHz LINEAR16', () => {
  const input = new Float32Array(4800).fill(0.5); // 100 ms at 48 kHz
  const down = downsample(input, 48000, 16000);
  assert.equal(down.length, 1600);
  const pcm = floatTo16(down);
  assert.equal(pcm[0], Math.trunc(0.5 * 0x7fff));
  assert.deepEqual([...floatTo16(new Float32Array([-2, 2]))], [-32768, 32767]);
});

test('spending caps: ceilings are fixed in code and block anything above them', async () => {
  const { canSpend, budgetReport } = await import('../src/budget.js');
  const r = budgetReport();
  assert.ok(r.gemini_calls.totalCap <= 2000);
  assert.ok(r.stt_seconds.totalCap <= 25 * 3600);
  assert.ok(r.tts_chars.totalCap <= 1000000);
  assert.equal(canSpend('gemini_calls', 1), true);
  assert.equal(canSpend('gemini_calls', 2001), false);
  assert.equal(canSpend('tts_chars', 1000001), false);
});

test('Gemini calls retry temporary errors across fallback models', async () => {
  const { withRetries } = await import('../src/gemini.js');
  const seen = [];
  const err = (status) => Object.assign(new Error('x'), { status });
  const out = await withRetries(async (m) => {
    seen.push(m);
    if (seen.length < 3) throw err(403);
    return 'ok';
  }, { models: ['a', 'b'], baseMs: 1 });
  assert.equal(out, 'ok');
  assert.deepEqual(seen, ['a', 'b', 'a']);
  await assert.rejects(withRetries(async () => { throw err(400); }, { models: ['a'], baseMs: 1 }), /x/);
  let n = 0;
  await assert.rejects(withRetries(async () => { n++; throw err(503); }, { models: ['a'], tries: 3, baseMs: 1 }));
  assert.equal(n, 3);
});

test('detectSlidesType: PDF, PowerPoint, and anything else refused', async () => {
  const { detectSlidesType } = await import('../src/convert.js');
  assert.equal(detectSlidesType(Buffer.from('%PDF-1.7 rest'), 'a.pdf'), 'pdf');
  assert.equal(detectSlidesType(Buffer.from('%PDF-1.7 rest'), 'renamed.pptx'), 'pdf');
  const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.alloc(20)]);
  assert.equal(detectSlidesType(zip, 'Lecture 7.PPTX'), 'office');
  assert.equal(detectSlidesType(zip, 'archive.zip'), null, 'a zip that is not slides');
  const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), Buffer.alloc(20)]);
  assert.equal(detectSlidesType(ole, 'old.ppt'), 'office');
  assert.equal(detectSlidesType(Buffer.from('hello world'), 'x.pdf'), null);
  assert.equal(detectSlidesType(undefined, 'x.pdf'), null);
});

test('planNotes: one set of lecture notes per language and style in use', async () => {
  const { planNotes } = await import('../src/recapJob.js');
  const students = new Map([
    ['a', { lang: 'en', mode: 'normal' }], ['b', { lang: 'en', mode: 'normal' }],
    ['c', { lang: 'ta', mode: 'simple' }], ['d', { lang: 'hi', mode: 'normal' }]
  ]);
  const plan = planNotes(students).map((p) => `${p.lang}-${p.mode}`).sort();
  assert.deepEqual(plan, ['en-normal', 'hi-normal', 'ta-simple']);
});
