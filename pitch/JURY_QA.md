# Raise: likely jury questions and short answers

**Why would students use it if they don't raise hands now?**
It's anonymous and silent. The teacher sees only totals; there are no names anywhere
(Firebase anonymous sign-in). It takes one tap, and there's a personal benefit: a recap of
exactly what you missed.

**Can students spam the Lost button?**
One tap of each kind per student per slide per minute; the latest tap counts. The alert uses
the share of present students, not raw counts.

**How does it scale to 100+ students on one small VM?**
The VM only relays small events; AI and speech run in Google's managed services. Our load test:
60 simulated phones tapping for 1 minute (local test): 0 dropped taps, 5 ms p95, about 25 MB memory. Run `test/load/taps.js` against the VM for the final number.

**What does it cost?**
Per class: one Gemini call for the deck, one per (flagged slide × language × style) for recaps
(cached, not per student), Speech-to-Text only while the teacher talks (pauses on silence).
Hard spending caps in code stop each paid API at fixed daily and total limits.

**Why Gemini and not a smaller model?**
It reads the whole PDF, including diagrams, in one call, and writes natural Tamil and Hindi.
If Vertex is unavailable, the server falls back to other Gemini models automatically.

**How accurate are captions?**
We tested Indian-accented English: Speech-to-Text with the `latest_long` model was word-perfect,
and slide key terms are sent as phrase hints. Accuracy depends on the mic.

**What about privacy and security?**
No student names. All Google calls are server-side with the VM's service account; no key
files. Tokens are verified on every request and socket. HTTPS everywhere.

**How is accessibility handled?**
Screen-reader descriptions of every slide and diagram, captions, audio recaps, simple mode,
dyslexia-friendly text, high contrast, larger text, full keyboard use, reduced motion,
WCAG 2.1 AA contrast, page language switches so screen readers use a Tamil/Hindi voice.

**What did you build vs use?**
We built the whole app (server, three web apps, real-time logic, recap job, prompts,
translations, infra scripts). We use Google services for AI, speech, auth and storage.

**What's the role of BigQuery?**
One row per slide per class: lost / got it / present. Across a semester the department sees
which slides confuse every batch, and can fix the material.

**Limitations?**
English-only captions; diagram descriptions can miss fine detail; one VM is a single point
of failure for live classes (data is safe in Firestore); not yet tested with ISL users.

**What next?** (only if asked)
Captions in Tamil and Hindi, LMS integration (Moodle / Google Classroom), a semester dashboard
from BigQuery, and a pilot with the college's disability support cell.
