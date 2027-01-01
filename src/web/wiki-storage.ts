// Keeps the web wikis in IndexedDB, so they survive a reload. Records per
// wiki (keys from open-wiki.ts): `files` (SPLIT, with a base and its changes), `approval`
// (the key that approves plugins, exportApprovalKey) and `db` (the sync
// database, exportDb); `secrets` (device keys, exportSecrets) is shared.
// The keys are encrypted with a key the page cannot export (secret-box.ts).
import { type Storage, storageKey } from "./open-wiki";
import { openSecrets, saveSealed, saveSecrets } from "./secret-box";

const DB = "tiddly-web";
const STORE = "wiki";

export type SavedWiki = { files?: string; secrets?: string; approval?: string; db?: Uint8Array };

/** What one save writes. In place of `files`, `changes` holds the files that
 * changed (null: removed) and `all` gives the whole folder, for a new base. */
export type Save = SavedWiki & { changes?: Record<string, unknown>; all?: () => string };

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
 * them after it, so a download still has everything.
 *
 * `spliced` appends them as JSON text, for a core that takes the last of two
 * entries and skips a null one: opening then never parses the base here. */
const merge = (base: string, changes: Changes["files"], spliced: boolean) => {
  if (!Object.keys(changes).length) return base;
  if (spliced && base.length > 2 && base.endsWith("}"))
    return `${base.slice(0, -1)},${JSON.stringify(changes).slice(1)}`;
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
const read = (store: IDBObjectStore, key: string, spliced = false) => {
  const record = store.get(key);
  let split: [IDBRequest<string | undefined>, IDBRequest<Changes | undefined>] | undefined;
  record.onsuccess = () => {
    if (isFiles(key) && record.result === SPLIT) split = [store.get(`${key}/base`), store.get(`${key}/changes`)];
  };
  return () => {
    const [base, changes] = split ?? [];
    // Without its base the mark stays, which fails to open: a fresh wiki would be saved over it.
    return base?.result === undefined
      ? (record.result as unknown)
      : merge(base.result, changes!.result?.files ?? {}, spliced);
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

/** The database bytes as this worker last read or wrote them, by key. */
const savedDb = new Map<string, Uint8Array>();

/** The saved records of `wiki` (an account wiki id, or the unsaved wiki). */
export const loadSaved =
  (wiki: string) =>
  async <K extends keyof SavedWiki>(key: K, spliced?: boolean) => {
    const place = storageKey(wiki, key);
    const record = await run("readonly", (store) => read(store, place, spliced));
    if (record instanceof Uint8Array) savedDb.set(place, record);
    return (isSealed(key) ? await openSecrets(record, idbStorage) : record) as SavedWiki[K] | undefined;
  };

/** A new base is written once the changes pass this, so a save of the changes
 * stays much cheaper than a save of the folder, and new bases stay rare. */
export const changesLimit = (base: number) => Math.max(64 * 1024, base / 8);
const sizeOf = (files: Changes["files"]) =>
  Object.entries(files).reduce((sum, [path, file]) => sum + path.length + JSON.stringify(file).length, 0);

const sameBytes = (a: Uint8Array | undefined, b: Uint8Array) => a?.length === b.length && a.every((v, i) => v === b[i]);

/** Writes the folder and the database in one transaction. */
const saveFolder = async (wiki: string, { files, changes, all, db }: Save): Promise<void> => {
  const place = storageKey(wiki, "files");
  const dbPlace = storageKey(wiki, "db");
  let newBase = false;
  const written = run("readwrite", (store) => {
    const putDb = () => {
      if (db && !sameBytes(savedDb.get(dbPlace), db)) store.put(db, dbPlace);
    };
    if (files !== undefined) {
      savedDb.delete(dbPlace);
      store.delete(splitRecords(place));
      store.put(files, place);
      putDb();
    } else if (changes) {
      const mark = store.get(place);
      // Read in this transaction, never from memory, so another tab's changes stay.
      const saved = store.get(`${place}/changes`);
      saved.onsuccess = () => {
        const record = saved.result as Changes | undefined;
        const split = mark.result === SPLIT && record;
        // New, or cleared by the browser: the database is missing too.
        if (mark.result === undefined) savedDb.delete(dbPlace);
        const merged = split && { ...record.files, ...changes };
        if (merged && sizeOf(merged) <= changesLimit(record.base)) {
          if (Object.keys(changes).length) store.put({ base: record.base, files: merged }, `${place}/changes`);
        } else {
          // The new base is this tab's whole folder, as a save of the old form wrote.
          newBase = true;
          const whole = all!();
          store.put(SPLIT, place);
          store.put(whole, `${place}/base`);
          store.put({ base: whole.length, files: {} }, `${place}/changes`);
        }
        putDb();
      };
    } else putDb();
    return () => {};
  });
  try {
    await written;
  } catch (error) {
    // Near a full disk a new base can be refused where the old form still fits.
    if (!newBase || (error as Error).name !== "QuotaExceededError") throw error;
    return saveFolder(wiki, { files: all!(), db });
  }
  if (db) savedDb.set(dbPlace, db);
};

/** Saves what changed; `secrets` holds only the changed keys. */
export const saveWiki = (wiki: string) => async (saved: Save) => {
  const { secrets, approval, files, changes, db } = saved;
  if (secrets !== undefined) await saveSecrets(secrets, idbStorage);
  // First: an approval key without its approval does no harm.
  if (approval !== undefined) await saveSealed(storageKey(wiki, "approval"), approval, idbStorage);
  if (files !== undefined || changes || db) await saveFolder(wiki, saved);
};
