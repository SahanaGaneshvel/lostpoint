# AGENTS.md — rules for every AI coding agent on LostPoint

This file is the single source of truth for how AI agents work in this repo.
Claude Code reads it through `CLAUDE.md`. Codex reads it directly.
If a rule here conflicts with a chat instruction, stop and ask the human.

## 1. The project in one paragraph

LostPoint is a browser-only classroom tool for the "Smart Education" theme of the
Digital Campus on Google Cloud Hack Sprint (Hindustan Institute, evaluation on
16 December 2026, code freeze 15 December 2026 at 12:00 IST). Students silently tap
"Lost" or "Got it" during a lecture. Each tap is pinned to the current slide. The teacher
sees a live confusion radar. Deaf students get live captions, visually impaired students
get screen-reader-friendly slide descriptions, and every student gets an after-class recap
of only the slides they flagged, in English, Tamil or Hindi, as text or audio.
Read `docs/OVERVIEW.md` and `docs/ARCHITECTURE.md` before any work.

## 2. Who owns what

| Owner | Human | Agent | Owns these paths |
|---|---|---|---|
| A | Person A | Claude Code | `server/`, `web/`, `infra/`, `test/load/`, `docs/ARCHITECTURE.md`, `docs/CONTRACTS.md` (with B's agreement) |
| B | Person B | Codex / ChatGPT | `prompts/`, `content/`, `docs/SCREEN_SPEC.md`, `test/checklists/`, `pitch/` |
| Both | both | both | `docs/TASKS.md`, `docs/HANDOFF.md`, `docs/DECISIONS.md`, `README.md` |

Rules:
- Only edit files you own. If you need a change in the other person's files, write it
  as a request in `docs/HANDOFF.md` under "Requests" and stop.
- `docs/CONTRACTS.md` is the interface between A and B. Never change it silently:
  bump its version line, add a line to `docs/DECISIONS.md`, and note it in `docs/HANDOFF.md`.

## 3. Git workflow (keeps Claude Code and Codex from overwriting each other)

1. **Start of every session**
   - `git checkout main && git pull --rebase origin main`
   - Read `docs/HANDOFF.md` (latest entries first) and `docs/TASKS.md`.
   - Create or switch to your branch: `a/<short-topic>` for Claude Code,
     `b/<short-topic>` for Codex. Example: `a/socket-server`, `b/recap-prompts`.
2. **While working**
   - Small commits, one logical change each.
   - Commit message format: `[claude] <type>(<area>): <what>` or `[codex] <type>(<area>): <what>`.
     Types: `feat`, `fix`, `docs`, `chore`, `test`, `refactor`.
     Example: `[claude] feat(server): count lost taps per slide`.
   - Never commit secrets, `.env`, service-account keys or `node_modules/`.
3. **End of every session**
   - `git pull --rebase origin main`, fix conflicts, run the checks in section 5.
   - Push your branch and open a pull request into `main` (or fast-forward merge if the
     humans agreed to skip review that day).
   - Append an entry to `docs/HANDOFF.md` (template inside that file).
   - Update the status column in `docs/TASKS.md`.
4. **Never**
   - Force-push `main`, rewrite shared history, or delete the other person's branch.
   - Edit generated files by hand.
   - Change the VM, firewall, IAM roles or billing from an agent without the human saying so.
5. **Daily tags** (Person A creates them after the evening merge): `day1`, `day2`, `day3`,
   `day4`, and `demo-final` on 15 December. Roll back with `git checkout <tag>` if the demo breaks.

## 4. Tech rules

- Runtime: Node.js 20 LTS, Express, Socket.IO. Plain ES modules (`"type": "module"`).
- Frontend: React 19 + Vite in `web/` (decision of 10 Dec 2026, see DECISIONS.md). Dependencies
  come from npm with a lockfile. Build on a laptop (`cd web && npm run build`); the VM only
  serves `web/dist`. Never build on the VM.
- Hosting: one Compute Engine e2-micro VM in `us-central1` (1 GB RAM). Keep memory use low:
  no heavy work during a live lecture; Node heap capped near 512 MB.
- Google services are called from the server only, using the VM's attached service account.
  No key files in the repo or on disk.
- All user-facing text comes from `content/strings.json` (owned by B). Never hard-code
  UI wording in `web/`.
- All Gemini prompt text comes from `prompts/*.md` (owned by B). Never hard-code prompts in `server/`.
- Accessibility is a feature, not polish: every control has a label, everything works by
  keyboard, contrast meets WCAG 2.1 AA, captions and recaps are screen-reader friendly.

## 5. Checks before every push

- `npm run lint` and `npm test` in `server/` pass; `npm run lint` and `npm run build` in `web/` pass.
- The server starts locally with `npm run dev` and `GET /api/health` returns `{"ok":true}`.
- Any page you touched loads with no console errors.
- If you changed an event or a data shape, `docs/CONTRACTS.md` says the same thing.

## 6. When unsure

Ask the human in the chat. Do not guess about cost, security, the VM, or anything in
`docs/CONTRACTS.md`. Prefer the simplest thing that works for the live demo.
