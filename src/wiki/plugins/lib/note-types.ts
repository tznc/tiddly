/**
 * Note types: the kinds of tiddler a user can create. A plugin offers one with a tiddler
 * tagged NOTE_TYPE_TAG, so listing kinds reads fields only and runs nothing. Format:
 * `src-tauri/src/plugin_guide/anchors.md`.
 */

import { parseTwList } from "../shared-tags";
import { CANVAS_TAG } from "../tiddly-canvas/canvas-core";
import { canvasNameTaken } from "../tiddly-canvas/canvas-wiki";

export const NOTE_TYPE_TAG = "$:/tags/tiddly/note-type";
/** Window event that asks the shell for a new note; `detail` is a `NewNoteDetail`. */
export const NEW_NOTE_EVENT = "tiddly-ui-new-note";

const FIELD_PREFIX = "new-";
const NAME_MAX = 40;
const DESCRIPTION_MAX = 100;
const TITLE_MAX = 120;
const DEFAULT_ORDER = 100;
const UNTITLED = "Untitled";
/** Fields that would turn the new tiddler into a draft, a module or a plugin. */
const BLOCKED_FIELDS = new Set(["draft.of", "draft.title", "module-type", "plugin-type"]);

type Fields = Record<string, unknown>;

/** The kind's id, with the title if the user has typed one. */
export type NewNoteDetail = string | { id: string; title: string };

export interface NoteType {
  /** Title of the tiddler that offers this kind; "" for the plain note. */
  id: string;
  name: string;
  description: string;
  /** Lucide icon name, unchecked. */
  icon: string;
  /** Command palette label. */
  command: string;
  order: number;
  titlePattern: string;
  /** Fields of the new tiddler, without its title. */
  fields: Record<string, string>;
  /** Which tiddler that already has the title to open, instead of numbering a new one. */
  reuse: "any" | "blank" | "none";
  /** Where the cursor goes. "none" leaves it to the page that the kind's actions open. */
  focus: "title" | "text" | "none";
  /** Action wikitext that creates the tiddler, or "". */
  actions: string;
}

export interface NoteTypeWiki {
  filterTiddlers(filter: string): string[];
  getTiddler(title: string): { fields: Fields } | undefined;
}

export interface NoteTypeTw {
  Tiddler: new (...parts: unknown[]) => unknown;
  utils: { formatDateString(date: Date, template: string): string };
  wiki: NoteTypeWiki & {
    addTiddler(tiddler: unknown): void;
    tiddlerExists(title: string): boolean;
    getTiddlerText(title: string, defaultText?: string): string;
    isShadowTiddler(title: string): boolean;
    getCreationFields(): Fields;
    getModificationFields(): Fields;
  };
}

export interface NoteTypeWidget {
  invokeActionString(actions: string, widget: unknown, event: unknown, variables: Record<string, string>): boolean;
}

/** The plain note is always first and always there, whatever plugins do. */
const PLAIN_NOTE: NoteType = {
  id: "",
  name: "Note",
  description: "A blank page",
  icon: "file-text",
  command: "New note",
  order: Number.NEGATIVE_INFINITY,
  titlePattern: UNTITLED,
  fields: { type: "text/vnd.tiddlywiki", text: "" },
  reuse: "blank",
  focus: "title",
  actions: "",
};

/** One line of plain text: control and direction characters become spaces, long text is cut. */
const line = (value: unknown, max: number): string => {
  const text = String(value ?? "")
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069\s]+/gu, " ")
    .trim();
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join("")}…`;
};

const commandFor = (name: string): string =>
  `New ${/^\p{Lu}\p{Lu}/u.test(name) ? name : name.charAt(0).toLowerCase() + name.slice(1)}`;

const parseNoteType = (id: string, tiddler: Fields): NoteType | null => {
  const name = line(tiddler.caption, NAME_MAX);
  if (!name) return null;
  const fields: Record<string, string> = {};
  for (const [key, value] of Object.entries(tiddler)) {
    const field = key.startsWith(FIELD_PREFIX) ? key.slice(FIELD_PREFIX.length) : "";
    if (field && field !== "title" && !BLOCKED_FIELDS.has(field)) fields[field] = String(value);
  }
  const order = Number.parseFloat(String(tiddler.order));
  return {
    id,
    name,
    description: line(tiddler.description, DESCRIPTION_MAX),
    icon: String(tiddler.icon ?? "").trim(),
    command: line(tiddler.command, NAME_MAX) || commandFor(name),
    order: Number.isFinite(order) ? order : DEFAULT_ORDER,
    titlePattern: String(tiddler["new-title"] ?? ""),
    fields: { text: "", ...fields },
    reuse: tiddler["if-exists"] === "open" ? "any" : "none",
    focus: tiddler.focus === "text" || tiddler.focus === "none" ? tiddler.focus : "title",
    actions: String(tiddler.text ?? "").trim(),
  };
};

/** Every kind of tiddler on offer now, the plain note first. */
export const listNoteTypes = (wiki: NoteTypeWiki): NoteType[] => {
  const offered = wiki
    .filterTiddlers(`[all[shadows+tiddlers]tag[${NOTE_TYPE_TAG}]!has[draft.of]]`)
    .map((title) => parseNoteType(title, wiki.getTiddler(title)?.fields ?? {}))
    .filter((type) => type !== null)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  return [PLAIN_NOTE, ...offered];
};

/**
 * True once after a kind's actions set `title`. A page whose dialog creates the note opens the
 * dialog then.
 */
export const takeNewRequest = (
  wiki: { getTiddler(title: string): unknown; deleteTiddler(title: string): void },
  title: string,
): boolean => {
  if (!wiki.getTiddler(title)) return false;
  wiki.deleteTiddler(title);
  return true;
};

/**
 * The kind of an existing note: the first kind whose tags it has. A kind without tags is known by
 * its content type, unless that is text, which any note can have.
 */
export const noteTypeOf = (types: NoteType[], fields: Fields): NoteType | undefined => {
  const noteTags = new Set(parseTwList(fields.tags));
  return types.find((type) => {
    const tags = parseTwList(type.fields.tags);
    if (tags.length > 0) return tags.every((tag) => noteTags.has(tag));
    return Boolean(type.fields.type) && !type.fields.type.startsWith("text/") && type.fields.type === fields.type;
  });
};

/** `{YYYY-0MM-0DD}` is a date; characters that break links are dropped. System titles are refused. */
const userTitle = (pattern: string, formatDate: (template: string) => string): string => {
  const dated = pattern.replace(/\{([^{}]+)\}/g, (_match, template: string) => formatDate(template));
  const title = line(dated.replace(/[[\]{}|]/g, ""), TITLE_MAX);
  return title.startsWith("$:/") ? "" : title;
};

/** The title a note gets from a name that the user typed, or "" if no note can have it. */
export const typedTitle = (name: string): string => userTitle(name, (braced) => braced);

/** A plain note with no text and no tags. A note whose text has not loaded yet is not blank. */
const isBlank = (fields: Fields | undefined): boolean =>
  typeof fields?.text === "string" &&
  !fields.text.trim() &&
  !String(fields.tags ?? "") &&
  (fields.type || PLAIN_NOTE.fields.type) === PLAIN_NOTE.fields.type;

/**
 * Creates a tiddler of this kind. Returns the title to open, or null when the kind's own
 * actions create and open it.
 */
export const createNote = (
  tw: NoteTypeTw,
  widget: NoteTypeWidget,
  type: NoteType,
  now: Date = new Date(),
  typed = "",
): string | null => {
  const { wiki } = tw;
  const formatDate = (template: string) => tw.utils.formatDateString(now, template);
  const base =
    typedTitle(typed) ||
    userTitle(type.titlePattern, formatDate) ||
    (type.reuse === "any" && userTitle(type.name, formatDate)) ||
    UNTITLED;
  const canvasTaken = parseTwList(type.fields.tags).includes(CANVAS_TAG) ? canvasNameTaken(wiki) : undefined;
  const taken = (title: string) =>
    wiki.tiddlerExists(title) || wiki.isShadowTiddler(title) || Boolean(canvasTaken?.(title));
  const reusable = (title: string) =>
    !type.actions && (type.reuse === "any" || (type.reuse === "blank" && isBlank(wiki.getTiddler(title)?.fields)));
  let title = base;
  for (let n = 2; taken(title); n++) {
    if (reusable(title)) return title;
    title = `${base} ${n}`;
  }
  if (type.actions) {
    widget.invokeActionString(type.actions, widget, null, { noteTitle: title });
    return null;
  }
  wiki.addTiddler(new tw.Tiddler(wiki.getCreationFields(), type.fields, { title }, wiki.getModificationFields()));
  return title;
};
