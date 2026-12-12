# This Slime Has No Brain

**Live:** https://jryreng.github.io/apps/slime/

This is a browser-based engineering art installation built around a *Physarum*-style agent simulation. It has three modes:

- **Living Canvas** is fullscreen generative art. Layers, palettes, view presets and art presets are all adjustable, and you can export PNGs up to 4K, record video or make a timelapse.
- **Lab** lets you edit maps (walls, food, colonies, water) and import images or GeoJSON. It also offers casual and scientific parameters, heatmaps, a time-series chart, CSV/JSON export, checkpoints and URL map sharing.
- **Compete** pits your hand-drawn network against the slime on the same map, using the same scoring rules. Results are averaged over replicate seeds, followed by a damage/recovery challenge.

## Model

The engine is a deterministic CPU engine (`src/sim/engine.ts`) running in a module Web Worker. A wall-clock tick clock decouples simulation speed from the frame rate.

**Agents** follow a Jones-style sense–rotate–move rule:
- Three sensors sit at ±`sensorAngle`, `sensorDistance` cells ahead.
- Each cell holds at most `capacity` agents.
- An agent deposits trail only when it moves.

**Fields** are kept separate: trail `C`, food attractant `A` and repellent `R`.
- Each field diffuses (explicit, no-flux walls, sub-stepped) and then decays (`persistence^dt`).
- Food emits `A`, and agents sense it as `A/(1+A/foodSat)`.
- `occ` is an EMA of agent occupancy (biomass).
- `vein` is a slow EMA of `occ` (established transport).

**Population** grows by division where there is food or space. Agents that are isolated away from food can starve. Colonies release agents gradually.

**No optimal-path algorithm guides the slime.** The reference routes (an MST / Steiner approximation) are used only for scoring and for the benchmark overlay.

## Scoring (`src/graph/network.ts`)

The network graph is extracted from biomass: blur → threshold → close → thin → trace.

| Score | Meaning |
| --- | --- |
| E | Efficiency: mean of min(1, d/b), where d is the straight-line distance and b the routed distance, over all food pairs |
| K | Connectivity: % of food pairs that are connected |
| C | Cost: Lref/(Lref+L)·K |
| R | Robustness: K after seeded damage discs on the reference routes |

Default weights are 30/30/25/15 for E/K/C/R. Rankings use a tie tolerance of 0.01. A complete network ranks first, and a network over budget is invalid.

## Tests

```bash
npm test                 # unit tests incl. slime engine, clock, maps, network
```

```bash
npm run build && npm run test:e2e:slime
```

The second command runs the Playwright end-to-end suite. It writes `docs/slime/screenshots/` and `docs/slime/e2e-results.json`.

## Limitations

- The simulation runs on the CPU in a worker only. There is no GPU compute backend, so it handles about 6–30k agents.
- Testing used Chromium with SwiftShader (software GL) and an emulated iPhone 13. It has not been tested in WebKit/Safari, Firefox or on physical devices.
- The slime often fails to connect every food source on complex maps within the tick cap, especially the maze. Graph extraction is also weak along tight maze corners. The slime is not guaranteed to win.
- The Tokyo map uses rounded city coordinates and a hand-drawn bay outline. It is not a surveyed map.
- There is no cloud sharing or leaderboard. Sharing works only by URL hash, up to 8000 characters.
- The colony is rendered as glowing tubes. A thinner vein-centreline look is a possible future rework.
