/**
 * A note that is open in the story but does not exist yet. Its fields wait in a
 * `$:/temp/` tiddler, which is never saved, and tiddly-editor creates the note
 * on the first edit. Opening one and typing nothing leaves nothing on disk.
 */
const UNWRITTEN_PREFIX = "$:/temp/tiddly-editor/unwritten/";

type NoteFields = Record<string, unknown>;

export type UnwrittenNoteTw = {
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    getTiddler(title: string): { fields: NoteFields } | undefined;
    getTiddlerText(title: string, defaultText?: string): string;
    addTiddler(tiddler: unknown): void;
    deleteTiddler(title: string): void;
  };
};

export function prepareUnwrittenNote(tw: UnwrittenNoteTw, fields: NoteFields & { title: string }): void {
  if (tw.wiki.getTiddler(fields.title)) return;
  const title = UNWRITTEN_PREFIX + fields.title;
  tw.wiki.addTiddler(new tw.Tiddler({ title, type: "application/json", text: JSON.stringify(fields) }));
}

export function readUnwrittenNote(wiki: UnwrittenNoteTw["wiki"], title: string): NoteFields | undefined {
  const json = wiki.getTiddlerText(UNWRITTEN_PREFIX + title, "");
  return json ? (JSON.parse(json) as NoteFields) : undefined;
}

/** Creates the note, unless its text is still what it was opened with and `patch` sets no field. */
export function writeUnwrittenNote(tw: UnwrittenNoteTw, title: string, text: string, patch?: NoteFields): void {
  const fields = readUnwrittenNote(tw.wiki, title);
  if (!fields || (!patch && text === String(fields.text ?? ""))) return;
  const now = new Date();
  tw.wiki.addTiddler(new tw.Tiddler({ created: now, modified: now }, fields, { text }, patch));
  tw.wiki.deleteTiddler(UNWRITTEN_PREFIX + title);
}

/** Takes a new note back once its text is again what it was opened with. */
export function eraseUnwrittenNote(tw: UnwrittenNoteTw, fields: NoteFields, text: string): boolean {
  if (text !== String(fields.text ?? "")) return false;
  const title = String(fields.title);
  // A field added since, such as a task state, is something to keep.
  const names = Object.keys(tw.wiki.getTiddler(title)?.fields ?? {});
  if (names.some((name) => !(name in fields) && !["text", "created", "modified"].includes(name))) return false;
  tw.wiki.deleteTiddler(title);
  prepareUnwrittenNote(tw, { ...fields, title });
  return true;
}

export function discardUnwrittenNote(wiki: UnwrittenNoteTw["wiki"], title: string): void {
  wiki.deleteTiddler(UNWRITTEN_PREFIX + title);
}
