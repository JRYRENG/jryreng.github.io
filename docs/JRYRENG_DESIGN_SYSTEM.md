# JRYRENG visual design system

## Identity
A living creative coding universe, not a generic space-themed portfolio. Experimental, mathematical, organic, editorial, playful and scientifically inspired. Preserve the existing black environment, sphere, continuous expansion, spiral composition, camera, black hole and navigation. Use the original sketch and existing screenshots as context; the approved filled icon designs and pastel colors supersede the old linework and saturated palette.

## Typography
BIZ UDMincho Regular/Bold for all website text, including vertical wordmark, labels, navigation, contact fields and settings. Rebalance kerning, weights, spacing, sizes and line heights. Self-host optimized WOFF2 subsets, preserve the OFL license and comply with any reserved font names. Load additional character coverage if needed; avoid downloading ~12.7 MB of TTF on initial mobile visit. Use sensible fallback and font-display behavior. Never omit required glyphs.

## Color
Use `palette.json` as source of truth. Void Black #030407 stays the background; Carbon #101218 is reserved for restrained secondary surfaces; Stellar White #E8E6DE is neutral text and stars. Project identities are CloudSynth powder blue with lavender and a peach sun, Triviature butter-gold, Slime mint, FreeRange rose with lavender and peach. Maintain low saturation, high lightness, brightness variation and contrast. Avoid neon, uniform brightness, large blurry points, washed-out additive blending, rainbow bands or excessive bloom.

Starting distribution: 45% neutral warm white, 35% project-associated pastel, 15% secondary pastel, 5% highlights. These are tunable art guidelines, not rigid quotas. Spatially correlated color fields, gentle gradients and local project influence should move with each project; no hard colored boundaries. Use proper sRGB/linear-light conversion and test shader output. Do not alter density or spiral geometry merely to change color.

## Icon methodology
Use silhouette first: filled, strong, readable, distinctive forms, not thin outline symbols or generic UI icons. Use negative space intentionally. One dominant pastel, a highlight and optional secondary shade. FreeRange may use additional colors to distinguish cellular colonies. Keep the finish soft and matte, with restrained depth and lighting; no identical badges, metallic reflections, excessive glass, neon or plastic toy aesthetics. The SVG masters in icons/ are editable reference assets. Match their silhouettes closely when recreating in Three.js ShapeGeometry, procedural mesh or transparent sprite; preserve individual cells and the integral/equals relationship. Equal perceived size, not equal shapes. Provide large invisible touch targets, accessible labels and consistent selection feedback. Keep source SVGs available for future branding and social assets.

## Motion methodology
Each project should act like a small demonstration of its underlying idea. CloudSynth: a billowing, drifting cloud with a rising and setting sun and sound bars pulsing beneath. Triviature: gently floating sculptural question mark with a sparkle. Slime: slow fluid morph, rounded stretching and contraction. FreeRange: modular cellular units appear, divide, detach and rearrange; illustrative animation only. Keep motions subtle, frame-rate independent, smoothly eased, and offer reduced-motion alternatives. Preserve current orbital paths where possible; avoid collision with other icons or the black hole.

## Particle behavior
Retain the existing engine. Refine point sizes, opacity falloff, luminosity, twinkle, turbulence, mouse/touch wakes, spring restoration and damping. Use localized displacement, smooth decay, bounded forces, no snapping or permanent drift. Maintain the original recognizable structure. Use GPU-friendly buffers and shaders, minimize allocation and avoid expensive per-frame DOM work.

## Mobile and accessibility
Treat mobile as a first-class platform. Portrait/landscape framing, safe areas, dynamic viewport, readable serif typography, generous touch targets, drag/pinch/tap separation, touch equivalents of hover, no accidental selections, contact-page scrolling and keyboard accessibility. Provide alternative index navigation, visible focus, reduced motion and WebGL fallback. Adaptive DPR/particle budget, hysteresis on quality changes, pause when hidden, recover from context loss. Aim for 60 FPS where supported and stable 30 FPS on lower-powered devices; report real measurements, not promises.

## Extending the brand
Centralize palette and project identity metadata (primary/highlight/secondary colors, icon, idle/hover motion, local particle influence). New projects add a registry entry and unique icon asset, not changes to unrelated rendering code. Preserve spatial separation and accessible navigation. Future app UIs may vary but hub icons follow this system. Save the finalized guide as docs/JRYRENG_DESIGN_SYSTEM.md in the project, with the palette and SVG assets.

---

## Where this lives in the code

| Concern | File |
| --- | --- |
| Colour tokens (source of truth) | `src/design/palette.json` |
| Icon masters (editable, filled SVG, 180×140 viewBox) | `src/design/icons/<icon>.svg` |
| Project identity: colours, icon, motion, orbit | `src/config/projects.ts` |
| UI colours and type | `src/styles/main.css` (`:root` variables mirror the palette) |
| Fonts (BIZ UDMincho, OFL 1.1) | `src/assets/fonts/*.woff2`, licence at `public/fonts/OFL.txt` |
| Particle colour distribution | `src/simulation/layout.ts` (`COLOR_WEIGHTS`, `paint()`) |
| Live project colour influence on stars | `src/shaders/particles.vert` (`uProj`, `uProjCol`) |
| Icon geometry and motion | `src/scene/ProjectNodes.ts` (`MOTION`) |
| Particle softness, wake and springs | `src/shaders/particles.frag`, `src/shaders/simVelocity.glsl` |
| Original concept sketch | `docs/original-sketch.webp` |

### Typography as built
- Both weights are subset to Latin, Latin-1, Greek, general punctuation, arrows and a few maths signs: 18 KB (Regular) and 22 KB (Bold) as WOFF2, instead of 12.7 MB of TTF. `font-display: swap`; fallbacks are Hiragino/Yu Mincho, Georgia, serif.
- BIZ UDMincho's Latin is fixed-width (half-em advance), so spacing is set with `letter-spacing`, not kerning. Uppercase labels: .08–.34em tracking; body text: none.
- To add characters (for example Japanese), re-run `pyftsubset` with more `--unicodes` (command in the README).

### Colour as built
- Particle colours are converted from sRGB to linear light before upload. The scene renders into a half-float buffer, so overlapping stars add in linear light. One output pass then applies neutral tone mapping and sRGB encoding, so pastel stars brighten softly instead of clipping to white.
- Weights in `COLOR_WEIGHTS` are the 45 / 35 / 15 / 5 starting point. "Project" stars are picked with a soft Gaussian weight around each project's starting position. The shader adds a second, moving tint around each project's live position.
- Secondary colours come from a slow, smooth field over the disk, so neighbouring stars share hues without hard edges.

### Icons as built
- `SVGLoader` turns every SVG shape into its own flat mesh, so cells, bars and sparkles can move independently. Each mesh has a soft dark copy just behind it for matte depth and legibility over bright stars.
- Icons are scaled by the geometric mean of their bounding-box area and filled area, which makes different silhouettes read as equal in size.
- Motion runs on real time, so it keeps going when orbits slow during focus. Reduced motion scales every motion to 25%. Hovering an icon calms its motion and enlarges it by 18%.
- Hit targets are screen-space circles: at least 22 px with a mouse and 34 px on touch.

### Adding a project
1. Draw a filled SVG in a 180×140 viewBox and save it as `src/design/icons/<name>.svg`.
2. Add its colours under `projects` in `src/design/palette.json`.
3. Add a registry entry in `src/config/projects.ts` with `icon: "<name>"` and a `motion` (`align`, `float`, `morph`, `cells` or `still`).
No rendering code needs to change. Leave out `orbit` to have the project placed automatically, clear of the others.
