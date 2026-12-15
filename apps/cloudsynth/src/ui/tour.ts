// A guided walk through CloudSynth: a spotlight on one control at a time with a short card beside it.
// Opens by itself on the first visit (once per browser), and again from Help → Take the tour.
// Each step can switch mode first, so the control it points at is on screen.
import type { App, Mode } from "../app.ts";
import { h } from "./dom.ts";

interface Step { title: string; text: string; target?: string; mode?: Mode; panel?: boolean; before?: (app: App) => void }

const STEPS: Step[] = [
  { title: "Welcome to CloudSynth", text: "The sky on screen is a real simulation, and it plays a synthesizer. Clouds, wind, sun, rain and stars shape the sound; your music ripples back through the clouds. This tour takes about a minute. Esc leaves at any time." },
  { title: "Start the sound", target: "#sound", text: "Sound starts with your first click. At first only a pad plays: slow chords that follow the sky, a calm bed to write over." },
  { title: "Pad only, or the full tune", target: ".transport .tune", text: "When you want a whole song, switch this on (or press B): bass, melodies, bird arpeggios and weather percussion join the pad. Switch it off to go back to just the pad." },
  { title: "Play, record, freeze", target: ".transport", text: "Play or stop (Space), rewind, record what you play into a clip (R), and freeze: the last 8 bars the sky played become clips you can edit." },
  { title: "Sculpt the sky", target: "#tools", mode: "sculpt", text: "Paint and push clouds, heat the air so new cloud rises, add moisture, place clouds and vortices, strike lightning, drag the sun and moon. Cloud over the sun darkens the filter; the time of day changes the waveform: triangle at dawn, square by day, sine at dusk, saw and supersaw at night." },
  { title: "The eraser", target: '#tools [data-tool="erase"]', mode: "sculpt", text: "Drag it over anything: it wipes cloud and deletes any star, cloud or vortex it touches. Press E to switch to it, and Ctrl+Z if you take away too much." },
  { title: "Weather in one tap", target: "#panel .big-tiles", mode: "sculpt", panel: true, text: "Presets change the whole sky at once. Rain adds droplets and noise, storms add drive and thunder, an aurora night opens the chorus and the wavetable." },
  { title: "The workspace", target: "#workspace .ws-tiles", mode: "sculpt", text: "The large panel shows the Master: the real output after the limiter. Below it, one tile per track with its own live signal. Click a tile to edit that sound (in Compose) and hear it solo over the sky; the Master tile takes its place. Drag the header to move the workspace, the corner to resize it." },
  { title: "Moods", target: "#panel .moods", mode: "compose", panel: true, text: "A mood sets the key, tempo, sky and every instrument's sound together. Night haze is dark and slow; Rain keys is warmer. Start from one, then change anything." },
  { title: "Stars are a melody", target: "#tools", mode: "compose", text: "In Compose, click the sky to place stars. They play in the order you placed them: higher is higher in pitch, always in the scale. The eraser and the bin here remove stars." },
  { title: "Write notes, one instrument at a time", target: "#panel .note-editor", mode: "compose", panel: true, text: "Pick an instrument's tab, start a part, and write in its piano roll (draw, freehand line, velocity, eraser). 'Only my notes' plays just what you wrote; 'Hear only' mutes the others while you work. Press Space to hear it." },
  { title: "Play it yourself", target: "#keys", mode: "perform", text: "Perform turns your computer keys into a keyboard (A to ;, Z and X change octave). A MIDI controller works too, and you can drag across the sky to play it." },
  { title: "Sounds for songs", target: "#panel .sounds", mode: "lab", panel: true, before: app => { const f = app.project.view.focus; if (f === "master" || f === "ambience") app.selectInstrument(app.instrument); }, text: "Pads to build on, melody makers to write with and a sub bass. Picking one plays a short phrase so you hear it straight away; every slider below shapes it further." },
  { title: "Save and export", target: '[data-act="file"]', text: "Projects save themselves in this browser. This menu saves files, records audio (WAV, stems), exports MIDI for your DAW, and records video and pictures." },
  { title: "That's it", target: '[data-act="help"]', text: "Shortcuts and this tour are under Help whenever you need them. Now shape a sky and listen to it." },
];

const KEY = "cloudsynth:toured";

export function shouldAutoTour() {
  const q = new URLSearchParams(location.search);
  if (q.has("notour")) { try { localStorage.setItem(KEY, "1"); } catch { /* storage off */ } return false; }
  try { return !localStorage.getItem(KEY); } catch { return false; }
}

export function startTour(app: App, setMode: (m: Mode) => void) {
  document.querySelector(".tour")?.remove();
  try { localStorage.setItem(KEY, "1"); } catch { /* storage off */ }
  const startMode = app.mode; const startFocus = app.project.view.focus;
  let i = 0;
  const ring = h("div", { class: "tour-ring" });
  const title = h("h2", { id: "tour-title" }), text = h("p", {}), count = h("small", {});
  const back = h("button", { type: "button", class: "btn", onclick: () => go(i - 1) }, "Back");
  const next = h("button", { type: "button", class: "btn primary", onclick: () => go(i + 1) }, "Next");
  const card = h("div", { class: "tour-card", role: "dialog", "aria-modal": "false", "aria-labelledby": "tour-title" },
    count, title, text, h("div", { class: "btnrow" }, h("button", { type: "button", class: "btn", onclick: () => end() }, "Skip tour"), h("span", { style: "flex:1" }), back, next));
  const root = h("div", { class: "tour" }, ring, card);
  document.body.append(root);

  function place() {
    const s = STEPS[i], el = s.target ? document.querySelector<HTMLElement>(s.target) : null;
    const r = el ? el.getBoundingClientRect() : null;
    const W = innerWidth, H = innerHeight, cw = Math.min(360, W - 24);
    card.style.width = `${cw}px`;
    if (!r || (r.width === 0 && r.height === 0)) {
      ring.style.cssText = "left:50%;top:50%;width:0;height:0"; root.classList.add("center");
      card.style.left = `${(W - cw) / 2}px`; card.style.top = `${Math.max(12, H / 2 - card.offsetHeight / 2)}px`; return;
    }
    root.classList.remove("center");
    const pad = 6;
    ring.style.cssText = `left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + pad * 2}px;height:${r.height + pad * 2}px`;
    const ch = card.offsetHeight;
    // beside the target where there is room, else above or below it
    let left = r.right + 16, top = r.top;
    if (left + cw > W - 12) left = r.left - cw - 16;
    if (left < 12) { left = Math.min(W - cw - 12, Math.max(12, r.left + r.width / 2 - cw / 2)); top = r.bottom + 14 + ch > H - 12 ? r.top - ch - 14 : r.bottom + 14; }
    card.style.left = `${left}px`; card.style.top = `${Math.min(H - ch - 12, Math.max(12, top))}px`;
  }

  function go(n: number) {
    if (n >= STEPS.length) { end(); return; }
    i = Math.max(0, n);
    const s = STEPS[i];
    if (s.mode && app.mode !== s.mode) setMode(s.mode);
    if (s.panel) document.body.classList.remove("panel-closed");
    document.body.classList.remove("clean");
    s.before?.(app);
    count.textContent = `${i + 1} of ${STEPS.length}`; title.textContent = s.title; text.textContent = s.text;
    back.toggleAttribute("disabled", i === 0); next.textContent = i === STEPS.length - 1 ? "Done" : "Next";
    const el = s.target ? document.querySelector<HTMLElement>(s.target) : null;
    el?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    requestAnimationFrame(place); setTimeout(place, 350);
    next.focus({ preventScroll: true });
  }

  function end() {
    root.remove(); removeEventListener("resize", place); removeEventListener("keydown", key, true);
    if (app.mode !== startMode && startMode !== "cinema") setMode(startMode === "perform" ? "sculpt" : startMode);
    // a step that focused an instrument to show its controls hands the selection back
    if (app.project.view.focus !== startFocus && (startFocus === "master" || startFocus === "ambience" || app.project.instruments.some(x => x.id === startFocus))) app.setFocus(startFocus);
  }
  function key(e: KeyboardEvent) {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(); }
    else if (e.key === "ArrowRight" || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); go(i + 1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); e.stopPropagation(); go(i - 1); }
  }
  addEventListener("resize", place); addEventListener("keydown", key, true);
  go(0);
  return end;
}
