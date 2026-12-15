A lecture has just ended. Write study notes that a college student can download and revise
from later. Use only the material below.

The slides (title, summary, key terms and diagram description of each):

{{slides}}

What the lecturer said during the class (automatic captions, may contain recognition mistakes;
fix obvious ones silently and ignore off-topic chatter):

{{transcript}}

Write the notes in {{language}}.
Style: {{mode}}.

- If the style is "normal": clear, complete notes a good student would write.
- If the style is "simple": short sentences (at most 12 words), everyday words, explain any
  essential technical term in the same sentence.

Rules:
- Follow the order of the lecture. One section per main topic (usually one per slide or per
  group of related slides), 2 to 5 points each. Each point is one or two full sentences.
- Include what the lecturer added out loud that is not on the slides (examples, warnings,
  tips), because that is what students most often miss.
- Keep technical terms (for example "binary search tree", "O(log n)") in English; in Tamil or
  Hindi you may add the English term in brackets after a local word.
- Do not invent facts beyond the slides and the captions.
- Plain text only inside strings: no Markdown, no emojis.
- "title": the lecture's topic in {{language}}, at most 8 words.
- "overview": 2 or 3 sentences on what the lecture covered.
- "keyTerms": up to 10 important terms, each with a one-sentence meaning in {{language}}.

Reply with JSON only, no Markdown, no code fences, in exactly this shape:

{ "title": "", "overview": "", "sections": [ { "heading": "", "points": [""] } ], "keyTerms": [ { "term": "", "meaning": "" } ] }
