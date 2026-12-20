# Patch 03: Experimental feature recovery and engine correction

Branch `feature/living-canvas-experimental`; isolated preview only; production (`main`) untouched.
Every number below comes from the files in [`p03/`](p03/), produced by the scripts named next to them.

## 1. Root causes (why the slime did not respond)

| # | Where | What was wrong |
|---|---|---|
| R1 | `render/renderer.ts`, final fragment shader (`uSpk`, `uSc`, `uRing`) | The "beat pulse" was a screen-space UV warp centred on the dish: a picture effect. Not one agent moved. |
| R2 | `sim/engine.ts` `step()`: `thump` (radial from `w/2,h/2`) and `plate` (Chladni shake) | Physical, but tied to the centre of the dish, and the shake was zero-mean random. It cancels in the trail. |
| R3 | `sim/engine.ts` per-agent `kick`, `noise`, `jag`; `exp/modulate.ts` regional grid | All the per-agent modulation was random-signed and zero-mean, so it averaged away in the trail. In a probe, 12 s of any fixture flipped ≈ 23 % of biomass cells, the same as two seeds diverging, so the families could not be told apart. |
| R4 | `sim/engine.ts` `occAlpha = 0.02` | The biomass you see is a ~50-tick average (1.6 s at 32 ticks/s, 6 s at 8 ticks/s). A beat-length displacement was averaged out before it reached the screen. |
| R5 | `exp/index.ts` `sendGrowth()` | Growth only ran with a live input (`input.kind`). Offline renders never had growth: a pre-existing patch-02 bug. |
| R6 | `exp/modulate.ts` classifier | In Auto, percussion is classified as Sample Chop, so the Percussion family rarely ran. The bench now tests each fixture with its own family preset, and Auto is reported separately (song test). |
| R7 | `main.ts` Living Canvas rate | 8 ticks/s by default; Fast response raises it to ≥ 32. Left unchanged; documented. |
| R8 | `sim/growth.ts` `consume()` / `step()` | Only a discrete *section* event could root the bloom tree. In the 3-minute song, the build-ups at 84–108 s drove bloom to 1.0 and nothing grew (bloomCells 0). |
| R9 | `sim/growth.ts` `retractBloom()` | After the persistence time, the tree let go one order every 1.5 s, so a whole bush vanished in seconds. |

The tests did not catch any of this. They checked meters, event counts and screenshots, not whether agents moved differently.

## 2. The corrected coupling

audio features → musical events → **nodal waves through the organism** → per-agent speed, heading, displacement and deposition → occupancy and trail → network → picture.

- **Nodes** (`sim/signal.ts`, `Signals.setNodes`):
  - Every food source is a node, plus up to 6 recent fused junctions and the bloom root.
  - Each node has its own gain (from local biomass) and its own phase delay (a stable hash of its position, ≤ 0.12 s).
  - Nodes are in grid cells, so pan, zoom and resize cannot move them. Moving food moves its node at the next refresh (about 1 s).
- **Distances** (`Signals.relax`): a breadth-first walk from each node through cells whose occupancy is above an adaptive threshold (`max(0.15, 1.6 × mean occ)`, so veins and bodies only, not the explorer haze).
  - A disconnected network gets no signal: no path, no wave.
  - One node is re-walked every 4 ticks (round robin).
- **Waves** (`Signals.fire`, `build`, `sample`):
  - Pulse and percussion fire every node; a chopped fragment fires one node, picked by its motif.
  - Speed, attenuation length and front width are settings: **Signal speed** and **Signal reach** under Advanced.
  - Overlapping waves add up. A wave expires when it has attenuated below 5 %.
  - The field is built once per tick from each node's walk order, so its cost does not depend on the number of agents.
- **Agents** (`sim/engine.ts` `step()`, per agent):
  - *Pulse*: as the front passes, the body spreads sideways off the vein (displacement along the vein normal), moves faster and deposits more. In the wake it draws back in.
  - *Percussion*: in the front, agents break off the vein outward. In the wake they stop sensing the trail and keep flying, which throws out shoots. The growth module then grows shoots from where the wave runs, and they fuse into junctions.
  - *Sample Chop*: one node at a time, abrupt turns (Chop angularity), a short wake contraction (new **Chop contraction** setting).
  - *Fracture*: periodic alternating heading kinks (zigzag).
  - *Atmosphere*: one slow coherent flow field steers headings and carries agents. Optional food drift moves the attractant itself.
  - *Bloom*: a cumulative petal tree rooted beside a node. A sustained build-up alone now roots and grows it (R8), and it lets go one order per third of the persistence time (R9).
- **Time scales**: while music moves agents, occupancy uses a 0.2 s average instead of ~50 ticks. With no waves, atmosphere or fracture active, it is the original average, so silence is bit-identical to the old build (§4).
- **Visual influence**: the "Visual" gain only lights the cells under a front (`Signals.display` → `exp/index.ts onFrame`). It never touches the simulation (A/B/C/D below).
- **Removed**: the centre "speaker" (R1, R2) and its uniforms, settings and UI.

## 3. Files and functions changed

- `apps/slime/src/sim/signal.ts` (new): `Signals` (`setNodes`, `relax`, `refresh`, `fire`, `placeNear`, `step`, `sample`, `build`, `display`).
- `apps/slime/src/sim/engine.ts`:
  - `step()`: wave response, fracture zigzag, atmosphere flow, the fast occupancy average while music moves agents.
  - Removed `thump` and `plate`; `setMod()` simplified.
- `apps/slime/src/sim/growth.ts`:
  - `GrowCtl` gains `phys`, `vis`, `sigSpeed`, `sigAtten`, `chopContract`.
  - `step()` (signal upkeep, bloom rooted by a build-up), `consume()` (pulse waves, shoots placed along the firing network), `retractBloom()`, `stats()`.
- `apps/slime/src/sim/worker.ts`: sends the wave display field.
- `apps/slime/src/exp/modulate.ts`: pulse events; signal settings; speaker fields removed from `SimMod`.
- `apps/slime/src/exp/index.ts`: `sendGrowth()` also runs offline (R5); front highlight in `onFrame`; speaker removed.
- `apps/slime/src/exp/panel.ts`: Signal speed, Signal reach, Chop contraction; plainer audio intro.
- `apps/slime/src/exp/editor.ts`: placed symbols show a dotted outline only while placing, selected or growing, never a filled overlay.
- `apps/slime/src/render/renderer.ts`, `apps/slime/src/main.ts`: speaker shader and uniforms removed.
- Tests:
  - New: `tests/unit/signal.test.ts`, `tests/bench/exp-song.ts`, `tests/evidence-p03.mjs`.
  - Updated: `tests/unit/growth.test.ts`, `tests/unit/exp.test.ts`, `tests/bench/exp-acceptance.ts`, `tests/e2e-exp.mjs`.

## 4. Measured results

### A/B/C/D: same seed, same warm state, 12 s, family preset ([`p03/abcd.json`](p03/abcd.json))

Hashes are of the final agent positions (`ax`), headings (`ah`), occupancy and trail.

| Fixture | A audio off | B visual only | C physical only | D both |
|---|---|---|---|---|
| pulse | `8b538a65` swing 619, 28 junctions | **identical to A** | `b2068780` swing 2092, 337 junctions | identical to C |
| percussion | `8b538a65` swing 619 | **identical to A** | `8af04541` swing 3339, 308 junctions | identical to C |

Visual-only changes no simulation state, bit for bit. Physical changes every state array.

### Per-family: before (d8e242e) → after, 12 s, 32 ticks/s ([`p03/acceptance-before.json`](p03/acceptance-before.json) → [`p03/acceptance.json`](p03/acceptance.json))

`swing` = range of network-cell count (occ > 0.5). `off` = share of agents off the network. `coh` = flow coherence. `sharp` = share of agents turning > 1 rad per tick. `waves` = waves fired.

| Fixture | swing | off | coh | sharp | waves | trail max | step p50 ms |
|---|---|---|---|---|---|---|---|
| silence | 619 → 619 | 0.219 → 0.219 | 0.234 → 0.234 | 0.408 → 0.408 | 0 → 0 | 15444 → 15444 | 17.6 → 17.9 |
| pulse | 768 → 2092 | 0.228 → 0.264 | 0.232 → 0.229 | 0.404 → 0.335 | 0 → 297 | 25443 → 29228 | 18.4 → 28.7 |
| percussion | 639 → 3339 | 0.216 → 0.309 | 0.235 → 0.201 | 0.409 → 0.264 | 0 → 188 | 15444 → 30661 | 19.3 → 26.6 |
| chop | 437 → 1219 | 0.216 → 0.208 | 0.240 → 0.231 | 0.409 → 0.390 | 0 → 41 | 15444 → 18251 | 19.6 → 24.3 |
| bloom | 725 → 2116 | 0.215 → 0.204 | 0.235 → 0.235 | 0.411 → 0.404 | 0 → 47 | 15444 → 18265 | 18.8 → 20.2 |
| fracture | 868 → 895 | 0.233 → 0.209 | 0.232 → 0.226 | 0.429 → 0.460 | — | 18798 → 19354 | 20.5 → 17.9 |
| atmosphere | 741 → 2697 | 0.214 → 0.168 | 0.239 → 0.429 | 0.415 → 0.445 | — | 15425 → 16774 | 20.3 → 20.2 |

- Silence is unchanged, bit for bit (ordinary behaviour preserved). The baseline engine hash `37c6b213` (`tests/bench/exp-baseline.ts`) is also unchanged.
- Bloom grows a 1874-cell tree.
- The beat-by-beat spread and contraction is tested directly in `signal.test.ts` (below). The `aligned` field in the JSON is a coarse trail-area statistic and is not used as evidence.

### Unit tests for §9 (`npm test`, 62/62)

- `signal.test.ts`:
  - Every food is a node.
  - Cells across a gap are unreachable.
  - Agents spread when the front arrives (near before far), then contract.
  - Moving food moves the node.
  - Waves expire and the module is released.
- `growth.test.ts`:
  - With audio physically off, nothing grows.
  - Feeding the same events with `phys = 0` leaves the hash identical to no module at all.
- `e2e-exp.mjs` (62/62, live app in Chromium):
  - Every food is a signal node and waves fire.
  - Nodes are unchanged after a viewport resize, zoom and pan.
  - Percussion shoots fuse into junctions; bloom builds a petal tree.
  - Symbols:
    - placed by click anywhere under pan/zoom, moved, resized and rotated on the canvas;
    - several objects duplicated, edited, recoloured, deleted, with undo/redo;
    - recruit-only spawns 0 agents, spawn adds bounded agents (639); status is measured coverage (73–86 %);
    - lifetime and regeneration work; objects persist after a reload.
  - Ordinary modes are unaffected: Competition stops capture and modulation, and `tests/e2e-slime.mjs` (Build, Control, Competition, views, export, mobile, Canvas2D fallback) passes 55/55.

### 3-minute continuous seeded song ([`p03/song.json`](p03/song.json), captures [`p03/song-captures.jpg`](p03/song-captures.jpg))

The 15 sections are the synthetic fixtures in this order: atmosphere ×2, pulse ×2, percussion, chop, pulse, bloom ×2, percussion, fracture, chop, bloom, pulse, atmosphere. The run uses Auto mode, seed 7, `tests/bench/exp-song.ts`. All values are simulation state.

| t | junctions | network cells | music-built cells ever | births / fusions | bloom cells (order) |
|---|---|---|---|---|---|
| 0 | 33 | 17047 | 0 | 0 / 0 | 0 |
| 30 | 483 | 16858 | 1526 | 91 / 50 | 1553 (5) |
| 60 | 531 | 15816 | 1943 | 121 / 72 | 507 (2), first bush letting go |
| 90 | 457 | 15951 | 2548 | 164 / 106 | 0, gone after 40 s without build-up |
| 120 | 448 | 15507 | 3676 | 258 / 162 | 1003 (4), a new bush |
| 180 | 306 | 17440 | 5061 | 351 / 236 | 1683 (6) |
| silence, any t | 10–45 | ~17000 | 0 | 0 | 0 |

- The structure keeps changing and never repeats: about 19–21k cells change state between captures.
- Music-built cells stay occupied (mean occupancy on them 0.63–0.71 vs 0.27 overall), so they keep channelling agents.

**Audio off at 90 s:**
- Junctions go 466 (90 s) → 37 (120 s) → 22 (180 s).
- Music-built cells still hold 0.68 occupancy at 120 s and 0.64 at 180 s (silent dish mean 0.27).
- The structures are not dropped at once: paths are released only after the persistence time, and the trail fades on its own. But the fine branching is back to the silent level within about 30 s. That is the silent organism's own reorganisation rate, since the silence run itself changes ~20k cells per 30 s.

### Recordings (full-quality offline renders: 720p, 30 fps, the fixture's audio muxed, 1500 warm ticks, family preset)

- `p03/ba-<family>.webm`: before (d8e242e) left, after right, with audio, for pulse, percussion, bloom, fracture, chop and atmosphere.
- Pixel meters ([`p03/video-motion.json`](p03/video-motion.json)):
  - The before clips have higher frame-difference peaks on pulse, percussion and chop. That is the removed screen-space ring warping the whole picture.
  - The after clips have higher mean change on percussion, chop, bloom and atmosphere.
  - Pixel meters cannot tell physical from cosmetic motion, so the simulation-state numbers above are the evidence.

## 5. Performance

- Node bench, single thread, 30 000 agents, 400×280:
  - Silence 17.9 ms per tick (unchanged).
  - Pulse 28.7, percussion 26.6, chop 24.3, bloom 20.2 ms.
  - Song p50 28 ms vs 15 ms silent.
- Wave field build: ≈ 4 ms per tick, independent of the agent count.
- Live, headless Chromium with SwiftShader (e2e, two runs): 40.4 and 38.8 ticks/s with audio vs 41.6 and 42.0 without; frame p95 221–226 vs 209–214 ms. Patch 02 measured 40.4 with audio.
- The first version of the wave code cost 32 ticks/s live. It was rewritten before this commit: walk-order bands, a sine lookup table, and a skip for agents no wave touches.

## 6. Remaining limitations

- Only the supplied synthetic fixtures were tested. No real song stems are in the repository or the preview, and none were used.
- Auto mode still prefers Sample Chop on dense percussive material (R6). Choosing the family preset is the reliable path.
- Fracture is a trajectory effect (sharper turns: sharp 0.429 → 0.460) with little effect on network size.
- With audio off, the network returns to the silent pattern within about 30 s. The fine music-built branching does not stay longer than that.
- The tick rate is unchanged (R7). Without Fast response, the Living Canvas runs at 8 ticks/s and beats look softer.
- The before/after clips are the app's camera view, not the whole dish. The after clips were rendered before the final speed rewrite of the wave field; the physics is the same up to float rounding (sine table).
- Headless SwiftShader runs at about 5 fps; real GPUs run much faster. Nothing here was measured on a phone.
