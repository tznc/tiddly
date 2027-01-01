import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeIndexedDB } from "./indexeddb.fake";
import { deleteWiki, moveBrowserWiki } from "./open-wiki";
import { idbStorage, SPLIT } from "./wiki-storage";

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
