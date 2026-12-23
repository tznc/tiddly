import { TRASH_STORE_TITLE } from "./tiddly-trash/trash-core";

/** Holds the title of the note that New note opened, until its title takes the cursor. */
export const NAME_NOTE_TITLE = "$:/temp/tiddly-editor/name-note";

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

/**
 * True only for tiddlers explicitly typed `text/x-markdown` -- real wikitext, code/HTML
 * snippets, and untyped tiddlers all return false. Callers use this to decide between
 * rendering content as rich text (markdown) and showing it raw (everything else).
 */
export function isMarkdownTiddlerType(fields: Record<string, unknown> | undefined): boolean {
  return fields?.type === "text/x-markdown";
}
