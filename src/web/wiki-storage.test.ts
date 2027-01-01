import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeIndexedDB } from "./indexeddb.fake";
import { deleteWiki, moveBrowserWiki } from "./open-wiki";
import { changesLimit, idbStorage, loadSaved, SPLIT, type Save, saveWiki } from "./wiki-storage";

const A = { "tiddlers/A.tid": "title: A", "files/a.png": { base64: "AAEC" } };

let db: ReturnType<typeof fakeIndexedDB>;
beforeEach(() => {
  db = fakeIndexedDB();
  vi.stubGlobal("indexedDB", db.factory);
  vi.stubGlobal("IDBKeyRange", db.keyRange);
});

const split = (key: string, files: Record<string, unknown>, changes: Record<string, unknown> = {}) => {
  db.records.set(key, SPLIT);
  db.records.set(`${key}/base`, JSON.stringify(files));
  db.records.set(`${key}/changes`, { base: JSON.stringify(files).length, files: changes });
};

const keys = () => [...db.records.keys()].sort();

describe("idbStorage with a base and its changes", () => {
  it("reads a split wiki as the folder it holds, and no other wiki's files", async () => {
    split("files", A);
    split("local-a/files", { "tiddlers/B.tid": "title: B" });
    expect(JSON.parse((await idbStorage.get("files")) as string)).toEqual(A);
    expect(JSON.parse((await idbStorage.get("local-a/files")) as string)).toEqual({ "tiddlers/B.tid": "title: B" });
  });

  it("applies the changes to the base, removals too", async () => {
    split("files", A, { "tiddlers/A.tid": null, "tiddlers/B.tid": "title: B" });
    expect(JSON.parse((await idbStorage.get("files")) as string)).toEqual({
      "files/a.png": A["files/a.png"],
      "tiddlers/B.tid": "title: B",
    });
  });

  it("keeps the changes beside a base it cannot read, and the mark when there is no base", async () => {
    split("files", A, { "tiddlers/B.tid": "title: B" });
    db.records.set("files/base", "{damaged");
    await expect(idbStorage.get("files")).resolves.toBe('{damaged\n{"tiddlers/B.tid":"title: B"}');
    db.records.delete("files/base");
    await expect(idbStorage.get("files")).resolves.toBe(SPLIT);
  });

  it("says whether a wiki is kept here without reading its files", async () => {
    split("files", A);
    const read = vi.spyOn(JSON, "stringify");
    await expect(idbStorage.has?.("files")).resolves.toBe(true);
    await expect(idbStorage.has?.("local-a/files")).resolves.toBe(false);
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
  });

  it("reads a folder kept in one record as it is", async () => {
    db.records.set("files", "{not json");
    await expect(idbStorage.get("files")).resolves.toBe("{not json");
    await expect(idbStorage.get("local-a/files")).resolves.toBeUndefined();
  });

  it("leaves no base or changes behind a whole folder, so no deleted note comes back", async () => {
    split("files", A);
    await idbStorage.put("files", '{"tiddlers/C.tid":"title: C"}');
    expect(keys()).toEqual(["files"]);
    await expect(idbStorage.get("files")).resolves.toBe('{"tiddlers/C.tid":"title: C"}');
  });

  it("moves and deletes a split wiki whole, never another wiki", async () => {
    split("files", A);
    split("local-a/files", A);
    await moveBrowserWiki(idbStorage, "unsaved", "w-1");
    expect(keys().filter((key) => !key.startsWith("local-a/"))).toEqual(["w-1/files"]);
    expect(JSON.parse(db.records.get("w-1/files") as string)).toEqual(A);
    await deleteWiki(idbStorage, "local-a");
    expect(keys()).toEqual(["w-1/files"]);
  });

  it("keeps the old records when a write does not commit", async () => {
    split("files", A);
    const before = new Map(db.records);
    db.failNextCommit("QuotaExceededError");
    await expect(idbStorage.put("files", "{}")).rejects.toMatchObject({ name: "QuotaExceededError" });
    expect(db.records).toEqual(before);
  });

  it("keeps the old records when the browser refuses a value at once", async () => {
    split("files", A);
    const before = new Map(db.records);
    db.refuseNextPut("DataCloneError");
    await expect(idbStorage.put("files", "{}")).rejects.toMatchObject({ name: "DataCloneError" });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(db.records).toEqual(before);
  });
});

const note = (i: number) => [`tiddlers/Note ${i}.tid`, `title: Note ${i}\n\n${"text ".repeat(20)}`] as const;
const wikiOf = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => note(i)));
const stored = async (key = "files") => JSON.parse((await idbStorage.get(key)) as string);
const written = () => db.writes.map(({ key }) => key);
const save = saveWiki("unsaved");

const changed = (all: Record<string, unknown>, changes: NonNullable<Save["changes"]>): Save => ({
  changes,
  all: () => JSON.stringify(all),
  db: new Uint8Array([1, 2, 3]),
});

describe("saveWiki", () => {
  it.each([10, 1000, 5000])("writes only the changes for one changed note among %i", async (count) => {
    const files = wikiOf(count);
    await save(changed(files, {}));
    db.writes.length = 0;
    const [path, text] = [note(1)[0], "title: Note 1\n\nmore"];
    await save(changed({ ...files, [path]: text }, { [path]: text }));
    expect(written()).toEqual(["files/changes"]);
    expect(db.writes[0].bytes).toBeLessThan(150);
    expect((await stored())[path]).toBe(text);
  });

  it("writes the database only when it changed", async () => {
    await save(changed(A, {}));
    db.writes.length = 0;
    await save(changed(A, {}));
    await save({ ...changed(A, {}), db: new Uint8Array([1, 2, 4]) });
    expect(written()).toEqual(["db"]);
  });

  it("saves the old form when there is no space for a new base", async () => {
    db.records.set("files", JSON.stringify(A));
    db.failNextCommit("QuotaExceededError");
    const next = { ...A, "tiddlers/B.tid": "title: B" };
    await save(changed(next, { "tiddlers/B.tid": "title: B" }));
    expect(db.records.get("files")).toBe(JSON.stringify(next));
    expect(keys()).toEqual(["db", "files"]);
  });

  it("leaves the database it loaded out of the save that moves an old wiki over", async () => {
    db.records.set("local-old/files", JSON.stringify(A));
    db.records.set("local-old/db", new Uint8Array([1, 2, 3]));
    await loadSaved("local-old")("db");
    await saveWiki("local-old")(changed(A, {}));
    expect(written()).not.toContain("local-old/db");
    expect(db.records.get("local-old/files")).toBe(SPLIT);
  });

  it("deletes, renames and creates the same path again, across a new base", async () => {
    const big = "x".repeat(changesLimit(0));
    split("files", A);
    await save(changed({}, { "tiddlers/A.tid": null, "tiddlers/B.tid": "title: B" }));
    await expect(stored()).resolves.toEqual({ "files/a.png": A["files/a.png"], "tiddlers/B.tid": "title: B" });
    const all = { "tiddlers/B.tid": big };
    await save(changed(all, { "files/a.png": null, "tiddlers/B.tid": big }));
    expect(db.records.get("files/changes")).toEqual({ base: JSON.stringify(all).length, files: {} });
    await expect(stored()).resolves.toEqual(all);
    await save(changed({}, { "tiddlers/A.tid": "title: A again", "tiddlers/B.tid": null }));
    await expect(stored()).resolves.toEqual({ "tiddlers/A.tid": "title: A again" });
  });

  it("keeps the changes another tab saved", async () => {
    split("files", A, { "tiddlers/Other.tid": "title: Other" });
    await save(changed(A, { "tiddlers/B.tid": "title: B" }));
    await expect(stored()).resolves.toMatchObject({
      "tiddlers/Other.tid": "title: Other",
      "tiddlers/B.tid": "title: B",
    });
  });

  it("appends the changes to the base for a core that reads them so", async () => {
    split("files", A, { "tiddlers/A.tid": null, "tiddlers/B.tid": "title: B" });
    const text = (await loadSaved("unsaved")("files", true)) as string;
    expect(text.startsWith(JSON.stringify(A).slice(0, -1))).toBe(true);
    expect(JSON.parse(text)).toEqual({ ...A, "tiddlers/A.tid": null, "tiddlers/B.tid": "title: B" });
  });

  it("splits a wiki kept in one record, with nothing lost", async () => {
    db.records.set("files", JSON.stringify(A));
    db.records.set("approval", "sealed");
    const next = { ...A, "tiddlers/B.tid": "title: B" };
    await save(changed(next, { "tiddlers/B.tid": "title: B" }));
    expect(db.records.get("files")).toBe(SPLIT);
    await expect(stored()).resolves.toEqual(next);
    expect(db.records.get("approval")).toBe("sealed");
  });

  it("writes every file again when the browser cleared the storage", async () => {
    await save(changed(A, {}));
    db.records.clear();
    await save(changed(A, {}));
    await expect(stored()).resolves.toEqual(A);
    await expect(loadSaved("unsaved")("db")).resolves.toEqual(new Uint8Array([1, 2, 3]));
  });

  it.each([
    ["a change", "x", "QuotaExceededError"],
    ["a new base", "x".repeat(changesLimit(0)), "UnknownError"],
  ])("keeps the wiki as it was when %s does not commit", async (_, text, error) => {
    split("files", A);
    const before = new Map(db.records);
    db.failNextCommit(error);
    await expect(save(changed(A, { "tiddlers/B.tid": text }))).rejects.toMatchObject({ name: error });
    expect(db.records).toEqual(before);
  });
});
