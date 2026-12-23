// @vitest-environment node
import { describe, expect, it } from "vitest";
import { openSecrets, sealSecrets } from "./secret-box";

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
