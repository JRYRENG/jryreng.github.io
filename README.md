# JRYRENG BioLab

A walkable nighttime studio for portfolio work, drawing and filming. This standalone branch contains the working app, its art sources and the visual brief for the next pass.

**[Read the art direction audit](AUDIT.md) · [Claude working brief](CLAUDE.md) · [Editable Blender scene](blender/JRYRENG.blend) · [Regression checklist](PRESERVE.md)**

![Proposed Night Service concept](references/Night-Service.png)

*Proposed direction only.* [Current interactive room](references/Room.jpg) · [Current TV](references/TV.jpg)

## Start here

Use the branch **biolab-handoff**. The main branch belongs to the portfolio website. This handoff has independent Git history. Keep work on a branch based on this snapshot and avoid merging the whole tree into main.

```sh
git clone --single-branch --branch biolab-handoff https://github.com/JRYRENG/jryreng.github.io.git biolab
cd biolab
npm start
```

Open http://127.0.0.1:4173 in a WebGL2 browser. The included build works with Node alone. A Python alternative is `python3 -m http.server 4173 --bind 127.0.0.1 --directory dist`. Serve over HTTP so canvas textures can load.

**Controls** — 1 Room, 2 TV, drag to orbit, wheel or pinch to zoom. F toggles Walk. WASD moves, Shift speeds up and dragging turns the camera. H hides the controls. Click objects or use the toolbar. See [the TV close-up](references/TV.jpg).

## Edit

Use Node 22 or 24 and npm. These commands run from the repository root.

```sh
npm ci
npm run build
npm run check
```

The check covers asset paths, JS syntax, mesh indices, disc inventory and bundle parity. Manual interaction and visual tests are separate. Keep source and bundle changes together. Serve only dist as public app content.

| Edit | Source |
|---|---|
| Scene layout, lighting, movement, raycasts, postprocessing, procedural poster | [studio.js](studio.js) |
| Blender-generated meshes and generator | [art/forms.json](art/forms.json), [art/forms.py](art/forms.py) |
| Programs, input and playback, note data | [dist/study.js](dist/study.js) |
| Drawing and imported references | [dist/board.js](dist/board.js), dist/board.css |
| Controls, closet, alternate views and legacy behavior | dist/index.html, loft.js, loft.css, rack.js, rack.css, look.js, studio.css in dist |
| Earlier visual targets and texture source | [loft.webp](dist/loft.webp), [close.webp](dist/close.webp) |
| Generated web output | dist/studio.min.js |
| Three.js license | [dist/three-license.txt](dist/three-license.txt) |

## Blender 4.3

Open the packed [JRYRENG.blend](blender/JRYRENG.blend) directly. Room and TV cameras are included. This editable snapshot uses Cycles materials. Interactive screens, browser data, camera controls and the WebGL lens pass live in JavaScript.

- **Blender to web** — To regenerate the existing prop library from its Python source, run `blender -b --python-exit-code 1 -P art/forms.py` then `npm run build`. The first command rewrites art/forms.json. Preserve edits before running it. Mesh coordinates are scaled by 10,000 in JSON and divided back down in form().
- **Web to Blender** — With Blender on PATH, run `npm run blend`. It writes build/stage.json and packed artwork, then creates build/JRYRENG.blend. This leaves the original file untouched. The exporter extracts the scene before batching. Update tools/stage.cjs if reorganizing declarations in studio.js. Differences in fonts and rendering are expected.
- **Hand modeling** — Saving changes to a .blend does not update the live app. For new handmade pieces, export selected meshes as GLB, add a Three.js loader, match size and pivot and attach under the existing interactive parent. Preserve the old mesh until both cameras and walking are verified. No automatic GLB loader ships in this snapshot.

## Snapshot scope

The web source and dist were copied from a2f0c7dbbd647e98b418907d388973afe30b874b. Room.jpg and TV.jpg are offscreen previews of the current geometry with representative screen content. The earlier WEBPs are visual references and app assets. The original film stills are not distributed. The portable scripts and documentation were added for this handoff. No account credentials, deployment configuration, browser storage, personal drawings or journal entries ship here. A new origin gets its own browser storage.
