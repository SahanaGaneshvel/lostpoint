// Test environment: local store, dev tokens, mock AI, fast timers. Import before src/*.
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

Object.assign(process.env, {
  NODE_ENV: 'test',
  STORE: 'memory',
  AUTH_MODE: 'dev',
  AI_MODE: 'mock',
  COUNTS_INTERVAL_MS: '100',
  FLUSH_INTERVAL_MS: '200',
  ALERT_THRESHOLD: '0.3',
  DATA_DIR: mkdtempSync(path.join(os.tmpdir(), 'lostpoint-test-'))
});

/** A tiny valid-looking PDF with `pages` pages in an uncompressed page tree. */
export function tinyPdf(pages = 3) {
  const kids = Array.from({ length: pages }, (_, i) => `${i + 3} 0 R`).join(' ');
  let body = '%PDF-1.4\n1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj\n';
  body += `2 0 obj <</Type /Pages /Kids [${kids}] /Count ${pages}>> endobj\n`;
  for (let i = 0; i < pages; i++) {
    body += `${i + 3} 0 obj <</Type /Page /Parent 2 0 R /MediaBox [0 0 612 792]>> endobj\n`;
  }
  return Buffer.from(body + 'trailer <</Root 1 0 R>>\n%%EOF\n', 'latin1');
}

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Resolves with the first `event` payload on `socket`, or rejects after `ms`. */
export function once(socket, event, ms = 3000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), ms);
    socket.once(event, (data) => {
      clearTimeout(t);
      resolve(data);
    });
  });
}
