# This Slime Has No Brain

**Live:** https://jryreng.github.io/apps/slime/

This is a browser-based engineering art installation built around a *Physarum*-style agent simulation. It has two parts:

**Living Canvas** is slow, fullscreen generative art.
- **Build:** start from an empty dish and place a spore, food, walls and water. Nothing grows while you build. An **Advanced** section holds:
  - map files, sharing and imports;
  - more terrain tools;
  - scientific parameters, heatmaps and the time-series chart with CSV/JSON export;
  - checkpoints.
- **Control:** press Start and watch the spore explore, branch, link food, then prune and reshape its network.
  - One "story" is about 4,800 ticks. The duration picker spreads it over 5, 10 or 20 minutes (16, 8 or 4 ticks per second).
  - Particles are interpolated between ticks, so the motion stays smooth at the display rate.
  - The background is flat and still by default. The drifting chemical-cloud layers and grain are opt-in under Advanced.
  - **● Rec** (top right) records the canvas for up to 25 minutes.
  - You can also save PNGs up to 4K and make a timelapse.

**Competition** is a turn-based race on the same map.
- **Set up:** choose a map (a preset, or the world you built).
- **Race:**
  1. The slime's turn: it grows, sped up, until it makes a new connection, for at most 800 ticks.
  2. Your turn: you get 45 s to connect as many new pairs as the slime just did. In the first round you connect one pair.
- The slime grows in parallel, so one of its turns can link several food sources at once. The allowance keeps the race even.
- Whoever connects every food source first wins. If both finish in the same round, the better network wins.
- Both networks are scored with the same formula. A damage/recovery challenge follows.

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
- The slime often fails to connect every food source on complex maps within the round limit, especially the maze. Graph extraction is also weak along tight maze corners. The slime is not guaranteed to win.
- The Tokyo map uses rounded city coordinates and a hand-drawn bay outline. It is not a surveyed map.
- There is no cloud sharing or leaderboard. Sharing works only by URL hash, up to 8000 characters.
- Smoothness: particles are interpolated, but the biomass field still updates once per tick (it changes slowly, so steps are hard to see). A real GPU is needed for 60 fps; under software GL the test machine drew about 7 fps.
- Long recordings are held in memory (about 1 MB/s), so the 25-minute cap keeps them near 1.5 GB.
- The colony is rendered as glowing tubes. A thinner vein-centreline look is a possible future rework.
