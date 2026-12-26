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
        [...store.values()].filter((t) => String(t.fields.tags ?? "").includes(tag)).map((t) => String(t.fields.title)),
      // Only the two filters canvas-wiki.ts needs: drafts, and the notes that are not system ones.
      filterTiddlers: (filter: string) => {
        if (filter === "[all[tiddlers]!is[system]]")
          return [...store.keys()].filter((title) => !title.startsWith("$:/"));
        return filter === "[has[draft.of]]"
          ? [...store.keys()].filter((title) => store.get(title)?.fields["draft.of"])
          : [];
      },
      getTiddler: (title: string) => store.get(title),
      getTiddlerText: (title: string, defaultText = "") => String(store.get(title)?.fields.text ?? defaultText),
      tiddlerExists: (title: string) => store.has(title),
      getTiddlerLinks: (title: string) =>
        Array.from(String(store.get(title)?.fields.text ?? "").matchAll(/\[\[([^\]]+)\]\]/g), (m) => m[1]),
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

/**
 * Dispatches a drop carrying `data` at a client point. userEvent has no HTML5 drag and drop,
 * and jsdom has no DragEvent, so the coordinates are set on the event by hand.
 */
export const dropOn = (target: Element, data: Record<string, string>, clientX: number, clientY: number): void => {
  const event = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    clientX: { value: clientX },
    clientY: { value: clientY },
    dataTransfer: { value: { types: Object.keys(data), getData: (type: string) => data[type] ?? "" } },
  });
  target.dispatchEvent(event);
};
