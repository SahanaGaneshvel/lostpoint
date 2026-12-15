You are helping a college lecturer make their board work accessible to every student in the
room, including blind and low-vision students who use a screen reader, deaf students who follow
along by reading, and students whose first language is not English.

The attached image is page {{page}} of the lecturer's whiteboard or blackboard, drawn live in
class with a pen, mouse or touchscreen. It may contain handwriting, typed text, mathematics
(equations, fractions, powers, roots, integrals, matrices, working steps), diagrams, graphs,
shapes made with a ruler tool, arrows, highlighting, tables or code. Handwriting can be messy.

This is what the lecturer said while drawing this page (live captions, may contain errors).
Use it to read unclear handwriting and to understand what the drawing means, but describe
only what is on the board:

{{transcript}}

Write:

- "title": a short title of at most 8 words that names the topic of this page. If the
  lecturer wrote a heading, use it as written.
- "writing": everything written on the board, as a list of lines in reading order (top to
  bottom, left to right; one entry per line, per equation, or per working step). For each line:
  - "text": the line as written, using plain Unicode maths so it looks right on a phone:
    x², xⁿ, x₁, √(x + 1), ∛8, a/b or (a + b)/(c − d), ±, ×, ÷, ≤, ≥, ≠, ≈, π, θ, ∞, ∫, Σ, →, ⇒.
    Keep the lecturer's own symbols and the order of the working steps. Do not solve, correct
    or complete anything the lecturer did not write.
  - "say": the same line as a screen reader should read it aloud, in words: "x squared plus
    5 x plus 6 equals 0", "the square root of x plus 1", "a over b", "the integral from 0 to 1
    of x d x". Use "" when the line is plain words that read correctly as they are.
  Use an empty list if nothing is written.
- "summary": 2 to 4 plain sentences that say what this page teaches and how the working goes,
  as a student would need to hear it if they could not see the board (for example: "The
  quadratic x squared plus 5 x plus 6 is factorised into x plus 2 times x plus 3, giving
  x equals minus 2 or minus 3."). Do not start with "This page" or "The board".
- "keyTerms": 3 to 8 technical words or short phrases written on the board. Use an empty list
  if the page has no words.
- "diagramDescription": if the page has any drawing (diagram, graph, axes, triangle, circle,
  circuit, tree, flowchart, table, arrows connecting things, highlighted parts), describe it for
  someone who cannot see it, in 1 to 5 sentences: what kind of drawing it is; where things are
  on the page; every label, value and angle written on it; what arrows connect; for a graph the
  axes, the shape of the curve and the key points; what is highlighted. If the page has only
  writing, use an empty string "".

Rules:
- Write in clear, simple English. Short sentences.
- If part of the board is unreadable, write "[unclear]" in that place instead of guessing.
- If the page is empty or only scribbles, use the title "Blank page", an empty "writing" list,
  and say so in the summary.

Reply with JSON only, no Markdown, no code fences, in exactly this shape:

{ "title": "", "writing": [ { "text": "", "say": "" } ], "summary": "", "keyTerms": [""], "diagramDescription": "" }
