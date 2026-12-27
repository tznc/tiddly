import { MARKDOWN_SYNTAX, WIKITEXT_SYNTAX } from "../tiddly-board/board-core";
import { EXCALIDRAW_TYPE, linkToTitle, titleToLink } from "../tiddly-excalidraw/excalidraw-core";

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
      ...collect(node.children),
    ]);
  return collect(wiki.parseText(type, text).tree);
};
const target = (link: Node) => link.attributes!.to.value;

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

/** Code blocks and code spans, which are skipped, or a link. The Markdown parser gives no positions. */
const MARKDOWN_PARTS =
  /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[`~]*[ \t]*$|$(?![\s\S]))|(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\2(?!`)|\[\[[^\]\n]+\]\]|\[(?:\\.|[^\]\\])*\]\((?:<#(?:\\.|[^>\\\n])*>|#[^)\s]*)\)/gm;

const relinkMarkdown = (text: string, from: string, to: string): string =>
  text.replace(MARKDOWN_PARTS, (part) => {
    const link = part.startsWith("[") ? MARKDOWN_SYNTAX.readLink(part) : null;
    if (link?.title !== from) return part;
    if (part.startsWith("[[")) return link.label ? `[[${link.label}|${to}]]` : `[[${to}]]`;
    return MARKDOWN_SYNTAX.writeLink(to, link.label);
  });

const UNSAFE_IN_LINK = /[":\p{Cc}\u2000-\u200D\uFEFF]|&(#|colon;|newline;|tab;)/iu;

/** Points a drawing's element links at a note's new title. Returns other text, and text that is no scene, unchanged. */
const relinkDrawing = (text: string, from: string, to: string): string => {
  let scene: { elements?: ({ link?: unknown } | null)[] } | null;
  try {
    scene = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    return text;
  }
  if (!Array.isArray(scene?.elements)) return text;
  const links = scene.elements.filter(
    (element): element is { link: string } => typeof element?.link === "string" && linkToTitle(element.link) === from,
  );
  if (!links.length) return text;
  // The title as a user types it, or encoded where that would read back as another title,
  // or where Excalidraw's URL sanitizer would change the link (`#Data: x` becomes `about:blank`).
  const plain = linkToTitle(`#${to}`) === to && !UNSAFE_IN_LINK.test(to);
  const link = plain ? `#${to}` : titleToLink(to);
  for (const element of links) element.link = link;
  const indent = /^\s*\{\r?\n([ \t]+)/.exec(text)?.[1];
  return JSON.stringify(scene, null, indent) + (text.endsWith("\n") ? "\n" : "");
};

/** Points a text's links at a note's new title. Returns the text unchanged if any link would come out wrong. */
export const relinkText = (
  wiki: RelinkWiki,
  source: { text: string; type: string },
  from: string,
  to: string,
): string => {
  const { text } = source;
  const type = source.type || WIKITEXT;
  if (type === EXCALIDRAW_TYPE) return relinkDrawing(text, from, to);
  if (type !== WIKITEXT && !MARKDOWN.includes(type)) return text;
  const links = linksIn(wiki, type, text);
  const next = type === WIKITEXT ? relinkWikitext(text, links, from, to) : relinkMarkdown(text, from, to);
  const expected = links.map((link) => (target(link) === from ? to : target(link)));
  const found = linksIn(wiki, type, next).map(target);
  return found.length === expected.length && found.every((title, index) => title === expected[index]) ? next : text;
};

/** TiddlyWiki `relinker` module: links in other notes and drawings follow a renamed note. */
export const relink = (wiki: RelinkWiki, from: string, to: string): void => {
  for (const title of wiki.getTiddlerBacklinks(from)) {
    const fields = wiki.tiddlerExists(title) ? wiki.getTiddler(title)?.fields : undefined;
    if (!fields) continue;
    const text = String(fields.text ?? "");
    const next = relinkText(wiki, { text, type: String(fields.type ?? "") }, from, to);
    if (next !== text) wiki.addTiddler({ ...fields, text: next, ...wiki.getModificationFields() });
  }
};
