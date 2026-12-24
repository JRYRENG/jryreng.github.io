# BioLab   /   Art direction audit

**The most important change is the light crossing the floor.** In the earlier image the window throws a broken blue shape across the boards. Follow it back and you find a small cat looking out at the city. In the current room the brightest shapes sit at the edges and the floor reads as a separate patterned rectangle. Restore that path first. It gives a future character somewhere to stand and gives the empty room a subject today.

The proposed scene is a late night in an artist’s studio. Someone left the desk lamp on, kicked off their shoes and paused a project. The cat caught something outside. Keep the room personal, usable and fully three-dimensional. Take the selective graphic lighting, drawn accents and varied surface treatment of Spider-Verse as the reference. The owner favored the earlier Blender-like sense of volume and rejected the outlined cartoon pass.

## Proposed keyframe   /   Night Service

![Night Service concept. Low view past headphones toward the light on the window seat.](references/Night-Service.png)

*New concept art for direction only. The comparisons below show the actual starting point. Rebuild the depth, lighting and gesture in the navigable world. Keep the working CRT, both independent decor positions, the full desk monitor, current program content and every existing print even where this frame simplifies them.*

### Why the existing composition feels synthetic

The camera gives the rug, shelf, prints and ceiling nearly equal space to explain themselves. Each object is arranged to be seen in full. That makes the image feel like a catalog. Let the viewer discover some things by walking closer. The headphones can disappear off the bottom edge. The TV casing can hide a corner of the poster. The chair can overlap the desk, provided it never hits the cat’s silhouette. The film-like quality here comes from choosing what the camera withholds.

Use the percentages below to compare frames at 16:9, measuring from the upper left. They describe the new concept and provide starting points for the artist.

| Region | Composition in the proposed shot | How to build it |
|---|---|---|
| Left 0–27%, lower third | Near-black headphones, paper edges and sneaker interrupt the rectangular frame. | Pull the camera down near the floor. Use existing geometry in front of the lens, with mild depth blur and a walkable gap. Let the door jamb occupy a narrow strip. |
| Left 10–39%, middle | The CRT has a heavy curved belly. A stretched window reflection describes glass thickness. | Push the shell into a tapered wedge, recess the glass and bend a dim reflection around it. Fade reflection when content plays and fully suppress it during keying. |
| Center 40–64%, upper half | The little ear tips at about 57% across and 43% down are the sharpest interruption of the blue light. | Frame the cat between mullions. Let one casement open a few degrees and turn the head toward it. Keep the uneven spire and water tower clear of the ears. |
| Right 65–86%, middle | One heavy red sleeve cuts a strong diagonal down to the floor. | Model the pull over the chair back, one compressed elbow, ribbing and two uneven stripes. Retain dark mass between folds. Angle the seat as though someone just stood up. |
| Lower 25–58% | The blue quadrilateral crosses floor and rug. It positions the viewer relative to the unseen light. | Use occluded light from outside the window. Project it in room coordinates. Never paste it into a viewport overlay. Keep a quiet area for the character. |

**A more personal idea — the branching study.** Give the room an unfinished thought. Use a real branching frame from the existing Slime study on a small test print among the desk papers. Pin a variant with one branch circled near the current studies. Echo the fork in the bonsai trunk and the negative space between the lamp arms. Keep the artist’s original work, monitor image, blank writing area and project count intact. This gives the room a reason to belong to this creator.

**Where to exaggerate.** Push the headphone arc, the CRT profile and the weight of the jacket hem. Break a perfectly straight blanket edge into two broad folds and one tight pinch. Put sharp graphic cuts in cast shadows and a few imperfect ink marks only where the form turns. Leave a broad uninterrupted calm shape in the blue sky. The concept is strongest for staging and material weight. Push the final hand-drawn edge accents further than the concept, particularly on the warm-facing edges of the jacket and the folded drawing.

## 01   /   Room

| Current interactive world | Earlier atmosphere target |
|---|---|
| ![Current Room](references/Room.jpg) | ![Earlier room](dist/loft.webp) |

### First pass — direct the eye

1. **Choose the subject.** The cat is almost lost among red and blue window dots. Place its ears within a quiet blue pane. Lower contrast on the buildings immediately behind it, put a narrow cyan edge on one ear and shoulder, and keep the body nearly black. Angle the head toward a single distant rooftop. Keep the pet response and tail. From the Room preset, check the silhouette at 320 pixels wide.
2. **Make light travel.** The cyan and magenta ceiling pools pull attention above the action. Reduce the violet fill and ceiling spill, then let a cool directional source enter from high behind the window toward the front left. Use the actual mullions to break its shadow across the bench, boards and rear third of the rug. Leave a broad quiet midtone in the middle for a character. Allow the desk lamp to make one tight amber triangle over the keyboard, pencils and jacket edge. Use magenta sparingly on edges facing city signs. A grayscale image should still identify the window and desk.
3. **Break the symmetry.** The present shot is a centered aisle with the TV and desk like paired displays. Try the doorway slightly to the left and lower, with a narrow, out-of-focus door edge or the record crate cutting into just one corner. Let one console edge lead toward the bench. Give the opposite side room to breathe. Keep the shoes, prints and headphones within reach and leave the rug unbranded. Avoid a permanent camera roll in Walk.
4. **Do a camera test before moving furniture.** Current Room position is (−0.069, 1.955, 6.67), target (0.08, 1.346, 0), vertical field of view 52°. For the low keyframe, test (−0.53, 0.72, 5.16) toward (0.12, 1.47, −1.48) at 53°. Compare a more restrained (−0.46, 1.53, 6.24) toward (0.22, 1.39, −0.68) at 49° alongside the baseline. These values are an experiment. Check the left TV silhouette, poster, open floor and cat before selecting a frame. Adjust the framing for portrait separately. The current adaptive field of view can reach 110°.

**Code anchors** — [lights and room shell](studio.js#L109), [city](studio.js#L135), [rug](studio.js#L151), [chair](studio.js#L395), [camera presets](studio.js#L588), [collision boxes](studio.js#L631). Update the collision rectangles if a furnishing moves.

## 02   /   TV

| Current interactive world | Earlier material target |
|---|---|
| ![Current TV](references/TV.jpg) | ![Earlier TV](dist/close.webp) |

### Second pass — give the objects weight

The current poster and CRT form a bright vertical stack. In the earlier image, the pale board, bevel around the glass and long cabinet top each had their own shape. Bring back those separations while keeping the new identity.

- **Poster.** Keep JRYRENG large and exact, with the bridge print above the TV. Leave a visible strip of wall between the frame and CRT. Test reducing the current 0.53 emissive intensity to 0.12–0.22, then light the paper from the side. Preserve the cream lettering and screen-printed red. The poster should still read when the CRT is off.
- **CRT.** Keep the live canvas on curved glass. Add a recessed bezel with a narrow cyan reflection on the inward lip, a broad matte shell, a seam around the rear housing and softly worn control edges. Make the screen the brightest connected shape in this view. Keep the lettering crisp and the chroma-key mode solid green. Test the side view from the desk before adding finer labels.
- **Whiteboard.** The default rectangular architectural crop reads as a translucent panel. Preserve the drawing as a pinned sketch with a curled edge or transfer its linework to an erasable draft layer. Keep a clear writing area. Existing drawings and imported references take precedence. Retain pens and magnets. Check that the tray and the left decor do not obscure usable board space.
- **Cabinet and rack.** Run the wood grain along the shelf, with end grain at the cut and a narrow lit bevel at the front. Let the shelf above shade the CD tops. Replace the bright repeated bars with quiet label families, one tiny color mark per playable title and a highlight on hover. Keep every spine at the existing 0.048 scene units. Enlarge the invisible picking region if needed, with the picker still available.
- **Closet props.** Ground every choice on the same surface with a short dark contact shadow and a softer cast shadow following the key. Test both slots with the same item and with Empty. Add a turned ceramic foot under the bonsai and slight page-block curvature to the books. Check the camera lens and lamp housing in close-up. The lamp must illuminate nearby objects only when present.

**Code anchors** — [console and cases](studio.js#L186), [CRT](studio.js#L210), [board](studio.js#L240), [poster](studio.js#L259), [two decor slots](studio.js#L303), [disc logic](dist/study.js).

## 03   /   Materials, marks and signs of life

| Observation | Intervention | Review test |
|---|---|---|
| Walls, fabric and plastic share a fine speckled finish. The grain samples world coordinates. | Give each prop stable local UVs or rest-position coordinates. Use long wood fibers, broad irregular plaster, woven cloth with darker seams, and sparse scuffs on molded plastic. Keep large faceted planes. | Rotate a prop and move the camera. Grain stays attached and surfaces remain identifiable without color. |
| Many edges have similar sharpness. The blue front of each shelf catches the eye. | Reserve crisp rim lines for the cat, a jacket fold, the glass lip and the poster edge. Soften edge contrast in shadow. Vary bevel width according to how the object is made. | At thumbnail size the shelving recedes behind the desk lamp. |
| Books repeat at even intervals and papers look scattered independently. | Create short groups of leaning volumes, a gap with a penciled shelf label, and one page matching a marked-up study on the monitor. Keep all the original papers and books. Turn one shoe away from the other. | A viewer can point to the task that was interrupted. |
| The city uses repeated window grids with similar luminous dots. | Build three scales of buildings, one recognizable original roofline, one quiet pane and a few sign reflections. Separate distant haze from near glass. | The skyline has shape when blurred and displays parallax from the desk. |
| Several photos come from small rectangles inside close.webp. | Keep every subject. Give each print its own border, physical paper thickness and a faithful higher-resolution source when available. Keep the source sheet until all consumers migrate. | No blurry duplicate crop dominates in Walk or TV. |
| The rug is drawn on an unlit plane over a box. | Split woven color from illumination. Use a light-receiving surface, roughness variation near the perimeter and a few uneven fringe lengths. Preserve the existing border and plain center. | The same window shadow travels continuously over floor and textile. |

### A graphic finish with restraint

The [camera composite](studio.js#L527) samples depth, adds glow, shifts red and applies dots and grain across the frame. An effect applied everywhere can make the whole scene look printed on a single sheet. Test the lighting first with this pass bypassed. Then bring the marks back selectively.

- Mask halftone into the mid-shadow on plaster and the coat. Try short parallel strokes under the shelf and two broken ink accents along a folded seam. Allow calm, unmarked light planes.
- Keep registration offsets under a pixel at 1080p as a starting point. Restrict them to selected glancing contours. Exclude small type, UI, whiteboard strokes, disc graphics and the green screen.
- Check the depth blur from both presets and while walking. The current focus depends on world Z, so turning toward a side wall can give an unexpected result. Base focus on camera-to-subject distance and damp changes over time.
- Watch a slow orbit at recording resolution. Check crawling dots, color fringes, intersection lines, hovering shadows and shimmer. Shadow maps currently refresh on demand. Test the tail, sliding cases and changing decor against the baked-looking shadows.
- Profile the 16-sample composite before adding another pass. Lower texture work in distant zones first. Preserve the silhouettes and the interactive canvas resolution.

## 04   /   Review order

| Pass | Evidence to bring back | Decision |
|---|---|---|
| A · staging | Same-size Room and TV comparisons, a grayscale thumbnail and a view from the rug | Can a viewer find the cat and the work surface? Can someone stand on the rug without covering a critical control? |
| B · modeling | Side-lit close-ups of the CRT, case row, board, desk, cat and two decor combinations | Do silhouettes, contacts and materials survive a change of viewpoint? |
| C · finish | One slow orbit, a walk from the doorway to the window and a controls-hidden recording | Does the print texture stay quiet where it should? Are the green screen and notes clean? |
| D · handoff | [Preservation checklist](PRESERVE.md), actual test results and any open defects | All six programs, content, tools, storage and navigation still work. |

The suggested camera values, intensity range and review tests are proposals. This audit leaves the shipped scene and live site unchanged.
