# LostPoint — architecture

One Compute Engine **e2-micro** VM in `us-central1` runs every part the team writes.
Speech, AI and storage are Google managed services, so the small VM only passes events and
calls APIs.

```
 Teacher console (browser)        Student page (browser)  ───►  Firebase Auth
        │  HTTPS + WebSocket              │                      (sign-in tokens)
        ▼                                 ▼
 ┌──────────────── e2-micro VM · us-central1 ─────────────────┐
 │  Caddy: HTTPS certificate, serves web/, proxies /api /ws   │
 │  ┌─────────────────────────┐   ┌────────────────────────┐  │
 │  │ Live server             │──►│ After-class job        │  │
 │  │ Node.js + Socket.IO     │   │ recaps, audio, export  │  │
 │  └─────────────────────────┘   └────────────────────────┘  │
 └────────────────────────────────────────────────────────────┘
        │ API calls with the VM's service account
        ▼
 Speech-to-Text · Vertex AI Gemini · Text-to-Speech
 Firestore · Cloud Storage · BigQuery
```

## Data flows

### 1. Before class: slides in
1. Teacher signs in with Google and uploads a PDF.
2. Server saves it to Cloud Storage (`slides/<sessionId>.pdf`).
3. Server sends the PDF's Cloud Storage URI to Gemini once, with `prompts/slide_analysis.md`.
   Gemini returns per slide: summary, key terms, diagram description.
4. Server stores per-slide data in Firestore. Key terms become Speech-to-Text phrase hints.

### 2. During class: slide sync and taps
1. Teacher moves to a slide → `slide_change` → server broadcasts `slide_changed`.
2. Student taps → `tap_lost` / `tap_got_it`. Server counts in memory per slide,
   one tap per student per minute.
3. Every 5 s the server sends `counts` to the teacher; above the alert threshold it sends `alert`.
4. Every 30 s the server writes counts to Firestore.

### 3. During class: live captions
1. Teacher console captures the mic (16 kHz, mono, LINEAR16) and sends `audio_chunk` frames.
2. Server streams them to Speech-to-Text (Indian English, phrase hints from the current slides).
3. Server broadcasts `caption` to students; final lines are saved with the slide number.
4. Streaming sessions are limited to about 5 minutes: open a new stream before the old one ends.

### 4. After class: recaps
1. Teacher ends the session → after-class job starts.
2. For each flagged slide × each (language, mode) students chose: one Gemini call with
   `prompts/recap.md`, using slide data + that slide's transcript.
3. Recaps are cached per slide + language + mode, not per student.
4. Text-to-Speech makes audio for students who chose audio; files go to Cloud Storage.
5. Per-slide totals are written to BigQuery.

## VM setup

| Area | Setting |
|---|---|
| Machine | e2-micro, Ubuntu LTS, 30 GB standard disk, `us-central1` (free tier region) |
| Network | Static external IP; firewall open on 80 and 443 only |
| HTTPS | Caddy with a free certificate; hostname `<ip-with-dashes>.sslip.io`. Required because browsers only allow mic access on HTTPS |
| App | Node.js 20 + PM2, restarted on reboot |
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
  src/recapJob.js       after-class job
  src/bigquery.js       session export
  test/                 unit tests
web/
  teacher/index.html    teacher console
  student/index.html    student page
  recap/index.html      recap page
  shared/lp-client.js   socket, auth and mic helpers
  shared/a11y.css       accessibility modes (simple, dyslexia font, high contrast)
  shared/strings.js     loads content/strings.json
infra/
  setup-vm.sh  Caddyfile  ecosystem.config.cjs  deploy.sh
prompts/   content/   test/load/   test/checklists/   pitch/
```
