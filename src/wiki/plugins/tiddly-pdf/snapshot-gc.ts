/**
 * Region snapshots (`<annotation>/snapshot.png`) are deleted when the last reference to them
 * goes: their annotation is deleted, or the trash entry holding it is deleted for good. A
 * snapshot is kept while a live annotation or a trashed one names it in `pdf-snapshot`, so
 * restoring from the trash (even under a new title) keeps the image. Only snapshots whose
 * reference just went away are considered, never a sweep of all of them: during sync a
 * snapshot can arrive before its annotation.
 */
export type SnapshotInfo = { title: string; annotationOf: string };

export const snapshotsToDelete = (input: {
  /** Titles deleted in this change batch. */
  deleted: Set<string>;
  snapshots: SnapshotInfo[];
  /** `pdf-snapshot` values of live tiddlers. */
  liveRefs: Set<string>;
  /** `pdf-snapshot` values of trashed items, now and before this change. */
  trashRefs: Set<string>;
  prevTrashRefs: Set<string>;
}): string[] =>
  input.snapshots
    .filter(
      (s) => input.deleted.has(s.annotationOf) || (input.prevTrashRefs.has(s.title) && !input.trashRefs.has(s.title)),
    )
    .filter((s) => !input.liveRefs.has(s.title) && !input.trashRefs.has(s.title))
    .map((s) => s.title);

/** `pdf-snapshot` values in the trash plugin's store (`$:/TiddlyTrash`). */
export const snapshotRefsInTrash = (storeText: string): Set<string> => {
  try {
    const items =
      (JSON.parse(storeText) as { items?: Record<string, { fields?: Record<string, unknown> }> }).items ?? {};
    return new Set(
      Object.values(items)
        .map((item) => item.fields?.["pdf-snapshot"])
        .filter((ref): ref is string => typeof ref === "string" && ref !== ""),
    );
  } catch {
    return new Set();
  }
};
