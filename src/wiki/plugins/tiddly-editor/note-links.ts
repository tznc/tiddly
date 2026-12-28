// Markdown can name a note without the "#" that TiddlyWiki's Markdown plugin needs: `[a](Other)`,
// `[a](My%20Note)`, `![](My%20Photo.png)`. This startup module reads those as the note.

/** An address that leaves the wiki, which is never a note. */
const OUTSIDE = /^(\/\/|(https?|mailto|ftp|tel|file|data):)/i;

/** An address or title that reads as a scheme or a host, which only "#" makes a note's name. */
export const SCHEME = /^([a-z][a-z0-9+.-]*:|\/\/)/i;

/**
 * An address of the note `title` in the form of `old`, the address it replaces: with "#" only if `old` has it,
 * or if a plain address would not name the note. Between `<…>`, spaces and parentheses can stay.
 */
export const addressFor = (old: string, title: string, angle: boolean): string => {
  const hash = old.startsWith("#") || SCHEME.test(title) || title.startsWith("$:/") ? "#" : "";
  const unsafe = angle ? /[<>%#\\|`\p{Cc}]|&(?=#?\w+;)/gu : /[\s<>%#\\|`\p{Cc}]|&(?=#?\w+;)/gu;
  return hash + title.replace(unsafe, encodeURIComponent);
};

/** `target` with its percent escapes read, or as it is if it has a stray "%". */
const decodeTarget = (target: string): string => {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
};

/** The title that a link or image target names, with or without "#". */
export const targetTitle = (target: string): string | undefined =>
  OUTSIDE.test(target) ? undefined : decodeTarget(target.replace(/^#/, ""));

/** `targetTitle`, if a note has it. */
const linkedNote = (wiki: { tiddlerExists(title: string): boolean }, target: string): string | undefined => {
  const title = targetTitle(target);
  return title && !title.startsWith("$:/") && wiki.tiddlerExists(title) ? title : undefined;
};

export interface Token {
  type: string;
  markup: string;
  children: Token[] | null;
  attrGet(name: string): string | null;
  attrSet(name: string, value: string): void;
}
interface Markdown {
  core: { ruler: { before(next: string, name: string, rule: (state: { tokens: Token[] }) => void): void } };
}

/** markdown-it reads an image's description from its text tokens, and leaves out an escaped "[" or "]". */
export const keepDescription = ({ tokens }: { tokens: Token[] }): void => {
  for (const image of tokens.flatMap((token) => token.children ?? []).filter((token) => token.type === "image")) {
    for (const part of image.children ?? []) if (part.type === "text_special") part.type = "text";
  }
};

declare const $tw: {
  Wiki: { parsers: Record<string, { prototype: { md?: Markdown } } | undefined> };
  wiki: { tiddlerExists(title: string): boolean };
};

const readNoteTargets = ({ tokens }: { tokens: Token[] }) => {
  for (const token of tokens.flatMap((block) => block.children ?? [])) {
    // TiddlyWiki's own `[[…]]` and `[ext[…]]` are already what they say.
    const attribute = token.type === "image" ? "src" : token.type === "link_open" ? "href" : undefined;
    if (!attribute || token.markup.startsWith("tw_")) continue;
    const target = token.attrGet(attribute);
    const note = target && !target.startsWith("#") ? linkedNote($tw.wiki, target) : undefined;
    if (note) token.attrSet(attribute, `#${encodeURIComponent(note)}`);
  }
};

export const name = "tiddly-editor-note-links";
export const after = ["startup"];
export const synchronous = true;

export const startup = (): void => {
  const md = $tw.Wiki.parsers["text/x-markdown"]?.prototype.md;
  // "wikify" is the plugin's rule that turns a "#" target into a TiddlyWiki link or picture.
  md?.core.ruler.before("wikify", "tiddly_note_links", readNoteTargets);
  md?.core.ruler.before("wikify", "tiddly_image_description", keepDescription);
};
