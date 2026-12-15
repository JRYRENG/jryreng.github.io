# Patch 04: Musical organism (packet consolidation)

Branch `feature/living-canvas-experimental`; isolated preview only; production (`main`) untouched.
The base is still an accurate Physarum model (Jones agents, trail, occupancy, veins): with the music off, or with
physical influence at 0, the simulation is bit-identical to before (baseline hash `37c6b213`, unchanged).
The music then drives an inspired organism on top of it: its own nodes pump, ripple, shiver, grow and surge.

## Gate A: audit (what made it jagged and left stuck globs)

| Cause | Where | Fix |
|---|---|---|
| Chop preset `kick` 0.8 + `pull` 0.6 (heading kicks, contraction to region-grid centres) | `exp/modulate.ts` `PRESETS.chop` | Removed from the preset (still available in the Custom matrix); a bounded local speed lurch marks each chop instead |
| Percussion preset `kick` 0.35 | `PRESETS.percussion` | Removed: shoots come from the growth module |
| Pulse sideways spread behind every wave front | `sim/engine.ts` agent loop | Removed: the beat's swell is now real transport (pump) |
| Percussive wake blinded agents to the trail; break-off p = 0.6·front | `sim/engine.ts` | Blindness kept for chop only; break-off 0.3·front |
| Pixel-stepped bright stubs | `sim/growth.ts`: single-cell writes in shoots, fusion (also wrote `occ` directly) and reinforcement | Gaussian sub-cell `splat`; fusion no longer writes occupancy |

Detached orphan blobs (bench, 12 s per family): pulse 103 → 12, percussion 127 → 36, chop 0 → 5, others unchanged; silence 1.

## What the music does now

- **Distributed pumping** (`sim/pump.ts`). Every hub contracts on the beat. A hub is either food the organism holds, or a **nucleus**: the centre of a lumped mass, found from the organism's own occupancy.
  - The hub ejects packets of *real agents* through its exits: up to 5, split by conductance and segmented.
  - Packets travel downstream along the tubes. They split, merge, are absorbed at another hub, or disperse at an open tip and feed new growth there.
  - Walls are respected. Mass is exact: every agent is either free or in one packet, and the population only changes by counted births and deaths.
- **Every node is its own speaker.**
  - Each contraction sends a ring that pushes and pulls the agents it passes, in the simulation.
  - The canvas warp reads the same rings, with its own gain ("Canvas ripples", visual only).
- **Fracture shiver restored** from patch 02, now per hub: particles near each hub shake in radial bands.
- **Nuclei are drawn** as a warm kernel inside a darker membrane at every hub, so they read differently from merely dense biomass. A nucleus tightens when its hub contracts.
- **Beat drop** (`exp/modulate.ts`). A sudden sustained jump in raw energy over the slow background is detected, with a 6 s learning period and a 10 s cooldown. Silence freezes the background.
  - The drop vitalizes the organism: every hub contracts hard, about 27 shoots burst out over the network (some fuse, some end nowhere and fade), and new biomass is spawned.
  - The surge decays over about 6 s.
- **Drop lines that find nothing leave no trace.** A drop-surge shoot that ends without connecting has its trail and vein wiped; the ones that connect stay as new veins.
- **Bloom opens fast.**
  - Petals grow quicker (×0.75 instead of ×0.45) and fork sooner (every 6 + 3·gen cells instead of 10 + 4·gen). The petal trigger cools down in 1.5 s instead of 4 s, and onsets during a build boost it twice as much. A short song gets a sudden flower.
  - Under Bloom, a beat's material does not pulse between veins: Bloom's share of it grows new lines instead.
- **Ripple cost.** An 8×8-block mask of which rings pass where, rings culled below amplitude 0.08 (newest 12 kept), and agents feel rings on alternate ticks at double strength. Chop step: 27.1 → 22.3 ms.
- **From birth.** Music shapes a fresh spore: the spore's own lump is a nucleus hub, so it pumps and shoots from the first beats.
- **Symbols are channels, not food.**
  - A word or shape attracts the slime inside its strokes, and a barrier wall runs around the strokes. The wall is open only at a few ports, at stroke ends and corners, so the network fills the glyph and connects to it only there.
  - The walls are drawn like terrain walls but never painted into the terrain.
  - The cream "food" ghost is gone.
  - Text is either random (from a character set) or pasted. The procedural, custom-SVG and collage content modes were removed from the auto-symbol panel; the object editor keeps its SVG and image sources.
- **Controls** (Experimental › Audio Morphogenesis):
  - Main: Pumping, Canvas ripples.
  - Advanced › Transport: flow speed, segmentation, cohesion, tip dispersion, growth conversion, ripple strength and radius.
  - Persistence was already there.

## Tests

| Gate | Test | Result |
|---|---|---|
| B two hubs | `tests/unit/pump.test.ts` "B: one beat…", "B: the ripple…" | PASS |
| C synchronous | "C: synchronous beats on both hubs…" | PASS |
| E mass / F lifecycle | ledger check every tick; "F + E: a wall cutting the tube…" | PASS |
| G growing tip | "G: a packet that reaches an unfinished tube end…" | PASS |
| Nuclei | "nuclei: the centre of a lumped mass…" | PASS |
| Shiver | "fracture shiver: each hub shakes…" | PASS |
| From birth | `tests/unit/vital.test.ts` | PASS |
| Symbol channel | `exp.test.ts` "symbol channel…"; e2e "the word is a channel…" | PASS |
| Bloom lines | `pump.test.ts` "bloom: the beat's material grows new lines…" | PASS |
| Beat drop | `vital.test.ts` (surge), `exp.test.ts` (detector: one drop at 16 s; none for steady music or a pause) | PASS |
| D isolation | `exp-acceptance.ts` A01: physical 0 equals silence (net swing 619 = 619) | PASS |
| H presets distinct | `tests/e2e-exp.mjs` families check (closest pair 0.16) | PASS |
| J symbol editor / K inputs, recording | `tests/e2e-exp.mjs`: 59 of 60 checks pass (all but the perf threshold) | PASS |
| L performance | `tests/e2e-exp.mjs` perf (SwiftShader): frame pacing passes; ticks/s with chop audio 35 of 43 (81 %, check wants 85 %). The live P03 build measured in the same container the same day gets 77 % (31 of 40.4), so this is the container's CPU budget, not a regression; P04 is faster than P03 here | FAIL (check threshold), no regression |
| M regression | `npm test` 74/74; baseline hash `37c6b213` unchanged; `tests/e2e-slime.mjs` 55/55 | PASS |
| I 3-minute memory run, recordings | not rerun (owner: tests are enough) | NOT TESTED |
| N deployment | isolated preview | see PR |
