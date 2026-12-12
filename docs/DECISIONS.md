# LostPoint — decisions

One line per decision, newest at the top. Contract changes always go here.

| Date | Decision | Why | By |
|---|---|---|---|
| 2026-12-10 | Frontend is React 19 + Vite (motion for animation), built on a laptop to `web/dist`; the VM only serves the built files | Person A wants a polished, animated UI; building locally keeps the e2-micro free of builds | A |
| 2026-12-10 | CONTRACTS.md v1.1 (additive): pdfUrl, slide titles, tap acks, recap check, audio/pdf/stats endpoints | Students must see slides; recap page needs the 3-question check | A |
| 2026-12-10 | Taps: one per student per slide per kind per 60 s; latest tap wins; any Lost tap flags the slide for the recap | Lets a student move from Lost to Got it after the re-explanation in the demo | A |
| 2026-12-10 | A added English draft wording for all UI keys in content/strings.json (Person A approved); B owns final wording + ta/hi | Pages were unusable with TODO values | A |
| 2026-12-10 | Every Google service has a local fallback (memory store, dev tokens, mock AI) chosen by env | Build and test before the GCP project exists; demo fallback | A |
| 2026-12-10 | Pin taps to slides, not audio; audio only adds captions | Hall audio is unreliable; slide pinning always works | A + B |
| 2026-12-10 | One e2-micro VM in us-central1 hosts the app | Free tier covers it; AI work runs on managed services | A + B |
| 2026-12-10 | Plain HTML/CSS/JS frontend, no build step | Low VM load, easy wording edits, fast to build | A |
| 2026-12-10 | Person A (Claude Code) writes all code; Person B (Codex/ChatGPT) owns prompts, wording, setup, testing, pitch | Matches each person's tools | A + B |
| 2026-12-12 | Hard spending caps in server/src/budget.js (Gemini calls, STT seconds, TTS chars; per day and total), env can only lower them | Never spend past the free-trial credit; worst case about $60 | A |
