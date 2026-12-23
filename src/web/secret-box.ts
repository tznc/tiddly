// Encrypts this browser's device keys before they go to IndexedDB, with an
// AES-GCM key the page cannot export. It keeps the keys out of plain
// IndexedDB dumps and extensions that read storage; it does not stop script
// running in the page, which can still ask the browser to decrypt.
import type { Storage } from "./open-wiki";

const KEY = "secret-key";
const KEYS_LOCK = "tiddly-device-keys";

export type Sealed = { iv: Uint8Array; data: ArrayBuffer };

const wrappingKey = async (storage: Storage, create: boolean) => {
  const saved = (await storage.get(KEY)) as CryptoKey | undefined;
  if (saved || !create) return saved;
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  await storage.put(KEY, key);
  return key;
};

export const sealSecrets = async (secrets: string, storage: Storage): Promise<Sealed> => {
  const key = (await wrappingKey(storage, true))!;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(secrets));
  return { iv, data };
};

/** The device keys from a saved record; plain JSON from before they were
 * encrypted reads as is. Undefined when they cannot be decrypted. */
export const openSecrets = async (record: unknown, storage: Storage) => {
  if (typeof record === "string") return record;
  const sealed = record as Sealed | undefined;
  if (!sealed?.iv || !sealed.data) return undefined;
  const key = await wrappingKey(storage, false);
  if (!key) return undefined;
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: sealed.iv }, key, sealed.data);
    return new TextDecoder().decode(plain);
  } catch {
    return undefined;
  }
};

type Locks = { request: (name: string, body: () => Promise<void>) => Promise<void> };

/** Seals and saves one record. It takes the device keys' lock: two tabs that make
 * the wrapping key at once would each seal with their own, and one would be lost. */
export const saveSealed = (key: string, record: string, storage: Storage, locks: Locks = navigator.locks) =>
  locks.request(KEYS_LOCK, async () => storage.put(key, await sealSecrets(record, storage)));

/** Applies `changes` (JSON: changed keys, null for removed ones) to the saved
 * device keys. Tabs share that record, so one lock covers the read and the write. */
export const saveSecrets = (changes: string, storage: Storage, locks: Locks = navigator.locks) =>
  locks.request(KEYS_LOCK, async () => {
    const saved = (await openSecrets(await storage.get("secrets"), storage)) ?? "{}";
    const keys = Object.entries({ ...JSON.parse(saved), ...JSON.parse(changes) }).filter(([, value]) => value !== null);
    await storage.put("secrets", await sealSecrets(JSON.stringify(Object.fromEntries(keys)), storage));
  });
