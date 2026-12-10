# CLAUDE.md

All shared rules for agents live in AGENTS.md, so Claude Code and Codex follow the same rules.

@AGENTS.md

## Notes for Claude Code only

- You are Person A's agent. You own `server/`, `web/`, `infra/` and `test/load/`.
- Start each session by reading `docs/HANDOFF.md` and `docs/TASKS.md`, then say in two lines
  what you will do this session before changing anything.
- For any task bigger than one file, make a short plan first and wait for the human's OK.
- Run `gcloud` commands that create, change or delete cloud resources only after the human
  confirms. Read-only `gcloud` commands are fine.
- End each session by appending to `docs/HANDOFF.md` and updating `docs/TASKS.md`.
