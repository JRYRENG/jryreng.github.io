# The pattern catalog

Forty patterns, numbered §1 to §40. Every part of Humanizer Omni uses these numbers: the skill, the local detector, the reports and the prompts for other models.

Each pattern has a strength:

- **strong**: act on one sighting. A careful writer almost never does this on purpose.
- **medium**: act when it clusters, or when it is the only thing a sentence does.
- **weak alone**: act only when other tells sit in the same passage.

A pattern describes a default choice. A person can make any of these choices on purpose, so every entry has a **Keep** line that says when to leave it. When the Keep line applies, leave the text alone.

Language files (`languages/*.md`) add patterns that only exist in one language. Mode files (`modes/*.md`) add patterns that only matter in one genre, such as citation dumping in papers or follow-bait in captions.

---

## A. Leftovers from the chat

Remove these outright. They are the clearest tells and the easiest to miss when they wrap real content.

### §1. Chatbot residue and sycophancy · strong

**Watch for:** Great question!, Certainly!, Of course!, Absolutely!, You're absolutely right, I hope this helps, Let me know if you'd like..., Would you like me to..., Feel free to reach out, Happy to help, Here is a..., As an AI, As a language model, I don't have personal opinions.

**Fix:** Delete the wrapper and keep the content inside it.

**Keep:** Greetings and sign-offs in real letters and emails. A plain "let me know" between colleagues. Customer-service replies where politeness is the job.

> Before: Great question! Here's an overview of how DNS works. When you type a URL, your computer asks a resolver... I hope this helps! Let me know if you'd like more detail.
> After: When you type a URL, your computer asks a resolver...

### §2. Knowledge-limit disclaimers and gap-filling guesses · strong

**Watch for:** as of my last update, based on available information, while specific details are limited, not widely documented, maintains a low profile, it is believed that, likely grew up, presumably.

**Fix:** Say what the sources do not show, or cut the sentence. Never turn the guess into a fact.

**Keep:** "As of [date]" when it scopes data that changes. A guess the writer marks as a guess.

> Before: Information about her early life is not publicly available, suggesting she keeps a low profile. She likely grew up in a middle-class household.
> After: The sources say nothing about her early life.

### §3. Writing about the document instead of the subject · strong

**Watch for:** In this article we will explore, This guide covers, The table below compares, This section is organized by, Let's take a look at, as mentioned above, was added to replace the old approach, compiled from, anything unconfirmed is flagged.

**Fix:** Talk about the subject. Mention a previous version only in changelogs and migration notes. Keep a source credit the reader can follow and cut the account of how you worked.

**Keep:** Signposts in long documents where the reader can't see the structure. A caveat that changes what the reader should do.

> Before: In this article, we will explore the key factors that affect battery life. The table below compares them.
> After: Screen brightness drains the battery fastest, followed by GPS and background sync.

---

## B. Staging instead of stating

The sentence signals that something is important instead of adding a fact. These are the strongest tells in current model prose.

### §4. Not X but Y · strong

**Watch for:** not X but Y; not just / not only / not merely X, but (also) Y; it's not X, it's Y; X rather than Y used for weight; the contrast split across two sentences ("This doesn't mean X. It means Y."); a clipped negative tail (", no guesswork"); "isn't about X, it's about Y". Every language has an equivalent; treat it the same way.

**Fix:** State the positive half directly. The negative half names something nobody claimed, so it only adds weight.

**Keep:** A contrast that corrects a belief the reader actually holds, or where both halves carry information ("The error happens on save, not on upload").

> Before: It's not just a feature, it's a whole new way to collaborate.
> After: Two people can now edit the same document at once.

### §5. One-line closers, stated morals and dramatic fragments · strong

**Watch for:** a one-sentence paragraph that repeats the paragraph before it; Let that sink in. Read that again. That's the real win. That matters.; a sentence after an example that names what the example showed ("This shows the importance of...", "The lesson is clear:"); a row of fragments ("No plan. No backup. No excuses."); one word in ALL CAPS; every. single. day.; a closing "Ultimately" or "Overall" sentence that restates the verdict.

**Fix:** Cut a closer that repeats. Merge fragments into one sentence with a specific claim. Leave at least one example uninterpreted and trust the reader.

**Keep:** A short sentence that adds a new fact or consequence. Deliberate emphasis in speech, scripts and informal writing ("I don't agree. The data isn't there yet.").

> Before: Then the model arrived. No aesthetic prior. No nostalgia. The old rules were gone.
> After: The model had no preference for designs that look human-made, so the old rules stopped applying.

### §6. Sayings that sound deep · strong

**Watch for:** at its core, the real question is, what really matters is, fundamentally, the heart of the matter, X is the language of Y, X is the currency of Y, X becomes a trap, X is not a tool but a mirror, the architecture of, in a world where.

**Fix:** Replace the aphorism with the plain claim underneath it. If you can't find a claim underneath, cut it.

**Keep:** A saying that is quoted or analyzed. A metaphor the writer clearly chose that helps the reader understand.

> Before: Trust is the currency of leadership. At its core, what really matters is consistency.
> After: People trust managers who do what they said they would do.

### §7. Staged run-ups and setup questions · strong

**Watch for:** Let's dive in, Let's break this down, Here's what you need to know, Here's the thing, The thing is, Here's the kicker, Buckle up, Spoiler alert, Real talk, Honestly? as a standalone opener; a question answered by the next line ("The result? A 40% drop."); "the hard part is", "the part that matters", "the best part?".

**Fix:** Remove the run-up and make the point. Name the thing instead of pointing at "the part".

**Keep:** "Honestly" or "look" inside a casual sentence. A real question the writer goes on to explore. A literal part ("part 2 of the upload").

> Before: Is it worth the price? Honestly? It depends on how often you'll use it.
> After: Whether it's worth the price depends on how often you'll use it.

### §8. Arguing with no one · strong

**Watch for:** I'm not saying, To be clear, Don't get me wrong, This isn't to say, Some might argue, You might think... but, A tempting approach would be, One might be tempted to, It would be easy to.

**Fix:** Delete the defense against an objection nobody made. If it hides a real claim, state the claim.

**Keep:** An objection the text attributes and answers. An option the reader would really weigh. A limit that matters ("This won't prevent outages, but it reduces data loss").

> Before: Don't get me wrong, I'm not trying to scare anyone. What I'm saying is that you should check your backups before deleting.
> After: Check your backups before deleting.

### §9. Formulaic openers and closers · strong

**Watch for:** In today's fast-paced world, In the ever-evolving landscape of, In recent years X has attracted increasing attention, With the rapid development of, Since the dawn of time, In conclusion, To sum up, All in all, The future looks bright, Exciting times lie ahead, Only time will tell, a step in the right direction.

**Fix:** Start with the first real fact. End on the last real fact, or on a plan the source actually states.

**Keep:** "In conclusion" in a school essay that requires it. A background sentence that carries a real trend or date ("Since the 2019 rule change, filings have doubled").

> Before: In today's rapidly evolving digital landscape, cybersecurity has never been more important.
> After: Ransomware attacks on hospitals doubled between 2021 and 2023.

---

## C. Inflation and borrowed authority

The fact underneath is usually fine. Keep it and remove the dressing.

### §10. Stock AI vocabulary · medium (strong in clusters)

**Watch for:** Tier 1 (a tell almost anywhere): delve, tapestry, testament, underscore (verb), intricate/intricacies, multifaceted, realm, interplay, seamless(ly), leverage (as "use"), showcase, meticulous(ly), embark, unpack (ideas), navigate (abstract), bustling, nestled, vibrant, pivotal, garner, bolster, foster, harness, unleash, elevate, empower, reimagine, synergy, paradigm, beacon, game-changer, cutting-edge, ever-evolving. Tier 2 (a tell in clusters): crucial, robust (non-technical), enhance, comprehensive, landscape (abstract), streamline, transformative, paramount, cornerstone, catalyst, nuanced, holistic, actionable, impactful, insightful, noteworthy, enduring, valuable, key (adjective), notably, additionally, moreover, furthermore.

**Fix:** Use the plain word, or cut the word and let the noun stand. A cluster of three or more in one paragraph is a strong tell on its own.

**Keep:** Technical uses ("robust estimator", "key" in cryptography, "landscape" in geography, "leverage" in finance). A formal word outside these lists is not a tell by itself.

> Before: This intricate tapestry of features showcases a seamless, robust experience.
> After: The features work together without extra setup.

### §11. Inflated significance and legacy talk · strong

**Watch for:** marks a pivotal moment, plays a crucial role, stands as a testament, reflects a broader trend, shaping the future of, setting the stage for, an indelible mark, a lasting legacy, paves the way, opens new avenues, sheds light on, a watershed moment; stock sections titled Challenges and Future Outlook, Legacy, Impact; "Despite these challenges, X continues to thrive".

**Fix:** Keep the fact and drop the claim about what it means for history. End on the last concrete fact.

**Keep:** Significance the source actually establishes ("the first public release of the tool").

> Before: The institute was founded in 1989, marking a pivotal moment in the evolution of regional statistics.
> After: The institute was founded in 1989.

### §12. Sales and brochure language · strong

**Watch for:** nestled, in the heart of, breathtaking, stunning, must-visit, renowned, world-class, rich heritage, diverse array, boasts, unparalleled, state-of-the-art, best-in-class, unlock, elevate your, effortless, next-level, revolutionary.

**Fix:** Say what the thing is and what it has. If the source gives no specifics, keep the plain general statement. Never invent specifics to replace the praise.

**Keep:** Praise that is clearly the writer's own opinion ("I think it's the best café in town"), kept as opinion.

> Before: Nestled in the heart of the city, this stunning café boasts a vibrant atmosphere.
> After: The café is in the city center and gets busy at lunch.

### §13. Borrowed and vague authority · strong

**Watch for:** experts say, studies show, research suggests (no citation), industry reports, observers note, many believe, critics argue; lists of outlets that "featured" someone; follower counts used as proof.

**Fix:** Name the source and what it said when you know it. Otherwise keep the attribution vague and honest, or cut the claim. Never invent the source.

**Keep:** A missing citation is not a tell by itself. Most writing is unsourced.

> Before: Experts believe the river plays a crucial role in the regional ecosystem.
> After: The river is the only source of fresh water for the valley's farms. *(only if the source says so)*

### §14. Shallow -ing tails · medium

**Watch for:** a clause bolted onto a fact: ..., highlighting, ..., underscoring, ..., reflecting, ..., showcasing, ..., ensuring, ..., fostering, ..., contributing to, ..., symbolizing, ..., emphasizing.

**Fix:** Keep the fact. Keep the tail only if the source supports the claim in it, and then make it its own sentence.

**Keep:** An -ing clause that states a real result or purpose ("The page adds full-text search, so readers can find terms in the original").

> Before: The update adds offline mode, highlighting the team's commitment to user needs.
> After: The update adds offline mode.

### §15. Vague association · medium

**Watch for:** associated with, linked to, tied to, connected to, in connection with, in association with, related to (when the relation is known).

**Fix:** Name the relationship (founded, works for, caused, funds). If you don't know it, keep the vague wording. Don't guess.

> Before: He is associated with the orchestra, which he founded and conducts.
> After: He founded and conducts the orchestra.

### §16. Avoiding "is" and "has" · medium

**Watch for:** serves as, stands as, functions as, acts as, represents a, marks a, boasts, features, offers, maintains, refers to.

**Fix:** Use is, are and has.

**Keep:** Literal uses ("the server acts as a proxy"). Mind the numbers: "more than 3,000" stays "more than 3,000".

> Before: The gallery serves as the city's main exhibition space and boasts four rooms.
> After: The gallery is the city's main exhibition space. It has four rooms.

### §17. Filler, boilerplate emphasis and empty intensifiers · medium

**Watch for:** It is worth noting that, It is important to note, It should be emphasized, Notably, Importantly, Interestingly, In order to, Due to the fact that, At the end of the day, When it comes to, a wide range of, extensive experiments, comprehensive overview, various, numerous, truly, deeply, incredibly.

**Fix:** Delete the filler. Replace a vague amount with the real number if the source has it; otherwise use a plain word ("many") or nothing.

> Before: It is worth noting that the system supports a wide range of formats.
> After: The system reads CSV, JSON and Parquet. *(if the source lists them)*

### §18. Claims stronger than the evidence · strong in academic, legal, medical and news text

**Watch for:** proves, demonstrates (universal), establishes, confirms, guarantees, always, never, revolutionizes; "significantly" with no test; "clearly", "undeniably", "without a doubt" on a claim that has one source.

**Fix:** Lower the verb to what the evidence supports (shows, suggests, is consistent with). Never raise a hedge into a certainty.

**Keep:** Strong verbs backed by strong evidence: a proof proves.

> Before: Our results prove the method is superior.
> After: On these three datasets, the method beats the strongest baseline (Table 2).

---

## D. Rhythm by rule

Shapes and punctuation applied everywhere, whether or not the meaning asks for them.

### §19. Forced triads · medium

**Watch for:** three items where the meaning has one or two ("innovation, inspiration, and insight"); three parallel examples followed by a lesson; three adjectives before a noun.

**Fix:** Check that each item adds a distinct idea. Merge or cut the padding.

**Keep:** Three real items ("export, search and batch rename" are three features). Never drop a real item to break a triad.

> Before: The event offers innovation, inspiration, and industry insights.
> After: The event has two days of talks and an evening of networking.

### §20. Dashes as the universal connector · medium (weak alone for one dash)

**Watch for:** em dashes (—) and spaced en dashes (–) or double hyphens (--) joining clauses, especially several per paragraph or paired for asides.

**Fix:** Choose the real relation: a comma, a colon, parentheses, a period, or a rewrite. In the default policy the final text has no em dashes unless the writer's own sample uses them; then match the sample's rate. Never touch dashes inside code, commands, URLs, or number ranges written with an en dash.

**Keep:** The writer's own habit, shown by a sample. Languages where the dash is standard punctuation in dialogue or definitions (Russian, French dialogue).

> Before: The policy — announced without warning — affects thousands of workers.
> After: The policy, announced without warning, affects thousands of workers.

### §21. Connective stacking · medium

**Watch for:** sentence after sentence starting with Moreover, Furthermore, Additionally, In addition, However, Consequently, Notably, Ultimately; "First... Second... Finally..." in short text.

**Fix:** Let the logic carry. Keep a connective only where it marks a real turn (contrast, cause, order).

> Before: Moreover, the method is fast. Furthermore, it is simple. Additionally, it scales.
> After: The method is fast and simple, and it scales to a million rows.

### §22. Repeated sentence openings · medium

**Watch for:** several sentences in a row starting with the same word, often The, This, It, She, He, We.

**Fix:** Merge sentences, change the subject or start with the action.

**Keep:** Deliberate repetition for rhythm ("I read the logs. I asked the team. I still don't know.").

> Before: She checked the door. She checked the lock. She wrote both down.
> After: She checked the door and its lock, then wrote both down.

### §23. Metronome rhythm · medium

**Watch for:** sentences of nearly the same length; paragraphs of the same size and shape (claim, support, takeaway); bullet lists where every item has the same length and grammar. The detector measures this as low burstiness.

**Fix:** Let length follow the content: a short sentence for a plain fact, a long one where the thought needs room. Merge two thin paragraphs or split a heavy one.

**Keep:** Specs, checklists and procedures, where a uniform shape is the point. Don't add randomness for its own sake; see "overshoot" in the structural pass.

### §24. Overlong clause-stacked sentences · medium

**Watch for:** sentences over about 30 words that chain three or more clauses with which, that, while, with, as well as, thereby.

**Fix:** One idea per sentence. Cut subordinate clauses that carry no weight.

> Before: Existing methods, though promising, remain largely empirical, with unclear principles underpinning their behavior, which limits their reliability and further progress.
> After: Existing methods are mostly empirical. Their principles are unclear, which limits how far they can be trusted.

### §25. Synonym cycling · medium

**Watch for:** one referent renamed in every sentence: the protagonist, the main character, the central figure, the hero; the company, the firm, the organization, the tech giant.

**Fix:** Repeat the plain name. Repetition is clearer than variety for its own sake.

> Before: Apple released the phone in May. The tech giant said the Cupertino firm would ship it in June.
> After: Apple released the phone in May and said it would ship in June.

### §26. False ranges · medium

**Watch for:** "from X to Y" where X and Y are not ends of one scale ("from the Big Bang to dark matter", "from startups to Fortune 500 companies", "from beginners to experts").

**Fix:** Name what is actually covered, or say "many kinds of".

> Before: The course covers everything from variables to machine learning.
> After: The course covers Python basics and ends with one week on scikit-learn.

### §27. Stacked qualifiers · weak alone

**Watch for:** could potentially, might possibly, may arguably, it could be argued that, to some extent, somewhat, relatively, fairly, in some cases it may.

**Fix:** Keep one hedge per real doubt. Remove the stack.

**Keep:** Evidence-tied hedging (suggests, is consistent with, we hypothesize). Legal, safety and medical qualifiers. Scope statements. Ordinary hedges like "perhaps" are human habits.

> Before: It could potentially be argued that the policy might have some effect.
> After: The policy may have an effect.

### §28. Hyphenated pairs everywhere · weak alone

**Watch for:** compound modifiers hyphenated after the noun: the report is high-quality, the plan is long-term, the process is well-documented.

**Fix:** Hyphen before the noun (a high-quality report), none after (the report is high quality). Permanent compounds (third-party, cross-functional) keep it.

### §29. Hidden actors · weak alone

**Watch for:** passive voice or missing subjects that hide who acts when the actor is known and matters ("Mistakes were made", "No configuration needed").

**Fix:** Name the actor when it is known and the sentence gets clearer.

**Keep:** Passive voice when the actor is unknown or irrelevant ("Samples were stored at -80 °C"). Never invent an actor.

### §30. Adjective pileups · weak alone

**Watch for:** three or more adjectives before one noun ("a powerful, flexible, intuitive platform").

**Fix:** Keep the one adjective the reader needs, or replace them with a fact.

---

## E. The shape of the whole piece

These hide from a sentence-by-sentence read. Diagnose them on an outline of the piece. The full method is in `structural-pass.md`.

### §31. Over-tidy argument · medium

**Watch for:** every paragraph shaped claim, support, takeaway; one unbroken chain where every point supports the thesis; every thread resolved by the end; counterpoints raised only to be defeated.

**Fix:** Where the genre allows, leave one question open, admit a real cost or doubt the source contains, or drop the tidy summary.

**Keep:** Specs, procedures and reference text, where tidy is correct.

### §32. Missing real-world anchors · medium

**Watch for:** a popular tool, a well-known company, recently, many users, in some cases, where the specific name, date or number is knowable from the source.

**Fix:** Use the specific detail the source gives. If the source doesn't give it, say plainly what is unknown, or ask the writer. Never invent the anchor.

### §33. Metaphor saturation · medium

**Watch for:** a metaphor in most sentences, mixed metaphors, extended imagery in plain informational text (journeys, landscapes, tapestries, symphonies, ecosystems, north stars, roadmaps).

**Fix:** Keep at most one image that earns its place. State the rest plainly.

### §34. Unrelieved earnestness · weak alone

**Watch for:** a long piece with the same sincere, upbeat tone throughout: no aside, no doubt, no humor, no admitted downside, in a genre where people normally show some.

**Fix:** In personal, opinion and blog writing, keep or restore the writer's asides, doubts and jokes. Don't add a joke the writer didn't make. In formal text this is not a tell.

### §35. Emotion performed by stock body language · medium (fiction and personal essays)

**Watch for:** a knot in my stomach, my heart pounded, the room fell silent, a chill ran down my spine, eyes glistening, a breath I didn't know I was holding.

**Fix:** Say the feeling plainly, or keep one image at the single moment that deserves it.

### §36. Writing for the wrong reader · medium

**Watch for:** a reply that re-explains what the other person wrote or already knows, walks through the diagnosis and the evidence, and puts the answer in the last line.

**Fix:** Lead with the decision. Keep only the reasoning that would change whether the reader agrees. Act on this only when you can see the conversation or the text is clearly a reply.

---

## F. Formatting by rule

Templates also produce clean formatting. The tell is decoration on every item.

### §37. Bold as decoration and bold-label lists · medium

**Watch for:** bold on words that need no emphasis; lists where every item starts with a bold label and a colon that only repeats the sentence after it.

**Fix:** Remove the bold. Turn a labeled list into prose when the labels carry no information of their own.

**Keep:** Bold on a warning or the one action a reader must not miss. Run-in labels in grant proposals and long reference documents, where reviewers skim.

> Before: - **Performance:** Performance was improved with caching.
> After: Caching made it faster.

### §38. Decorative headings · medium

**Watch for:** Title Case On Every Word in headings (in English, where the style guide uses sentence case); emojis or arrows in headings; a horizontal rule between every section; a heading followed by a sentence that repeats it ("## Performance / Performance matters."); headings written for effect ("The decision, on one screen").

**Fix:** Sentence case, no decoration, and headings that name what the section holds. Delete the sentence that repeats the heading.

**Keep:** In file mode, keep heading text, order and level unless the user asked to change them, because links and anchors depend on them.

### §39. Emoji bullets, hashtag walls and engagement bait · strong in social text

**Watch for:** 🚀 💡 ✅ ✨ 🔥 at the start of list items or headings; five or more hashtags in a row; follow for more, tag someone who needs this, double tap if, agree?, thoughts?, save this for later, drop a comment below.

**Fix:** Remove decorative emoji from the start of lines and headings. Keep two or three relevant hashtags at the end if the platform needs them. Cut reflex bait; if a call to action matters, make it specific.

**Keep:** An emoji at the end of a casual message is a human signature, not a tell.

### §40. Typographic fingerprint · weak alone (mechanical, safe to fix)

**Watch for:** invisible characters (zero-width space U+200B, word joiner U+2060, BOM U+FEFF, soft hyphen U+00AD, Unicode tag characters); non-breaking spaces in plain prose; curly quotes in text whose format uses straight quotes; the ellipsis character (…) mixed with three dots.

**Fix:** The `clean` tool removes them deterministically.

**Keep (script-aware):** the zero-width non-joiner (U+200C) is a required letter-shaping character in Persian, Arabic, Urdu, Kurdish and Indic scripts. The zero-width joiner (U+200D) builds emoji sequences (👨‍👩‍👧) and Indic conjuncts. Curly quotes are standard in Chinese text and in published typography. French puts a narrow non-breaking space before ; : ! ?. Never strip these.

---

## When not to act

- Text inside quotations, titles, proper names, code, commands, URLs and data stays as it is.
- A passage that discusses a phrase instead of using it stays as it is.
- Informal text (chat, comments, reviews, rants) is usually human already. Lowercase, abbreviations, fragments and "Worst. Service. Ever." are its register. Act only on §1, or when two unrelated tells appear together.
- Text written before November 30, 2022 is not AI-written. People do little better than chance at judging authorship by feel, and human writers pick up these habits too. Look for several tells together before you act on weak ones.

Keep the details that carry a writer's voice:

- a specific, odd detail ("the lawyer who used to work upstairs from my dentist");
- mixed feelings and unresolved tension;
- dated slang, memes and in-jokes;
- a first-person choice the writer can explain;
- a real aside, parenthesis or self-correction;
- in Persian, Arabic and other languages: letter elongation (خواااهش), repeated punctuation, colloquial contractions and one polite formula.
