/** Notes about web pages in the live wiki. */
import { SAVE_NOW_EVENT } from "../lib/save-now";
import { clipMarkup, findRefs } from "./note-markup";
import { pageKey, trimHalves } from "./page-ref";

type Fields = Record<string, unknown>;
declare const $tw: {
  wiki: {
    filterTiddlers(filter: string): string[];
    getTiddler(title: string): { fields: Fields } | undefined;
    getTiddlerList(title: string): string[];
    addTiddler(tiddler: unknown): void;
    findDraft(title: string): string | undefined;
    generateNewTitle(title: string): string;
    getCreationFields(): Fields;
    getModificationFields(): Fields;
  };
  Tiddler: new (...parts: (Fields | undefined)[]) => unknown;
  hooks: {
    addHook(name: string, hook: Hook): void;
    removeHook(name: string, hook: Hook): void;
  };
};
type Hook = (next: { fields: Fields }, old: { fields: Fields }) => unknown;

export type CitingNote = { title: string; refs: string[] };

const NOTES = "[all[tiddlers]!is[system]!is[binary]search:text:literal[:~:]]";

/** The notes that refer to a place on this page. A draft stands for its note. */
export const notesCiting = (url: string): CitingNote[] => {
  const page = pageKey(url);
  if (!page) return [];
  const found = new Map<string, string[]>();
  for (const title of $tw.wiki.filterTiddlers(NOTES)) {
    const fields = $tw.wiki.getTiddler(title)?.fields ?? {};
    const refs = findRefs(String(fields.text ?? "")).filter((ref) => pageKey(ref) === page);
    if (refs.length === 0) continue;
    const note = String(fields["draft.of"] ?? title);
    found.set(note, [...new Set([...(found.get(note) ?? []), ...refs])]);
  }
  return [...found].map(([title, refs]) => ({ title, refs }));
};

/** False for a drawing, JSON and the like, which text added at the end would break. */
export const takesText = (title: string): boolean => {
  const fields = $tw.wiki.getTiddler($tw.wiki.findDraft(title) ?? title)?.fields;
  return /^(text\/|$)/.test(String(fields?.type ?? ""));
};

/** Notes to offer for the next quote: those about this page, then the open ones. */
export const notesToOffer = (url: string): string[] => {
  const open = $tw.wiki.getTiddlerList("$:/StoryList").filter((title) => {
    const fields = $tw.wiki.getTiddler(title)?.fields;
    return fields && !title.startsWith("$:/") && !fields["draft.of"];
  });
  return [...new Set([...notesCiting(url).map(({ title }) => title), ...open])].filter(takesText);
};

const noteTitle = (pageTitle: string): string => {
  const cleaned = pageTitle
    .replace(/\s+\|\s+/g, " - ")
    .replace(/[[\]{}|<>]/g, " ")
    // `{{title}}` reads "!!" and "##" as the start of a field or an index.
    .replace(/([!#])\1+/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(\$:\/\s*)+/, "")
    .slice(0, 100);
  const title = trimHalves(cleaned).trimEnd() || "Web page";
  // TiddlyWiki's syncer keeps a plain object by title, and never saves a note named `constructor` or `__proto__`.
  return title in {} ? `${title} (web page)` : title;
};

/** Adds what `markup` returns for the note's type at the end of the note. "" starts a note named after the page. */
export const addToNote = (note: string, pageTitle: string, markup: (type: string) => string): string => {
  const { wiki, Tiddler } = $tw;
  // An open editor holds what was just typed, and would write it over the addition.
  globalThis.dispatchEvent?.(new Event(SAVE_NOW_EVENT));
  const title = note || wiki.generateNewTitle(noteTitle(pageTitle));
  if (!takesText(title)) throw new Error(`${title} is not a text note`);
  // Text goes into the draft of a note that is being edited, or saving the draft would lose it.
  const target = wiki.findDraft(title) ?? title;
  const fields = wiki.getTiddler(target)?.fields ?? { ...wiki.getCreationFields(), title };
  const body = String(fields.text ?? "").trimEnd();
  const text = `${body ? `${body}\n\n` : ""}${markup(String(fields.type ?? ""))}\n`;
  wiki.addTiddler(new Tiddler(fields, { text }, wiki.getModificationFields()));
  return title;
};

/** Saves a picture of part of a page as its own image, and shows it in the note. */
export const addClip = (note: string, pageTitle: string, png: string, ref: string): string => {
  const { wiki, Tiddler } = $tw;
  // Checked before the picture is saved, so a refusal leaves nothing behind.
  if (note && !takesText(note)) throw new Error(`${note} is not a text note`);
  const image = wiki.generateNewTitle(`${noteTitle(pageTitle)} clip.png`);
  const source = { title: image, type: "image/png", text: png, "web-source": ref };
  wiki.addTiddler(new Tiddler(wiki.getCreationFields(), source, wiki.getModificationFields()));
  return addToNote(note, pageTitle, (type) => clipMarkup(type, image, pageTitle, ref));
};

/** Changes each time a note is navigated to. */
export const lastNavigation = (): string => String($tw.wiki.getTiddler("$:/HistoryList")?.fields.text ?? "");

export const isInRiver = (title: string): boolean => $tw.wiki.getTiddlerList("$:/StoryList").includes(title);

/** Calls `follow` for each note that is renamed, until the returned function runs. */
export const onRename = (follow: (from: string, to: string) => void): (() => void) => {
  // A saved draft is named by "draft.of", and a rename elsewhere by the old note.
  const hook: Hook = (next, old) => {
    const from = String(old.fields["draft.of"] ?? old.fields.title);
    const to = String(next.fields.title);
    if (from !== to) follow(from, to);
    return next;
  };
  const names = ["th-renaming-tiddler", "th-saving-tiddler"];
  for (const name of names) $tw.hooks.addHook(name, hook);
  return () => names.forEach((name) => $tw.hooks.removeHook(name, hook));
};
