// Keeps the chosen save folder (a FileSystemDirectoryHandle) in IndexedDB so it survives restarts.
const FolderStore = (() => {
  const DB = "screen-recorder", STORE = "handles", KEY = "saveFolder";
  function open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function tx(mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req && req.result);
      t.onerror = () => reject(t.error);
    });
  }
  return {
    get: () => tx("readonly", (s) => s.get(KEY)).catch(() => null),
    set: (handle) => tx("readwrite", (s) => s.put(handle, KEY)),
    clear: () => tx("readwrite", (s) => s.delete(KEY))
  };
})();
