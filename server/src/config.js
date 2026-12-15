// Runtime configuration. Reads server/.env if present (no dotenv dependency),
// then process.env. Everything Google-related switches to a local fallback when
// the project is not configured, so the app runs on a laptop with no cloud access.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_DIR = path.resolve(here, '..');
export const REPO_DIR = path.resolve(SERVER_DIR, '..');

function loadDotEnv(file) {
  if (!existsSync(file)) return;
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

if (process.env.NODE_ENV !== 'test') loadDotEnv(path.join(SERVER_DIR, '.env'));

const env = process.env;
const isPlaceholder = (v) => !v || v.startsWith('your-') || v.startsWith('set-to-');

const projectId = isPlaceholder(env.GCP_PROJECT_ID) ? '' : env.GCP_PROJECT_ID;
const hasGcp = Boolean(projectId);

export const config = {
  port: Number(env.PORT || 8080),
  projectId,
  region: env.GCP_REGION || 'us-central1',
  bucket: isPlaceholder(env.GCS_BUCKET) ? '' : env.GCS_BUCKET,
  bqDataset: env.BQ_DATASET || 'lostpoint',
  // Current Gemini models are served from the 'global' Vertex AI endpoint, not from us-central1.
  geminiModel: isPlaceholder(env.GEMINI_MODEL) ? 'gemini-3.8-flash' : env.GEMINI_MODEL,
  geminiLocation: env.GEMINI_LOCATION || 'global',
  // Optional Google AI Studio key, used only if Vertex AI refuses (see gemini.js). Never commit it.
  geminiApiKey: isPlaceholder(env.GEMINI_API_KEY) ? '' : env.GEMINI_API_KEY,
  // Free-tier models that answered on 14 Dec 2026 (the bigger 3.x Flash models returned 503 'high demand').
  geminiStudioModels: (env.GEMINI_STUDIO_MODELS ?? 'gemini-flash-latest,gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.8-flash').split(',').map((s) => s.trim()).filter(Boolean),
  // Tried in order when a call fails with a temporary error (see gemini.js withRetries).
  geminiFallbacks: (env.GEMINI_FALLBACKS ?? 'gemini-3.7-flash,gemini-3.5-flash').split(',').map((s) => s.trim()).filter(Boolean),
  alertThreshold: Number(env.ALERT_THRESHOLD || 0.3),
  // memory | gcp. gcp needs GCP_PROJECT_ID and GCS_BUCKET.
  store: env.STORE || (hasGcp && !isPlaceholder(env.GCS_BUCKET) ? 'gcp' : 'memory'),
  // firebase | dev. dev accepts tokens of the form "dev:<uid>" (local only).
  authMode: env.AUTH_MODE || (hasGcp ? 'firebase' : 'dev'),
  // real | mock. mock returns placeholder slide data / recaps, no Gemini, STT or TTS calls.
  ai: env.AI_MODE || (hasGcp ? 'real' : 'mock'),
  promptsDir: env.PROMPTS_DIR || path.join(REPO_DIR, 'prompts'),
  // Built React pages (cd web && npm run build). In dev, use Vite on :5173 instead.
  sofficePath: env.SOFFICE_PATH || 'soffice',
  webDir: env.WEB_DIR || path.join(REPO_DIR, 'web', 'dist'),
  contentDir: path.join(REPO_DIR, 'content'),
  dataDir: env.DATA_DIR || path.join(SERVER_DIR, 'tmp'),
  countsIntervalMs: Number(env.COUNTS_INTERVAL_MS || 5000),
  flushIntervalMs: Number(env.FLUSH_INTERVAL_MS || 30000),
  tapWindowMs: Number(env.TAP_WINDOW_MS || 60000),
  // Tested 14 Dec 2026 on Indian-accented speech: en-US + latest_long was exact; en-IN default garbled it.
  sttLanguage: env.STT_LANGUAGE || 'en-US',
  sttModel: env.STT_MODEL || 'latest_long',
  sttRestartMs: Number(env.STT_RESTART_MS || 270000),
  isProduction: env.NODE_ENV === 'production'
};

if (config.isProduction && config.authMode === 'dev') {
  throw new Error('AUTH_MODE=dev is not allowed with NODE_ENV=production');
}

config.geminiModels = [config.geminiModel, ...config.geminiFallbacks.filter((m) => m !== config.geminiModel)];
