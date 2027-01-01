// Keeps the web wikis in IndexedDB, so they survive a reload. Records per
// wiki (keys from open-wiki.ts): `files` (WebCore.exportFiles, or SPLIT), `approval`
// (the key that approves plugins, exportApprovalKey) and `db` (the sync
// database, exportDb); `secrets` (device keys, exportSecrets) is shared.
// The keys are encrypted with a key the page cannot export (secret-box.ts).
import { type Storage, storageKey } from "./open-wiki";
import { openSecrets, saveSealed, saveSecrets } from "./secret-box";

const DB = "tiddly-web";
const STORE = "wiki";

export type SavedWiki = { files?: string; secrets?: string; approval?: string; db?: Uint8Array };

/** A `files` record holds the wiki folder as JSON, or this mark: the folder is
 * then `<files key>/base` (the JSON) with `<files key>/changes` applied. An
 * older app cannot read the mark, so it does not open the wiki and saves
 * nothing over it. */
export const SPLIT = JSON.stringify("This wiki was saved by a newer version of Tiddly. Reload the page to open it.");

/** The files changed since the base was written (null: removed), and the base's length. */
export type Changes = { base: number; files: Record<string, unknown> };

const isFiles = (key: string) => key === "files" || key.endsWith("/files");
/** Every key below `key/` ("0" is the character after "/"). */
const splitRecords = (key: string) => IDBKeyRange.bound(`${key}/`, `${key}0`, false, true);

/** The folder JSON with the changes applied. A base that cannot be read keeps
 * them after it, so a download still has everything. */
const merge = (base: string, changes: Changes["files"]) => {
  if (!Object.keys(changes).length) return base;
  try {
    const files = JSON.parse(base) as Changes["files"];
    for (const [path, file] of Object.entries(changes)) {
      if (file === null) delete files[path];
      else files[path] = file;
    }
    return JSON.stringify(files);
  } catch {
    return `${base}\n${JSON.stringify(changes)}`;
  }
};

const isSealed = (key: string) => key === "secrets" || key === "approval";

const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** Runs `body` in one transaction: all its writes land, or none. */
const run = async <T>(mode: IDBTransactionMode, body: (store: IDBObjectStore) => () => T) => {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    let result: () => T;
    try {
      result = body(transaction.objectStore(STORE));
    } catch (error) {
      // Else the writes before the one that threw would land.
      transaction.abort();
      throw error;
    }
    // A full disk can fail the transaction after the request succeeds.
    transaction.oncomplete = () => resolve(result());
    transaction.onabort = () => reject(transaction.error);
  }).finally(() => db.close());
};

/** The record at `key`; a split wiki folder reads as one JSON. */
const read = (store: IDBObjectStore, key: string) => {
  const record = store.get(key);
  let split: [IDBRequest<string | undefined>, IDBRequest<Changes | undefined>] | undefined;
  record.onsuccess = () => {
    if (isFiles(key) && record.result === SPLIT) split = [store.get(`${key}/base`), store.get(`${key}/changes`)];
  };
  return () => {
    const [base, changes] = split ?? [];
    // Without its base the mark stays, which fails to open: a fresh wiki would be saved over it.
    return base?.result === undefined ? (record.result as unknown) : merge(base.result, changes!.result?.files ?? {});
  };
};

export const idbStorage: Storage = {
  get: (key) => run("readonly", (store) => read(store, key)),
  has: (key) =>
    run("readonly", (store) => {
      const count = store.count(key);
      return () => count.result > 0;
    }),
  // A whole wiki folder replaces the base and changes too: neither may outlive it.
  put: (key, value) =>
    run("readwrite", (store) => {
      if (isFiles(key)) store.delete(splitRecords(key));
      store.put(value, key);
      return () => {};
    }),
  remove: (key) =>
    run("readwrite", (store) => {
      if (isFiles(key)) store.delete(splitRecords(key));
      store.delete(key);
      return () => {};
    }),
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
