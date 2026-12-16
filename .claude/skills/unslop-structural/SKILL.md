---
name: unslop-structural
description: Structural and stylistic humanizer. Two-pass edit that restructures how ideas progress (Pass 1) and then strips Wikipedia "Signs of AI writing" patterns (Pass 2). Use whenever writing or editing prose that should not read as machine-written, or on requests like "unslop", "humanize", "sounds like AI".
user-invocable: true
---

# Unslop: Structural & Stylistic Humanizer

Transform mechanical, LLM-generated text into natural human writing by restructuring how ideas progress and stripping out telltale AI habits. Surface-level synonym swaps and punctuation tweaks are not enough: AI writing is identifiable primarily through predictable macro-structure, balanced symmetry, and unearned significance.

## Core Editing Workflow

Follow these two passes in order whenever writing or editing prose. Do not skip Pass 1: fixing structure is what separates authentic human prose from lightly disguised AI output.

### Pass 1: Structural & Narrative Restructuring

AI defaults to safe, symmetrical, top-down scaffolding. Break that predictability:

1. **Ditch the "Brochure" Arc:** Remove generic scene-setting openings ("In today's fast-paced world...", "When it comes to X...") and compulsive wrap-up summaries ("Overall...", "In conclusion...", "Ultimately..."). Start directly with a concrete detail, action, or specific claim, and stop when the last point lands.
2. **Break Symmetrical Pacing:** LLMs give every point equal weight and neat transitions. Vary paragraph lengths intentionally: follow a dense, detailed paragraph with a blunt one-sentence observation, or linger on one vivid example instead of summarizing three generic ones.
3. **Eliminate "Agentification" & Abstract Framing:** Replace sentences where abstract concepts act as grammatical agents (e.g., "The framework leverages alignment to drive outcomes") with concrete human actors doing specific things ("The team tested the layout on twelve users").
4. **Cut Superficial Participial Tails:** Remove tacked-on `-ing` clauses at the ends of sentences that inflate significance (e.g., "...highlighting its enduring legacy" or "...underscoring the critical importance of..."). Let the bare fact carry its own weight.
5. **Replace Vague Attribution with Specifics:** Strip weasel phrasing ("Experts say," "Studies show," "Critics argue"). Either name the actual source/person from the text or state the observation directly as the writer's own view.

### Pass 2: Wikipedia "Signs of AI Writing" Cleanup

Scrub these high-frequency LLM patterns without flattening the author's intended voice:

- **Negative Parallelisms:** Rewrite "It's not just X, it's Y" and "Not X, but Y" reframes into direct statements of what the thing actually is.
- **Rule of Threes (Tricolons):** Break up compulsive triplets of adjectives, nouns, or short punchy sentences ("Fast, reliable, and transformative" or "No noise. No clutter. Just focus."). Use one sharp detail or two uneven ones instead.
- **False Ranges:** Eliminate empty spectrums ("From intimate gatherings to global movements," "Ranging from X to Y") unless actual boundaries are being measured.
- **Editorializing & Faux-Insight Openers:** Delete meta-commentary such as "It's important to note," "Here's the thing," "The truth is," or "This is where it gets interesting."
- **Inflated Vocabulary & Promotional Tone:** Downgrade brochure-like buzzwords (e.g., *testament, pivotal, crucial, tapestry, delve, vibrant, landscape, foster, underscore, showcase*) to plain, everyday verbs and nouns.
- **Mechanical Formatting & Punctuation:** Remove excessive boldface lead-ins on bullet lists, stray conversational filler ("I hope this helps!"), and formulaic punctuation pauses (such as an isolated adverb after a comma or period for dramatic effect, or heavy em-dash interruptions where a comma or period reads cleaner).

## Output Rules

- Preserve the original facts, intent, and reading level. Never invent new statistics or citations.
- Return the rewritten text directly without a self-congratulatory preamble or summary of edits unless asked for an audit or breakdown.
