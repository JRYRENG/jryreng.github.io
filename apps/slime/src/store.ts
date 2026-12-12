// IndexedDB storage for maps, checkpoints and art presets. Everything stays on this device.
const DB = "jryreng-slime", STORES = ["maps", "checkpoints", "art"] as const;
export type StoreName = (typeof STORES)[number];
export interface Entry<T = unknown> { id: string; name: string; created: number; size: number; data: T }

let dbp: Promise<IDBDatabase> | null = null;
function db() {
  return (dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: "id" }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
}
function tx<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest) {
  return db().then(d => new Promise<T>((res, rej) => { const q = fn(d.transaction(store, mode).objectStore(store)); q.onsuccess = () => res(q.result as T); q.onerror = () => rej(q.error); }));
}
export const put = <T>(store: StoreName, name: string, data: T, size: number) =>
  tx(store, "readwrite", s => s.put({ id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, name, created: Date.now(), size, data }));
export const list = <T>(store: StoreName) => tx<Entry<T>[]>(store, "readonly", s => s.getAll()).then(a => a.sort((x, y) => y.created - x.created));
export const remove = (store: StoreName, id: string) => tx(store, "readwrite", s => s.delete(id));
export async function quota() {
  if (!navigator.storage?.estimate) return null;
  const e = await navigator.storage.estimate();
  return { used: e.usage ?? 0, total: e.quota ?? 0 };
}
export const fmtBytes = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.ceil(b / 1e3)} kB`);
