/** What a quote, link or picture from a page looks like in a note. Page text is not trusted: it stays text. */
import { textPrimitives } from "tiddlywiki/core/modules/config.js";
import { parseRef, trimHalves } from "./page-ref";
import type { Block } from "./page-text";

type Format = "wikitext" | "markdown" | "org";

const formatOf = (type: string): Format =>
  type === "text/x-org" ? "org" : /^text\/(x-)?markdown$/.test(type) ? "markdown" : "wikitext";

const entity = (text: string): string => [...text].map((char) => `&#${char.codePointAt(0)};`).join("");

// TiddlyWiki links a CamelCase word unless `~` comes first. A page's own `~` there becomes an entity, or it would
// be the one that TiddlyWiki takes away.
const CAMEL_CASE = new RegExp(
  `~+(?=${textPrimitives.wikiLink})|(?<!${textPrimitives.blockPrefixLetters}|~)(?=${textPrimitives.wikiLink})`,
  "g",
);

/** The same words, with nothing left that the format would read as markup. */
const escapeLine = (format: Format, line: string): string => {
  if (format === "org") return line.replace(/^(?=[*#|:+-]|\d+[.)](?:\s|$))/, "\u200b").replace(/\[(?=\[)/g, "[\u200b");
  if (format === "markdown") {
    // The rich editor saves `&`, `<`, `>` and `[[` in its own way. An entity for these, or a bare `[[`,
    // reads differently from what it saves, and the note then opens read-only.
    return line
      .replace(/\[(?=\[[^[\]]+\]\])/g, "[\u200b")
      .replace(/&(?=#?\w+;)|[{}[\]`*_~\\|$!^=]/g, entity)
      .replace(/&(?!#?\w+;)|[<>]/g, "\\$&")
      .replace(/^\s*[-+#=]|^\s*\d+(?=[.)])/, entity)
      .replace(/-(?=-)/g, entity);
  }
  return (
    line
      .replace(/[&<>{}[\]`\\|]/g, entity)
      .replace(/([_/'^~,@$"(-])(?=\1)/g, entity)
      .replace(/^(\s*)([!*#;:."=-])/, (_, space: string, mark: string) => space + entity(mark))
      // Not every `:`, so that a search still finds `10:30`. These are the schemes of the addresses TiddlyWiki links.
      .replace(/\$(?=:\/)|(?<=file|https?|mailto|ftp|irc|news|data|skype):(?=\S)/g, entity)
      // Where the citation rule would read `@name`.
      .replace(/(?<![\w@.\-[])@(?=[\p{L}\p{N}_])/gu, entity)
      .replace(CAMEL_CASE, (tildes) => `${entity(tildes)}~`)
  );
};

const cleanLabel = (text: string): string =>
  trimHalves(
    text
      .replace(/\s+\|\s+/g, " - ")
      .replace(/[[\]{}<>|`*_~\\\s]+/g, " ")
      .trim()
      .slice(0, 120),
  ) || "Web page";

const link = (format: Format, title: string, ref: string): string => {
  const label = cleanLabel(title);
  if (format === "org") return `[[${ref}][${label}]]`;
  return format === "markdown" ? `[${label}](${ref})` : `[ext[${label}|${ref}]]`;
};

export const linkMarkup = (type: string, title: string, ref: string): string => link(formatOf(type), title, ref);

const orgBlock = (code: string): string => {
  // A headline or an end line would end the block. The app shows Org's comma escape, so it is not used.
  const safe = code.replace(/^(?=\*+[ \t]|[ \t]*#\+end_)/gim, "\u200b");
  // The Org view takes the indent of the first line off each line, which would flatten a line with less.
  const [first, ...rest] = safe.split("\n");
  const isDeeper = rest.some((line) => line.trim() && line.search(/\S/) < first.search(/\S/));
  return `#+begin_src\n${isDeeper ? "\u200b" : ""}${safe}\n#+end_src`;
};

/** A code block that no line of the code can end. */
const codeBlock = (format: Format, raw: string): string => {
  const code = raw.replace(/\r\n?|[\u2028\u2029]/g, "\n");
  if (format === "org") return orgBlock(code);
  const longest = (code.match(/`+/g) ?? []).reduce((max, run) => Math.max(max, run.length), 2);
  if (format === "markdown") return `${"`".repeat(longest + 1)}\n${code}\n${"`".repeat(longest + 1)}`;
  // TiddlyWiki's fence is always three marks. A zero-width space keeps such a line of code from being one.
  return `\`\`\`\n${code.replace(/^```$/gm, "\u200b```")}\n\`\`\``;
};

export const quoteMarkup = (type: string, quoted: string | Block[], title: string, ref: string): string => {
  const format = formatOf(type);
  const blocks = typeof quoted === "string" ? [{ text: quoted, isCode: false }] : quoted;
  const parts = blocks.flatMap(({ text, isCode }) => {
    if (isCode) return [codeBlock(format, text)];
    const lines = text.split("\n").filter((line) => line.trim());
    return lines.map((line) => escapeLine(format, line));
  });
  const body = [...parts, link(format, title, ref)].join("\n\n");
  if (format === "org") return `#+begin_quote\n${body}\n#+end_quote`;
  return format === "markdown" ? body.replace(/^/gm, "> ").replace(/ $/gm, "") : `<<<\n${body}\n<<<`;
};

/** An image on the page, shown from its own address. */
export const imageMarkup = (type: string, src: string, name: string, title: string, ref: string): string => {
  const format = formatOf(type);
  const safe = src.replace(/[()[\]<>|\s"]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  const image =
    format === "org"
      ? `[[${safe}]]`
      : format === "markdown"
        ? `![${name && cleanLabel(name)}](${safe})`
        : `[img[${name ? `${cleanLabel(name)}|` : ""}${safe}]]`;
  return `${image}\n\n${link(format, title, ref)}`;
};

/** A saved clip, by the title of its image tiddler. */
export const clipMarkup = (type: string, image: string, title: string, ref: string): string => {
  const format = formatOf(type);
  const embed = format === "org" ? `[[${image}]]` : format === "markdown" ? `{{${image}}}` : `[img[${image}]]`;
  return `${embed}\n\n${link(format, title, ref)}`;
};

/** Every reference to a place on a web page in a note's text. */
export const findRefs = (text: string): string[] =>
  (text.match(/https?:\/\/(?:\[[\da-f:.]+\])?[^\s[\]()|<>"]+/g) ?? []).filter((href) => parseRef(href) !== null);
