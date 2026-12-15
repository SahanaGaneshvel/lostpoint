# Raise (LostPoint) — project overview

## Hackathon facts

- Event: Digital Campus on Google Cloud Hack Sprint, Hindustan Institute of Technology and Science.
- Theme chosen: **Smart Education**.
- Build deadline: 15 December 2026 (team code freeze at 12:00 IST).
- Evaluation: 16 December 2026, right after the inauguration. No mentoring or build time that day.
- Scoring (100): Functionality 40, User experience 20, Technical complexity 20, Innovation 10,
  Presentation 10. Bonus for using GCP for model calls, hosting, authentication, cloud services and storage.
- Jury expectations: every member can explain every component; simple 2–3 slide deck;
  pitch order is USP first, then limitations, never lead with future scope.

## Problem

In Indian colleges, lectures have 60–120 students and most never raise a hand: shyness,
fear of looking stupid, a senior professor, or adjusting from Tamil- or Hindi-medium school
to English lectures. Students with disabilities are hit hardest:

- A deaf student can't follow a teacher who talks while facing the board.
- A visually impaired student can't see the slides being pointed at.
- A student with dyslexia falls behind when slides are dense with text.
- A student with a speech or motor disability can't easily raise a hand.

The Rights of Persons with Disabilities Act, 2016 asks colleges for inclusive education and
reasonable accommodation, but classrooms have no real-time tool for it. Confusion is only
discovered when internal marks come out.

## Solution

LostPoint gives every student a silent way to signal confusion during the lecture, pinned to
the exact slide, and a personal recap in the format that works for them.

### Core features (must work in the demo)

1. **Teacher console**: upload slides (PDF), present them in the browser, see a live radar of
   "Lost" and "Got it" per slide, get an alert when many students are lost.
2. **Student page**: join with a class code, see the current slide, tap "Lost" or "Got it".
   No app install, anonymous to the teacher.
3. **Live captions** from the teacher's mic (Speech-to-Text), shown on student screens.
4. **Slide descriptions**: Gemini describes each slide and its diagrams for screen-reader users.
5. **Personal recap** after class: only the slides the student flagged, in English, Tamil or
   Hindi, normal or simple mode, as text or audio (Text-to-Speech).
6. **Accessibility modes**: screen-reader support, simple mode, dyslexia-friendly font,
   keyboard and switch access, "Catch me up" (summary of the last 5 minutes).

### Nice to have (only if time allows)

- Semester heatmap in BigQuery: which slides confuse every batch.
- Typed anonymous questions to the teacher.

## Who it helps

| Who | Struggle | LostPoint adds |
|---|---|---|
| Deaf / hard of hearing | Can't follow speech | Live captions next to the current slide |
| Visually impaired | Can't see slides or diagrams | Screen-reader support, diagram descriptions, audio recaps |
| Dyslexia / learning disabilities | Dense English text, fast pace | Simple-mode recap, dyslexia font, read-aloud |
| Speech disability or shy students | Can't or won't ask aloud | Silent tap, anonymous typed questions |
| Motor disabilities | Small buttons are hard | One large button, keyboard and switch access |
| ADHD / attention difficulties | Lose the thread | "Catch me up" summary |

The teacher sees only class totals, never names or who uses which accessibility mode.

## Google Cloud services used

Compute Engine (e2-micro VM), Firebase Auth, Firestore, Cloud Storage, Speech-to-Text,
Vertex AI Gemini, Text-to-Speech, BigQuery.

## Pitch lines

- **USP**: LostPoint makes a normal lecture accessible in real time. Every student can silently
  flag confusion and get help in the format they need: captions, audio, simple text or their
  own language.
- **Limitations**: caption quality depends on the teacher's mic; diagram descriptions can miss
  fine details in complex figures; not yet tested with Indian Sign Language users.

## Demo plan (3 minutes)

1. Jury scans a QR code and joins as students.
2. 60-second mini-lecture with one deliberately confusing slide.
3. Jury taps "Lost"; the radar lights up; the teacher re-explains; the "Got it" bar fills.
4. Three phones side by side: live captions, screen-reader slide description, Tamil simple-mode recap.
5. Backup: a recorded video of the same flow if the hall network fails.
