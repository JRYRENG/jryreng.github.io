# Content and behavior checklist

Run a baseline before changing the art. Repeat after each pass. Record browser, GPU, resolution and findings. Use throwaway test data on localhost. Keep all original names, descriptions, images, control labels, keyboard alternatives and existing content accessible. A check here means a test to run.

## Space and input
- [ ] Room and TV presets work from buttons and keys 1 and 2. Switching out of Walk returns to each framing. Drag orbit, wheel zoom and pinch still work. Reverse and overhead angles cut away walls without losing furniture.
- [ ] F and Walk enter and exit first person. WASD, Shift, drag look, touch pad and collision boundaries work. Approach the desk and both ends of the console. Look back from the window. No accidental movement while entering notes or drawing.
- [ ] Fullscreen where supported. H and the eye hide the controls for capture. Return without triggering a prop. Test reduced motion, keyboard focus, touch and a narrow portrait screen.
- [ ] Keep the open rug, wall poster, photos and prints, CRT and cabinet, thin CD collection, whiteboard, desk and monitor, lamp and speakers, chair and jacket, crate and headphones, shoes, loose work, plants, cat, window seat, blanket, books, skyline and entry. Preserve the character space. Click the cat and check the response.

## Media
- [ ] Test Ridge, Slime, Morph, Flux, Neuro and Green screen individually via the rack and picker. Check title and description, color and icon, preview, inspection, spin and keyboard operation, cancel, insertion and eject. Make sure the six program spines use the same case thickness as the surrounding CDs.
- [ ] For the five motion studies, check playback, pause, resume, remix, expand, return and eject. Confirm the selected animation is visible on the CRT in the room.
- [ ] Test Green screen separately in both views and expanded. Inspect a center pixel for solid green, check escape and keep bloom, grain and scanlines away from the key. Watch for a stale TV texture after ejecting.

## Workspace
- [ ] Test the left and right closet spots independently with Bonsai, Books, Camera, Salt lamp and Empty. Test duplicates, reload and switch views. Check lamp spill and shadows and the ability to refill an empty slot from Closet.
- [ ] On the board, draw with black, blue and red, erase, undo, redo, clear and close. Import, replace and remove a PNG, JPEG or WebP. Adjust opacity, reopen, reload and inspect the mini board. Keep the existing drawing when switching cameras.
- [ ] Open field notes from the desk and toolbar. Type, close, refresh and verify persistence. Keep localStorage keys biolab.study, room-decor, biolab.whiteboard.v1, biolab.reference and biolab.reference.alpha. Real user data remains local to its origin.
- [ ] Test a browser with WebGL disabled to identify limitations in the legacy view. Preserve its artwork and controls. Keep the non-3D UI available while diagnosing rendering errors.

## Review frames
Capture Room and TV with controls hidden at 1920×1080, then with controls visible at 1366×768 and 390×844. Include one reverse orbit, one side-on desk frame and a short walk. Check for z-fighting, grain crawl, clipping, floating contact shadows, inaccessible hit regions and loss of contrast on the board. Compare frame times on the same hardware before and after. Report anything untested.
