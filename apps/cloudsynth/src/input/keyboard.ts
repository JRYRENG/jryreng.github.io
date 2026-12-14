// Global shortcuts, the computer keyboard as a note keyboard (Perform, or anywhere while a take is
// recording), and the on-screen keyboard shown in Perform.
import type { App, Mode } from "../app.ts";
import { scaleOf, inScale, noteName } from "../music/theory.ts";
import { h } from "../ui/dom.ts";

interface Actions { mode: (m: Mode) => void; undo: () => void; redo: () => void; clean: () => void; fullscreen: () => void; panorama: () => void; take: () => void; level: () => void; help: () => void; panel: () => void; full: () => void }

// two rows like a piano: A W S E D F T G Y H U J K O L P ;
const NOTE_KEYS: Record<string, number> = { KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16 };
const MODE_KEYS: Mode[] = ["sculpt", "compose", "perform", "visualize", "lab", "cinema"];

export function bindKeyboard(app: App, a: Actions) {
  let octave = 0;
  const down = new Set<string>();
  const playing = () => app.mode === "perform" || !!app.recordingTake;
  const base = () => 60 + octave * 12;

  addEventListener("keydown", e => {
    const t = e.target as HTMLElement;
    if (t && (t.tagName === "INPUT" && (t as HTMLInputElement).type !== "range" && (t as HTMLInputElement).type !== "checkbox") || t?.tagName === "TEXTAREA" || t?.tagName === "SELECT" || t?.isContentEditable) return;
    if (document.querySelector("dialog[open]") && e.key !== "Escape") return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.code === "KeyZ") { e.preventDefault(); if (e.shiftKey) a.redo(); else a.undo(); return; }
    if (mod && e.code === "KeyY") { e.preventDefault(); a.redo(); return; }
    if (mod) return;
    // note keys take priority while playing
    if (playing() && e.code in NOTE_KEYS) {
      e.preventDefault(); if (e.repeat || down.has(e.code)) return;
      down.add(e.code); const n = base() + NOTE_KEYS[e.code]; app.noteOn(n, 0.8, app.instrument, `kb:${e.code}`); keyLight(n, true); return;
    }
    if (playing() && (e.code === "KeyZ" || e.code === "KeyX")) { octave = Math.max(-3, Math.min(3, octave + (e.code === "KeyZ" ? -1 : 1))); buildKeys(); return; }
    if (e.code === "Space") { e.preventDefault(); if (app.seq.transport.playing) app.stop(); else app.play(); return; }
    if (/^Digit[1-6]$/.test(e.code)) { a.mode(MODE_KEYS[+e.code.slice(5) - 1]); return; }
    switch (e.code) {
      case "KeyM": app.toggleSound(); break;
      case "KeyH": a.clean(); break;
      case "KeyF": a.fullscreen(); break;
      case "KeyP": a.panorama(); break;
      case "KeyR": a.take(); break;
      case "KeyB": a.full(); break;
      case "KeyE": // eraser: Sculpt erases anything, Compose toggles star erasing
        if (app.mode === "sculpt") { app.tool = app.tool === "erase" ? "paint" : "erase"; a.mode("sculpt"); app.emit("tool"); }
        else if (app.mode === "compose") { app.composeTool = app.composeTool === "erase" ? "star" : "erase"; a.mode("compose"); }
        break;
      case "KeyA": a.level(); break;
      case "Tab": if (!e.shiftKey) { e.preventDefault(); a.panel(); } break;
      case "Slash": if (e.shiftKey) a.help(); break;
      case "Escape": if (app.selected) { app.selected = null; app.emit("select"); } break;
      case "Delete": case "Backspace":
        if (app.selected && app.mode === "sculpt") { const id = app.selected; app.store.update("Delete cloud", p => { for (const s of p.skies) s.clouds = s.clouds.filter(c => c.id !== id); }); app.selected = null; app.emit("select"); }
        break;
    }
  });
  addEventListener("keyup", e => {
    if (!down.has(e.code)) return;
    down.delete(e.code); const n = base() + NOTE_KEYS[e.code]; app.noteOff(n, app.instrument, `kb:${e.code}`); keyLight(n, false);
  });
  addEventListener("blur", () => { for (const c of down) app.noteOff(base() + NOTE_KEYS[c], app.instrument, `kb:${c}`); down.clear(); });

  // ---------- on-screen keyboard ----------
  const el = document.getElementById("keys")!;
  const keyEls = new Map<number, HTMLElement>();
  function keyLight(n: number, on: boolean) { keyEls.get(n)?.classList.toggle("on", on); }
  function buildKeys() {
    el.replaceChildren(); keyEls.clear();
    const P = app.project, sc = scaleOf(P.music.scale), lo = base(), hi = lo + 24;
    for (let n = lo; n <= hi; n++) {
      const black = [1, 3, 6, 8, 10].includes(((n % 12) + 12) % 12);
      const k = h("button", { type: "button", class: `k${black ? " b" : ""}${inScale(n, P.music.key, sc) ? " inscale" : ""}`, "aria-label": noteName(n), title: noteName(n) });
      const on = (ev: PointerEvent) => { ev.preventDefault(); k.setPointerCapture(ev.pointerId); const vel = Math.min(1, 0.4 + (ev.offsetY / k.clientHeight) * 0.6); app.noteOn(n, vel, app.instrument, `osk:${n}`); k.classList.add("on"); };
      const off = () => { app.noteOff(n, app.instrument, `osk:${n}`); k.classList.remove("on"); };
      k.addEventListener("pointerdown", on); k.addEventListener("pointerup", off); k.addEventListener("pointercancel", off);
      el.append(k); keyEls.set(n, k);
    }
  }
  buildKeys();
  app.on(w => { if (w === "project" || w === "edit") { const sig = `${app.project.music.key}${app.project.music.scale}`; if (sig !== lastSig) { lastSig = sig; buildKeys(); } } });
  let lastSig = "";
  return { light: keyLight };
}
