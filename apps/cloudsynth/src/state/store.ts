// Single project store with undo/redo. Every mode edits the same Project, so Simple and Advanced views
// never diverge. Changes with the same label inside COALESCE_MS merge into one undo step (slider drags).
import { type Project, newProject, repair } from "./project.ts";

type Listener = (p: Project, label: string) => void;
const COALESCE_MS = 700, MAX_UNDO = 120;

export class Store {
  project: Project;
  private undoStack: { snap: string; label: string }[] = [];
  private redoStack: { snap: string; label: string }[] = [];
  private listeners = new Set<Listener>();
  private lastLabel = ""; private lastTime = 0;
  dirty = false;

  constructor(p: Project = newProject()) { this.project = p; }

  subscribe(fn: Listener) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit(label: string) { for (const l of this.listeners) l(this.project, label); }

  /** Mutate the project in place inside fn. `undoable: false` is for continuous automation (sun drag preview etc.). */
  update(label: string, fn: (p: Project) => void, undoable = true) {
    if (undoable) {
      const now = performance.now();
      if (!(label === this.lastLabel && now - this.lastTime < COALESCE_MS)) {
        this.undoStack.push({ snap: JSON.stringify(this.project), label });
        if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
        this.redoStack.length = 0;
      }
      this.lastLabel = label; this.lastTime = now;
    }
    fn(this.project);
    this.project.updated = Date.now();
    this.dirty = true;
    this.emit(label);
  }

  replace(p: Project, label = "load") {
    this.undoStack.push({ snap: JSON.stringify(this.project), label });
    this.redoStack.length = 0;
    this.project = repair(p); this.dirty = true; this.lastLabel = "";
    this.emit(label);
  }

  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }
  undo() {
    const s = this.undoStack.pop(); if (!s) return null;
    this.redoStack.push({ snap: JSON.stringify(this.project), label: s.label });
    this.project = JSON.parse(s.snap); this.lastLabel = ""; this.emit("undo"); return s.label;
  }
  redo() {
    const s = this.redoStack.pop(); if (!s) return null;
    this.undoStack.push({ snap: JSON.stringify(this.project), label: s.label });
    this.project = JSON.parse(s.snap); this.lastLabel = ""; this.emit("redo"); return s.label;
  }

  sky(id = this.project.view.sky) { return this.project.skies.find(s => s.id === id) ?? this.project.skies[0]; }
  instrumentsOf(skyId: string) { return this.project.instruments.filter(i => i.skyId === skyId); }
}
