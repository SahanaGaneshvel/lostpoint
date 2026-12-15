# Raise — architecture

(Codename LostPoint: the repo, VM and service names still use it.)

![Architecture](../pitch/architecture.png)

One Compute Engine **e2-micro** VM in `us-central1` runs every part the team writes.
Speech, AI and storage are Google managed services, so the small VM only passes events and
calls APIs.

```
 Teacher console + projector      Student page (browser)  ───►  Firebase Auth
        │  HTTPS + WebSocket              │                      (sign-in tokens)
        ▼                                 ▼
 ┌──────────────── e2-micro VM · us-central1 ─────────────────┐
 │  Caddy: HTTPS certificate, serves web/, proxies /api /ws   │
 │  ┌─────────────────────────┐   ┌────────────────────────┐  │
 │  │ Live server             │──►│ After-class job        │  │
 │  │ Node.js + Socket.IO     │   │ recaps, notes, audio,  │  │
 │  │ (PM2)                   │   │ BigQuery export        │  │
 │  └─────────────────────────┘   └────────────────────────┘  │
 │  LibreOffice (headless): PowerPoint -> PDF on upload       │
 └────────────────────────────────────────────────────────────┘
        │ API calls with the VM's service account
        ▼
 Speech-to-Text · Vertex AI Gemini · Text-to-Speech
 Firestore · Cloud Storage · BigQuery
```

## Data flows

### 1. Before class: slides in
1. Teacher signs in with Google and uploads a PDF or PowerPoint (PPTX, PPT, ODP).
   PowerPoint files are turned into PDF on the VM with headless LibreOffice (`server/src/convert.js`).
2. Server saves it to Cloud Storage (`slides/<sessionId>.pdf`).
3. Server sends the PDF's Cloud Storage URI to Gemini once, with `prompts/slide_analysis.md`.
   Gemini returns per slide: summary, key terms, diagram description.
4. Server stores per-slide data in Firestore. Key terms become Speech-to-Text phrase hints.

### 1b. Before class, no slides: a board
1. Teacher picks Whiteboard or Blackboard (`POST /api/sessions/:id/board`). Board pages are slides.
2. While teaching, strokes go to the server in 50 ms chunks (`board_draw`) and on to every phone.
3. When the teacher leaves a page, pauses, or ends the class, the browser sends a PNG of the page;
   Gemini (`prompts/board_page.md`) returns the same record as for a slide, so everything below
   works the same for boards.

### 2. During class: slide sync and taps
1. Teacher moves to a slide → `slide_change` → server broadcasts `slide_changed`.
2. Student taps → `tap_lost` / `tap_got_it`. Server counts in memory per slide,
   one tap per student per minute.
3. Every 5 s the server sends `counts` to the teacher; above the alert threshold it sends `alert`.
4. Every 30 s the server writes counts to Firestore.

### 3. During class: live captions
1. Teacher console captures the mic (16 kHz, mono, LINEAR16) and sends `audio_chunk` frames.
2. Server streams them to Speech-to-Text (language and model from `STT_LANGUAGE` / `STT_MODEL`, phrase hints from the current slides).
3. Server broadcasts `caption` to students; final lines are saved with the slide number.
4. Streaming sessions are limited to about 5 minutes: open a new stream before the old one ends.

### 4. After class: recaps
1. Teacher ends the session → after-class job starts.
2. For each flagged slide × each (language, mode) students chose: one Gemini call with
   `prompts/recap.md`, using slide data + that slide's transcript.
3. Recaps are cached per slide + language + mode, not per student.
4. One set of lecture notes per (language, mode) from the slides and the whole transcript
   (`prompts/lecture_notes.md`); students can download them as PDF or text.
5. Text-to-Speech makes audio for students who chose audio; files go to Cloud Storage.
6. Per-slide totals are written to BigQuery.

## VM setup

| Area | Setting |
|---|---|
| Machine | e2-micro, Ubuntu LTS, 30 GB standard disk, `us-central1` (free tier region) |
| Network | Static external IP; firewall open on 80 and 443 only |
| HTTPS | Caddy with a free certificate for `raiseclass.duckdns.org` (free DuckDNS name pointing at the static IP). Required because browsers only allow mic access on HTTPS |
| App | Node.js 20 + PM2, restarted on reboot; LibreOffice Impress (headless) for PowerPoint uploads |
| Memory | 1 GB swap file; `--max-old-space-size=512`; no builds on the VM |
| Permissions | Dedicated service account attached to the VM. Roles: Vertex AI User, Cloud Datastore User, Storage Object Admin, BigQuery Data Editor, BigQuery Job User |
| APIs | Speech-to-Text, Text-to-Speech, Vertex AI, Firestore, Cloud Storage, BigQuery |
| Sign-in | Firebase Auth in the browser; server verifies ID tokens with the Firebase Admin SDK |
| Safety | Disk snapshot on 14 December; backup demo video on 15 December |

The VM is in the US, so events make a round trip from Chennai. Measure the delay on day 1.

## Folder layout

```
server/
  src/index.js          Express app, static files, /api routes
  src/sockets.js        Socket.IO events (see docs/CONTRACTS.md)
  src/auth.js           Firebase ID token checks
  src/store.js          Firestore and Cloud Storage helpers
  src/gemini.js         slide analysis + recaps (loads prompts/*.md)
  src/stt.js            Speech-to-Text streaming bridge with reconnect
  src/tts.js            Text-to-Speech
  src/convert.js        PowerPoint -> PDF with headless LibreOffice
  src/budget.js         spending caps on AI calls
  src/recapJob.js       after-class job
  src/bigquery.js       session export
  test/                 unit tests
web/                    React 19 + Vite, built to web/dist (served by Caddy)
  teacher/ student/ recap/ index.html   page entries
  src/teacher/TeacherApp.jsx   sign-in, create, lobby (code + QR + upload), presenter dashboard
  src/student/StudentApp.jsx   join, live slide + description, Lost/Got it, captions, catch up, ask
  src/teacher/Projector.jsx    projector window: slides only, synced with BroadcastChannel
  src/recap/RecapApp.jsx       recap cards, audio player, 3-question check, lecture notes, download
  src/lib/client.js            auth (Firebase or dev), API, socket, mic, PDF.js
  src/lib/pcm-worklet.js       AudioWorklet: mic -> 16 kHz LINEAR16 100 ms frames
  src/lib/i18n.jsx             loads /content/strings.json at runtime
  src/ui/                      design system (ui.css) + shared components
  src/lib/firebase-config.js   public Firebase web config (null = local dev mode)
infra/
  setup-vm.sh  Caddyfile  ecosystem.config.cjs  deploy.sh  GCLOUD.md (commands for a human)
prompts/   content/   test/load/   test/checklists/   pitch/
```

## Local fallbacks (no cloud needed)

`server/src/config.js` picks each mode from the environment. With no `GCP_PROJECT_ID`:

| Setting | Default without GCP | With GCP |
|---|---|---|
| `STORE` | `memory` (data in RAM, files in `server/tmp/`) | `gcp` (Firestore + Cloud Storage) |
| `AUTH_MODE` | `dev` (tokens `dev:<uid>`, refused when `NODE_ENV=production`) | `firebase` |
| `AI_MODE` | `mock` (placeholder slide data, recaps, captions, audio) | `real` (Gemini, STT, TTS, BigQuery) |

Each can be set on its own, e.g. `AI_MODE=real STORE=memory` to test Gemini from a laptop with
`gcloud auth application-default login`.
