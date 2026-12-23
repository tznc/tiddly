// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { openSecrets, saveSealed, saveSecrets, sealSecrets } from "./secret-box";

const memory = () => {
  const records = new Map<string, unknown>();
  return {
    records,
    get: async (key: string) => records.get(key),
    put: async (key: string, value: unknown) => void records.set(key, value),
    remove: async (key: string) => void records.delete(key),
  };
};

const SECRETS = '{"sync-user-identity":"AAEC"}';

describe("secret box", () => {
  it("stores the device keys encrypted and reads them back", async () => {
    const storage = memory();
    const sealed = await sealSecrets(SECRETS, storage);
    expect(JSON.stringify(sealed)).not.toContain("AAEC");
    expect(sealed).toMatchObject({
      iv: expect.any(Uint8Array),
      data: expect.any(ArrayBuffer),
    });
    await expect(openSecrets(sealed, storage)).resolves.toBe(SECRETS);
  });

  it("keeps a wrapping key the page cannot export", async () => {
    const storage = memory();
    await sealSecrets(SECRETS, storage);
    const key = storage.records.get("secret-key") as CryptoKey;
    expect(key.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("raw", key)).rejects.toThrow();
  });

  it("reuses the wrapping key", async () => {
    const storage = memory();
    const first = await sealSecrets(SECRETS, storage);
    const key = storage.records.get("secret-key");
    await sealSecrets(SECRETS, storage);
    expect(storage.records.get("secret-key")).toBe(key);
    await expect(openSecrets(first, storage)).resolves.toBe(SECRETS);
  });

  it("still reads keys saved before they were encrypted", async () => {
    await expect(openSecrets(SECRETS, memory())).resolves.toBe(SECRETS);
  });

  it("reads nothing without the wrapping key", async () => {
    const sealed = await sealSecrets(SECRETS, memory());
    await expect(openSecrets(sealed, memory())).resolves.toBeUndefined();
  });
});

describe("saveSecrets", () => {
  const locks = () => {
    let last: Promise<unknown> = Promise.resolve();
    return { request: vi.fn((_name: string, body: () => Promise<void>) => (last = last.then(body)) as Promise<void>) };
  };
  const saved = async (storage: ReturnType<typeof memory>) =>
    JSON.parse((await openSecrets(await storage.get("secrets"), storage)) ?? "null");

  it("changes only the keys it is given", async () => {
    const storage = memory();
    await saveSecrets('{"device":"AA","pins":"BB"}', storage, locks());
    await saveSecrets('{"pins":"CC"}', storage, locks());
    expect(await saved(storage)).toEqual({ device: "AA", pins: "CC" });
    await saveSecrets('{"device":null}', storage, locks());
    expect(await saved(storage)).toEqual({ pins: "CC" });
  });

  it("keeps the keys of two tabs that save at once", async () => {
    const storage = memory();
    const shared = locks();
    await Promise.all([saveSecrets('{"a":"AA"}', storage, shared), saveSecrets('{"b":"BB"}', storage, shared)]);
    expect(await saved(storage)).toEqual({ a: "AA", b: "BB" });
  });

  it("keeps the device keys when another tab saves an approval key at once", async () => {
    const storage = memory();
    const shared = locks();
    await Promise.all([saveSecrets('{"a":"AA"}', storage, shared), saveSealed("approval", SECRETS, storage, shared)]);
    expect(new Set(shared.request.mock.calls.map(([name]) => name)).size).toBe(1);
    expect(await saved(storage)).toEqual({ a: "AA" });
    await expect(openSecrets(await storage.get("approval"), storage)).resolves.toBe(SECRETS);
  });

  it("does not replace the saved keys when they cannot be read", async () => {
    const storage = memory();
    await saveSecrets('{"device":"AA"}', storage, locks());
    const put = vi.fn();
    const broken = { ...storage, put, get: () => Promise.reject(new Error("read failed")) };
    await expect(saveSecrets('{"pins":"BB"}', broken, locks())).rejects.toThrow("read failed");
    expect(put).not.toHaveBeenCalled();
  });
});
