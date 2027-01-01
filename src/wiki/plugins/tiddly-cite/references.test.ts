import { describe, expect, it, vi } from "vitest";

import type { CiteItem, CslItem } from "../../bridge";
import {
  cachedIntext,
  savedReferences,
  citedKeys,
  REFERENCE_TAG,
  referenceFields,
  stripPrivateFields,
  syncReferences,
  type ReferenceWiki,
} from "./references";

const smith: CslItem = {
  id: "smith2024",
  type: "article-journal",
  title: "Spaced Repetition at Scale",
  author: [
    { family: "Smith", given: "Jane" },
    { family: "Müller", given: "Jörg" },
  ],
  issued: { "date-parts": [[2024, 3]] },
  DOI: "10.1000/xyz",
  URL: "https://example.org/smith",
  zoteroKey: "ABCD1234",
};

describe("citedKeys", () => {
  it("lists each cited key once, in order", () => {
    expect(citedKeys("See [@b; @a, p. 2] and again [-@b]; mail x@y.com")).toEqual(["b", "a"]);
  });

  it("skips keys that appear only in code", () => {
    expect(citedKeys("`[@a]` and\n```\n@b\n```\nbut [@c]")).toEqual(["c"]);
  });
});

describe("referenceFields", () => {
  it("flattens a CSL item and caches its formatted strings", () => {
    const fields = referenceFields(
      smith,
      '<span class="citation">(Smith &amp; <em>Müller</em> 2024)</span>',
      "<p>Smith, J. 2024.</p>",
      "apa.csl",
    );
    expect(fields).toEqual({
      title: "@smith2024",
      tags: REFERENCE_TAG,
      "cite-key": "smith2024",
      "cite-csl": JSON.stringify(smith),
      "cite-authors": "Smith, Jane; Müller, Jörg",
      "cite-year": "2024",
      "cite-title": "Spaced Repetition at Scale",
      "cite-doi": "10.1000/xyz",
      "cite-url": "https://example.org/smith",
      "cite-intext": "(Smith & Müller 2024)",
      "cite-entry": "<p>Smith, J. 2024.</p>",
      "cite-style": "apa.csl",
      "zotero-key": "ABCD1234",
    });
  });

  it("keeps private notes, abstracts and keywords out of the saved copy", () => {
    const item = {
      ...smith,
      note: "secret",
      annote: "secret",
      abstract: "secret",
      keyword: "secret",
    };

    const fields = referenceFields(item, "(x)", "", "");

    expect(JSON.parse(fields["cite-csl"])).toEqual(smith);
  });

  it("leaves out fields the item does not have", () => {
    const fields = referenceFields({ id: "x", type: "book", title: "T" }, "(x)", "", "");
    expect(Object.keys(fields)).not.toContain("cite-doi");
    expect(Object.keys(fields)).not.toContain("zotero-key");
    expect(fields["cite-year"]).toBe("");
  });
});

const fakeWiki = (existing: Record<string, Record<string, string>> = {}) => {
  const tiddlers = new Map(Object.entries(existing));
  const wiki: ReferenceWiki = {
    getFields: (title) => tiddlers.get(title),
    putFields: vi.fn((fields: Record<string, string>) => void tiddlers.set(fields.title, fields)),
  };
  return { wiki, tiddlers };
};

const render = vi.fn(async (groups: CiteItem[][]) => ({
  citations: groups.map((group) => `(${group[0].key})`),
  bibliography: groups.map((group) => ({
    key: group[0].key,
    html: `<p>${group[0].key}</p>`,
  })),
  missing: [],
  warning: null,
}));

describe("syncReferences", () => {
  it("creates reference tiddlers for cited keys that are in the library", async () => {
    const { wiki, tiddlers } = fakeWiki();
    await syncReferences(["smith2024", "nope"], {
      wiki,
      library: async (keys: string[]) => [smith].filter((item) => keys.includes(item.id)),
      render,
      style: "",
    });
    expect(tiddlers.get("@smith2024")?.["cite-intext"]).toBe("(smith2024)");
    expect(tiddlers.get("@smith2024")?.["cite-entry"]).toBe("<p>smith2024</p>");
    expect(tiddlers.has("@nope")).toBe(false);
  });

  it("keeps the user's notes and only writes when something changed", async () => {
    const { wiki, tiddlers } = fakeWiki();
    const deps = {
      wiki,
      library: async (keys: string[]) => [smith].filter((item) => keys.includes(item.id)),
      render,
      style: "",
    };
    await syncReferences(["smith2024"], deps);
    tiddlers.set("@smith2024", {
      ...tiddlers.get("@smith2024")!,
      text: "My notes",
      tags: `${REFERENCE_TAG} reading`,
    });
    await syncReferences(["smith2024"], deps);
    expect(wiki.putFields).toHaveBeenCalledTimes(1);

    await syncReferences(["smith2024"], {
      ...deps,
      library: async () => [{ ...smith, title: "New title" }],
    });
    expect(tiddlers.get("@smith2024")).toMatchObject({
      text: "My notes",
      tags: `${REFERENCE_TAG} reading`,
      "cite-title": "New title",
    });
  });

  const deps = {
    library: async (keys: string[]) => [smith].filter((item) => keys.includes(item.id)),
    render,
    style: "",
  };

  it("keeps the tags of the user's own @key note", async () => {
    const { wiki, tiddlers } = fakeWiki({
      "@smith2024": { title: "@smith2024", tags: "people [[book club]]", text: "My colleague" },
    });
    await syncReferences(["smith2024"], { ...deps, wiki });
    expect(tiddlers.get("@smith2024")).toMatchObject({
      tags: `people [[book club]] ${REFERENCE_TAG}`,
      text: "My colleague",
    });
  });

  it.each([
    ["a note", { "@smith2024": { fields: { title: "@smith2024" } } }],
    ["a later copy", { "@smith2024 (from trash)": { fields: { title: "@smith2024" } } }],
    ["a tree card", { Parent: { fields: { title: "Parent" }, cards: [{ title: "@smith2024" }] } }],
  ])("does not recreate %s that is in the trash", async (_name, items) => {
    const { wiki, tiddlers } = fakeWiki({
      "$:/TiddlyTrash": { title: "$:/TiddlyTrash", text: JSON.stringify({ version: 1, items }) },
    });
    await syncReferences(["smith2024"], { ...deps, wiki });
    expect(tiddlers.has("@smith2024")).toBe(false);
  });

  it("does nothing without keys", async () => {
    const library = vi.fn(async (_keys: string[]) => [smith]);
    await syncReferences([], {
      wiki: fakeWiki().wiki,
      library,
      render,
      style: "",
    });
    expect(library).not.toHaveBeenCalled();
  });
});

describe("stripPrivateFields", () => {
  const secret = {
    note: "secret",
    annote: "secret",
    abstract: "secret",
    keyword: "secret",
  };

  it("removes them from a saved copy whose source is gone, and keeps everything else", () => {
    const note = {
      title: "@smith2024",
      tags: REFERENCE_TAG,
      text: "My notes",
      modified: "20261220120000000",
    };
    const { wiki, tiddlers } = fakeWiki({
      "@smith2024": {
        ...note,
        "cite-csl": JSON.stringify({ ...smith, ...secret }),
      },
    });

    stripPrivateFields(["@smith2024"], wiki);

    expect(tiddlers.get("@smith2024")).toEqual({
      ...note,
      "cite-csl": JSON.stringify(smith),
    });
  });

  it.each([JSON.stringify(smith), '{ "id": "spaced" }', '{"note": broken', "null", ""])(
    "does not rewrite %j",
    (csl) => {
      const { wiki } = fakeWiki({ "@x": { title: "@x", tags: REFERENCE_TAG, "cite-csl": csl } });

      stripPrivateFields(["@x", "@absent"], wiki);

      expect(wiki.putFields).not.toHaveBeenCalled();
    },
  );
});

describe("stripPrivateFields on other notes", () => {
  it("leaves a note that is not a reference tiddler", () => {
    const { wiki } = fakeWiki({ mine: { title: "mine", "cite-csl": '{"note":"mine"}' } });

    stripPrivateFields(["mine"], wiki);

    expect(wiki.putFields).not.toHaveBeenCalled();
  });
});

describe("cachedIntext", () => {
  const cache: Record<string, string> = { "@lee2020": "(Lee 2020)" };
  const field = (title: string) => cache[title];

  it("uses the cached citation for a plain single-key group", () => {
    expect(cachedIntext([{ key: "lee2020" }], field)).toBe("(Lee 2020)");
  });

  it("gives up when the cache cannot express the citation", () => {
    expect(cachedIntext([{ key: "lee2020", suffix: ", p. 2" }], field)).toBeNull();
    expect(cachedIntext([{ key: "lee2020", suppressAuthor: true }], field)).toBeNull();
    expect(cachedIntext([{ key: "lee2020" }, { key: "x" }], field)).toBeNull();
    expect(cachedIntext([{ key: "unknown" }], field)).toBeNull();
  });
});

describe("savedReferences", () => {
  const tiddlers: Record<string, string> = {
    "@smith2024": JSON.stringify({ id: "smith2024", type: "book" }),
    "@broken": "{not json",
  };

  it("reads the CSL-JSON saved in @key tiddlers", () => {
    expect(savedReferences(["smith2024", "broken", "unknown"], (title) => tiddlers[title])).toEqual([
      { id: "smith2024", type: "book" },
    ]);
  });
});
