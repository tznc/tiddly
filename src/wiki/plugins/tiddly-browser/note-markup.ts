/** What a quote, link or picture from a page looks like in a note. Page text is not trusted: it stays text. */
import { parseRef, trimHalves } from "./page-ref";

type Format = "wikitext" | "markdown" | "org";

const formatOf = (type: string): Format =>
  type === "text/x-org" ? "org" : /^text\/(x-)?markdown$/.test(type) ? "markdown" : "wikitext";

const entity = (text: string): string => [...text].map((char) => `&#${char.codePointAt(0)};`).join("");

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
  return line
    .replace(/[&<>{}[\]`\\|]/g, entity)
    .replace(/([_/'^~,@$"-])(?=\1)/g, entity)
    .replace(/^[!*#;:."=-]/, entity)
    .replace(/\$(?=:\/)|:(?=\S)/g, entity)
    .replace(/(^|[^A-Za-z0-9])([A-Z])(?=[a-z]+[A-Z])/g, (_, before: string, first: string) => before + entity(first));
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

export const quoteMarkup = (type: string, text: string, title: string, ref: string): string => {
  const format = formatOf(type);
  const lines = text.split("\n").filter((line) => line.trim());
  const body = [...lines.map((line) => escapeLine(format, line)), link(format, title, ref)].join("\n\n");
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
