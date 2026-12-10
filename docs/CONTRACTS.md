# LostPoint — contracts

**Version: 1.0 (11 December 2026)**
Change this file only as described in AGENTS.md section 2: bump the version, log it in
`docs/DECISIONS.md`, and note it in `docs/HANDOFF.md`.

## 1. Socket.IO events

All events go through one Socket.IO connection at path `/ws`. The client sends its Firebase
ID token in `auth: { token }` when connecting.

### Client → server

| Event | Sent by | Payload |
|---|---|---|
| `join` | both | `{ sessionCode: string, role: "teacher" \| "student", prefs?: { lang: "en" \| "ta" \| "hi", mode: "normal" \| "simple", captions: boolean, audio: boolean } }` |
| `slide_change` | teacher | `{ slide: number }` (1-based) |
| `tap_lost` | student | `{ slide: number }` |
| `tap_got_it` | student | `{ slide: number }` |
| `audio_chunk` | teacher | binary `ArrayBuffer`, LINEAR16, 16 kHz, mono, about 100 ms per chunk |
| `catch_me_up` | student | `{}` → acknowledged with `{ summary: string }` |
| `question` | student | `{ slide: number, text: string }` (max 200 characters) |
| `end_session` | teacher | `{}` |

### Server → client

| Event | Sent to | Payload |
|---|---|---|
| `session_state` | the joiner | `{ sessionId, title, slide, totalSlides, slideData: SlideData }` |
| `slide_changed` | all students | `{ slide, slideData: SlideData }` |
| `counts` | teacher | `{ slide, lost, gotIt, present }` every 5 s |
| `alert` | teacher | `{ slide, lostPct, title }` when lost / present ≥ 0.3 (tunable) |
| `caption` | students with captions on | `{ slide, text, isFinal: boolean }` |
| `question` | teacher | `{ slide, text }` |
| `session_ended` | all | `{ recapUrl: string }` |
| `error` | the sender | `{ code: string, message: string }` |

`SlideData` = `{ summary: string, keyTerms: string[], diagramDescription: string | null }`

Rate limit: one `tap_lost` or `tap_got_it` per student per 60 s; extra taps are ignored.

## 2. REST API

| Method and path | Who | Body / result |
|---|---|---|
| `GET /api/health` | anyone | `{ ok: true }` |
| `POST /api/sessions` | teacher | `{ title }` → `{ sessionId, sessionCode }` |
| `POST /api/sessions/:id/slides` | teacher | multipart PDF (max 20 MB) → `{ totalSlides }` after Gemini analysis |
| `POST /api/sessions/:id/end` | teacher | → `{ ok: true }`, starts the after-class job |
| `GET /api/sessions/:id/recap` | student | → `{ status: "pending" \| "ready", items: [{ slide, title, text, audioUrl? }] }` |

## 3. Firestore layout

```
sessions/{sessionId}
  code, title, teacherUid, status ("live" | "ended"), totalSlides, pdfPath, createdAt
sessions/{sessionId}/slides/{slideNo}
  summary, keyTerms[], diagramDescription, text
sessions/{sessionId}/taps/{slideNo}
  lost, gotIt, updatedAt
sessions/{sessionId}/students/{uid}
  lang, mode, audio, flaggedSlides[]
sessions/{sessionId}/captions/{autoId}
  slide, text, ts
recaps/{sessionId}_{slideNo}_{lang}_{mode}
  text, audioPath
```

## 4. BigQuery

Dataset `lostpoint`, table `slide_stats`:
`session_id STRING, title STRING, date DATE, slide INT64, slide_title STRING, lost INT64, got_it INT64, present INT64`

## 5. Prompt files (owned by B, loaded by A)

- `prompts/slide_analysis.md` and `prompts/recap.md`.
- Placeholders use double braces: `{{slide_text}}`, `{{transcript}}`, `{{language}}`, `{{mode}}`.
- Each prompt ends by asking for **JSON only**, in the exact shape below.

`slide_analysis.md` → `{ "slides": [ { "slide": 1, "title": "", "summary": "", "keyTerms": [""], "diagramDescription": "" } ] }`

`recap.md` → `{ "title": "", "text": "", "check": [ { "q": "", "a": "" } ] }`

## 6. UI strings (owned by B, used by A)

`content/strings.json`:

```json
{
  "en": { "btn.lost": "I'm lost", "btn.gotIt": "Got it" },
  "ta": { "btn.lost": "...", "btn.gotIt": "..." },
  "hi": { "btn.lost": "...", "btn.gotIt": "..." }
}
```

Keys use `area.name`. A adds a key in English with a `TODO` value and notes it in HANDOFF;
B fills in the wording and translations.
