import { describe, expect, it, vi } from "vitest";
import {
  accountWikis,
  accountWikiUrl,
  deleteWiki,
  isAccountWiki,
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

describe("accountWikis", () => {
  it("lists the account's wikis by name, each with its address", async () => {
    const c = client([
      { wiki_id: ID, slug: "trips", name: null, owner_username: null },
      { wiki_id: "2", slug: "garden", name: "Garden", owner_username: "ada" },
    ]);
    await expect(accountWikis(c)).resolves.toEqual([
      { id: "2", name: "Garden", url: "/?wiki=ada/garden" },
      { id: ID, name: "trips", url: `/?wiki=${ID}` },
    ]);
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

  it("opens a browser wiki without asking the account", async () => {
    const c = client();
    await expect(resolveWiki(`local-${ID.toUpperCase()}`, null)).resolves.toBe(`local-${ID}`);
    expect(c.rpc).not.toHaveBeenCalled();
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
  it("keeps the unsaved wiki's records where it kept them before account wikis", () => {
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
      ["approval", "sealed"],
      ["secrets", "{}"],
    ]);
    const storage = {
      get: async (key: string) => records.get(key),
      put: async (key: string, value: unknown) => void records.set(key, value),
      remove: async (key: string) => void records.delete(key),
    };
    await moveBrowserWiki(storage, "unsaved", ID);
    expect([...records.keys()].sort()).toEqual(["secrets", `${ID}/approval`, `${ID}/db`, `${ID}/files`].sort());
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

  it("keeps the browser wiki whole when a record cannot be copied", async () => {
    const records = new Map<string, unknown>([
      ["files", "{}"],
      ["db", "outbox"],
    ]);
    const storage = {
      get: async (key: string) => records.get(key),
      put: async (key: string, value: unknown) => {
        if (key.endsWith("db")) throw new Error("storage is full");
        records.set(key, value);
      },
      remove: async (key: string) => void records.delete(key),
    };
    await expect(moveBrowserWiki(storage, "unsaved", ID)).rejects.toThrow("storage is full");
    expect(records.get("files")).toBe("{}");
    expect(records.get("db")).toBe("outbox");
  });
});

describe("deleteWiki", () => {
  it("removes one wiki's notes and its sync records, never the keys or another wiki", async () => {
    const records = new Set(["files", "db", "secrets", "local-a/files", "local-a/approval", "local-a/db"]);
    const storage = { remove: async (key: string) => void records.delete(key) };
    await deleteWiki(storage, "local-a");
    expect([...records]).toEqual(["files", "db", "secrets"]);
    await deleteWiki(storage, "unsaved");
    expect([...records]).toEqual(["secrets"]);
  });
});

describe("accountWikiUrl", () => {
  it("prefers <owner>/<slug> and falls back to the id, under the site's base", async () => {
    vi.stubEnv("BASE_URL", "/somewhere/");
    const offline = {
      rpc: async () => {
        throw new Error("offline");
      },
    };
    await expect(accountWikiUrl(ID, client())).resolves.toBe("/somewhere/?wiki=ada/garden");
    await expect(accountWikiUrl(ID, client([{ ...rows[0], owner_username: null }]))).resolves.toBe(
      `/somewhere/?wiki=${ID}`,
    );
    await expect(accountWikiUrl(ID, offline)).resolves.toBe(`/somewhere/?wiki=${ID}`);
    vi.unstubAllEnvs();
  });
});

describe("switchToAccountWiki", () => {
  const steps = (move: () => Promise<void>) => {
    const done: string[] = [];
    const step = (name: string) => () => void done.push(name);
    const run = switchToAccountWiki(
      ID,
      { move: () => move().then(step("move")), forget: step("forget"), go: step("go") },
      client(),
    );
    return { done, run };
  };

  it("moves the records, then takes the wiki off the browser's list, then opens its address", async () => {
    const { done, run } = steps(async () => {});
    await run;
    expect(done).toEqual(["move", "forget", "go"]);
  });

  it("keeps the wiki on the browser's list when its records could not move", async () => {
    const { done, run } = steps(async () => {
      throw new Error("storage is full");
    });
    await expect(run).rejects.toThrow("storage is full");
    expect(done).toEqual([]);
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
