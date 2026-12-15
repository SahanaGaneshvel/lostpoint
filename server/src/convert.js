// PowerPoint → PDF with LibreOffice (headless), so every later step only ever sees a PDF.
// One conversion at a time: LibreOffice is memory-hungry and the VM is an e2-micro.
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { config } from './config.js';

export class ConvertError extends Error {
  constructor(message) {
    super(message);
    this.code = 'convert_failed';
  }
}

const OFFICE_EXT = new Set(['.pptx', '.ppt', '.odp', '.pps', '.ppsx']);

/** 'pdf', 'office' or null, from the file's first bytes and name. */
export function detectSlidesType(buf, filename = '') {
  if (!buf || buf.length < 8) return null;
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  const ext = path.extname(filename).toLowerCase();
  const zip = buf[0] === 0x50 && buf[1] === 0x4b; // PK: pptx / odp / ppsx
  const ole = buf.readUInt32BE(0) === 0xd0cf11e0; // old binary .ppt / .pps
  if ((zip || ole) && OFFICE_EXT.has(ext)) return 'office';
  return null;
}

let queue = Promise.resolve();

export function officeToPdf(buf, filename) {
  const run = queue.then(() => convert(buf, filename));
  queue = run.catch(() => {});
  return run;
}

async function convert(buf, filename) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'raise-conv-'));
  const ext = path.extname(filename).toLowerCase() || '.pptx';
  const input = path.join(dir, `slides${ext}`);
  try {
    await writeFile(input, buf);
    await new Promise((resolve, reject) => {
      execFile(
        config.sofficePath,
        // A private profile dir avoids clashes with other LibreOffice runs and a locked home dir.
        ['--headless', '--norestore', `-env:UserInstallation=file://${dir}/profile`, '--convert-to', 'pdf', '--outdir', dir, input],
        { timeout: 150_000, windowsHide: true },
        (err, _out, stderr) => (err ? reject(new ConvertError(`LibreOffice failed: ${err.message} ${stderr || ''}`.trim())) : resolve())
      );
    });
    const pdf = await readFile(path.join(dir, 'slides.pdf')).catch(() => null);
    if (!pdf || pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new ConvertError('LibreOffice produced no PDF.');
    return pdf;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
