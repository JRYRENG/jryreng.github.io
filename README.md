# JRYRENG — Junior Year Engineering

**Live site: https://jryreng.github.io/**

An interactive particle universe that works as a portfolio. It opens on a living origin sphere that expands into a pastel spiral galaxy. Each project in progress orbits in that galaxy as its own filled icon, and the black hole at the centre opens About / Contact.

Built with Vite, TypeScript and plain Three.js (WebGL 2, GPU particle physics). No framework and no server needed.

Design rules, palette and icon methodology: [`docs/JRYRENG_DESIGN_SYSTEM.md`](docs/JRYRENG_DESIGN_SYSTEM.md).

## Run it locally

You need Node.js 20 or newer.

```bash
npm install
```

```bash
npm run dev        # http://localhost:5173
```

```bash
npm run build      # type-check + production build into dist/
```

```bash
npm run preview    # serve dist/ on http://localhost:4173
```

```bash
npm test           # unit tests: particle layout, project registry and spacing, contact validation
```

```bash
npm run test:e2e   # after npm run build: drives Chromium against vite preview, writes screenshots
```

`npm run test:e2e` needs Playwright, which is not a project dependency. Install it once with `npm i -D playwright` and `npx playwright install chromium`.

## How to use the site

| Where | Mouse / keyboard | Touch |
| --- | --- | --- |
| Origin | Move through the sphere to stir it; hover the bright core to gather it; click or press Enter to expand. | Drag to stir; tap the core to expand. |
| Expansion | **Skip** or Esc jumps to the galaxy. | **Skip**. |
| Galaxy | Drag to orbit, scroll to zoom, **Reset view**. Hover an icon for its name and tagline, click to open it. | Drag to orbit, pinch to zoom, tap an icon. A second finger never counts as a tap. |
| Black hole | Hover shows "About / Contact"; click opens it. | Always labelled; tap opens it. |
| Anywhere | **Index** lists every project and About. Esc steps back. `?` shows help. | Same buttons, sized for fingers. |
| URLs | `#/` origin, `#/galaxy`, `#/project/<slug>`, `#/about`. Direct links, refresh and back / forward work. | |

## Projects

Four projects. CloudSynth (`apps/cloudsynth/`) and This Slime Has No Brain (`apps/slime/`) are built in this repository and launchable; Triviature and FreeRange are *In development* with Launch disabled and no source links:

| Project | Slug | Icon motion |
| --- | --- | --- |
| CloudSynth | `cloudsynth` | the cloud billows and drifts, the sun rises and sinks behind it, the bars below pulse like sound or rain |
| Triviature | `triviature` | the question mark floats and tilts; the sparkle twinkles |
| This Slime Has No Brain | `this-slime-has-no-brain` | slow fluid morphing, stretching and contracting |
| FreeRange | `freerange` | cells breathe and divide; small colonies detach and rejoin |

### Adding a project

1. Draw a **filled** SVG in a 180×140 viewBox (see the design system) and save it as `src/design/icons/<name>.svg`.
2. Add its colours under `projects` in `src/design/palette.json` (`primary`, `highlight`, `secondary`).
3. Add an entry to `projects` in `src/config/projects.ts`:

```ts
{
  id: "my-project",
  slug: "my-project",            // URL: #/project/my-project
  title: "My Project",
  category: "Discipline / Discipline",
  summary: "One-line tagline.",
  description: "A paragraph or two.",
  status: "in-development",      // "in-development" | "prototype" | "available" | "archived"
  palette: P["my-project"],      // from palette.json
  icon: "my-project",            // src/design/icons/my-project.svg
  motion: "float",               // "align" | "float" | "morph" | "cells" | "still"
  tags: ["tag"],
  featured: false,
  available: false,              // true enables the Launch button
  visible: true,                 // false removes it from the galaxy and Index
  // url: "https://…",           // Launch target, used when available is true
  // sourceUrl: "https://…",     // the Source button is hidden without it
  // orbit: { radius: 5.8, angle: 1.2, speed: 0.02, y: 0.6 },   // optional; omit for automatic placement
}
```

- **Placement.** Without an `orbit`, the project is placed on rings at golden-angle steps, at least 2.2 units from every other icon. Fixed orbits are kept as written. Unit tests check the spacing.
- **Speed.** Keep `speed: 0.02`, the arm pattern speed, so icons stay on their arm and never drift into each other.
- No rendering code changes for a new project.
- Do not set `available: true` until it really is.

## Social links

Edit `src/config/socials.ts` and put the full profile URL in `url`:

```ts
{ id: "instagram", label: "Instagram", url: "https://www.instagram.com/your-handle/" }
```

Links with an empty `url` are not shown at all, and while none are set, the "Elsewhere" heading is hidden too. No profile is ever guessed.

## Contact form and email delivery

The contact address is `JRYRENG@gmail.com` (in `src/config/site.ts`).

**With no backend (the default)** the form validates the input, then the button reads "Open in email app". It opens a `mailto:` draft prefilled with the message. The page says plainly that nothing has been sent yet. The user sends the email themselves.

**With the included backend**, messages are sent from a server:

1. Deploy `api/contact.ts`. It is a standard `Request → Response` handler (`export default async function handler(req: Request)`). It runs as-is on Vercel Functions, Netlify Functions (v2), Cloudflare Workers or Deno Deploy.
2. Create a [Resend](https://resend.com) account and verify a sending domain.
3. Set these **server-side** environment variables on the function host (see `.env.example`):
   - `RESEND_API_KEY`: your Resend key
   - `CONTACT_TO`: where messages go, e.g. `JRYRENG@gmail.com`
   - `CONTACT_FROM`: a verified sender, e.g. `JRYRENG <contact@your-domain>`
   - `ALLOWED_ORIGIN`: `https://jryreng.github.io`
4. Set `VITE_CONTACT_ENDPOINT` to the function's URL at **build** time. On GitHub: Settings → Secrets and variables → Actions → **Variables** → New repository variable `VITE_CONTACT_ENDPOINT`, then re-run the deploy workflow. (It is a public URL, not a secret.)

Never give a secret a `VITE_` prefix: Vite copies those into the public JavaScript.

What the handler does:
- accepts only POST and OPTIONS, from `ALLOWED_ORIGIN`;
- rejects bodies over 12 KB;
- runs the same validation as the browser;
- drops honeypot submissions;
- rate-limits each IP to 5 messages per 10 minutes;
- returns 503 when it is not configured.

The form reports success only on a 2xx response. On any failure it offers the `mailto:` link instead. Nobody is added to a mailing list.

GitHub Pages only serves static files, so it cannot run `api/contact.ts` itself; the live site uses the `mailto:` fallback until an endpoint is configured.

## Publishing (GitHub Pages)

The site is published from the repository `JRYRENG/jryreng.github.io` by the workflow in `.github/workflows/deploy.yml`. On every push to `main` it installs with the lockfile (`npm ci`), runs the unit tests, builds `dist/`, and deploys it to Pages.

**One-time setup:** repository **Settings → Pages → Build and deployment → Source: GitHub Actions**.

To publish a change: commit, then push to `main`. The new version is live a minute or two later; progress shows under the repository's **Actions** tab.

Hosting notes:
- `base: "./"` makes every asset path relative, and routes are hash-based (`#/about`), so deep links and refresh work without rewrite rules on any static host.
- For another host (Netlify, Cloudflare Pages, Vercel), use build command `npm run build` and output folder `dist`.
- If you move to a custom domain, update `canonical`, `og:url` and the `og:image` / `twitter:image` URLs in `index.html`.

## Architecture

```
src/
  main.ts                 router, UI wiring, panels, Index, quality menu
  config/                 projects, socials, site, quality presets   <- edit these
  design/                 palette.json and the SVG icon masters       <- brand source of truth
  assets/fonts/           BIZ UDMincho WOFF2 subsets (licence: public/fonts/OFL.txt)
  simulation/layout.ts    deterministic particle data, pastel colour field, project placement (pure, tested)
  simulation/particleSystem.ts   GPU simulation + render material
  shaders/                common.glsl (shared motion), sim*.glsl (physics), particles.vert/frag
  scene/World.ts          renderer, camera, phases, picking, adaptive quality, context-loss recovery
  scene/BlackHole.ts      horizon, accretion disk, photon ring
  scene/ProjectNodes.ts   SVG icons as filled meshes, per-project motion, halos
  ui/contact*.ts          form validation and submission
api/contact.ts            optional serverless email endpoint (not run by GitHub Pages)
```

### Particle system

One particle set lives for the whole visit. The origin sphere, the expansion and the galaxy are the same particles.

- **Data.** `generateParticles` (seeded, so everyone sees the same universe) packs each particle into float textures: sphere rest position, orbit axis, galaxy coordinates and kind, and colour.
- **Base motion** is analytic, in `basePos()` (`common.glsl`). The sphere is individual orbits plus turbulence. The galaxy is two logarithmic arms, θ = ln(r/a)/b, riding a pattern speed so they never wind up. The expansion blends the two in cylindrical coordinates with a curl, an outward burst and flattening.
- **Physics** runs on the GPU. A ping-pong pass integrates a displacement around the base position with a damped spring (k = 6, c = 4, damping ratio ≈ 0.8, so it returns smoothly with almost no overshoot). Forces are bounded and the displacement is clamped, so nothing tears or drifts permanently.
- **Pointer and touch forces:**
  - Gaussian repulsion from the pointer ray;
  - a small vortex while moving;
  - a **wake** that drags particles along the stroke (from the pointer's world-space velocity);
  - a pull toward the hovered icon or black hole.
- **Colour.** The palette is converted to linear light. The scene renders into a half-float buffer, then one output pass applies neutral tone mapping and sRGB encoding, so dense pastel stars glow instead of clipping white.
  - The colour mix starts at 45% warm white, 35% project colours, 15% secondary pastels and 5% highlights.
  - Secondary pastels come from a smooth spatial field.
  - In the shader, stars near each project take on its colour as the project moves.

### Quality, mobile and fallbacks

| Preset | Particles | Max pixel ratio |
| --- | --- | --- |
| Low | 2,500 | 1 |
| Medium | 6,000 | 1.5 |
| High | 12,000 | 2 |

- **Auto** starts low on touch devices and on ≤ 2 CPU cores, and high on ≥ 8 cores. It then measures 3-second windows of frames:
  - Slower than 40 fps: it lowers the resolution, and then the particle count.
  - Faster than 56 fps: it wins the resolution back.
  - The gap between those two thresholds stops it flip-flopping.
- **Mobile layout:**
  - **Safe areas** and the dynamic viewport height (`dvh`) are respected.
  - **Layouts** cover portrait phones and landscape phones (little height).
  - **Panels** become bottom sheets on narrow screens.
  - **Navigation** uses short labels and fits one row down to 320 px.
  - **Controls** are at least 40–44 px tall for touch.
  - **Form fields** use 16 px text, so iOS doesn't zoom into them.
- The simulation pauses in hidden tabs. If the GPU context is lost, rendering stops, then the particle system is rebuilt when the context returns.
- **Reduced motion:** short transitions, slower time, softer forces, and icon motion cut to a quarter.
- **No WebGL 2:** a message, and the Index, project panels, About and contact still work.

## Tests

**Unit tests (`npm test`): 8 passing.**
- Particle data is deterministic and the arms follow the spiral.
- Fixed orbits are kept and automatic placement keeps 2.2 units between 25 projects.
- The registry holds exactly the four projects; only Slime and CloudSynth are launchable (and their apps exist), each with a real SVG icon, safely spaced and clear of the black hole.
- Contact validation, the honeypot and `mailto:` encoding work.

**Browser tests (`npm run test:e2e`): 49 checks, all passing.** Playwright drives Chromium against the production build. The checks cover:
- **Fonts:** BIZ UDMincho Regular and Bold load and are used.
- **Origin:** the sphere is alive and 3D, the pointer force works, and hovering gathers the sphere.
- **Expansion and galaxy:** the expansion starts, morphs continuously and completes; the galaxy keeps moving.
- **Projects:** the four icons are filled meshes and there is no Ford Math; each project opens and is marked unfinished.
- **Camera:** Esc steps back; drag, capped zoom and reset work.
- **Black hole and About:** the label appears and About opens; back and forward work.
- **Contact:** errors show, and the `mailto:` fallback works without claiming delivery. Unset socials are hidden.
- **Origin replay, direct links, keyboard and reduced motion:** all work.
- **Skip and quality:** skip works and quality switching rebuilds the particles.
- **GPU context loss:** rendering recovers.
- **Size matrix:** 320×568, 375×667, 390×844, 430×932, 844×390 landscape, 820×1180 and 1180×820 tablet, and 1440×900 desktop. At each size the nav is one row, nothing is off-screen, the project panel fits and the form is reachable.
- **iPhone 13 emulation:** tap to expand, the project sheet, the labelled black hole, and tap to open About.
- **No WebGL:** the fallback works.
- **Console:** no errors.

### Measured performance

Measured in headless Chromium with **SwiftShader** (software rendering on the CPU), in a 4-core cloud container with **no GPU**:

| Preset | Particles | Avg frame time |
| --- | --- | --- |
| Low | 2,500 | 24.7 ms |
| Medium | 6,084 | 25.0 ms |
| High | 12,100 | 27.1 ms |

The near-flat times show that this CPU renderer is limited by the full-screen passes (tone mapping and the 1280×760 canvas), not by particle count. The previous version, without the linear-light pass, measured 16.6 ms on the same machine. No measurements exist on real GPUs, phones or Safari, so there are no device numbers.

**Sizes:**

| File | Size |
| --- | --- |
| JavaScript | 678 kB (179 kB gzipped), mostly Three.js |
| CSS | 12 kB |
| Fonts | 18.5 kB + 22.0 kB (WOFF2), down from 12.7 MB of TTF |

## Screenshots

`docs/screenshots/` (written by `npm run test:e2e`):

| File | Shows |
| --- | --- |
| `01-origin.png`, `02-origin-hover.png` | origin sphere, then gathering under the pointer |
| `03-expansion.png` | mid-expansion |
| `04-galaxy.png` | galaxy with the four icons |
| `05-project.png` | CloudSynth selected |
| `06-about.png`, `07-contact.png` | About page and contact status |
| `08-galaxy-low.png` | Low quality |
| `09-mobile-origin.png`, `10-mobile-project.png`, `11-mobile-galaxy.png`, `12-mobile-about.png` | iPhone 13 emulation |
| `m-<size>-project.png` | every size in the layout matrix, with a project open |
| `docs/before/` | the previous version, for comparison |

## Limitations

- **Two of four projects are built** (CloudSynth and This Slime Has No Brain); Triviature and FreeRange are placeholders. CloudSynth is documented in `apps/cloudsynth/README.md`.
- **No social links** are configured.
- **Email** uses the `mailto:` fallback until an endpoint is configured. GitHub Pages can't run `api/contact.ts`.
- **The API's rate limit** is per instance and kept in memory (marked `shortcut:` in the code).
- **Testing was emulated.** Phones and tablets were Chromium emulation with software rendering (SwiftShader), not real devices. WebKit (Safari) could not be downloaded in the build environment, so Safari and in-app browsers are untested.
- **Speed hasn't been measured on hardware.** Performance on real GPUs and phones is unmeasured.
- **The bundle is mostly Three.js** (see the size figures in Tests).
- **No sound.**
