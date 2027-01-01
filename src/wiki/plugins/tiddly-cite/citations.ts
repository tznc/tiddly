/**
 * Pandoc citation syntax: `[@key]`, `[see @a, p. 12; -@b]` and bare `@key` in running text.
 * Pure helpers shared by the wikirule and the picker; no TiddlyWiki or DOM access.
 */
import type { CiteItem } from "../../bridge";

/** A citation key: starts with a letter, digit or `_`; internal punctuation allowed, as in Pandoc. */
export const KEY = String.raw`[\p{L}\p{N}_](?:[\p{L}\p{M}\p{N}_:.#$%&+?<>~/-]*[\p{L}\p{M}\p{N}_])?`;

/** The `@` (or `-@`) of a group part does not follow a word, so e-mails do not cite. */
const PART = new RegExp(String.raw`^(.*?)(?<![\p{L}\p{M}\p{N}_@.\-/\\])(-?)@(${KEY})(.*)$`, "su");

/**
 * Either a bracketed group holding at least one `@` (not a Markdown link or `[[link]]`), or a bare
 * `@key` that does not follow a word character, `/` or `\` (e-mails, URL paths, escapes).
 */
export const CITATION_PATTERN = new RegExp(
  String.raw`\[([^\[\]]*?@[^\[\]]*?)\](?![(\[])|(?<![\p{L}\p{M}\p{N}_@.\-\[/\\])@(${KEY})`,
  "gu",
);

/**
 * Raw note text without its fenced blocks and code spans (Markdown and wikitext), which show
 * citation syntax and cite nothing.
 */
export const stripCode = (text: string): string =>
  text
    .replace(
      /^(?:[ \t>]|[-*+] |\d+[.)] )*(`{3,}(?=[^`\n]*$)|~{3,})[\s\S]*?(?:^[ \t>]*\1[`~]*[ \t]*$|(?![\s\S]))/gm,
      " ",
    )
    .replace(/(?<![`\\])(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\1(?!`)/g, " ");

/** The items of a bracketed group's inner text, or null when a part cites nothing. */
export const parseCitationGroup = (inner: string): CiteItem[] | null => {
  const items: CiteItem[] = [];
  // Raw Org text reaches this with its `cite:` or `cite/style:` marker.
  for (const part of inner.replace(/^cite(?:\/[\w/-]*)?:/, "").split(";")) {
    const match = PART.exec(part.trim());
    if (!match) return null;
    const [, prefix, dash, key, suffix] = match;
    const item: CiteItem = { key };
    if (prefix.trim()) item.prefix = prefix.trim();
    if (suffix.trimEnd()) item.suffix = suffix.trimEnd();
    if (dash) item.suppressAuthor = true;
    items.push(item);
  }
  return items;
};

export interface FoundCitation {
  start: number;
  end: number;
  source: string;
  items: CiteItem[];
}

/** The items of one `CITATION_PATTERN` match, or null when it is not a valid citation. */
export const citationItems = (match: RegExpExecArray): CiteItem[] | null =>
  match[1] !== undefined ? parseCitationGroup(match[1]) : [{ key: match[2], authorInText: true }];

export const findCitations = (text: string): FoundCitation[] => {
  // Most text cites nothing, and every citation has an "@".
  if (!text.includes("@")) return [];
  const found: FoundCitation[] = [];
  for (const match of text.matchAll(CITATION_PATTERN)) {
    const items = citationItems(match);
    if (!items) continue;
    found.push({
      start: match.index,
      end: match.index + match[0].length,
      source: match[0],
      items,
    });
  }
  return found;
};
