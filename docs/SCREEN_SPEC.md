# Raise: screen spec

What each screen shows, every control and what it does, and the accessibility notes.
All wording comes from `content/strings.json` (English, Tamil, Hindi). This describes the
build as of 14 December 2026.

## 1. Teacher: sign in and create session
- **Shows**: Raise logo, "See confusion before the exam does.", one-line explanation, an
  animated radar preview (decorative, hidden from screen readers).
- **Buttons**: *Continue with Google* (Firebase Google sign-in popup). *Display* menu (top right).
- **Create**: one field "Class title" (students see it when they join) + *Create class*.
- **Accessibility**: the heading gets focus on load; errors are announced; keyboard only works
  (Tab / Enter).

## 2. Teacher: lobby and upload slides
- **Shows**: class title, the 6-character code in large tiles, a QR code (alt text includes the
  join URL), the join link, a live "N students joined" counter.
- **Upload**: drop zone or *choose a file* (PDF, up to 20 MB). The PDF appears immediately
  (PDF.js) while Gemini analyses it.
- **While Gemini analyses**: an orbit animation, "Gemini is reading your slides…", "This can take
  up to a minute." Success: "Done: N slides ready." and the presenter opens.
- **Errors**: not a PDF, too large, Gemini failed (try again), daily AI limit reached, prompt
  missing. Each is a sentence that says what to do.
- **Top bar**: Live/Reconnecting pill, Display, Sign out. On phones the logo text and button
  labels collapse to icons.

## 3. Teacher: presenter + live radar
- **Shows**: the current slide (16:9), *Previous / Next* buttons and "Slide n of N"; click areas
  on the slide edges; **Live radar** for the current slide (ring = share lost vs got it, centre =
  students present, Lost and Got it counts); **Confusion by slide** bar chart (each bar = lost
  share; click a bar to jump there); **Live captions** card (*Start captions* / *Stop captions*,
  mic level meter, latest caption); **Questions** list (newest first, with slide number).
- **Top bar**: class title, class code chip, Live pill, Display, *End class* (red).
- **Keyboard**: → / Page Down next, ← / Page Up previous, Home / End first / last.
- **Alert**: when ≥ 30% of present students are lost: "50% of the class is lost on slide 4",
  with the slide title and "Try another example, or slow down here." Dismiss with ×. Fires
  once per slide until the share drops again.
- **End class**: confirmation dialog ("End the class now? Students will get their recaps.")
  with *Keep teaching* / *End class*. Then "Class ended" + *Start another class*.

## 4. Student: join
- **Shows**: tagline "Raise your hand without saying a word.", "Join your class", privacy line.
  Class code (6 boxes, auto-filled from the QR link), Language (English / தமிழ் / हिन्दी),
  Recap style (Normal / Simple), Live captions switch, Audio recap switch.
- **Buttons**: *Join class* in the bottom dock (thumb zone).
- **Errors**: "Enter the 6-character class code.", "No live class has that code. Check the
  teacher's screen.", offline message.
- **Accessibility**: the whole page switches language immediately (and `<html lang>`), radio
  groups and switches are real inputs with labels, 44 px+ targets.

## 5. Student: live lecture
- **Top**: class title, "Slide n of N", Live pill, Display.
- **Slide**: the current slide image; alt text "Slide n. Title. The description is below."
- **About this slide**: Gemini summary, Diagram description (highlighted), Key terms chips.
- **Tabs**: Captions (live text, newest at the bottom) · Catch up (*Catch me up* → summary of
  the last 5 minutes) · Ask (anonymous question, 200 characters, counter).
- **Dock**: *I'm lost* (red) and *Got it* (green), each with an icon and a confirmation line
  ("Noted. Your teacher can see this slide needs another look." / "Nice! Marked as understood.").
  A repeat tap within a minute: "Already sent. You can tap again in a minute."
- **Keyboard**: L = I'm lost, G = Got it, C = Catch me up (ignored while typing).
- **Screen reader**: slide changes announce the new slide title; tap results and errors are
  announced politely; the captions panel is a polite live log.

## 6. Student: recap
- **Shows**: "Your recap", "N slides to review", one card per flagged slide: slide number badge,
  recap title, audio player (*Listen* / *Pause*, progress, time), recap text, "Check yourself":
  3 questions with *Show answer* / *Hide answer*. *Join another class* at the bottom.
- **While pending**: "Your recap is being made. This page updates by itself."
- **Empty**: "You didn't mark any slide as lost. Nothing to review!"
- **Accessibility**: cards are headings + regions, the audio player is a labelled button with
  a text time, answers expand with `aria-expanded`.

## 7. Error and empty states
- **No internet**: "No internet connection. Check your Wi-Fi and try again." The Live pill
  turns to "Reconnecting…"; Socket.IO reconnects automatically and the student re-joins.
- **Wrong class code**: "No live class has that code. Check the teacher's screen."
- **Session ended**: students see "That's a wrap!" + *Open my recap*; a teacher reopening an
  ended class sees "That class has ended or could not be found. Start a new one."
- **Mic blocked**: "Mic blocked. Allow microphone access in the browser and try again."
- **Recap link invalid**: "This recap link is not valid."
