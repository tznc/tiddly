import { describe, expect, it, vi } from "vitest";
import {
  accountWikiUrl,
  isBrowserWiki,
  moveBrowserWiki,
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
    expect(wikiParam(`?wiki=local-${ID}`)).toBe(`local-${ID}`);
    expect(wikiParam("?wiki=local-nope")).toBeNull();
  });
});

describe("resolveWiki", () => {
  it("opens the unsaved wiki without a ?wiki=", async () => {
    await expect(resolveWiki(null, client())).resolves.toBe("unsaved");
  });

  it("takes an id as is and looks up <owner>/<slug> in my_wikis", async () => {
    await expect(resolveWiki(ID, client())).resolves.toBe(ID);
    const c = client();
    await expect(resolveWiki("ada/garden", c)).resolves.toBe(ID);
    expect(c.rpc).toHaveBeenCalledWith("my_wikis");
  });

  it("opens a browser wiki without asking the account", async () => {
    const c = client();
    await expect(resolveWiki(`local-${ID.toUpperCase()}`, null)).resolves.toBe(`local-${ID}`);
    expect(c.rpc).not.toHaveBeenCalled();
  });

  it("refuses a wiki this account cannot see", async () => {
    await expect(resolveWiki("ada/other", client())).rejects.toThrow(
      "ada/other",
    );
    await expect(resolveWiki("ada/garden", null)).rejects.toThrow("Sign in");
  });
});

describe("storageKey", () => {
  it("keeps the unsaved wiki's records where /try saved them", () => {
    expect(storageKey("unsaved", "files")).toBe("files");
    expect(storageKey(ID, "files")).toBe(`${ID}/files`);
    expect(storageKey(ID, "db")).toBe(`${ID}/db`);
  });

  it("shares the device keys across wikis", () => {
    expect(storageKey(ID, "secrets")).toBe("secrets");
  });
});

describe("isBrowserWiki", () => {
  it("is the unsaved wiki or a local- wiki, not an account wiki", () => {
    expect(isBrowserWiki("unsaved")).toBe(true);
    expect(isBrowserWiki(`local-${ID}`)).toBe(true);
    expect(isBrowserWiki(ID)).toBe(false);
  });
});

describe("moveBrowserWiki", () => {
  it("moves the unsaved wiki under its account id and clears it", async () => {
    const records = new Map<string, unknown>([
      ["files", "{}"],
      ["db", new Uint8Array([1])],
      ["secrets", "{}"],
    ]);
    const storage = {
      get: async (key: string) => records.get(key),
      put: async (key: string, value: unknown) => void records.set(key, value),
      remove: async (key: string) => void records.delete(key),
    };
    await moveBrowserWiki(storage, "unsaved", ID);
    expect([...records.keys()].sort()).toEqual(
      ["secrets", `${ID}/db`, `${ID}/files`].sort(),
    );
  });

  it("moves a local- wiki's records too", async () => {
    const records = new Map<string, unknown>([[`local-${ID}/files`, "{}"]]);
    const storage = {
      get: async (key: string) => records.get(key),
      put: async (key: string, value: unknown) => void records.set(key, value),
      remove: async (key: string) => void records.delete(key),
    };
    await moveBrowserWiki(storage, `local-${ID}`, ID);
    expect([...records.keys()]).toEqual([`${ID}/files`]);
  });
});

describe("accountWikiUrl", () => {
  it("prefers the <owner>/<slug> address, else the id", async () => {
    await expect(accountWikiUrl(ID, client())).resolves.toBe(
      "/app/?wiki=ada/garden",
    );
    await expect(
      accountWikiUrl(ID, client([{ ...rows[0], owner_username: null }])),
    ).resolves.toBe(`/app/?wiki=${ID}`);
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
    expect(shouldJoin(`local-${ID}`, ready)).toBe(false);
    expect(shouldJoin(ID, null)).toBe(false);
  });
});
