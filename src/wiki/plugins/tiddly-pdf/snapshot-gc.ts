//@ lean-module snapshot-gc

/**
 * Region snapshots (`<annotation>/snapshot.png`) are deleted when the last reference to them
 * goes: their annotation is deleted, or the trash entry holding it is deleted for good. A
 * snapshot is kept while a live annotation or a trashed one names it in `pdf-snapshot`, so
 * restoring from the trash (even under a new title) keeps the image. Only snapshots whose
 * reference just went away are considered, never a sweep of all of them: during sync a
 * snapshot can arrive before its annotation.
 */
export type SnapshotInfo = { title: string; annotationOf: string };

const unreferenced = (
  snapshots: SnapshotInfo[],
  deleted: Set<string>,
  liveRefs: Set<string>,
  trashRefs: Set<string>,
  prevTrashRefs: Set<string>,
): string[] => {
  //@ verify
  //@ ensures forall(t: string, \result.includes(t) ==> !liveRefs.has(t) && !trashRefs.has(t))
  //@ ensures forall(t: string, \result.includes(t) ==> exists(s: SnapshotInfo, snapshots.includes(s) && s.title === t && (deleted.has(s.annotationOf) || prevTrashRefs.has(t))))
  //@ ensures forall(s: SnapshotInfo, snapshots.includes(s) && (deleted.has(s.annotationOf) || prevTrashRefs.has(s.title)) && !liveRefs.has(s.title) && !trashRefs.has(s.title) ==> \result.includes(s.title))
  return snapshots
    .filter((s) => deleted.has(s.annotationOf) || (prevTrashRefs.has(s.title) && !trashRefs.has(s.title)))
    .filter((s) => !liveRefs.has(s.title) && !trashRefs.has(s.title))
    .map((s) => s.title);
};

export const snapshotsToDelete = (input: {
  /** Titles deleted in this change batch. */
  deleted: Set<string>;
  snapshots: SnapshotInfo[];
  /** `pdf-snapshot` values of live tiddlers. */
  liveRefs: Set<string>;
  /** `pdf-snapshot` values of trashed items, now and before this change. */
  trashRefs: Set<string>;
  prevTrashRefs: Set<string>;
}): string[] => unreferenced(input.snapshots, input.deleted, input.liveRefs, input.trashRefs, input.prevTrashRefs);

type Fields = Record<string, unknown>;

/**
 * `pdf-snapshot` values in the trash plugin's store (`$:/TiddlyTrash`): those of the notes, and of the
 * cards and unsaved drafts that went with them. Null when the store cannot be read.
 */
export const snapshotRefsInTrash = (storeText: string): Set<string> | null => {
  if (!storeText.trim()) return new Set();
  try {
    const { items } = JSON.parse(storeText) as {
      items: Record<string, { fields?: Fields; cards?: Fields[]; draft?: Fields }>;
    };
    return new Set(
      Object.values(items)
        .flatMap(({ fields, cards = [], draft }) => [fields, ...cards, draft])
        .map((fields) => fields?.["pdf-snapshot"])
        .filter((ref): ref is string => typeof ref === "string" && ref !== ""),
    );
  } catch {
    return null;
  }
};
