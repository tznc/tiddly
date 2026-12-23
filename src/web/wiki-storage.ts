// Keeps the web wikis in IndexedDB, so they survive a reload. Records per
// wiki (keys from open-wiki.ts): `files` (WebCore.exportFiles), `approval`
// (the key that approves plugins, exportApprovalKey) and `db` (the sync
// database, exportDb); `secrets` (device keys, exportSecrets) is shared.
// The keys are encrypted with a key the page cannot export (secret-box.ts).
import { type Storage, storageKey } from "./open-wiki";
import { openSecrets, saveSealed, saveSecrets } from "./secret-box";

const DB = "tiddly-web";
const STORE = "wiki";

export type SavedWiki = { files?: string; secrets?: string; approval?: string; db?: Uint8Array };

const isSealed = (key: string) => key === "secrets" || key === "approval";

const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const run = async <T>(mode: IDBTransactionMode, body: (store: IDBObjectStore) => IDBRequest<T>) => {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    const request = body(transaction.objectStore(STORE));
    // A full disk can fail the transaction after the request succeeds.
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error ?? request.error);
  }).finally(() => db.close());
};

export const idbStorage: Storage = {
  get: (key) => run("readonly", (store) => store.get(key)),
  put: async (key, value) => {
    await run("readwrite", (store) => store.put(value, key));
  },
  remove: async (key) => {
    await run("readwrite", (store) => store.delete(key));
  },
};

/** The saved records of `wiki` (an account wiki id, or the unsaved wiki). */
export const loadSaved =
  (wiki: string) =>
  async <K extends keyof SavedWiki>(key: K) => {
    const record = await idbStorage.get(storageKey(wiki, key));
    return (isSealed(key) ? await openSecrets(record, idbStorage) : record) as SavedWiki[K] | undefined;
  };

/** Saves `files` and `db` whole; `secrets` holds only the changed keys. */
export const saveWiki = (wiki: string) => async (saved: SavedWiki) => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) continue;
    const place = storageKey(wiki, key as keyof SavedWiki);
    if (key === "secrets") await saveSecrets(value as string, idbStorage);
    else if (key === "approval") await saveSealed(place, value as string, idbStorage);
    else await idbStorage.put(place, value);
  }
};
