# Raise

**A silent "I'm lost" button for the lecture hall.** Students tap it on their phone; the
teacher sees which slide lost them, live. Each student also gets live captions, a
screen-reader description of every slide, and after class a personal recap of only the
slides they marked, in English, Tamil or Hindi.

**Live:** https://raiseclass.duckdns.org (teacher: `/teacher/` · student: `/student/`)

### Watch the film

[![Watch the Raise film](pitch/Raise_film_poster.jpg)](pitch/Raise_film.mp4)

*2 minutes: a teacher starts a class, a student taps "I'm lost", and everyone gets a recap. Click to play ([download MP4](https://github.com/SahanaGaneshvel/lostpoint/raw/main/pitch/Raise_film.mp4)).*

Built for the **Smart Education** theme of the Digital Campus on Google Cloud Hack Sprint
(Hindustan Institute of Technology and Science, December 2026). Codename during the build:
*LostPoint* (the repo, VM and service names still use it).

![Raise architecture](pitch/architecture.png)

## What it does

| Teacher (laptop) | Student (own phone, no app, no account) |
|---|---|
| Sign in with Google, get a class code and QR | Join by QR or code, anonymously |
| Upload PDF or PowerPoint; Gemini reads every slide | Pick English, Tamil or Hindi, normal or simple |
| Wait in the lobby, then **Start class** | Live slide with a screen-reader description |
| **Projector view**: only the slides go on the big screen | **I'm lost** / **Got it** in one tap |
| *Right now*: how many are lost on this slide | Live captions of the teacher |
| *Slides that need another look*, ranked | *Catch me up*: summary of the last few minutes |
| Alert when 30% of the class is lost | Ask a question anonymously |
| Live captions from the teacher's mic; anonymous questions | After class: recap per flagged slide, with audio and a quiz |
| End class: recaps and lecture notes are made automatically | Lecture notes; download as PDF or text |
| **No slides? Whiteboard or blackboard**: pen, highlighter, ruler, arrow, shapes, text; add pages | The board live on their phone; each page's writing and maths read out, described and recapped like a slide |
| **Capture** a board page for students | Captured pages in their recap, to view and download (also in the PDF) |
| Light and dark themes | High contrast, dyslexia-friendly text, larger text, themes |

## Google Cloud services

| Service | Used for |
|---|---|
| Compute Engine (e2-micro, us-central1, static IP) | Runs everything: Caddy (HTTPS), Node.js app (PM2), LibreOffice |
| Vertex AI: Gemini 3.8 Flash | Reads slides and board pages; writes recaps, lecture notes, catch-ups |
| Speech-to-Text (streaming) | Live captions |
| Text-to-Speech | Recap audio in English, Tamil, Hindi |
| Firestore | Classes, slide data, tap counts, recaps |
| Cloud Storage | Slide PDFs, board pages, recap audio |
| BigQuery | Per-slide confusion stats across classes |
| Firebase Authentication | Google sign-in (teachers), anonymous sign-in (students) |

The VM calls every Google API with its own service account: no key files anywhere.
Spending caps in `server/src/budget.js` stop runaway AI costs.

## Tech stack

- **Server:** Node.js, Express 5, Socket.IO, firebase-admin, `@google/genai`, Google Cloud client libraries
- **Web:** React 19, Vite (three pages: teacher, student, recap), PDF.js, motion
- **Infra:** Caddy (automatic HTTPS), PM2, headless LibreOffice, one shell deploy script

## Run it locally

No Google Cloud needed: without `GCP_PROJECT_ID` the server uses an in-memory store, dev
sign-in and mock AI (see `docs/ARCHITECTURE.md` → "Local fallbacks").

```bash
cd server && npm install && npm run dev        # API + Socket.IO on http://localhost:8080
cd web && npm install && npm run dev           # UI with hot reload on http://localhost:5173
```

Open `http://localhost:5173/teacher/`, and `http://localhost:5173/student/` in another browser
profile or on a phone on the same network. A sample deck is in `test/sample-lecture.pdf`.
PowerPoint upload needs LibreOffice (`soffice`) on the PATH; PDFs work without it.

With real Google services: copy `.env.example` to `server/.env`, fill it in, and run
`gcloud auth application-default login`.

**Checks:** `cd server && npm run lint && npm test` · `cd web && npm run lint && npm run build` ·
load test: `cd test/load && npm install && node taps.js` (see the file header).

## Deploy

`infra/GCLOUD.md` has the one-time cloud setup; `infra/setup-vm.sh` prepares the VM;
`infra/deploy.sh` builds the web app and ships the committed code to the VM.

## Repo map

| Path | What is in it |
|---|---|
| `server/` | Node.js backend: REST API, live Socket.IO events, Gemini, speech, recap job |
| `web/` | Teacher, student and recap apps (React + Vite) |
| `prompts/` | Gemini prompt files |
| `content/strings.json` | All UI wording in English, Tamil and Hindi |
| `infra/` | VM setup, Caddyfile, PM2 config, deploy script |
| `test/` | Load test, accessibility and demo-day checklists, sample lecture |
| `pitch/` | 3-slide deck, architecture diagram, explainer PDF, demo script, jury Q&A |
| `docs/GUIDE.md` | Full study guide: how every part works |
| `docs/OVERVIEW.md` | Problem, users, features, pitch |
| `docs/ARCHITECTURE.md` | Components, data flows, VM setup |
| `docs/CONTRACTS.md` | Socket events, API, data layout |
| `docs/SCREEN_SPEC.md` | What each screen shows and does |
| `docs/DECISIONS.md`, `docs/TASKS.md`, `docs/HANDOFF.md` | Build log: decisions, task board, handoffs |
| `AGENTS.md` | Working rules for the team |

## Known limitations

Captions are English only and depend on the mic; one VM is a single point of failure;
not yet tested with Indian Sign Language users; the VM is in the US (~250 ms round trip from
Chennai). Next: Cloud Run + Memorystore, Tamil and Hindi captions, Google Classroom and
Moodle integration.
