import { describe, expect, it, vi } from "vitest";
import {
  accountWikiUrl,
  isAccountWiki,
  moveUnsavedWiki,
  resolveWiki,
  shouldJoin,
  storageKey,
  switchToAccountWiki,
  wikiParam,
} from "./open-wiki";

const ID = "6f1c2a8e-9b3d-4c5e-8f7a-1b2c3d4e5f60";
const rows = [{ wiki_id: ID, slug: "garden", owner_username: "ada" }];
const client = (data: unknown = rows) => ({
  rpc: vi.fn(async () => ({ data, error: null })),
});

describe("wikiParam", () => {
  it("reads a wiki id or <owner>/<slug> from ?wiki=", () => {
    expect(wikiParam("")).toBeNull();
    expect(wikiParam(`?wiki=${ID}`)).toBe(ID);
    expect(wikiParam("?wiki=ada/garden")).toBe("ada/garden");
    expect(wikiParam("?wiki=nope")).toBeNull();
  });
});

describe("resolveWiki", () => {
  it("opens the unsaved wiki without a ?wiki=", async () => {
    await expect(resolveWiki(null, client())).resolves.toBe("unsaved");
  });

  it("looks up an id or <owner>/<slug> in my_wikis", async () => {
    await expect(resolveWiki(ID.toUpperCase(), client())).resolves.toBe(ID);
    const c = client();
    await expect(resolveWiki("ada/garden", c)).resolves.toBe(ID);
    expect(c.rpc).toHaveBeenCalledWith("my_wikis");
  });

  it("refuses a wiki this account cannot see", async () => {
    await expect(resolveWiki("ada/other", client())).rejects.toThrow("ada/other");
    await expect(resolveWiki("ada/other", client())).rejects.toMatchObject({ reason: "no-access" });
    await expect(resolveWiki(ID, client([]))).rejects.toMatchObject({ reason: "no-access" });
  });

  it("tells signed out from an account it cannot reach", async () => {
    const failing = (code: string) => ({ rpc: async () => ({ data: null, error: { code, message: "no" } }) });
    await expect(resolveWiki("ada/garden", null)).rejects.toThrow("Sign in");
    await expect(resolveWiki("ada/garden", null)).rejects.toMatchObject({ reason: "signed-out" });
    await expect(resolveWiki("ada/garden", failing("42501"))).rejects.toMatchObject({ reason: "signed-out" });
    await expect(resolveWiki("ada/garden", failing("PGRST303"))).rejects.toMatchObject({ reason: "signed-out" });
    await expect(resolveWiki("ada/garden", failing(""))).rejects.toMatchObject({ reason: "unreachable" });
  });
});

describe("isAccountWiki", () => {
  it("is true only for a wiki opened by its account id", () => {
    expect(isAccountWiki(ID)).toBe(true);
    expect(isAccountWiki("unsaved")).toBe(false);
    expect(isAccountWiki(`local-${ID}`)).toBe(false);
  });
});

describe("storageKey", () => {
  it("keeps the unsaved wiki's records where /try saved them", () => {
    expect(storageKey("unsaved", "files")).toBe("files");
    expect(storageKey(ID, "files")).toBe(`${ID}/files`);
    expect(storageKey(ID, "db")).toBe(`${ID}/db`);
  });

  it("keeps an approval key for each wiki, apart from the device keys", () => {
    expect(storageKey("unsaved", "approval")).toBe("approval");
    expect(storageKey(ID, "approval")).toBe(`${ID}/approval`);
  });

  it("shares the device keys across wikis", () => {
    expect(storageKey(ID, "secrets")).toBe("secrets");
  });
});

describe("moveUnsavedWiki", () => {
  it("moves the unsaved wiki under its account id and clears it", async () => {
    const records = new Map<string, unknown>([
      ["files", "{}"],
      ["db", new Uint8Array([1])],
      ["approval", "sealed"],
      ["secrets", "{}"],
    ]);
    const storage = {
      get: async (key: string) => records.get(key),
      put: async (key: string, value: unknown) => void records.set(key, value),
      remove: async (key: string) => void records.delete(key),
    };
    await moveUnsavedWiki(storage, ID);
    expect([...records.keys()].sort()).toEqual(["secrets", `${ID}/approval`, `${ID}/db`, `${ID}/files`].sort());
  });
});

describe("accountWikiUrl", () => {
  it("prefers the <owner>/<slug> address, else the id", async () => {
    await expect(accountWikiUrl(ID, client())).resolves.toBe("/app/?wiki=ada/garden");
    await expect(accountWikiUrl(ID, client([{ ...rows[0], owner_username: null }]))).resolves.toBe(`/app/?wiki=${ID}`);
  });
});

describe("switchToAccountWiki", () => {
  it("moves the wiki first, then opens the account wiki's address", async () => {
    const calls: string[] = [];
    await switchToAccountWiki(
      ID,
      async (id) => void calls.push(`move ${id}`),
      client(),
      async (url) => void calls.push(`go ${url}`),
    );
    expect(calls).toEqual([`move ${ID}`, "go /app/?wiki=ada/garden"]);
  });
});

describe("shouldJoin", () => {
  const ready = { signedIn: true, keysReady: true, linkedWikiId: null };
  it("joins an account wiki this browser has not linked yet", () => {
    expect(shouldJoin(ID, ready)).toBe(true);
    expect(shouldJoin(ID, { ...ready, linkedWikiId: ID })).toBe(false);
    expect(shouldJoin(ID, { ...ready, keysReady: false })).toBe(false);
    expect(shouldJoin("unsaved", ready)).toBe(false);
    expect(shouldJoin(ID, null)).toBe(false);
  });
});
