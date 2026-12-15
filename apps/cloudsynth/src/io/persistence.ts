// IndexedDB storage: projects, local sample assets (the original file bytes), and checkpoints.
import { serialize, deserialize, type Project } from "../state/project.ts";

const DB = "cloudsynth", VER = 1;
let dbp: Promise<IDBDatabase> | null = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains("projects")) d.createObjectStore("projects", { keyPath: "id" });
      if (!d.objectStoreNames.contains("assets")) d.createObjectStore("assets", { keyPath: "id" });
      if (!d.objectStoreNames.contains("checkpoints")) { const s = d.createObjectStore("checkpoints", { keyPath: "key" }); s.createIndex("project", "project"); }
    };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return db().then(d => new Promise<T>((res, rej) => {
    const t = d.transaction(store, mode), s = t.objectStore(store); const r = fn(s);
    t.oncomplete = () => res(r ? (r as IDBRequest<T>).result : (undefined as T)); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  }));
}

export interface ProjectMeta { id: string; name: string; updated: number }
/** set by a full reset: nothing may be written back while the page reloads */
let wiped = false;
/** Erase everything CloudSynth keeps in this browser: projects, checkpoints, imported samples and stems,
 *  settings, the tour flag, the last-project pointer, and (optionally) the cached stem model. */
export async function wipeAll(includeModel: boolean) {
  wiped = true;
  if (dbp) { try { (await dbp).close(); } catch { /* never opened */ } dbp = null; }
  const del = (name: string) => new Promise<void>(res => { const r = indexedDB.deleteDatabase(name); r.onsuccess = r.onerror = () => res(); r.onblocked = () => setTimeout(res, 1500); });
  await del(DB);
  if (includeModel) await del("cloudsynth-models");
  for (const k of Object.keys(localStorage)) if (k.startsWith("cloudsynth:")) localStorage.removeItem(k);
}
export async function saveProject(p: Project) { if (wiped) return; await tx("projects", "readwrite", s => s.put({ id: p.id, name: p.name, updated: Date.now(), json: serialize(p) })); localStorage.setItem("cloudsynth:last", p.id); }
export async function loadProject(id: string) { const r = await tx<{ json: string } | undefined>("projects", "readonly", s => s.get(id)); return r ? deserialize(r.json) : null; }
export async function listProjects(): Promise<ProjectMeta[]> { const all = await tx<{ id: string; name: string; updated: number }[]>("projects", "readonly", s => s.getAll()); return all.map(({ id, name, updated }) => ({ id, name, updated })).sort((a, b) => b.updated - a.updated); }
export async function deleteProject(id: string) { await tx("projects", "readwrite", s => s.delete(id)); }
export const lastProjectId = () => localStorage.getItem("cloudsynth:last");

export async function saveAsset(id: string, name: string, bytes: ArrayBuffer, type: string) { await tx("assets", "readwrite", s => s.put({ id, name, type, bytes })); }
export async function loadAsset(id: string) { return tx<{ id: string; name: string; type: string; bytes: ArrayBuffer } | undefined>("assets", "readonly", s => s.get(id)); }

export async function saveCheckpoint(p: Project, label: string) { const key = `${p.id}:${Date.now()}`; await tx("checkpoints", "readwrite", s => s.put({ key, project: p.id, label, time: Date.now(), json: serialize(p) })); return key; }
export async function listCheckpoints(projectId: string) {
  const d = await db();
  return new Promise<{ key: string; label: string; time: number }[]>((res, rej) => {
    const r = d.transaction("checkpoints").objectStore("checkpoints").index("project").getAll(projectId);
    r.onsuccess = () => res((r.result as { key: string; label: string; time: number }[]).map(({ key, label, time }) => ({ key, label, time })).sort((a, b) => b.time - a.time));
    r.onerror = () => rej(r.error);
  });
}
export async function loadCheckpoint(key: string) { const r = await tx<{ json: string } | undefined>("checkpoints", "readonly", s => s.get(key)); return r ? deserialize(r.json) : null; }

export function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a"); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
