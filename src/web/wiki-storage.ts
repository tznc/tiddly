// Keeps the web wiki's folder (WebCore.exportFiles) in IndexedDB, so /try
// survives a reload. One record: the folder as JSON text.
const DB = "tiddly-web";
const STORE = "wiki";
const KEY = "files";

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

export const loadSavedWiki = () =>
  run<string | undefined>("readonly", (store) => store.get(KEY));

export const saveWiki = (files: string) =>
  run("readwrite", (store) => store.put(files, KEY));
