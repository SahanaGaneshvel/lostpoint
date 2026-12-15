// Gemini calls (Vertex AI, or the Gemini API with an AI Studio key as a fallback). Prompt text always comes from prompts/*.md (owned by Person B).
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';
import { spend } from './budget.js';

export class PromptError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** Loads prompts/<name>.md and fills {{placeholders}}. Throws PromptError('prompt_missing'). */
export async function loadPrompt(name, vars = {}) {
  const file = path.join(config.promptsDir, `${name}.md`);
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    throw new PromptError('prompt_missing', `Prompt file prompts/${name}.md is missing.`);
  }
  return text.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (m, key) => (key in vars ? String(vars[key]) : m));
}

export async function promptExists(name) {
  try {
    await readFile(path.join(config.promptsDir, `${name}.md`));
    return true;
  } catch {
    return false;
  }
}

/** Pulls the first JSON object out of a model reply (tolerates ```json fences). */
export function parseJsonReply(text) {
  if (typeof text !== 'string') throw new PromptError('bad_json', 'Empty reply from Gemini.');
  const cleaned = text.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch { /* fall through */ }
    }
    throw new PromptError('bad_json', 'Gemini did not return valid JSON.');
  }
}

const str = (v, max = 4000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Validates the slide_analysis.md output shape (CONTRACTS.md section 5). */
export function validateSlideAnalysis(obj) {
  if (!obj || !Array.isArray(obj.slides) || obj.slides.length === 0) {
    throw new PromptError('bad_json', 'Slide analysis JSON has no "slides" array.');
  }
  return obj.slides.map((s, i) => {
    if (!s || typeof s !== 'object') throw new PromptError('bad_json', `Slide entry ${i + 1} is not an object.`);
    const slide = Number.isInteger(s.slide) && s.slide > 0 ? s.slide : i + 1;
    const diagram = str(s.diagramDescription);
    return {
      slide,
      title: str(s.title, 200),
      summary: str(s.summary),
      keyTerms: Array.isArray(s.keyTerms) ? s.keyTerms.map((t) => str(t, 80)).filter(Boolean).slice(0, 20) : [],
      diagramDescription: diagram || null
    };
  });
}

/** Validates the board_page.md output: a slide record plus the writing, line by line. */
export function validateBoardPage(obj, page) {
  const [rec] = validateSlideAnalysis({ slides: [{ ...(obj || {}), slide: page }] });
  const writing = Array.isArray(obj?.writing)
    ? obj.writing
      .map((w) => (typeof w === 'string' ? { text: w, say: '' } : w))
      .filter((w) => w && str(w.text))
      .map((w) => ({ text: str(w.text, 300), say: str(w.say, 600) }))
      .slice(0, 40)
    : [];
  return { ...rec, slide: page, writing };
}

/** Validates the recap.md output shape. */
export function validateRecap(obj) {
  if (!obj || typeof obj !== 'object' || !str(obj.text)) {
    throw new PromptError('bad_json', 'Recap JSON has no "text".');
  }
  const check = Array.isArray(obj.check)
    ? obj.check.filter((c) => c && str(c.q)).map((c) => ({ q: str(c.q, 400), a: str(c.a, 800) })).slice(0, 3)
    : [];
  return { title: str(obj.title, 200), text: str(obj.text, 6000), check };
}

/** Validates the lecture_notes.md output shape. */
export function validateNotes(obj) {
  if (!obj || typeof obj !== 'object' || !Array.isArray(obj.sections) || !obj.sections.length) {
    throw new PromptError('bad_json', 'Notes JSON has no "sections".');
  }
  const sections = obj.sections
    .filter((s) => s && str(s.heading))
    .map((s) => ({
      heading: str(s.heading, 200),
      points: Array.isArray(s.points) ? s.points.map((x) => str(x, 600)).filter(Boolean).slice(0, 8) : []
    }))
    .slice(0, 12);
  const keyTerms = Array.isArray(obj.keyTerms)
    ? obj.keyTerms.filter((k) => k && str(k.term)).map((k) => ({ term: str(k.term, 80), meaning: str(k.meaning, 300) })).slice(0, 15)
    : [];
  return { title: str(obj.title, 200), overview: str(obj.overview, 1500), sections, keyTerms };
}

// Two ways to reach Gemini, tried in this order:
//  1. Vertex AI with the VM's service account (no key; preferred).
//  2. The Gemini API with a Google AI Studio key (GEMINI_API_KEY in server/.env on the VM only),
//     used when Vertex refuses the project, e.g. 403 "requires an eligible paid billing account",
//     which Google returns for free-trial billing accounts. After such a refusal Vertex is skipped
//     for 10 minutes so students don't wait for doomed retries.
const clients = {};
async function getClient(backend) {
  if (!clients[backend]) {
    const { GoogleGenAI } = await import('@google/genai');
    clients[backend] = backend === 'vertex'
      ? new GoogleGenAI({ vertexai: true, project: config.projectId, location: config.geminiLocation })
      : new GoogleGenAI({ apiKey: config.geminiApiKey, apiVersion: 'v1beta' });
  }
  return clients[backend];
}
let vertexPausedUntil = 0;

// Free-trial projects get Gemini on a best-effort basis: identical requests sometimes fail with
// 403 "requires an eligible paid billing account", 429 or 5xx, then succeed later (measured
// 14 Dec 2026). So each call tries the main model and its fallbacks, with short pauses.
// Only one call is counted against the spending cap.
const RETRYABLE = new Set([403, 408, 429, 500, 502, 503, 504]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function withRetries(attempt, { models, tries = 6, baseMs = 800 } = {}) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    const model = models[i % models.length];
    try {
      return await attempt(model);
    } catch (e) {
      lastErr = e;
      const status = Number(e?.status ?? e?.code);
      if (!RETRYABLE.has(status)) throw e;
      console.warn(`[gemini] ${model} failed with ${status}; attempt ${i + 1} of ${tries}`);
      if (i < tries - 1) await sleep(baseMs * (i + 1));
    }
  }
  throw lastErr;
}

/** parts: an array, or a function (backend) => array (a PDF is sent differently to each). */
async function generate(parts, extraConfig) {
  spend('gemini_calls');
  const partsFor = typeof parts === 'function' ? parts : () => parts;
  const call = async (backend, tries) => {
    const ai = await getClient(backend);
    return withRetries((model) => ai.models.generateContent({
      model,
      contents: [{ role: 'user', parts: partsFor(backend) }],
      config: { temperature: 0.3, thinkingConfig: { thinkingLevel: 'low' }, ...extraConfig }
    }), { models: backend === 'vertex' ? config.geminiModels : config.geminiStudioModels, tries });
  };
  const hasKey = Boolean(config.geminiApiKey);
  if (config.projectId && Date.now() >= vertexPausedUntil) {
    try {
      return await call('vertex', hasKey ? config.geminiModels.length : 6);
    } catch (err) {
      if (!hasKey || Number(err?.status) !== 403) throw err;
      vertexPausedUntil = Date.now() + 10 * 60 * 1000;
      console.warn('[gemini] Vertex AI refused this project (403); using the AI Studio key for 10 minutes');
    }
  }
  if (!hasKey) throw Object.assign(new Error('Gemini is not available: Vertex AI refused and no GEMINI_API_KEY is set.'), { status: 403 });
  return call('studio', 6);
}

async function generateJson(parts) {
  const res = await generate(parts, { responseMimeType: 'application/json' });
  return parseJsonReply(res.text);
}

async function generateText(prompt) {
  const res = await generate([{ text: prompt }], {});
  return (res.text || '').trim();
}

/**
 * One Gemini call for the whole PDF. pdf = { uri?: gs:// URI, bytes: Buffer }.
 * Returns validated slide records.
 */
export async function analyseSlides(pdf, totalPages) {
  if (config.ai === 'mock') return mockSlides(totalPages);
  const prompt = await loadPrompt('slide_analysis', { total_slides: totalPages || 'an unknown number of' });
  // Vertex can read the PDF straight from Cloud Storage; the AI Studio API needs the bytes.
  const filePart = (backend) => (backend === 'vertex' && pdf.uri
    ? { fileData: { fileUri: pdf.uri, mimeType: 'application/pdf' } }
    : { inlineData: { data: pdf.bytes.toString('base64'), mimeType: 'application/pdf' } });
  return validateSlideAnalysis(await generateJson((backend) => [filePart(backend), { text: prompt }]));
}

/**
 * Reads one board page (a PNG snapshot of what the teacher drew) and returns a slide record,
 * so a board page gets the same title, description and key terms as an uploaded slide.
 * transcript = what the teacher said while on this page (helps read handwriting).
 */
export async function analyseBoardPage({ png, page, transcript }) {
  if (config.ai === 'mock') {
    return {
      slide: page,
      title: `[mock] Board page ${page}`,
      summary: `[mock] Placeholder description of board page ${page}. Set AI_MODE=real for Gemini output.`,
      keyTerms: ['mock'],
      diagramDescription: `[mock] The teacher's drawing on page ${page}.`,
      writing: [{ text: '[mock] x² + 2x + 1 = 0', say: '[mock] x squared plus 2 x plus 1 equals 0' }]
    };
  }
  const prompt = await loadPrompt('board_page', { page, transcript: transcript ? transcript.slice(-6000) : '(no captions yet)' });
  const obj = await generateJson([{ inlineData: { data: png.toString('base64'), mimeType: 'image/png' } }, { text: prompt }]);
  return validateBoardPage(obj, page);
}

/** One recap for (slide, language, mode). */
export async function makeRecap({ slideText, transcript, language, mode }) {
  if (config.ai === 'mock') {
    return validateRecap({
      title: `[mock] ${language} ${mode}`,
      text: `[mock recap in ${language}, ${mode} mode] ${slideText}`.slice(0, 1200),
      check: [1, 2, 3].map((n) => ({ q: `[mock] Question ${n}?`, a: `[mock] Answer ${n}.` }))
    });
  }
  const prompt = await loadPrompt('recap', {
    slide_text: slideText, transcript: transcript || '(no transcript)', language, mode
  });
  return validateRecap(await generateJson([{ text: prompt }]));
}

/** Whole-lecture study notes from every slide plus all captions (after class, one per language+style). */
export async function makeLectureNotes({ slidesText, transcript, language, mode }) {
  if (config.ai === 'mock') {
    return validateNotes({
      title: `[mock] Lecture notes (${language}, ${mode})`,
      overview: '[mock] Overview of the lecture.',
      sections: [{ heading: '[mock] Main idea', points: ['[mock] Point one.', '[mock] Point two.'] }],
      keyTerms: [{ term: 'mock', meaning: '[mock] meaning' }]
    });
  }
  const prompt = await loadPrompt('lecture_notes', {
    slides: slidesText || '(no slides)',
    transcript: transcript ? transcript.slice(-40000) : '(no captions were recorded)',
    language, mode
  });
  return validateNotes(await generateJson([{ text: prompt }]));
}

/**
 * Catch-me-up summary. Uses prompts/catch_up.md when Person B has written it,
 * otherwise returns null so the caller can fall back to the raw transcript.
 */
export async function summariseTranscript(transcript) {
  if (!transcript.trim() || !(await promptExists('catch_up'))) return null;
  if (config.ai === 'mock') return `[mock summary] ${transcript.slice(-400)}`;
  const prompt = await loadPrompt('catch_up', { transcript });
  return generateText(prompt);
}

function mockSlides(n) {
  const count = Math.max(1, n || 1);
  return Array.from({ length: count }, (_, i) => ({
    slide: i + 1,
    title: `[mock] Slide ${i + 1}`,
    summary: `[mock] Placeholder summary for slide ${i + 1}. Set AI_MODE=real for Gemini output.`,
    keyTerms: ['mock'],
    diagramDescription: i % 2 ? `[mock] Placeholder diagram description for slide ${i + 1}.` : null
  }));
}
