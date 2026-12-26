import { MARKDOWN_SYNTAX, WIKITEXT_SYNTAX } from "../tiddly-board/board-core";
import { targetTitle } from "./note-links";

type Fields = Record<string, unknown>;
interface Node {
  type: string;
  rule?: string;
  start: number;
  end: number;
  attributes?: Record<string, { type: string; value: unknown; start: number; end: number }>;
  children?: Node[];
}
export interface RelinkWiki {
  parseText(type: string, text: string): { tree: Node[] };
  getTiddlerBacklinks(title: string): string[];
  each(callback: (tiddler: { fields: Fields }, title: string) => void): void;
  tiddlerExists(title: string): boolean;
  getTiddler(title: string): { fields: Fields } | undefined;
  getModificationFields(): Fields;
  addTiddler(fields: Fields): void;
}

export const name = "tiddly-editor-links";

const WIKITEXT = "text/vnd.tiddlywiki";
const MARKDOWN = ["text/x-markdown", "text/markdown"];

/** The links that TiddlyWiki reads in a text, in order. Code samples have none. */
const linksIn = (wiki: RelinkWiki, type: string, text: string): Node[] => {
  const collect = (nodes: Node[] = []): Node[] =>
    nodes.flatMap((node) => [
      ...(node.type === "link" && node.attributes?.to?.type === "string" ? [node] : []),
      // A Markdown link without "#" to a title that no note has, such as the old one after a rename.
      ...(String(node.attributes?.class?.value).includes("_codified_") && node.attributes?.href?.type === "string"
        ? [node]
        : []),
      ...collect(node.children),
    ]);
  return collect(wiki.parseText(type, text).tree);
};
const target = (link: Node) => {
  if (link.type === "link") return link.attributes!.to.value;
  const href = String(link.attributes!.href.value);
  return targetTitle(href) ?? href;
};

const relinkWikitext = (text: string, links: Node[], from: string, to: string): string => {
  let next = text;
  // From the end, so that the earlier positions stay right.
  for (const link of links.filter((entry) => target(entry) === from).reverse()) {
    const at = link.attributes!.to;
    const isWidget = link.rule !== "prettylink";
    const hasLabel = text.slice(link.start, at.start).includes("|");
    const quote = to.includes('"') ? '"""' : '"';
    const [start, end, written] = isWidget
      ? [at.start, at.end, ` to=${quote}${to}${quote}`]
      : hasLabel
        ? [at.start, at.end, to]
        : [link.start, link.end, WIKITEXT_SYNTAX.writeLink(to)];
    next = next.slice(0, start) + written + next.slice(end);
  }
  return next;
};

// Parts of a Markdown link. A target may hold escapes and one level of parentheses.
const TARGET = String.raw`<(?:\\.|[^>\\\n])*>|(?:\\.|[^()<\\\s]|\((?:\\.|[^()\\\s])*\))+`;
const TIP = String.raw`(?:[ \t]+(?:"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\((?:\\.|[^()\\\n])*\)))?`;
const PICTURE = String.raw`!\[(?:\\.|[^\]\\])*\]\((?:\\.|[^()\\\n]|\((?:\\.|[^()\\\n])*\))*\)`;
const LABEL = String.raw`(?:${PICTURE}|\\.|\[(?:\\.|[^[\]\\])*\](?![([])|[^[\]\\])*`;

/** Code blocks and code spans, which are skipped, or a link or image. The Markdown parser gives no positions. */
const MARKDOWN_PARTS = new RegExp(
  [
    String.raw`^ {0,3}(\`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[\`~]*[ \t]*$|$(?![\s\S]))`,
    String.raw`(?<!\`)(\`+)(?!\`)[\s\S]*?(?<!\`)\2(?!\`)`,
    String.raw`\[\[[^\]\n]+\]\]`,
    // The definition of a reference link: `[r]: Title`.
    String.raw`^( {0,3}\[(?:\\.|[^[\]\\\n])+\]:[ \t]*)(${TARGET})(${TIP})(?=[ \t]*$)`,
    String.raw`(!?)\[(${LABEL})\]\((?:[ \t]*\n)?[ \t]*(${TARGET})(${TIP})[ \t]*\)`,
  ].join("|"),
  "gm",
);

const unescapeMarkdown = (text: string) => text.replace(/\\([!-/:-@[-`{-~])/g, "$1");

const addressTitle = (address: string) => targetTitle(unescapeMarkdown(address.replace(/^<|>$/g, "")));
const noteAddress = (title: string) => MARKDOWN_SYNTAX.writeLink(title, "").slice(3, -1);
/** A path without "#", which other Markdown tools can read, and which the next rename finds. */
const plainAddress = (title: string) => title.replace(/[\s<>%#\\]/g, encodeURIComponent).replace(/[()]/g, "\\$&");

const relinkMarkdown = (text: string, from: string, to: string): string =>
  text.replace(MARKDOWN_PARTS, (part, ...groups: (string | undefined)[]) => {
    const [, , definition, defined, definedTip, image, label, address, tip] = groups;
    if (part.startsWith("[[")) {
      const link = MARKDOWN_SYNTAX.readLink(part);
      if (link?.title !== from) return part;
      return link.label ? `[[${link.label}|${to}]]` : `[[${to}]]`;
    }
    if (definition !== undefined) {
      if (addressTitle(defined!) !== from) return part;
      // A picture can use the definition too, so a plain path stays plain.
      return `${definition}${/^<?#/.test(defined!) ? noteAddress(to) : plainAddress(to)}${definedTip}`;
    }
    if (label === undefined) return part;
    // A linked image: the picture inside the label may name the note too.
    const inner = relinkMarkdown(label, from, to);
    if (addressTitle(address!) !== from) return inner === label ? part : part.replace(label, () => inner);
    if (image && !/^<?#/.test(address!)) return `![${inner}](${plainAddress(to)}${tip})`;
    const named = unescapeMarkdown(label) === from ? MARKDOWN_SYNTAX.writeLink(to).split("](")[0].slice(1) : inner;
    return `${image}[${named}](${noteAddress(to)}${tip})`;
  });

/** Points a text's links at a note's new title. Returns the text unchanged if any link would come out wrong. */
export const relinkText = (
  wiki: RelinkWiki,
  source: { text: string; type: string },
  from: string,
  to: string,
): string => {
  const { text } = source;
  const type = source.type || WIKITEXT;
  if (type !== WIKITEXT && !MARKDOWN.includes(type)) return text;
  const links = linksIn(wiki, type, text);
  const next = type === WIKITEXT ? relinkWikitext(text, links, from, to) : relinkMarkdown(text, from, to);
  if (next === text) return text;
  const found = linksIn(wiki, type, next).map(target);
  const right = links.every((link, index) => {
    const was = target(link);
    // A plain form that the rewrite does not read stays, and does not hold back the others.
    return found[index] === (was === from ? to : was) || (link.type !== "link" && found[index] === was);
  });
  return right && found.length === links.length ? next : text;
};

/** TiddlyWiki `relinker` module: links in other notes follow a renamed note. */
export const relink = (wiki: RelinkWiki, from: string, to: string): void => {
  const titles = new Set(wiki.getTiddlerBacklinks(from));
  // The old title is gone by now, so TiddlyWiki no longer reads a link without "#" as one.
  wiki.each((tiddler, title) => {
    if (MARKDOWN.includes(String(tiddler.fields.type)) && !title.startsWith("$:/")) titles.add(title);
  });
  for (const title of titles) {
    const fields = wiki.tiddlerExists(title) ? wiki.getTiddler(title)?.fields : undefined;
    if (!fields) continue;
    const text = String(fields.text ?? "");
    const next = relinkText(wiki, { text, type: String(fields.type ?? "") }, from, to);
    if (next !== text) wiki.addTiddler({ ...fields, text: next, ...wiki.getModificationFields() });
  }
};
