# Mode: legal

For contracts, terms, policies, compliance text, legal memos, filings and letters from counsel.

Legal text is where a "humanizing" edit can do real damage. Precision beats readability. Edit conservatively and default to `--careful` or `--minimal`.

## Never change

- Defined terms (capitalized terms and anything in quotes after "means"), and use them exactly as defined.
- shall, must, may, will, should: these carry legal force and are not style choices.
- Conditions, exceptions, carve-outs, "notwithstanding", "subject to", "provided that", "including but not limited to".
- Numbers, dates, periods ("within 30 days"), amounts, currencies, parties, section cross-references, citations to statutes and cases.
- Passive voice where it is deliberate (it can be).

## What you may fix

- §1 chatbot residue and §3 meta-text ("This document outlines...").
- §11 and §12 inflation in recitals and marketing-style policy intros.
- §17 filler ("It is important to note that").
- Sentences that are long because of clause stacking, not because of conditions. Splitting must not detach a condition from the obligation it limits. If unsure, leave it.
- Legalese that adds nothing ("hereinafter", "witnesseth") only when the user asks for plain language.

## Output

Return the edited text and list every sentence you changed. Recommend review by the responsible lawyer. Never present the edit as legal advice.
