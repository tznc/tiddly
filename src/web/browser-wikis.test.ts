import { describe, expect, it, vi } from "vitest";
import {
  addBrowserWiki,
  browserWikiName,
  browserWikis,
  browserWikiUrl,
  hasBrowserWiki,
  listedWikis,
  removeBrowserWiki,
  renameBrowserWiki,
  titleNewWiki,
} from "./browser-wikis";

const ID = "6f1c2a8e-9b3d-4c5e-8f7a-1b2c3d4e5f60";
const memory = (initial?: string) => {
  const items = new Map<string, string>();
  if (initial !== undefined) items.set("tiddly:browser-wikis", initial);
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
};

describe("browserWikis", () => {
  it("always lists the unsaved wiki first", () => {
    expect(browserWikis(memory())).toEqual([{ id: "unsaved", name: "Unsaved wiki" }]);
  });

  it("ignores a registry it cannot read", () => {
    expect(browserWikis(memory("not json"))).toHaveLength(1);
    expect(browserWikis(memory('{"id":1}'))).toHaveLength(1);
  });
});

describe("addBrowserWiki", () => {
  it("adds a local-<uuid> wiki under its name and lists it", () => {
    const store = memory();
    expect(addBrowserWiki(store, "  Recipes ", ID)).toBe(`local-${ID}`);
    expect(browserWikis(store)).toEqual([
      { id: "unsaved", name: "Unsaved wiki" },
      { id: `local-${ID}`, name: "Recipes" },
    ]);
    expect(browserWikiName(store, `local-${ID}`)).toBe("Recipes");
  });

  it("names a wiki with no name", () => {
    const store = memory();
    addBrowserWiki(store, " ", ID);
    expect(browserWikiName(store, `local-${ID}`)).toBe("New wiki");
  });
});

describe("renameBrowserWiki", () => {
  it("keeps the list in step with the wiki's title, the unsaved wiki's too", () => {
    const store = memory();
    const id = addBrowserWiki(store, "Recipes", ID);
    renameBrowserWiki(store, id, "Trips");
    renameBrowserWiki(store, "unsaved", "Garden");
    expect(browserWikis(store)).toEqual([
      { id: "unsaved", name: "Garden" },
      { id, name: "Trips" },
    ]);
  });

  it("does not bring back a wiki that is no longer on the list", () => {
    const store = memory();
    renameBrowserWiki(store, `local-${ID}`, "My wiki");
    expect(browserWikis(store)).toHaveLength(1);
  });
});

describe("listedWikis", () => {
  const records = (...keys: string[]) => ({ get: async (key: string) => (keys.includes(key) ? "{}" : undefined) });
  const names = async (activeId: string, ...keys: string[]) => {
    const store = memory();
    addBrowserWiki(store, "Recipes", ID);
    return (await listedWikis(store, records(...keys), activeId)).map((w) => w.name);
  };

  it("lists the unsaved wiki while it is open or has notes", async () => {
    await expect(names("unsaved")).resolves.toEqual(["Unsaved wiki", "Recipes"]);
    await expect(names(ID, "files")).resolves.toEqual(["Unsaved wiki", "Recipes"]);
  });

  it("still lists every wiki when the browser's storage cannot be read", async () => {
    const broken = { get: () => Promise.reject(new Error("closed")) };
    await expect(listedWikis(memory(), broken, ID)).resolves.toHaveLength(1);
  });

  it("leaves it out once it is saved to an account", async () => {
    await expect(names(ID, `${ID}/files`)).resolves.toEqual(["Recipes"]);
  });
});

describe("removeBrowserWiki", () => {
  it("drops the wiki from the registry", () => {
    const store = memory();
    const id = addBrowserWiki(store, "Recipes", ID);
    removeBrowserWiki(store, id);
    expect(browserWikis(store)).toHaveLength(1);
    expect(browserWikiName(store, id)).toBeUndefined();
  });
});

describe("browserWikiUrl", () => {
  it("opens the unsaved wiki at the site's base and others by ?wiki=", () => {
    vi.stubEnv("BASE_URL", "/somewhere/");
    expect(browserWikiUrl("unsaved")).toBe("/somewhere/");
    expect(browserWikiUrl(`local-${ID}`)).toBe(`/somewhere/?wiki=local-${ID}`);
    vi.unstubAllEnvs();
  });
});

describe("hasBrowserWiki", () => {
  const records = (...keys: string[]) => ({ get: async (key: string) => (keys.includes(key) ? "{}" : undefined) });

  it("knows a wiki on the list, or one whose notes are stored", async () => {
    const store = memory();
    const id = addBrowserWiki(store, "Recipes", ID);
    await expect(hasBrowserWiki(id, store, records())).resolves.toBe(true);
    await expect(hasBrowserWiki(id, memory(), records(`${id}/files`))).resolves.toBe(true);
    await expect(hasBrowserWiki(id.toUpperCase(), store, records())).resolves.toBe(true);
  });

  it("does not know a local- wiki from another browser, or one moved to an account", async () => {
    await expect(hasBrowserWiki(`local-${ID}`, memory(), records(`${ID}/files`))).resolves.toBe(false);
  });

  it("leaves the unsaved wiki and account wikis to open as usual", async () => {
    await expect(hasBrowserWiki(null, memory(), records())).resolves.toBe(true);
    await expect(hasBrowserWiki(ID, memory(), records())).resolves.toBe(true);
    await expect(hasBrowserWiki("ada/garden", memory(), records())).resolves.toBe(true);
  });
});

describe("titleNewWiki", () => {
  it("sets $:/SiteTitle to the wiki's name", () => {
    const invoke = vi.fn(() => "null");
    titleNewWiki({ invoke }, "Recipes");
    expect(invoke).toHaveBeenCalledWith(
      "tw_put_tiddler",
      JSON.stringify({ title: "$:/SiteTitle", fields: { title: "$:/SiteTitle", text: "Recipes" } }),
    );
  });
});
