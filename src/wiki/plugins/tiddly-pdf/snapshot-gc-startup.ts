/** Startup module: deletes region snapshots once nothing references them (see `snapshot-gc.ts`). */
import { TRASH_STORE_TITLE } from "../tiddly-trash/trash-core";
import { snapshotRefsInTrash, snapshotsToDelete } from "./snapshot-gc";

declare const exports: Record<string, unknown>;
declare const $tw: {
  browser?: boolean;
  wiki: {
    addEventListener(type: "change", listener: (changes: Record<string, { deleted?: boolean }>) => void): void;
    filterTiddlers(filter: string): string[];
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string, fallback?: string): string | undefined;
    deleteTiddler(title: string): void;
  };
};

const trashRefs = () => snapshotRefsInTrash($tw.wiki.getTiddlerText(TRASH_STORE_TITLE, "") ?? "");

exports.name = "tiddly-pdf-snapshot-gc";
exports.after = ["startup"];
exports.synchronous = true;
exports.startup = () => {
  let prevTrashRefs = trashRefs() ?? new Set<string>();
  let wasDamaged = false;
  $tw.wiki.addEventListener("change", (changes) => {
    const deleted = new Set(Object.keys(changes).filter((title) => changes[title].deleted));
    const storeChanged = Boolean(changes[TRASH_STORE_TITLE]);
    if (!deleted.size && !storeChanged) return;
    const read = storeChanged ? trashRefs() : prevTrashRefs;
    // A damaged store says nothing about its notes, and the store that replaces it lacks them.
    const nowTrashRefs = read && !wasDamaged ? read : new Set([...prevTrashRefs, ...(read ?? [])]);
    if (storeChanged) wasDamaged ||= !read;
    const doomed = snapshotsToDelete({
      deleted,
      snapshots: $tw.wiki.filterTiddlers("[has[pdf-annotation-of]]").map((title) => ({
        title,
        annotationOf: String($tw.wiki.getTiddler(title)?.fields["pdf-annotation-of"] ?? ""),
      })),
      liveRefs: new Set($tw.wiki.filterTiddlers("[has[pdf-snapshot]get[pdf-snapshot]]")),
      trashRefs: nowTrashRefs,
      prevTrashRefs,
    });
    prevTrashRefs = nowTrashRefs;
    for (const title of doomed) $tw.wiki.deleteTiddler(title);
  });
};
