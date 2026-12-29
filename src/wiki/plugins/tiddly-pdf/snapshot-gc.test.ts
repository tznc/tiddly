import { describe, expect, it } from "vitest";
import { snapshotRefsInTrash, snapshotsToDelete } from "./snapshot-gc";

const snap = (annotation: string) => ({ title: `${annotation}/snapshot.png`, annotationOf: annotation });

describe("snapshotsToDelete", () => {
  const base = {
    deleted: new Set<string>(),
    snapshots: [snap("P/annotation/1"), snap("P/annotation/2")],
    liveRefs: new Set<string>(),
    trashRefs: new Set<string>(),
    prevTrashRefs: new Set<string>(),
  };

  it("deletes the snapshot of a deleted annotation", () => {
    expect(snapshotsToDelete({ ...base, deleted: new Set(["P/annotation/1"]) })).toEqual([
      "P/annotation/1/snapshot.png",
    ]);
  });

  it("keeps it while the annotation sits in the trash, or after a restore under a new title", () => {
    const deleted = new Set(["P/annotation/1"]);
    expect(snapshotsToDelete({ ...base, deleted, trashRefs: new Set(["P/annotation/1/snapshot.png"]) })).toEqual([]);
    expect(snapshotsToDelete({ ...base, deleted, liveRefs: new Set(["P/annotation/1/snapshot.png"]) })).toEqual([]);
  });

  it("deletes it once the trash entry is deleted for good", () => {
    expect(snapshotsToDelete({ ...base, prevTrashRefs: new Set(["P/annotation/2/snapshot.png"]) })).toEqual([
      "P/annotation/2/snapshot.png",
    ]);
  });

  it("leaves snapshots alone when nothing that referenced them changed (e.g. mid-sync)", () => {
    expect(snapshotsToDelete({ ...base, deleted: new Set(["Unrelated"]) })).toEqual([]);
  });
});

describe("snapshotRefsInTrash", () => {
  it("reads pdf-snapshot from trashed items", () => {
    const store = JSON.stringify({
      version: 1,
      items: { a: { fields: { "pdf-snapshot": "S1" }, trashedAt: "" }, b: { fields: { title: "b" }, trashedAt: "" } },
    });
    expect(snapshotRefsInTrash(store)).toEqual(new Set(["S1"]));
    expect(snapshotRefsInTrash("")).toEqual(new Set());
  });

  it("reads it from the cards and the unsaved draft that went with a note", () => {
    const item = { fields: { title: "a" }, cards: [{ "pdf-snapshot": "S1" }], draft: { "pdf-snapshot": "S2" } };
    expect(snapshotRefsInTrash(JSON.stringify({ version: 1, items: { a: item } }))).toEqual(new Set(["S1", "S2"]));
  });

  it("tells a damaged store from an empty one", () => {
    expect(snapshotRefsInTrash("not json")).toBeNull();
    expect(snapshotRefsInTrash('{"version":1}')).toBeNull();
  });
});
