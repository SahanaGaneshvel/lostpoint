# Raise: 5-minute pitch + demo script

Roles: **Presenter** (talks, runs the teacher laptop) and **Driver** (hands phones to the jury,
watches the backup video). Swap if you like; both must know every line.

## 0:00 – 0:40 · The problem (deck slide 1)
> "In a class of 100, how many students raise a hand when they are lost? Almost none: shyness,
> a strict professor, or moving from Tamil-medium school to English lectures. For a deaf or
> blind student it's worse: they can't follow the speech or see the slide being pointed at.
> Teachers only find out when the internal marks come out."

## 0:40 – 1:00 · The USP (deck slide 1)
> "Raise gives every student a silent, anonymous 'I'm lost' button pinned to the exact slide,
> shows the teacher a live confusion radar, adds live captions and screen-reader slide
> descriptions, and after class gives each student a recap of only the slides they flagged:
> in English, Tamil or Hindi, as text or audio. No app to install."

## 1:00 – 3:30 · Live demo
1. **Join** (20 s): QR on screen. "Please scan this." Jury phones open the join page. Show the
   language choice: one phone on தமிழ், Simple.
2. **Slides** (15 s): the deck is already analysed. "Gemini read the whole PDF once and wrote a
   description of every slide and diagram, so a blind student's screen reader can follow."
   Show "About this slide" on a phone (the tree diagram description).
3. **Captions** (20 s): *Start captions*, speak two sentences about deletion. Captions appear on
   the phones within about a second.
4. **Confusion** (30 s): move to slide 6 (Deletion). "If this is confusing, tap I'm lost."
   The radar turns red; the alert pops: "50% of the class is lost on slide 6". Re-explain in one
   sentence; ask them to tap Got it; the ring turns green.
5. **Question** (15 s): one juror types a question; it appears anonymously on the teacher screen.
6. **End class** (40 s): *End class* → phones show "Open my recap". Open the Tamil simple recap:
   text, audio (*Listen*), and the 3 "Check yourself" questions.

## 3:30 – 4:15 · How it's built (deck slide 2)
> "One small Compute Engine VM runs our Node server. Firebase Authentication signs teachers in
> with Google and students anonymously. Gemini on Vertex AI reads the slides and writes recaps;
> Speech-to-Text does captions; Text-to-Speech the audio; Firestore and Cloud Storage keep the
> data; BigQuery keeps per-slide statistics across semesters. No keys anywhere: the VM's own
> service account calls Google."

## 4:15 – 4:45 · Limits, honestly (deck slide 3)
> "Captions are English only and depend on the mic. Diagram descriptions can miss fine detail.
> We haven't tested with Indian Sign Language users yet."

## 4:45 – 5:00 · Close
> "Every student deserves to raise a hand. Raise lets them do it without saying a word."

## If something fails
- Captions don't appear → "The mic in this hall is far from the laptop"; continue with taps.
- Wi-Fi blocks phones → switch phones to the hotspot; else play the backup video.
- Gemini slow → the slide shows instantly; descriptions follow.
