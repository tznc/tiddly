import { TRASH_STORE_TITLE } from "./tiddly-trash/trash-core";

/** True for system titles, the trash store, and other tiddlers that must not be user-trashed. */
export function isProtectedTitle(title: string | undefined | null): boolean {
  if (!title || typeof title !== "string") return true;
  if (title === TRASH_STORE_TITLE) return true;
  if (title.startsWith("$:/")) return true;
  return false;
}

/** Sort key for created/modified (TW compact string); use `localeCompare` for ordering. */
export function createdOrModifiedKey(fields: { created?: unknown; modified?: unknown }): string {
  const created = String(fields.created ?? "").trim();
  const modified = String(fields.modified ?? "").trim();
  return created || modified;
}
