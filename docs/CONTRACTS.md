# Raise (LostPoint) — contracts

**Version: 1.1 (10 December 2026)** · v1.1 changes are additive; see the changelog at the end.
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
| `tap_lost` | student | `{ slide: number }`, optional ack → `{ ok: boolean }` (`false` = ignored by the rate limit) |
| `tap_got_it` | student | `{ slide: number }`, optional ack → `{ ok: boolean }` |
| `audio_chunk` | teacher | binary `ArrayBuffer`, LINEAR16, 16 kHz, mono, about 100 ms per chunk |
| `catch_me_up` | student | `{}` → acknowledged with `{ summary: string }` |
| `question` | student | `{ slide: number, text: string }` (max 200 characters) |
| `end_session` | teacher | `{}` |
| `board_draw` | teacher (board class) | `{ page, stroke: Stroke }`; a chunk with an existing `id` adds points to that stroke |
| `board_undo` / `board_clear` | teacher (board class) | `{ page }` |
| `board_add_page` | teacher (board class) | `{}` → ack `{ ok, page, totalSlides }`; everyone moves to the new page |
| `board_get` | teacher (board class) | `{ page }` → ack `{ page, strokes: Stroke[] }` |

### Server → client

| Event | Sent to | Payload |
|---|---|---|
| `session_state` | the joiner; again to the whole class after slides are uploaded, a board is started or a page is added | `{ sessionId, title, slide, totalSlides, slideData: SlideData, pdfUrl: string \| null, slideTitles, board: "white" \| "black" \| null, boardPage: { page, strokes } \| null }` |
| `slide_changed` | all students | `{ slide, slideData: SlideData, boardPage? }` |
| `slide_info` | all | `{ slide, slideData, slideTitles }` when a board page has been described |
| `board_draw` | students | `{ page, stroke }` (live chunks) |
| `board_page` | students | `{ page, strokes }` after undo or clear |
| `capture_added` | all | `{ n, page, title, at }` when the teacher captures a board page |
| `counts` | teacher | `{ slide, lost, gotIt, present }` every 5 s |
| `alert` | teacher | `{ slide, lostPct, title }` when lost / present ≥ 0.3 (tunable) |
| `caption` | students with captions on, and the teacher | `{ slide, text, isFinal: boolean }` |
| `question` | teacher | `{ slide, text }` |
| `session_ended` | all | `{ recapUrl: string }` |
| `error` | the sender | `{ code: string, message: string }` |

`SlideData` = `{ title: string, summary: string, keyTerms: string[], diagramDescription: string | null }`

`Stroke` = `{ id: string, c: "#rrggbb", w: number, e: boolean (eraser), a?: number (see-through, highlighter), p: number[] }`,
or a text stroke `{ id, k: "t", c, tx: string (≤ 200), fs: font size as a fraction of the board width, p: [x, y] }`.
Ruler lines, arrows, rectangles and ellipses are ordinary strokes (polylines computed in the browser).
A described board page's `SlideData` may also carry `writing: [{ text, say }]`: each line written on
the board, with maths in Unicode (`text`) and as a screen reader should say it (`say`). Coordinates
`p` are `[x0, y0, x1, y1, ...]` as fractions of a 16:9 board (0..1), `w` is a fraction of the board width.

Rate limit: one tap of each kind per student per slide per 60 s; extra taps are ignored.
A student's latest tap on a slide counts ("Lost" then "Got it" moves them from lost to got it);
any "Lost" tap flags the slide for that student's recap. One `question` per student per 20 s.

`error` codes: `bad_code`, `forbidden`, `already_joined`, `bad_request`, `rate_limited`,
`captions_failed`, `server_error`.

## 2. REST API

| Method and path | Who | Body / result |
|---|---|---|
| `GET /api/health` | anyone | `{ ok: true }` |
| `POST /api/sessions` | teacher | `{ title }` → `{ sessionId, sessionCode }` |
| `POST /api/sessions/:id/slides` | teacher | multipart: `pdf` file (max 20 MB) + optional `pages` (page count from PDF.js) → `{ totalSlides }` after Gemini analysis. Errors: 400 `bad_pdf`, 413 `too_large`, 503 `prompt_missing`, 502 `bad_json` / `gemini_failed` |
| `POST /api/sessions/:id/board` | teacher | `{ color: "white" \| "black" }` → `{ totalSlides: 1, board }`. A class without slides becomes a board class; 409 `has_slides` if slides were uploaded (and slides cannot be uploaded into a board class: 409 `has_board`) |
| `POST /api/sessions/:id/board/:page/describe` | teacher | multipart: `image` (PNG of the page) → `{ slide, title }` after Gemini (`prompts/board_page.md`); the page is stored as a slide record and `slide_info` is broadcast |
| `POST /api/sessions/:id/board/:page/capture` | teacher | multipart `image` (PNG, ≤ 8 MB) → 201 `{ n, page, title, at }`; at most 40 per class; broadcasts `capture_added` |
| `GET /api/sessions/:id/captures/:n.png` | signed-in user | the captured PNG. `GET .../recap` also returns `captures: [{ n, page, title, at, url }]` |
| `GET /api/sessions/:id/pdf` | signed-in user | the PDF (for PDF.js on student phones) |
| `POST /api/sessions/:id/end` | teacher | → `{ ok: true }`, starts the after-class job |
| `GET /api/sessions/:id/recap` | student | → `{ status: "pending" \| "ready", lang?, items: [{ slide, title, text, check: [{ q, a }], audioUrl? }] }` |
| `GET /api/audio/:name.mp3` | anyone with the link | recap audio (name contains the unguessable session id) |
| `GET /api/stats` | anyone | `{ rssMB, heapMB, sockets, uptimeS }` for the load test |

## 3. Firestore layout

```
sessions/{sessionId}
  code, title, teacherUid, status ("live" | "ended"), totalSlides, pdfPath, createdAt,
  currentSlide, recapStatus (null | "pending" | "ready"), recapFailed, endedAt
sessions/{sessionId}/slides/{slideNo}
  title, summary, keyTerms[], diagramDescription, text
sessions/{sessionId}/taps/{slideNo}
  lost, gotIt, updatedAt
sessions/{sessionId}/students/{uid}
  lang, mode, audio, flaggedSlides[]
sessions/{sessionId}/captions/{autoId}
  slide, text, ts
recaps/{sessionId}_{slideNo}_{lang}_{mode}
  title, text, check[{q, a}], audioPath
```

## 4. BigQuery

Dataset `lostpoint`, table `slide_stats`:
`session_id STRING, title STRING, date DATE, slide INT64, slide_title STRING, lost INT64, got_it INT64, present INT64`

## 5. Prompt files (owned by B, loaded by A)

- `prompts/slide_analysis.md` and `prompts/recap.md` (required); `prompts/catch_up.md` (optional).
- Placeholders use double braces: `{{slide_text}}`, `{{transcript}}`, `{{language}}`, `{{mode}}`.
  `slide_analysis.md` may use `{{total_slides}}`. The PDF itself is attached to the request, not a placeholder.
  `{{language}}` is `English`, `Tamil` or `Hindi`; `{{mode}}` is `normal` or `simple`.
- `catch_up.md` gets `{{transcript}}` (last 5 minutes of captions) and returns **plain text**, not JSON.
  While it does not exist, "Catch me up" shows the raw transcript.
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

## Changelog

- **1.3 (15 Dec 2026):** additive. Board tools (highlighter `a`, text strokes `k: "t"`), `writing` in
  board `SlideData`, captures (`capture_added`, two routes, `captures` in the recap response,
  stored as `captures/{sessionId}/{n}.png`).
- **1.2 (15 Dec 2026):** additive. Board classes: `board_*` events, `slide_info`, `board` and
  `boardPage` in `session_state`, the two `/board` routes, `prompts/board_page.md`. Board
  strokes are saved as `boards/{sessionId}.json` (Cloud Storage) with each flush.

- **1.1 (10 Dec 2026, A, approved by Person A in chat):** all additive. `pdfUrl` in `session_state`
  and `GET /api/sessions/:id/pdf` (students need the slides); `title` in `SlideData`; tap acks;
  rate limit made per slide and per kind, latest tap wins; recap items carry `check`;
  `GET /api/audio/:name`, `GET /api/stats`; optional `pages` upload field; optional
  `prompts/catch_up.md`; error codes listed. Prompt and strings formats (sections 5, 6) unchanged
  except the optional catch-up prompt.
