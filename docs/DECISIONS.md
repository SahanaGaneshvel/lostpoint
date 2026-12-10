# LostPoint — decisions

One line per decision, newest at the top. Contract changes always go here.

| Date | Decision | Why | By |
|---|---|---|---|
| 2026-12-10 | Pin taps to slides, not audio; audio only adds captions | Hall audio is unreliable; slide pinning always works | A + B |
| 2026-12-10 | One e2-micro VM in us-central1 hosts the app | Free tier covers it; AI work runs on managed services | A + B |
| 2026-12-10 | Plain HTML/CSS/JS frontend, no build step | Low VM load, easy wording edits, fast to build | A |
| 2026-12-10 | Person A (Claude Code) writes all code; Person B (Codex/ChatGPT) owns prompts, wording, setup, testing, pitch | Matches each person's tools | A + B |
