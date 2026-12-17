/** A minimal in-memory `$tw` for canvas widget tests. */

export class FakeTiddler {
  fields: Record<string, unknown>;
  constructor(...parts: Array<{ fields?: Record<string, unknown> } | Record<string, unknown> | undefined>) {
    const merged: Record<string, unknown> = {};
    for (const part of parts) {
      if (!part) continue;
      Object.assign(merged, "fields" in part && part.fields ? part.fields : part);
    }
    this.fields = merged;
  }
}

export const installFakeWiki = (): Map<string, FakeTiddler> => {
  const store = new Map<string, FakeTiddler>();
  (globalThis as unknown as { $tw: unknown }).$tw = {
    Tiddler: FakeTiddler,
    wiki: {
      getTiddlersWithTag: (tag: string) =>
        [...store.values()]
          .filter((t) => String(t.fields.tags ?? "").includes(tag))
          .map((t) => String(t.fields.title)),
      getTiddler: (title: string) => store.get(title),
      getTiddlerText: (title: string, defaultText = "") => String(store.get(title)?.fields.text ?? defaultText),
      tiddlerExists: (title: string) => store.has(title),
      addTiddler: (tiddler: FakeTiddler) => {
        store.set(String(tiddler.fields.title), tiddler);
      },
      deleteTiddler: (title: string) => {
        store.delete(title);
      },
    },
  };
  return store;
};
