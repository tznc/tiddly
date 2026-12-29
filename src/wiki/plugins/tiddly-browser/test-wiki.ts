/** A minimal in-memory `$tw` for the browser's tests. */
import { FakeTiddler } from "../tiddly-canvas/test-wiki";

type Fields = Record<string, unknown>;

export const installWiki = (): Map<string, FakeTiddler> => {
  const store = new Map<string, FakeTiddler>();
  const add = (tiddler: FakeTiddler | Fields) => {
    const made = tiddler instanceof FakeTiddler ? tiddler : new FakeTiddler(tiddler);
    store.set(String(made.fields.title), made);
  };
  const wiki = {
    // The only filter the plugin uses: notes with a reference in their text.
    filterTiddlers: () => [...store.keys()].filter((title) => String(store.get(title)?.fields.text).includes(":~:")),
    getTiddler: (title: string) => store.get(title),
    getTiddlerText: (title: string, fallback = "") => (store.get(title)?.fields.text as string) ?? fallback,
    getTiddlerList: (title: string) => (store.get(title)?.fields.list as string[]) ?? [],
    addTiddler: add,
    addToHistory: () => {},
    deleteTiddler: (title: string) => store.delete(title),
    findDraft: (title: string) => [...store.keys()].find((key) => store.get(key)?.fields["draft.of"] === title),
    generateNewTitle: (title: string) => {
      let free = title;
      for (let n = 1; store.has(free); n++) free = `${title} ${n}`;
      return free;
    },
    getCreationFields: () => ({ created: "1" }),
    getModificationFields: () => ({ modified: "2" }),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const syncer = { tiddlerInfo: { "$:/StoryList": {} } };
  (globalThis as unknown as { $tw: unknown }).$tw = { Tiddler: FakeTiddler, wiki, syncer };
  return store;
};
