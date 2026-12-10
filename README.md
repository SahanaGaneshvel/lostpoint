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
| `web/` | Teacher, student and recap pages (plain HTML) | A |
| `infra/` | VM setup, Caddyfile, deploy script | A |
| `prompts/` | Gemini prompt files | B |
| `content/` | All UI wording in English, Tamil, Hindi | B |
| `test/` | Load test (A) and checklists (B) | A / B |
| `pitch/` | Deck, demo script, jury Q&A | B |

## Run locally

```bash
cd server
cp ../.env.example .env      # fill in project id, bucket name
npm install
npm run dev                  # http://localhost:8080
```

Google APIs need Application Default Credentials locally:
`gcloud auth application-default login`.

## Deploy

See `docs/ARCHITECTURE.md` → "VM setup" and `infra/deploy.sh`.
