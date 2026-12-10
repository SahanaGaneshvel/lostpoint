# LostPoint

A silent "I'm lost" signal for the lecture hall, with live captions, accessible slide
descriptions and personal recaps in English, Tamil or Hindi.

Built for the **Smart Education** theme of the Digital Campus on Google Cloud Hack Sprint
(Hindustan Institute of Technology and Science). Evaluation: 16 December 2026.

## Repo map

| Path | What is in it | Owner |
|---|---|---|
| `AGENTS.md` | Rules for every AI agent (Claude Code, Codex) | both |
| `CLAUDE.md` | Loads AGENTS.md for Claude Code | A |
| `docs/OVERVIEW.md` | Problem, users, features, scoring, pitch | both |
| `docs/ARCHITECTURE.md` | Components, data flows, VM setup | A |
| `docs/CONTRACTS.md` | Events, API, data layout, prompt and string formats | A + B agree |
| `docs/SCREEN_SPEC.md` | What each screen shows and does | B |
| `docs/TASKS.md` | Task board with owner and status | both |
| `docs/HANDOFF.md` | Session log so agents can pick up each other's work | both |
| `docs/DECISIONS.md` | Decisions and contract changes | both |
| `server/` | Node.js + Express + Socket.IO backend | A |
| `web/` | Teacher, student and recap apps (React + Vite) | A |
| `infra/` | VM setup, Caddyfile, deploy script | A |
| `prompts/` | Gemini prompt files | B |
| `content/` | All UI wording in English, Tamil, Hindi | B |
| `test/` | Load test (A) and checklists (B) | A / B |
| `pitch/` | Deck, demo script, jury Q&A | B |

## Run locally

No Google Cloud needed: without `GCP_PROJECT_ID` the server uses an in-memory store, dev sign-in
and mock AI (see `docs/ARCHITECTURE.md` → "Local fallbacks").

```bash
cd server && npm install && npm run dev        # API + Socket.IO on http://localhost:8080
cd web && npm install && npm run dev           # UI with hot reload on http://localhost:5173
```

Open `http://localhost:5173/teacher/` and, in another browser profile or phone on the same
network, `http://localhost:5173/student/`. Or build once (`cd web && npm run build`) and use
everything from `http://localhost:8080`.

With real Google services: copy `.env.example` to `server/.env`, fill it in, and run
`gcloud auth application-default login`.

Checks: `cd server && npm run lint && npm test` · `cd web && npm run lint && npm run build` ·
load test: `cd test/load && npm install && node taps.js` (see the file header).

## Deploy

See `infra/GCLOUD.md` (one-time cloud setup, run by a human) and `infra/deploy.sh`.
