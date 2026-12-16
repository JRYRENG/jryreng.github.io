# Structural pass

Run this on prose longer than a few paragraphs: essays, posts, articles, reports, narrative sections, marketing copy. Skip it on specs, runbooks, reference pages, procedures and forms, where a fixed shape is the point, and say that you skipped it.

Why it matters: research on parallel human and model-written stories (StoryScope, 2026) found that the shape of a piece, with no word-level features at all, separates human from machine writing far better than vocabulary does. A rewrite that only swaps words leaves the shape intact. A second study found that a model's own rewrite, with every countable rate moved into the human range, was still judged machine-written by readers when it lacked real specifics from the writer. Shape and substance carry more weight than polish.

## Step 1: outline before you judge

Write a short skeleton of the piece: its beats in order, where the main point is stated and how many times, whether every paragraph has the same shape, what gets resolved at the end, where feelings appear and how, and which references are named versus vague. Audit the outline, not the prose.

## Step 2: run six checks, one at a time

Checking them together misses things. Go in order.

1. **The lesson is stated too often (§5).** Is the thesis restated at the end of every section? Is every example followed by a sentence explaining what it showed? State the point once, where it lands hardest. Leave at least one example for the reader to read on their own.
2. **The argument is too tidy (§31).** Is it one unbroken chain where every paragraph goes claim, support, takeaway, and everything resolves? Where the genre and the source allow, keep a real open question, a real cost or a real doubt that the writer raised. Don't invent one.
3. **Feelings are performed (§35).** Are emotions shown through stock body language ("my chest tightened", "the room went quiet") instead of said? Say them plainly and keep one image for the moment that deserves it most.
4. **References are vague (§32).** "A popular book", "a big company", "recently", "many users". If the source names it, use the name, date or number. If it doesn't, say plainly that it's unknown, or ask the writer. Never fill the gap yourself.
5. **Nobody is being addressed (§36).** In genres that allow first or second person (posts, essays, docs), does the piece ever acknowledge its reader? In a reply, does it re-explain what the reader already knows? Fix the reply case always; use direct address sparingly elsewhere.
6. **Shape convergence.** If you have seen other pieces by the same writer or project in this conversation, does this one share their opener, arc and closer? Vary the one that repeats.

## Step 3: choose one or two changes

Pick the one or two changes that matter most for this piece. Applying all six produces a new template: every piece opening mid-scene, naming two feelings and ending unresolved is just as recognizable. Human writing is spread out across many shapes, and no single move is the signal.

## Step 4: rewrite the structure

Move sections, cut a restatement, delete a resolution the source doesn't support. The surface pass (patterns §1 to §30) handles words and sentences; this pass moves blocks.

## The overshoot trap

Told to "sound human", models go too far: every sentence short and choppy, forced slang, contractions in a contract, fake typos, a joke in a grant summary, an opinion the writer never held, rhetorical questions everywhere. This is as easy to spot as the original and it damages the text.

Signs of overshoot, which `hz.py score` also flags:

- average sentence length under about 9 words in expository prose;
- many fragments in a row;
- contractions, slang or exclamation marks in academic, legal, medical or formal business text;
- more than one rhetorical question per paragraph;
- first-person stories or opinions that weren't in the source;
- deliberate errors.

If you see these, move back toward the writer's own register. The target is the writer on a good day, not a caricature of a casual person.

## Ask for material when it's missing

Generic text often stays generic because the writer never supplied specifics. When the text is a personal post, a story, a case study or an opinion piece, and it has no real anchors, the best fix is usually a question: what happened, which names, which numbers, what the writer actually thinks. Ask for that before rewriting, unless the user wants a quick pass. A rewrite built from the writer's notes beats any amount of rephrasing.
