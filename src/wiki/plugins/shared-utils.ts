import { TRASH_STORE_TITLE } from "./tiddly-trash/trash-core";

/** Holds the title of the note that New note opened, until its title takes the cursor. */
export const NAME_NOTE_TITLE = "$:/temp/tiddly-editor/name-note";

/** Names the note that Edit source, in its More menu, opens as plain text. */
export const EDIT_SOURCE_TITLE = "$:/temp/tiddly-editor/edit-source";

/** Names the note whose "Add tag" field takes the cursor when the note is next drawn. */
export const TAG_NOTE_TITLE = "$:/temp/tiddly-editor/tag-note";

/** True for system titles, the trash store, and other tiddlers that must not be user-trashed. */
export function isProtectedTitle(title: string | undefined | null): boolean {
  if (!title || typeof title !== "string") return true;
  if (title === TRASH_STORE_TITLE) return true;
  if (title.startsWith("$:/")) return true;
  return false;
}

/** `$tw` keeps dates as Date objects, whose String() starts with the weekday name, so turn them into digits. */
export function dateKey(value: unknown): string {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString().replace(/\D/g, "");
  return String(value ?? "").trim();
}

/** Sort key for the last change (TW compact string); use `localeCompare` for ordering. */
export function createdOrModifiedKey(fields: { created?: unknown; modified?: unknown }): string {
  return dateKey(fields.modified) || dateKey(fields.created);
}

/**
 * True only for tiddlers explicitly typed `text/x-markdown` -- real wikitext, code/HTML
 * snippets, and untyped tiddlers all return false. Callers use this to decide between
 * rendering content as rich text (markdown) and showing it raw (everything else).
 */
export function isMarkdownTiddlerType(fields: Record<string, unknown> | undefined): boolean {
  return fields?.type === "text/x-markdown";
}
