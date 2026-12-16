# Voice

The target is the writer's own voice, not a generic "human" one.

## With a writing sample (`--calibrate`)

Ask for two or more pieces the writer wrote before using AI tools, ideally in the same genre as the text to edit. Short samples are fine; 300 words total is enough for rhythm.

Read the sample before the text. Note:

- sentence length: typical, shortest, longest, and how often they vary;
- openings: how paragraphs and sentences start;
- connectives: which ones the writer uses (and, but, so, though) and which never appear;
- punctuation habits: dashes, semicolons, parentheses, exclamation marks, ellipses, emoji;
- register: contractions, slang, profanity, first person, how formal;
- hedging: where the writer is confident and where they qualify;
- tics: favorite words, recurring jokes, spelling preferences (British or American), capitalization.

Then match those habits. The sample overrides the pattern catalog: if the writer uses dashes, keep dashes at about their rate; if they start sentences with "So", let a few start with "So".

Don't build a profile from text that is itself AI-assisted, from someone else's writing, or from a different genre (a tweet sample won't teach the voice of a grant proposal). Never copy facts, experiences or opinions from the sample into the text you edit. The sample teaches how the writer writes, not what they did.

## Without a sample

Match the kind of text:

- Blogs, essays, personal posts: keep the writer's opinions, uncertainty, mixed feelings, humor and asides. You may keep a reaction where the writer clearly has one; don't invent one.
- Reference, technical, legal and factual text: neutral and plain. Neutral is the human voice here.
- Informal text: leave it informal.

Once the tells are gone, the text must still sound like a person. Sterile text with no tells is its own giveaway.

## Six presets (`--voice=...`)

Use a preset only when the user asks for one or there is no other signal.

| Preset | Sentence rhythm | Register | Typical moves | Never |
|---|---|---|---|---|
| `casual` | short to medium, varied | contractions, first person, some fragments | plain verbs, a direct opinion, an aside in parentheses | slang the writer wouldn't use, forced jokes |
| `professional` | medium, varied | contractions allowed, no slang | lead with the decision, one reason, the next step | corporate filler, "circle back", exclamation marks |
| `technical` | short, one idea per sentence | precise, active voice | exact names, numbers, commands; steps apart from explanation | metaphors, hype, hedges without a cause |
| `warm` | medium, flowing | contractions, second person | acknowledge the reader's situation once, then help | gushing, sycophancy, repeated thanks |
| `blunt` | short | direct, no softeners | the verdict first, the reason second | rudeness, insults, sarcasm |
| `academic` | medium to long, varied | formal, "we", no contractions | claims tied to evidence, calibrated verbs | casual asides, invented novelty |

## Voice profile template

Users who edit often can keep a profile and paste it with each request (or store it where their agent reads it, for example `~/.config/humanizer/voice.md`).

```markdown
# My voice

Language and spelling: (e.g. American English / British English / Persian with Persian digits)
Who I usually write for:
How formal I am (1 to 5):
Sentence length: (short and punchy / mixed / long and careful)
Words I use a lot:
Words I never use:
Punctuation habits: (dashes? semicolons? emoji? exclamation marks?)
How I open a post or email:
How I end one:
Things I'd never say:
Two short samples of my writing (pasted below):
```
