// Hard spending caps for the paid Google APIs (Gemini, Speech-to-Text, Text-to-Speech).
// The ceilings below are fixed in code on purpose: an env var can lower a cap, never raise it.
// Worst case with every cap reached is about $60 (about ₹5,000), well under the free-trial credit.
// Usage is kept in DATA_DIR/usage.json so a restart does not reset the totals.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

// [per day, whole project]
const CEILINGS = {
  gemini_calls: [300, 2000], //    ~ $0.01 a call  -> at most ~ $20
  stt_seconds: [4 * 3600, 25 * 3600], // $0.016 a minute -> at most ~ $24
  tts_chars: [200000, 1000000] // up to $16 per 1M chars -> at most ~ $16
};

export class BudgetError extends Error {
  constructor(kind) {
    super(`Spending cap reached for ${kind}`);
    this.code = 'budget_exceeded';
    this.kind = kind;
  }
}

function capsFromEnv() {
  const caps = {};
  for (const [kind, [day, total]] of Object.entries(CEILINGS)) {
    const key = `CAP_${kind.toUpperCase()}`;
    const lower = (v, max) => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : max;
    };
    caps[kind] = [lower(process.env[`${key}_DAY`], day), lower(process.env[`${key}_TOTAL`], total)];
  }
  return caps;
}

const caps = capsFromEnv();
const file = path.join(config.dataDir, 'usage.json');
const today = () => new Date().toISOString().slice(0, 10);
let usage = load();
let saveTimer = null;

function blank() {
  return { day: today(), daily: {}, total: {} };
}

function load() {
  if (config.ai === 'mock' || !existsSync(file)) return blank();
  try {
    const u = JSON.parse(readFileSync(file, 'utf8'));
    return { day: u.day || today(), daily: u.daily || {}, total: u.total || {} };
  } catch {
    return blank();
  }
}

function save() {
  if (config.ai === 'mock' || saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      mkdirSync(config.dataDir, { recursive: true });
      writeFileSync(file, JSON.stringify(usage));
    } catch (e) {
      console.error('[budget] could not save usage:', e.message);
    }
  }, 2000);
  saveTimer.unref?.();
}

function rollDay() {
  if (usage.day !== today()) usage = { ...usage, day: today(), daily: {} };
}

/** True when `amount` more of `kind` still fits under both caps. */
export function canSpend(kind, amount = 1) {
  rollDay();
  const [day, total] = caps[kind];
  return (usage.daily[kind] || 0) + amount <= day && (usage.total[kind] || 0) + amount <= total;
}

/** Records spending; throws BudgetError (and records nothing) if it would pass a cap. */
export function spend(kind, amount = 1) {
  if (config.ai === 'mock') return;
  if (!canSpend(kind, amount)) {
    console.error(`[budget] cap reached: ${kind}`);
    throw new BudgetError(kind);
  }
  usage.daily[kind] = (usage.daily[kind] || 0) + amount;
  usage.total[kind] = (usage.total[kind] || 0) + amount;
  save();
}

/** For /api/stats: what has been used against each cap. */
export function budgetReport() {
  rollDay();
  return Object.fromEntries(Object.keys(caps).map((kind) => [kind, {
    today: usage.daily[kind] || 0, dayCap: caps[kind][0],
    total: usage.total[kind] || 0, totalCap: caps[kind][1]
  }]));
}
