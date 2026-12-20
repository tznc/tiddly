// Keeps the web wiki in IndexedDB, so /try survives a reload. Records:
// `files` (WebCore.exportFiles), `secrets` (device keys, exportSecrets) and
// `db` (the sync database, exportDb). The keys are stored unencrypted, like
// the desktop's file secret store.
const DB = "tiddly-web";
const STORE = "wiki";

export type SavedWiki = { files?: string; secrets?: string; db?: Uint8Array };

const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const run = async <T>(
  mode: IDBTransactionMode,
  body: (store: IDBObjectStore) => IDBRequest<T>,
) => {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const request = body(db.transaction(STORE, mode).objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).finally(() => db.close());
};

export const loadSaved = <K extends keyof SavedWiki>(key: K) =>
  run<SavedWiki[K] | undefined>("readonly", (store) => store.get(key));

export const saveWiki = async (saved: SavedWiki) => {
  for (const [key, value] of Object.entries(saved)) {
    if (value !== undefined)
      await run("readwrite", (store) => store.put(value, key));
  }
};
