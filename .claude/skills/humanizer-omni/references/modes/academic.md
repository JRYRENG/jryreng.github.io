# Mode: academic

For papers, theses, abstracts, related work, rebuttals, reviews and lab reports. For funding proposals use `grant.md`.

Academic writing already has a correct human voice: neutral, precise, "we", every claim tied to its evidence. The job is to remove the tells without making the text casual, and to keep claims no stronger than their evidence. Never add opinion, humor or first-person anecdotes to a manuscript.

## Never change

- Numbers, units, equations, symbols, variable names, named methods and metrics, defined terms.
- Citations and cite keys (`\cite{}`, `[12]`, `(Smith et al., 2020)`), footnotes, figure and table references.
- Evidence-tied hedges: suggests, is consistent with, we hypothesize, may indicate, appears to. Turning "suggests" into "shows" is the worst edit you can make here.
- Passive voice where the actor doesn't matter ("Samples were normalized to total protein").
- "We". Semicolons and an occasional real list of three.

## Academic tells (in addition to §1 to §40)

- **acad-1 Over-claiming verbs (§18).** prove, demonstrate, establish, confirm, guarantee; "significantly" with no test. Lower the verb to match the evidence that is in the text.
- **acad-2 Significance hype (§11).** paves the way, sheds light on, opens new avenues, of paramount importance, bridges the gap, a crucial step toward. Say what the work does.
- **acad-3 Empty intensifiers (§17).** extensive experiments, comprehensive evaluation, a wide range of datasets, numerous, various. Use the count or the names if the text has them; otherwise drop the intensifier.
- **acad-4 Novelty padding.** "novel" more than once per section, "to the best of our knowledge", "for the first time". Say what is new compared with the closest prior work.
- **acad-5 Formulaic openers (§9).** In recent years X has attracted increasing attention; With the rapid development of; Despite recent advances. Open with the problem or the gap.
- **acad-6 Connective stacking (§21).** Moreover, Furthermore, Additionally on consecutive sentences.
- **acad-7 Contribution-list clichés.** "(1) a novel method; (2) extensive experiments; (3) strong results." Each contribution should name a specific result that the paper reports.
- **acad-8 Citation dumping.** "Many methods exist [3, 7, 9, 12, 15]." Don't delete citations. You may suggest, in the change note, naming the one or two closest works and what separates them.
- **acad-9 Vagueness hedges (§27).** somewhat, relatively, fairly, to some extent. Quantify from the text or cut.
- **acad-10 Boilerplate emphasis (§17).** It is worth noting that, It should be emphasized, Notably, Importantly.
- **acad-11 Clause-stacked sentences (§24).** Split sentences past about 30 words with three or more subordinate clauses.
- **acad-12 Em dashes (§20).** Recast with commas, colons, parentheses or separate sentences.

## Claim and evidence

For every empirical claim, check two things: is it backed by a number, figure, table or citation in the text, and does the verb match the strength of that evidence?

- Verb stronger than the evidence: lower it.
- Claim with no backing in the text: soften it, or point to evidence that is already in the paper (a table, figure or section the text mentions). If no such evidence exists, keep the claim and flag it for the author as `[needs evidence]` in the change note. Never invent a number, a table reference or a citation.
- Vague magnitude ("a large improvement") with the number elsewhere in the paper: use the number and say what it compares against.

## Voice and venue

With a sample of the author's accepted papers, match their rhythm, hedging, section openings and notation. Without one, match the venue: ML conferences are terse and results-first; Nature and PNAS style is more expository; humanities prose is longer and argues in paragraphs.

## Output

The cleaned text, then a short change note: patterns removed (by number), claims softened or flagged, and the line "No number, equation or citation was changed." Check that line before you write it: run `hz.py facts ORIGINAL NEW` if you can.

AI-assisted writing usually still needs disclosure under venue and institution policies. Editing for clarity doesn't change that.
