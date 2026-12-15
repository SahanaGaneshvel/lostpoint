// Small helpers for "download your notes": a plain-text file (works everywhere) and print-to-PDF.

/** Saves text as a UTF-8 .txt file (with BOM so Tamil and Hindi open correctly on Windows). */
export function downloadText(filename, text) {
  const blob = new Blob(['﻿', text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** A file-name-safe slug, keeping Tamil/Hindi letters. */
export function fileSlug(s, fallback = 'notes') {
  const slug = String(s || '').trim().replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '-').slice(0, 60);
  return slug || fallback;
}

/** Lecture notes + the student's slide recaps as readable plain text. */
export function notesToText({ classTitle, date, notes, items, labels }) {
  const out = [];
  out.push(classTitle || labels.notes, date, '');
  if (notes) {
    out.push(notes.title || labels.notes, '');
    if (notes.overview) out.push(notes.overview, '');
    for (const sec of notes.sections || []) {
      out.push(sec.heading);
      for (const p of sec.points || []) out.push(`  - ${p}`);
      out.push('');
    }
    if (notes.keyTerms?.length) {
      out.push(labels.keyTerms);
      for (const k of notes.keyTerms) out.push(`  - ${k.term}: ${k.meaning}`);
      out.push('');
    }
  }
  if (items?.length) {
    out.push(labels.yourSlides, '');
    for (const it of items) {
      out.push(`${labels.slide(it.slide)}: ${it.title || ''}`, it.text || '', '');
      if (it.check?.length) {
        out.push(labels.check);
        it.check.forEach((c, i) => out.push(`  ${i + 1}. ${c.q}`, `     ${c.a}`));
        out.push('');
      }
    }
  }
  return out.join('\n');
}
