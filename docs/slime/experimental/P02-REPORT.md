# Corrective Patch 02: results

Branch `feature/living-canvas-experimental`. Baseline commit **5b8a5ad** (patch 01, deployed preview). Production (`main`) is untouched.
Measured in this container: Node 22 (engine telemetry), headless Chromium with SwiftShader software GL (browser checks). No real GPU, no real Spotify session.

## What changed at the engine level
- `apps/slime/src/sim/growth.ts` (new; it runs inside the simulation worker):
  - **Shoots:** bounded pool, at most 160 tips. Each tip has a direction, energy, age, parent path and origin. It grows every tick between events. It steers real agents: agents within 5 cells turn to follow it. It spawns agents from a bounded per-second budget and deposits trail along its path.
  - **Fusion:** a cell→path ownership grid is the spatial hash. A tip looks ahead in a cone within the fusion radius (2–6 cells) for a distinct living path. Its own and parent paths, its origin network and duplicate junctions are excluded. The line must be clear of walls. The gap is then colonised cell by cell with trail, occupancy and a few real agents. Without fusion, a tip that meets another path stops.
  - **Reinforcement:** support is path occupancy relative to the average living cell, plus musical activity. Primary status uses hysteresis: 4 checks in a row to promote, 6 to demote. Primary paths gain trail and vein memory.
  - **Pruning:** unsupported paths stop being reinforced. In Aggressive mode they thin to a faint trace, and after their persistence they are removed. Preserve-network mode never thins and never drops primary fused paths.
  - **Bloom:** one persistent petal tree. It roots at a living cell, forks into higher orders, curls continuously, and petals fuse with petals and shoots. Later events and sustained swells sprout from the tree's live ends instead of respawning. It holds while the music rests and lets go order by order after its persistence in silence. Capped at 90 petal paths and a maximum extent.
  - **Food drift:** optional and off by default. A smooth orbit inside 1–3% of the dish's short side, eased with no jumps. Steps onto walls are skipped. It pauses while a symbol is being placed and returns smoothly when switched off. Only the Living Canvas sends it; Laboratory and Competition never do.
- `engine.ts`:
  - **Pulse:** the low envelope widens real agent paths sideways and adds lateral trail deposit (thickening).
  - **Fracture:** rough flux adds sharp heading corners to real agents.
  - **Atmosphere:** a pad adds a slow, deterministic curling flow to steering.
  - Everything is null or 0 when off, with no extra random draws. The baseline hash is unchanged: `37c6b213`, rng 4114847256, 1200 ticks, 30 000 agents.
- `modulate.ts`:
  - Per-family amounts; families blend.
  - Timestamped growth events from detected onsets, each consumed exactly once, at its original time with no grid.
  - Strength (subtle / preserve / aggressive) and where (local / anywhere / both).
  - The old temporary bloom stamps, which spawned and deleted flowers, were removed.

## Fixture telemetry (`tests/bench/exp-acceptance.ts` → `p02-acceptance.json`)
Setup:
- Open dish, Living Canvas physics, seed 7, warmed 1500 ticks to 30 000 agents.
- 12 s of each supplied fixture at 32 ticks/s.
- "Before" = the patch-01 path (modulation only). "After" = this patch.
- Speaker shake is excluded from both runs.

| Fixture | Measure | Before (5b8a5ad path) | After |
|---|---|---|---|
| pulse | trail-area change 0.2 s after each kick vs before it (cells) | 22.5 | **437.6** |
| percussion | shoot births / fusions / primary paths (cells) | 0 / 0 / 0 | **23 / 20 / 21 (288)** |
| percussion | junctions in the normal graph extraction | 23 | **43** |
| chop | births / fusions / primary (cells) | 0 / 0 / 0 | **20 / 18 / 19 (311)** |
| bloom | petal-tree cells / order / radius | none (temporary stamps) | **1100 / 4 / 72 cells** |
| fracture vs smooth-control | share of agents turning > 1 rad per tick | 0.415 vs 0.416 | **0.421 vs 0.413** |
| fracture | thick-trail cells (C > 8) at the end | 15 540 | **25 334** |
| silence | anything | same as before (bit-identical metrics) | same |

Same event stream with one control changed:
- **A05 fusion on vs off (percussion):**
  - On: 20 fusions and 43 extracted junctions.
  - Off: 0 fusions and 33 extracted junctions; 233 cells of secondary dead ends.
- **A01 physical 0:** metrics identical to silence. Visual 0: the full physical response remains.
- **A04 physical drift on:** food moved at most 8.16 cells; the limit is 3% × 280 = 8.4.

Chop timing against `events.json` (25 onsets):
- 23 events reach the growth system, in order and each used once.
- Median timing error 3 ms. Intervals range from 0.128 to 1.173 s; nothing is snapped to a grid.
- The onset detector misses 2 of the 3 hits that follow the previous one by ≤ 120 ms.
- Percussion: 25/25, maximum error 7 ms.

Engine step cost at 30 000 agents in Node: **about 19 ms before, about 23–25 ms after (p50) while music drives growth.** Silence costs the same as before.

## Acceptance gates
| Gate | Result | Evidence |
|---|---|---|
| A01 route trace | pass | telemetry table; unit test "A01/P02"; e2e "gains" checks |
| A02 pulse | pass | trail-area change after kicks is 19× the patch-01 path |
| A03 fracture | **partial** | real sharp turns rise (0.421 vs 0.413) and thick trail +63%; the angular increase is small next to the colony's own random turning |
| A04 atmosphere | pass | drift within its radius, never on walls, returns (unit test); visual-only and physical toggles are separate |
| A05 percussion | pass | unit test: junctions with fusion on, none off, inside one extracted component, no path through walls; fixture A/B above |
| A06 reinforcement | pass | unit test: primaries busier and thicker than the average living cell; an unsupported dead end thins by more than half and is pruned |
| A07 bloom | pass | unit test: cumulative over 4 events, same root, holds through a 2 s gap, dissolves in long silence; fixture 1100 cells, order 4 |
| A08 chop | pass, with detector limit | order and intervals kept, independent chop and percussion amounts (unit test) |
| A09 sources/stop | pass | e2e: stop releases every track, growth switches off and fades (no reset); Detect audio |
| A10 modes | implemented; partly measured | strength modes covered by A06 (aggressive) and the preserve rule; spatial modes and the reseed confirm are not separately measured |
| S01 placing | pass | e2e: place under pan + zoom, drag to move, handle to resize, touch tap on a phone layout |
| S02 many objects | pass | e2e: duplicate (Ctrl+D), edit, recolour, delete, undo/redo, terrain unchanged |
| S03 sources | pass | e2e: recruit-only spawns nothing, spawn ≤ 900 agents per object; status = measured coverage |
| S04 timing / save | pass | lifetime starts at maturity, then dissolves; objects survive a reload. Cues, sequences and collage remain under "Automatic symbols" |
| S05 | pass (earlier tests) | SVG scripts refused, image size caps; emergence labelled experimental |
| P01 performance | **not met / not fully tested** | SwiftShader: about 4.8 fps both with audio off and on, 40 vs 42 ticks/s (software GL, not representative). The 10-minute stress run was **not** done. |
| P02 regression | pass | `e2e-slime` 55/55 (Laboratory, Competition), baseline hash unchanged, `npm test` 60/60 |
| P03 offline | pass | markers within 33 ms of every click |
| D01 deploy | see below | preview only |

## Remaining limitations
- No real-GPU frame timing and no 10-minute stress run.
- No before/after video, only screenshots: `07`–`10` in this folder.
- Fracture's measurable change in turning is small.
- On a dish that is already full of slime, symbol coverage counts cells that stand out from the background around the shape (×1.6), not mere presence.
- One guide colour is shown at a time. Object colours apply to the editor outlines.
- Not implemented: audio-triggered placement into a user-selected area, and moving automatic symbols into the editor's object list.
- **Detect audio cannot read another tab directly.** Browsers only allow that through the share dialog. It listens to a system-audio input (Stereo Mix, BlackHole, VB-Cable, a PulseAudio monitor) when the computer has one, and otherwise to the microphone hearing the speakers.
- Spawned symbol agents use unseeded placement, so offline renders that include spawn-source symbols are not bit-reproducible.
