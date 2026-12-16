# Mode: technical

For documentation, READMEs, runbooks, API references, design docs, commit messages, PR descriptions, incident reports and explanations of how something works.

This mode applies the pattern catalog first, then rebuilds sentences about 80 percent of the way toward ASD-STE100 (Simplified Technical English), the controlled language of aircraft maintenance manuals. Readers of technical text want to act on it; clear structure matters more than tone.

## Never change

Code, commands, flags, file paths, config keys, version numbers, error messages, API names, units, step order, warnings and their conditions. `hz.py rewrite` masks code and inline code automatically; by hand, copy them exactly.

## Sentence rules (the 80 percent plain-English pass)

| Rule | Default (80%) | `--strict` (100%) |
|---|---|---|
| Length | instructions about 20 words, descriptions about 25; a few over is fine | hard limits |
| Ideas | one instruction per sentence | same |
| Voice and tense | active voice, simple tenses | same |
| Instructions | imperative mood, condition before action ("If the probe fails, restart the pod") | same |
| Vocabulary | the plain common word | approved-word style: one meaning per word |
| "may", "should", "can" | allowed for real uncertainty or recommendation | use "must" or state the condition |
| Contractions | fine in casual docs | none |
| Semicolons | none | none |
| Paragraphs | one topic, six sentences at most | same |
| Warnings | before the step they apply to | same |

## Technical tells

- **tech-1 Benefit narration.** "This powerful feature enables you to seamlessly..." Say what it does.
- **tech-2 Promise without mechanism.** "Ensures reliability", "guarantees performance". Say how, if the text says how; otherwise cut the promise.
- **tech-3 Steps hidden in prose.** Instructions inside a descriptive paragraph. Pull them into a numbered list.
- **tech-4 Recap sections.** "In summary, we covered..." at the end of a doc page. Cut.
- **tech-5 Fake alternatives (§8).** "A tempting approach would be to restart the service, but..." Cut unless readers really try it.

## Keep

Uniform shape in reference tables, option lists and step lists. Skip the structural pass for specs and runbooks.
