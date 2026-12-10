# LostPoint — handoff log

Every agent (Claude Code or Codex) appends one entry at the end of every session.
Newest entry at the top. Keep it short; the next agent reads this first.

## Template

```
### YYYY-MM-DD HH:MM IST — [claude] or [codex] — branch name
Done:
- ...
Changed files:
- ...
Contract changes: none | CONTRACTS.md vX.Y — what changed
Next:
- ...
Requests for the other person:
- ...
Known issues:
- ...
```

---

### 2026-12-10 15:11 IST — [claude] — a/day1-skeleton
Done:
- A1–A11 built ahead of schedule (Person A asked to go as fast as possible).
- Server: sessions, class codes, join with token checks, slide sync, taps (60 s rule, latest tap
  wins), counts every 5 s, alerts, Firestore flush every 30 s, PDF upload → one Gemini call,
  Speech-to-Text bridge with stream rotation, catch me up, anonymous questions, after-class
  recap job (cached per slide+lang+mode, TTS audio, BigQuery export).
- Local fallbacks for everything Google (memory store, dev tokens, mock AI): see ARCHITECTURE.md.
- Frontend rebuilt in React + Vite at Person A's request (polished, animated UI): teacher
  console (sign-in, lobby with code + QR + drag-drop upload, dark presenter, radar ring,
  per-slide timeline, alert toast, mic captions, questions), student app (code boxes, language,
  recap style, switches, slide + spoken description, Lost / Got it dock, captions / catch up /
  ask tabs), recap page (cards, audio player, check questions). Display menu: high contrast,
  dyslexia-friendly text, larger text; reduced motion respected; keyboard shortcuts.
- Infra scripts + infra/GCLOUD.md (commands NOT run).
- Load test test/load/taps.js: 60 clients × 1 min locally → 0 dropped, p95 5 ms.
- Checks: server lint + 21 tests pass; web lint + build pass; headless-Chrome walkthrough of
  the full flow (teacher + 2 phones + end + recap) with no console errors.
Changed files:
- server/**, web/**, infra/**, test/load/**, content/strings.json (approved by Person A),
  AGENTS.md (frontend rule), docs/CONTRACTS.md, docs/DECISIONS.md, docs/ARCHITECTURE.md,
  docs/TASKS.md, README.md, .gitignore, .gitattributes
Contract changes: CONTRACTS.md v1.1 (additive): pdfUrl in session_state + GET /api/sessions/:id/pdf,
  title in SlideData, tap acks, per-slide/per-kind rate limit, recap items carry check[],
  GET /api/audio/:name, GET /api/stats, optional `pages` upload field, optional prompts/catch_up.md.
Next:
- Human: create the GCP project + VM (infra/GCLOUD.md), then deploy and test with real services.
- A: test real Gemini/STT/TTS/BigQuery once the project exists; TalkBack + real mic pass.
Requests for the other person:
- B: write prompts/slide_analysis.md and prompts/recap.md in the CONTRACTS.md v1.1 shapes
  (placeholders: {{total_slides}}; {{slide_text}} {{transcript}} {{language}} {{mode}}).
  Optional: prompts/catch_up.md ({{transcript}} → plain-text summary of the last 5 minutes).
- B: content/strings.json now has ~150 keys. English values are A's drafts (Person A approved
  adding them): please review the wording and fill every ta/hi "TODO" (they fall back to English).
- B: send A the GCP project id, bucket name and the Firebase web config (it goes in
  web/src/lib/firebase-config.js). Enable Google + Anonymous sign-in, and add the
  <ip>.sslip.io hostname to Firebase Auth → Authorized domains.
Known issues:
- Nothing has run against real Google services yet (no project): Gemini, STT, TTS, Firestore,
  Cloud Storage and BigQuery code paths are untested.
- deploy.sh and setup-vm.sh are untested on a real VM.
- Tap counts restart from zero if the server restarts mid-lecture (flagged slides survive).
- iOS Safari mic capture is untested; the teacher console is meant for a laptop (Chrome/Edge).

### 2026-12-10 — setup — main
Done:
- Starter docs created: AGENTS.md, CLAUDE.md, README.md, docs/*.
Next:
- A: tasks A1–A3. B: tasks B1–B2 (see docs/TASKS.md).
Requests for the other person:
- B: share the Google Cloud project ID and Firebase config with A once B1 is done.
