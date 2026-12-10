# LostPoint — task board

Status: `todo` · `doing` · `review` · `done` · `blocked`.
Update the status at the end of every session. Add new tasks at the bottom of the right day.

## 11 December (Fri)

| ID | Task | Owner | Status | Done when |
|---|---|---|---|---|
| A1 | Repo, `server/` skeleton, `/api/health`, lint and test scripts | A | todo | `npm run dev` works locally |
| A2 | VM, static IP, firewall, Caddy HTTPS, PM2, swap; deploy skeleton | A | todo | `https://<ip>.sslip.io/api/health` returns ok from a phone |
| A3 | Teacher, student and recap page shells using `content/strings.json` | A | todo | pages load on the VM with no console errors |
| B1 | Google Cloud console setup: project, APIs, Firestore, bucket, BigQuery dataset, Firebase project + Google and anonymous sign-in, budget alert | B | todo | A confirms access from the VM |
| B2 | `docs/SCREEN_SPEC.md` filled in | B | todo | A has read it before building screens |

## 12 December (Sat)

| ID | Task | Owner | Status | Done when |
|---|---|---|---|---|
| A4 | Sessions, join, slide sync, tap counting, counts + alert events | A | todo | 2 phones + 1 laptop work end to end |
| A5 | Teacher console: PDF upload, presenter, radar, alert banner | A | todo | upload → present → taps visible |
| A6 | Gemini slide analysis wired to `prompts/slide_analysis.md` | A | todo | slide data shows for a sample PDF |
| B3 | `prompts/slide_analysis.md` tested in Google AI Studio | B | todo | returns valid JSON for the sample PDF |
| B4 | Sample lecture PDF (with one confusing slide) + Mockaroo test data | B | todo | files in `test/` |

## 13 December (Sun)

| ID | Task | Owner | Status | Done when |
|---|---|---|---|---|
| A7 | Mic capture + `audio_chunk` + Speech-to-Text bridge + reconnect | A | todo | captions appear within a few seconds |
| A8 | Student page: taps, current slide, captions view, slide description | A | todo | works with TalkBack on |
| B5 | `prompts/recap.md` tested for en/ta/hi × normal/simple | B | todo | 6 sample outputs reviewed |
| B6 | All UI wording + Tamil and Hindi in `content/strings.json` | B | todo | no `TODO` values left |

## 14 December (Mon)

| ID | Task | Owner | Status | Done when |
|---|---|---|---|---|
| A9 | After-class job: recaps, caching, Text-to-Speech, recap page | A | todo | recap ready within 1 minute of ending class |
| A10 | Accessibility modes: simple, dyslexia font, keyboard, Catch me up | A | todo | B's checklist passes |
| A11 | Load test with 30–60 tabs; disk snapshot; tag `day4` | A | todo | no dropped taps, memory under 700 MB |
| B7 | WCAG 2.1 AA checklist + TalkBack walkthrough → issues in HANDOFF | B | todo | list sent to A by 14:00 |
| B8 | Class trial with friends; bug list | B | todo | trial done, bugs logged |

## 15 December (Tue) — code freeze 12:00

| ID | Task | Owner | Status | Done when |
|---|---|---|---|---|
| A12 | Fix bugs from B7/B8; tag `demo-final` | A | todo | tagged before 12:00 |
| B9 | 3-slide deck, demo script, jury Q&A sheet | B | todo | rehearsed twice |
| AB1 | Rehearse the demo; record backup video | both | todo | video saved offline |
