# Raise (codename LostPoint): the complete study guide

Read this end to end before the evaluation. Every team member should be able to explain any
part of it. Each section ends with "How to say it to the jury" where useful.

- Live site: https://raiseclass.duckdns.org (teacher: `/teacher/`, student: `/student/`)
- Code: this repository. The product name shown to users is **Raise**; folders, the GCP project
  and the repo still use the codename `lostpoint`. Both names mean the same app.

---

## 1. The idea in 30 seconds

In a lecture of 60 to 120 students, almost nobody raises a hand when they are lost: shyness,
a strict professor, or moving from Tamil- or Hindi-medium school to English lectures.
Students with disabilities have it hardest: a deaf student can't follow speech, a blind student
can't see the slide being pointed at, a student with dyslexia falls behind on dense slides.

**Raise gives every student a silent, anonymous "I'm lost" button pinned to the exact slide,
shows the teacher a live confusion radar, adds live captions and screen-reader slide
descriptions during class, and after class gives each student a personal recap of only the
slides they flagged, in English, Tamil or Hindi, as text or audio.**

The name: a raised hand is how every student has always said "I didn't get that". Raise lets
them do it without saying a word. The logo is a raised hand that waves once when a page opens.

---

## 2. What each user sees

### Teacher (laptop or phone, dark "presenter" theme)
1. **Sign in** with Google (Firebase Authentication).
2. **Start a class**: type a title. The server creates a session and a 6-character class code.
3. **Lobby**: big class code + QR code + live "N students joined" counter. Drop a PDF of the
   slides. Gemini reads the whole PDF once (about 10 seconds for 8 slides).
4. **Presenter**: the slide (rendered in the browser with PDF.js), arrow keys / Page Up / Down
   to move, a **live radar** (present / lost / got it for this slide), a **confusion-by-slide**
   bar chart (click a bar to jump to that slide), **Start captions** (mic), anonymous
   **questions**, and an **alert** toast when 30% or more of present students are lost.
5. **End class**: students get their recap link; recaps are generated in the background.

### Student (phone, light theme, no app install)
1. **Join**: scan the QR or type the code. Choose language (English / தமிழ் / हिन्दी), recap
   style (normal / simple), live captions on/off, audio recap on/off. Signs in anonymously
   (Firebase anonymous auth): no name, no account.
2. **Live**: the current slide (follows the teacher automatically), "About this slide"
   (Gemini's summary, key terms, diagram description, written for screen readers), tabs for
   **Captions**, **Catch up** (summary of the last 5 minutes) and **Ask** (anonymous question).
   Two big thumb-zone buttons at the bottom: **I'm lost** and **Got it**.
   Keyboard: L = lost, G = got it, C = catch up.
3. **Ended**: "Open my recap".
4. **Recap page**: one card per slide they marked lost, in their language and style, with an
   audio player (Text-to-Speech) and a 3-question "Check yourself" quiz.

### Everyone: the "Display" menu
High contrast (yellow focus, black/white), dyslexia-friendly text (spacing + font), larger text.
Choices are remembered on the device. Animations follow the phone's "reduce motion" setting.

---

## 3. Architecture

```
 Teacher browser (React)         Student phones (React)         Firebase Authentication
   │ HTTPS + WebSocket (/ws)        │ HTTPS + WebSocket          (Google sign-in, anonymous)
   ▼                                 ▼                                    ▲ ID tokens
 ┌──────────── Compute Engine e2-micro VM · us-central1-a ─────────────────┼──┐
 │ Caddy  ── automatic HTTPS (Let's Encrypt, raiseclass.duckdns.org)            │  │
 │   ├─ /            → static React build (web/dist)                        │  │
 │   ├─ /content/*   → content/strings.json (UI wording, 3 languages)       │  │
 │   ├─ /api/*  ──┐                                                         │  │
 │   └─ /ws     ──┴→ Node.js 20+ (Express 5 + Socket.IO 4), run by PM2 ─────┘  │
 │                    live sessions in memory; after-class recap job          │
 └───────────────────────┬────────────────────────────────────────────────────┘
                         │ Google APIs, authenticated as the VM's service account
                         ▼            (Application Default Credentials, no key files)
   Vertex AI Gemini · Speech-to-Text · Text-to-Speech · Firestore · Cloud Storage · BigQuery
```

Why this shape:
- **One small VM** is enough because the VM only relays events and calls Google APIs; all the
  heavy work (AI, speech, storage) runs in Google's managed services.
- **WebSockets** (Socket.IO) give sub-second slide sync and taps for 60+ phones.
- **Live state in memory, saved to Firestore every 30 s**: fast during class, durable after.
- **Browsers only allow the microphone on HTTPS**, which is why Caddy + a hostname are needed:
  the free DuckDNS name `raiseclass.duckdns.org` points to the static IP, so Caddy gets a real
  certificate without buying a domain.

---

## 4. Google Cloud: every service, why, and where in the code

| Service | What it does in Raise | Code | Permission (VM service account) |
|---|---|---|---|
| **Compute Engine** (e2-micro, free-tier region) | Hosts Caddy + Node.js | `infra/setup-vm.sh`, `infra/deploy.sh` | n/a |
| **Firebase Authentication** | Teacher Google sign-in, student anonymous sign-in; server verifies ID tokens | `web/src/lib/client.js`, `server/src/auth.js` | Admin SDK verifies tokens with Google's public keys |
| **Vertex AI Gemini** (`gemini-3.8-flash`, `global` endpoint) | Reads the whole PDF once → per-slide title, summary, key terms, diagram description; writes recaps in 3 languages × 2 styles; "Catch me up" summaries | `server/src/gemini.js` + `prompts/*.md` | `roles/aiplatform.user` |
| **Speech-to-Text** (streaming, `latest_long`, `en-US`) | Live captions from the teacher's mic; slide key terms are sent as phrase hints | `server/src/stt.js` | API enabled + `serviceusage.serviceUsageConsumer` |
| **Text-to-Speech** (`en-IN`, `ta-IN`, `hi-IN` voices, MP3) | Audio version of each recap | `server/src/tts.js` | same as above |
| **Firestore** (Native mode) | Sessions, slide data, tap totals, captions, student preferences, cached recaps | `server/src/store.js` | `roles/datastore.user` |
| **Cloud Storage** (`lostpoint-6f828-lostpoint`) | The uploaded PDF (`slides/<id>.pdf`), recap MP3s (`recaps/audio/…`) | `server/src/store.js` | `roles/storage.objectAdmin` on this bucket only |
| **BigQuery** (`lostpoint.slide_stats`) | One row per slide per class (lost, got it, present) for semester analytics: "which slide confuses every batch" | `server/src/bigquery.js` | `bigquery.dataEditor`, `bigquery.jobUser` |
| **Cloud Logging** | PM2/Node logs can be shipped here | n/a | `logging.logWriter` |
| **Cloud Billing budgets** | Email alert at 50/90/100/150% of ₹900 | console | n/a |

Model choice notes (tested on 14 Dec 2026 with this project):
- `gemini-2.5-flash` in `us-central1` returned 404 for this new project. Current models are only
  served from the **global** endpoint, so `GEMINI_LOCATION=global`, `GEMINI_MODEL=gemini-3.8-flash`.
  Results: 8-slide PDF analysed in 11 s; recaps in 4–6 s each.
- Speech-to-Text: on Indian-accented English audio, `en-IN` default model garbled the sentence;
  `en-US` + `latest_long` was word-perfect with punctuation. Both are settings
  (`STT_LANGUAGE`, `STT_MODEL`) if a real classroom shows otherwise.

**No key files anywhere.** The VM has the service account `lostpoint-vm@…` attached. Google's
client libraries ask the VM's metadata server for short-lived tokens automatically
(Application Default Credentials). Nothing secret is in the repo; the Firebase web config in
`web/src/lib/firebase-config.js` is public by design (it identifies the project; security comes
from token verification on the server).

How to say it: "Every Google call happens on the server with the VM's own identity, with the
minimum roles it needs. The browser never talks to Firestore or Storage directly."

---

## 5. A lecture, step by step (what happens in the code)

### 5.1 Teacher creates a class
1. Browser gets a Firebase ID token → `POST /api/sessions {title}` with `Authorization: Bearer`.
2. `auth.js` verifies the token (and refuses anonymous users for teacher routes).
3. `store.js` creates `sessions/{id}` with a 6-character code from an alphabet without
   look-alike characters (no 0/O, 1/I/L).
4. `live.js` registers a `LiveSession` object in memory.

### 5.2 Slides in (once per class)
1. Browser opens the PDF with PDF.js to count pages and show it immediately.
2. `POST /api/sessions/:id/slides` (multipart, ≤ 20 MB). Server saves it to Cloud Storage.
3. `gemini.js → analyseSlides()` sends the PDF's `gs://` URI + `prompts/slide_analysis.md`
   in **one** Gemini call, asking for JSON only. `parseJsonReply` tolerates code fences;
   `validateSlideAnalysis` fixes missing fields and trims lengths.
4. Slide data goes to Firestore and to everyone already in the room (`session_state`).

### 5.3 Students join
1. Anonymous Firebase sign-in → Socket.IO connect to `/ws` with the token.
2. `join {sessionCode, role:"student", prefs}` → server checks the code, stores prefs,
   sends `session_state` (current slide, slide data, PDF URL).

### 5.4 During class
- **Slide change**: teacher sends `slide_change` → server sends `slide_changed` to students.
  Screen readers announce the new slide title (an ARIA live region).
- **Taps**: `tap_lost` / `tap_got_it` with an acknowledgement `{ok}`. Rules: one tap of each
  kind per student per slide per 60 s; the latest tap counts; any "lost" flags that slide for the
  student's recap.
- **Counts and alert**: every 5 s the teacher gets `{slide, lost, gotIt, present}`. When
  lost ÷ present ≥ 0.3 the teacher gets one `alert`; it re-arms only after the ratio drops.
- **Captions**: the teacher's browser captures the mic with an AudioWorklet
  (`pcm-worklet.js`), converts 48 kHz float audio to 16 kHz 16-bit PCM (`pcm.js`), and sends
  100 ms `audio_chunk`s. `stt.js` streams them to Speech-to-Text, using the slides' key terms as
  phrase hints. Google ends a stream after about 5 minutes, so a new stream is opened every
  4.5 minutes; the old one is ended gracefully so no words are lost. After 15 s of silence the
  stream pauses (saves money). Captions go to students who turned captions on, and are saved
  per slide for recaps.
- **Catch me up**: Gemini summarises the last 5 minutes of captions (`prompts/catch_up.md`).
  One summary is shared for 30 s, so 50 students pressing it cost one Gemini call.
- **Questions**: anonymous, ≤ 200 characters, one per student per 20 s.

### 5.5 End of class (the after-class job, `recapJob.js`)
1. Teacher ends → `session_ended {recapUrl}` to everyone.
2. Plan: for each slide any student flagged × each (language, style) actually chosen, make
   **one** recap (cached in Firestore as `recaps/{session}_{slide}_{lang}_{mode}`). 60 students
   who flagged slide 6 in English-normal cost one Gemini call, not 60.
3. Up to 6 Gemini calls run in parallel. Text-to-Speech makes MP3s for combinations where
   someone wanted audio; MP3s go to Cloud Storage.
4. One BigQuery row per slide is inserted. Session `recapStatus` becomes `ready`; the recap
   page polls and shows the cards.

---

## 6. Cost safety (we must stay inside the free-trial credit)

1. **Billing**: the account was upgraded to paid on 14 Dec 2026 because Vertex AI Gemini
   refuses free-trial accounts. The remaining free credit is used first; the caps below keep
   total spend far below it. Unlink billing after the hackathon.
2. **Hard caps in code** (`server/src/budget.js`): per day and in total.

   | Paid API | Per day | Total | Worst case |
   |---|---|---|---|
   | Gemini calls | 300 | 2,000 | ≈ $20 |
   | Speech-to-Text | 4 h | 25 h | ≈ $24 |
   | Text-to-Speech | 200,000 chars | 1,000,000 chars | ≈ $16 |

   Ceilings are constants in code; environment variables can only lower them. Counters are
   saved in `server/tmp/usage.json` on the VM (kept across deploys and restarts). Current usage
   is visible at `/api/stats`. When a cap is hit the feature stops gracefully (captions pause,
   slide upload shows a clear message, recaps come without audio).
3. **Design choices that save money**: one Gemini call per PDF; recaps cached per
   slide+language+style; shared catch-up for 30 s; STT pauses on silence; e2-micro free tier.
4. **Budget alert** emails at ₹450 / ₹810 / ₹900 / ₹1,350.

---

## 7. Accessibility (a core feature, not polish)

| Need | What Raise does |
|---|---|
| Deaf / hard of hearing | Live captions beside the slide; captions saved into recaps |
| Blind / low vision | Every slide has a Gemini-written description incl. diagrams, read by TalkBack/VoiceOver; slide changes announced; audio recaps; high-contrast mode; larger text |
| Dyslexia | Dyslexia-friendly text mode; "simple" recaps (short sentences, easy words) |
| Motor | Two huge buttons in the thumb zone; full keyboard use (L/G/C, arrow keys) |
| Shy / speech disability | Silent tap; anonymous typed questions |
| Language | UI and recaps in English, Tamil, Hindi; technical terms kept in English |
| Attention | "Catch me up" summary of the last 5 minutes |

Technical details: semantic HTML, every control has a label, visible focus rings, skip link,
`aria-live` announcements for taps / slide changes / errors, contrast ≥ WCAG 2.1 AA,
`prefers-reduced-motion` respected, touch targets ≥ 44 px, `lang` attribute switches with the
chosen language so screen readers use the right voice.

Privacy: the teacher sees only totals. No student names exist anywhere (anonymous auth).

---

## 8. Code map

```
server/src/
  index.js      Express app: security headers, /api, /content/strings.json, static files
  config.js     All settings from server/.env (project, model, caps, modes)
  auth.js       Verifies Firebase ID tokens; teacher routes refuse anonymous users
  api.js        REST: create session, upload slides, PDF, end, recap, audio, health, stats
  sockets.js    Socket.IO events: join, slide_change, taps, audio_chunk, catch_me_up, question, end
  live.js       In-memory LiveSession: students, taps, counts, alert logic, captions
  store.js      Firestore + Cloud Storage (gcp) or RAM + disk (memory) with the same functions
  gemini.js     Prompt loading ({{placeholders}}), JSON parsing/validation, Gemini calls
  stt.js        Streaming Speech-to-Text with 4.5-min rotation and silence pause
  tts.js        Text-to-Speech, input clipped to the 5,000-byte API limit
  recapJob.js   After-class planning, caching, parallel Gemini, audio, BigQuery
  bigquery.js   Inserts slide_stats rows
  budget.js     Hard spending caps
web/src/
  teacher/TeacherApp.jsx   sign-in → create → lobby (code, QR, upload) → presenter → ended
  student/StudentApp.jsx   join → live (slide, description, captions/catch up/ask, tap dock) → ended
  recap/RecapApp.jsx       recap cards, audio player, check-yourself quiz
  lib/client.js            Firebase auth (or local dev auth), API helper, socket, mic, PDF.js
  lib/pcm-worklet.js, pcm.js   mic → 16 kHz LINEAR16
  lib/i18n.jsx             loads content/strings.json, {placeholders}, page titles, <html lang>
  lib/a11y.js              display preferences, screen-reader announcer, typing detection
  ui/components.jsx, ui.css   design system (logo, segmented controls, switches, menus, motion)
prompts/        slide_analysis.md, recap.md, catch_up.md (the exact text sent to Gemini)
content/        strings.json: every word of the UI in en / ta / hi
infra/          setup-vm.sh, Caddyfile, ecosystem.config.cjs (PM2), deploy.sh, GCLOUD.md
test/           sample-lecture.pdf, load/taps.js (load test), checklists/
pitch/          deck, demo script, jury Q&A
```

Design language: Apple-style neutral canvas and black pill buttons, Samsung One UI thumb-zone
dock for the two main buttons, warm Swiggy-like orange (#F0561D) as the one accent colour.
Animations use the `motion` library with spring physics; all respect reduced-motion.

---

## 9. Running, deploying, checking

Local (no cloud, mock AI):
```bash
cd server && npm install && npm run dev        # http://localhost:8080 (mock AI, memory store)
cd web && npm install && npm run dev           # http://localhost:5173 (needs VITE_AUTH_MODE=dev
                                               #   in web/.env.local to skip Google sign-in)
cd server && npm test && npm run lint          # 22 tests
```

Deploy (from Git Bash, project root, everything committed):
```bash
VM=lostpoint-vm ZONE=us-central1-a ./infra/deploy.sh
```
It builds the web app on the laptop, copies a tarball to the VM, keeps `server/.env`,
`node_modules` and `tmp/`, installs server dependencies, reloads Caddy and PM2, and waits for
`/api/health`.

On the VM:
```bash
gcloud compute ssh lostpoint-vm --zone us-central1-a
sudo -u lostpoint pm2 status
sudo -u lostpoint pm2 logs lostpoint --lines 60 --nostream
curl -s localhost:8080/api/stats        # memory, sockets, spending-cap usage
```

Address: the VM's IP 34.172.74.113 is reserved as a static IP (`lostpoint-ip`, us-central1) and
the free DuckDNS name `raiseclass.duckdns.org` points to it (set on duckdns.org). Caddy reads the
hostname from `/etc/default/caddy-lostpoint` (`LP_HOST=raiseclass.duckdns.org`). If the hostname
ever changes: edit that file, `sudo systemctl restart caddy`, and add the hostname in Firebase →
Authentication → Settings → Authorized domains. After the hackathon release the static IP:
`gcloud compute addresses delete lostpoint-ip --region us-central1`.

---

## 10. Limits we state honestly

- Caption quality depends on the teacher's mic and accent; captions are English only.
- Diagram descriptions can miss fine detail in very dense figures.
- One VM: if it goes down, the live class pauses (recaps and data are safe in Firestore).
- Not yet tested with Indian Sign Language users; Tamil/Hindi recaps keep English technical
  terms on purpose.
- The VM is in the US (free tier); round trip from Chennai is roughly 250–300 ms, which is fine
  for taps and captions.

---

## 11. Added after the first classroom test (15 Dec 2026)

| Feature | What it does | Code |
|---|---|---|
| Start class | After slides are read the lobby shows "N slides read" + student count; the teacher clicks **Start class**. Remembered per session (`sessionStorage`), so a refresh stays in the presenter. | `TeacherApp.jsx` (`ReadyPanel`, `isStarted`) |
| Projector view | Second window with only the slide (before class: code + QR). Synced with the dashboard over `BroadcastChannel` in the same browser; the PDF bytes are sent across, so no second sign-in. Chrome can place it on the second screen (`getScreenDetails`). Keys/clicker work in either window. | `teacher/Projector.jsx` |
| PowerPoint upload | `.pptx/.ppt/.odp` detected by file signature + extension, converted to PDF with headless LibreOffice on the VM (one at a time, ~9 s for a small deck), then the normal PDF pipeline. | `server/src/convert.js`, `api.js` |
| Lecture notes | After class, one Gemini call per (language, style) in use writes notes from all slides + all captions. Stored as `recaps/{session}_notes_{lang}_{mode}`; returned as `notes` by `GET /api/sessions/:id/recap`. | `prompts/lecture_notes.md`, `recapJob.js` (`planNotes`), `gemini.js` (`makeLectureNotes`) |
| Downloads | Recap page: **Download PDF** (print stylesheet renders a clean document) and **Text file**. Live: **Save summaries** downloads every catch-up. | `recap/RecapApp.jsx` (`PrintDoc`), `lib/download.js` |
| Dashboard | "Right now · Slide n" sentence + one bar; "Slides that need another look" ranked list with slide titles (server now sends `slideTitles` in `session_state`). | `TeacherApp.jsx` (`NowCard`, `HardSlides`), `live.js` |
| Design | Warm charcoal / warm paper, faint grid, orange "projector light", grain, card spotlight under the pointer, reveal headings with hand-drawn underline, waving hand, setup step tracker, sign-in product film. | `ui/ui.css` (atmosphere), `ui/components.jsx` (`RevealHeading`, `HandSignal`, `useSpotlight`) |
| Whiteboard / blackboard | For a class with no slides: in the lobby choose **Whiteboard** or **Blackboard** instead of uploading. The teacher draws with a mouse, touchscreen, stylus or drawing pad (pointer events; once a pen is seen, touches are ignored so a resting palm does not draw). Tools: 5 pen colours, 3 sizes, eraser (E), undo (Ctrl+Z), clear page, **New page**. Each **board page is a "slide"**: students see strokes live on their phone (sent in 50 ms chunks), tap "I'm lost" per page, and the projector shows only the board. When the teacher moves on (or pauses 20 s, or ends class), the browser sends a PNG of the page to Gemini (`prompts/board_page.md`, with that page's captions to help read handwriting); the result is saved like a slide record, so "About this slide", recaps, notes and BigQuery all work unchanged. | `ui/board.jsx`, `TeacherApp.jsx` (`BoardStage`, `describe`), `live.js` (`drawStroke`…), `sockets.js` (`board_*`), `api.js` (`/board`), `gemini.js` (`analyseBoardPage`) |
| Board tools | Pen, highlighter (see-through), ruler (straight line; snaps flat/upright/45°, every 15° with Shift), arrow, rectangle, circle/ellipse (Shift = square/circle), text (click, type, Enter), eraser; colour and size in one popover; keys P H L A R O T E, Ctrl+Z. Every tool makes an ordinary stroke, so sync, undo, projector and Gemini's picture work unchanged. | `ui/board.jsx` (`shapePoints`, `rulerEnd`), `TeacherApp.jsx` (`BoardStage`) |
| Better board descriptions | Gemini returns the board's **writing line by line** with maths in Unicode (x², √, ≤) and a **spoken form** for screen readers ("x squared plus 5 x…"), plus a drawing description (shapes, labels, arrows, axes). Students see "On the board"; screen readers read the spoken form. The lines also go into recaps and notes. Pages are sent at 1600 px and described after 12 s without drawing. | `prompts/board_page.md`, `gemini.js` (`validateBoardPage`), `StudentApp.jsx`, `recapJob.js` (`slideText`) |
| Capture | **Capture** saves a PNG of the current board page for students (max 40 per class): phones show "The teacher saved page n"; the recap page lists every capture to view and download, and **Download PDF** includes them. Capturing also describes that page straight away. | `api.js` (`/capture`, `/captures/:n.png`, `capturesFor`), `store.js` (`saveCapture`), `RecapApp.jsx` (`Captures`) |
| Themes | Display menu → Theme: Auto / Light / Dark. Auto = teacher dark, student light (`data-theme-default` in each `index.html`; an inline script applies it before React loads, so no flash). | `lib/a11y.js` (`applyTheme`) |

VM change: LibreOffice Impress + Noto fonts installed (`apt-get install --no-install-recommends libreoffice-impress libreoffice-core fonts-noto-core`). `infra/setup-vm.sh` now installs it too.
Tests: 28, board tests extended for text/highlighter strokes, writing and captures (new: PowerPoint detection, notes planning, notes in the recap response; board strokes, and a full board lecture from drawing to a Tamil recap).
