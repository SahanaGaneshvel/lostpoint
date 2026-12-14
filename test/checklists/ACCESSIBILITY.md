# Accessibility checklist (WCAG 2.1 AA + TalkBack walkthrough)

Run on the live site with a real Android phone (TalkBack) and a laptop (keyboard only).
Tick each line; write any failure in `docs/HANDOFF.md` with the screen and steps.

## Keyboard only (laptop, no mouse)
- [ ] Teacher: Tab reaches every control in a sensible order; focus ring always visible.
- [ ] Teacher: → / ← / Page Up / Page Down / Home / End move slides.
- [ ] Teacher: the End class dialog traps focus; Esc closes it; focus returns to the button.
- [ ] Student: L, G, C work; typing a question does not trigger them.
- [ ] Display menu opens with Enter, closes with Esc, switches toggle with Space.
- [ ] The "Skip to main content" link appears on the first Tab.

## TalkBack (Android: Settings → Accessibility → TalkBack)
- [ ] Join page: every field is read with its label (Class code, Language, Recap style, switches with on/off state).
- [ ] After joining: "Joined <class title>" is announced.
- [ ] When the teacher changes slide, the new slide title is announced without moving focus.
- [ ] "About this slide" reads the summary, diagram description and key terms.
- [ ] I'm lost / Got it: the confirmation line is announced.
- [ ] Captions tab: new final captions are read.
- [ ] Recap: each card's title, audio button ("Listen"), text and "Show answer" are reachable.
- [ ] Tamil and Hindi: TalkBack switches to a Tamil / Hindi voice (page `lang` changes).

## Visual
- [ ] High contrast mode: all text readable, focus ring yellow, no information by colour alone (Lost/Got it also have icons and words).
- [ ] Larger text: nothing overlaps or is cut off at 390 px width.
- [ ] Dyslexia mode: spacing increases on all pages.
- [ ] Phone "Remove animations" / reduce motion: no sliding or pulsing.
- [ ] Zoom to 200% on laptop: no horizontal scrolling on student pages.

## Captions and media
- [ ] Captions appear within about 2 seconds of speech.
- [ ] Audio recap plays on Android Chrome and iOS Safari; there is always the same content as text.

Automated check (optional): Chrome DevTools → Lighthouse → Accessibility on `/student/` and
`/recap/` (aim for 95+).
