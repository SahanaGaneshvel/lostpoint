// Gemini calls (Vertex AI). Prompt text always comes from prompts/*.md (owned by Person B).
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

let client = null;
async function getClient() {
  if (!client) {
    const { GoogleGenAI } = await import('@google/genai');
    client = new GoogleGenAI({ vertexai: true, project: config.projectId, location: config.geminiLocation });
  }
  return client;
}

async function generateJson(parts) {
  spend('gemini_calls');
  const ai = await getClient();
  const res = await ai.models.generateContent({
    model: config.geminiModel,
    contents: [{ role: 'user', parts }],
    config: { responseMimeType: 'application/json', temperature: 0.3, thinkingConfig: { thinkingLevel: 'low' } }
  });
  return parseJsonReply(res.text);
}

async function generateText(prompt) {
  spend('gemini_calls');
  const ai = await getClient();
  const res = await ai.models.generateContent({
    model: config.geminiModel,
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    config: { temperature: 0.3, thinkingConfig: { thinkingLevel: 'low' } }
  });
  return (res.text || '').trim();
}

/**
 * One Gemini call for the whole PDF. pdf = { uri } (gs://) or { bytes } (Buffer).
 * Returns validated slide records.
 */
export async function analyseSlides(pdf, totalPages) {
  if (config.ai === 'mock') return mockSlides(totalPages);
  const prompt = await loadPrompt('slide_analysis', { total_slides: totalPages || 'an unknown number of' });
  const filePart = pdf.uri
    ? { fileData: { fileUri: pdf.uri, mimeType: 'application/pdf' } }
    : { inlineData: { data: pdf.bytes.toString('base64'), mimeType: 'application/pdf' } };
  return validateSlideAnalysis(await generateJson([filePart, { text: prompt }]));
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
