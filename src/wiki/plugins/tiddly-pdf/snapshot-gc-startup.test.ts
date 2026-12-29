import { afterEach, expect, it, vi } from "vitest";

const STORE = "$:/TiddlyTrash";
type Listener = (changes: Record<string, { deleted?: boolean }>) => void;

afterEach(() => vi.unstubAllGlobals());

it("keeps the images of trashed notes when the Trash store is damaged and then replaced", async () => {
  const images = { a: "a/snapshot.png", b: "b/snapshot.png" };
  const store = (...refs: string[]) =>
    JSON.stringify({ version: 1, items: refs.map((ref) => ({ fields: { "pdf-snapshot": ref } })) });
  let text = store(images.a, images.b);
  let changed: Listener = () => {};
  const deleted: string[] = [];
  vi.stubGlobal("$tw", {
    wiki: {
      addEventListener: (_type: string, listener: Listener) => (changed = listener),
      filterTiddlers: (filter: string) => (filter.includes("annotation-of") ? Object.values(images) : []),
      getTiddler: (title: string) => ({ fields: { "pdf-annotation-of": title.split("/")[0] } }),
      getTiddlerText: () => text,
      deleteTiddler: (title: string) => deleted.push(title),
    },
  });
  const { startup } = (await import("./snapshot-gc-startup")) as unknown as { startup: () => void };
  startup();
  const save = (next: string) => {
    text = next;
    changed({ [STORE]: {} });
  };

  save(store(images.a));
  expect(deleted).toEqual([images.b]);
  save("not json");
  save(store());
  expect(deleted).toEqual([images.b]);
});
