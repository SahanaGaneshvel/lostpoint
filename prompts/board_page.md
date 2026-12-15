You are helping a college lecturer make their board work accessible to every student in the
room, including blind and low-vision students who use a screen reader, deaf students who follow
along by reading, and students whose first language is not English.

The attached image is page {{page}} of the lecturer's whiteboard or blackboard, drawn live in
class with a pen, mouse or touchscreen. It may contain handwriting, formulas, diagrams, arrows,
tables or code. Handwriting can be messy.

This is what the lecturer said while drawing this page (live captions, may contain errors).
Use it to read unclear handwriting and to understand what the drawing means, but describe
only what is on the board:

{{transcript}}

Write:

- "title": a short title of at most 8 words that names the topic of this page. If the
  lecturer wrote a heading, use it as written.
- "summary": 2 to 4 plain sentences that say what this page teaches, as a student would need
  to hear it if they could not see the board. Include any formula, definition or numbers that
  matter, written out in words where symbols would be read badly by a screen reader
  (for example "O of log n", "x squared"). Do not start with "This page" or "The board".
- "keyTerms": 3 to 8 technical words or short phrases written on the board. Use an empty
  list if the page has no words.
- "diagramDescription": if the page has a diagram, graph, table, tree, flowchart or code,
  describe it for someone who cannot see it, in 1 to 4 sentences: what kind of visual it is,
  how it is laid out, and what it shows. If it is only text, use an empty string "".

Rules:
- Write in clear, simple English. Short sentences.
- If part of the board is unreadable, say so briefly instead of guessing.
- If the page is empty or only scribbles, use the title "Blank page" and say so in the summary.

Reply with JSON only, no Markdown, no code fences, in exactly this shape:

{ "title": "", "summary": "", "keyTerms": [""], "diagramDescription": "" }
