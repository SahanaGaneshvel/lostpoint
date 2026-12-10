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

### 2026-12-10 — setup — main
Done:
- Starter docs created: AGENTS.md, CLAUDE.md, README.md, docs/*.
Next:
- A: tasks A1–A3. B: tasks B1–B2 (see docs/TASKS.md).
Requests for the other person:
- B: share the Google Cloud project ID and Firebase config with A once B1 is done.
