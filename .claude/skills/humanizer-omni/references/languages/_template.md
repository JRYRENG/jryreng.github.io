# Language: NAME (code)

State who wrote this file and whether a native speaker reviewed it.

## Protected

What must never be "fixed" in this language: punctuation conventions, characters that look invisible but are required, politeness formulas, informal spellings, registers where a construction is normal.

## Orthography

Punctuation marks, quotation marks, digit systems, spacing rules, and which inconsistencies are tells.

## Tells

| Core pattern | Forms in this language |
|---|---|
| §1 | chatbot greetings and closers |
| §4 | the "not X but Y" construction |
| §9 | stock openers and closers |
| §10 | overused words |
| §11 | significance inflation |
| §17 | filler and boilerplate emphasis |
| §21 | connectives that get stacked |

## Language-specific patterns

Number them `code-1`, `code-2`, with a before and after for each.

Then add the stock phrases to `scripts/humanizer_omni/data/lexicon.json` under `languages.CODE` so the detector can find them, and add a test fixture.
