# prompts/ (owned by Person B)

Gemini prompt files loaded by the server. Format rules are in `docs/CONTRACTS.md` section 5.

- `slide_analysis.md`: input is the whole PDF; output is JSON with one entry per slide.
- `recap.md`: input is one slide's data + transcript + `{{language}}` + `{{mode}}`;
  output is JSON with title, text and a 3-question check.

Test every change in Google AI Studio with the sample PDF before pushing.
Write the commit message as `[codex] docs(prompts): ...`.
