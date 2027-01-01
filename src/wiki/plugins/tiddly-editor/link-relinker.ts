import { HOME_VIEW_TITLE } from "../../template-src/shell-home";
import { parseTwList, stringifyTwList } from "../shared-tags";
import { MARKDOWN_SYNTAX, WIKITEXT_SYNTAX } from "../tiddly-board/board-core";
import { changeTile, readTiles, type Tile } from "../tiddly-dashboard/dashboard-core";
import { orgEnabled } from "../tiddly-org/enabled";
import { EXCALIDRAW_TYPE, linkToTitle, titleToLink } from "../tiddly-excalidraw/excalidraw-core";
import { addressFor, targetTitle } from "./note-links";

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
  getTiddlerBacktranscludes(title: string): string[];
  each(callback: (tiddler: { fields: Fields }, title: string) => void): void;
  tiddlerExists(title: string): boolean;
  getTiddler(title: string): { fields: Fields } | undefined;
  getTiddlerText(title: string): string | undefined;
  getModificationFields(): Fields;
  addTiddler(fields: Fields): void;
}

export const name = "tiddly-editor-links";

const WIKITEXT = "text/vnd.tiddlywiki";
const MARKDOWN = ["text/x-markdown", "text/markdown"];
const ORG = "text/x-org";

/** The links that TiddlyWiki reads in a text, in order. Code samples have none. */
const linksIn = (wiki: RelinkWiki, type: string, text: string): Node[] => {
  const collect = (nodes: Node[] = []): Node[] =>
    nodes.flatMap((node) => [
      ...(node.type === "link" && node.attributes?.to?.type === "string" ? [node] : []),
      ...(isEmbed(node) && node.attributes?.tiddler?.value ? [node] : []),
      // A Markdown link without "#" to a title that no note has, such as the old one after a rename.
      ...(String(node.attributes?.class?.value).includes("_codified_") && node.attributes?.href?.type === "string"
        ? [node]
        : []),
      ...collect(node.children),
    ]);
  // With Org-mode off an Org note parses as plain text, but a rename must still reach its links.
  const read = type === ORG && !orgEnabled(wiki) ? WIKITEXT : type;
  return collect(wiki.parseText(read, text).tree);
};
/** A `{{Title}}` transclusion, also of a field or through a template. */
const isEmbed = (node: Node) => node.type === "tiddler" && /^transclude(inline|block)$/.test(node.rule ?? "");

const target = (link: Node) => {
  if (isEmbed(link)) return link.attributes!.tiddler.value;
  if (link.type === "link") return link.attributes!.to.value;
  const href = String(link.attributes!.href.value);
  return targetTitle(href) ?? href;
};

const relinkWikitext = (text: string, links: Node[], from: string, to: string): string => {
  let next = text;
  // From the end, so that the earlier positions stay right.
  for (const link of links.filter((entry) => target(entry) === from).reverse()) {
    if (isEmbed(link)) {
      // The title is the first thing in the braces.
      next =
        next.slice(0, link.start) + next.slice(link.start, link.end).replace(from, () => to) + next.slice(link.end);
      continue;
    }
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
    // A transclusion: not a filter, or a flashcard's cloze, whose links are read on their own.
    String.raw`(?<!\{)\{\{(?!\{|c\d+::)(?:(?!\[\[)[^{}\n])*\}\}`,
    // The definition of a reference link: `[r]: Title`.
    String.raw`^( {0,3}\[(?:\\.|[^[\]\\\n])+\]:[ \t]*)(${TARGET})(${TIP})(?=[ \t]*$)`,
    String.raw`(!?)\[(${LABEL})\]\((?:[ \t]*\n)?[ \t]*(${TARGET})(${TIP})[ \t]*\)`,
  ].join("|"),
  "gm",
);

const unescapeMarkdown = (text: string) => text.replace(/\\([!-/:-@[-`{-~])/g, "$1");

const addressTitle = (address: string) => targetTitle(unescapeMarkdown(address.replace(/^<|>$/g, "")));

/** `address`, as the source spells it, pointing at `to` in the same form. */
const rewritten = (address: string, to: string) => {
  const angle = address.startsWith("<");
  const written = addressFor(angle ? address.slice(1) : address, to, angle);
  return angle ? `<${written}>` : written.replace(/[()]/g, "\\$&");
};

/** Rewrites the targets that name `from`. `pick` gives the title to write for each, or nothing to leave it. */
const relinkMarkdown = (text: string, from: string, pick: () => string | undefined): string =>
  text.replace(MARKDOWN_PARTS, (part, ...groups: (string | undefined)[]) => {
    const [, , definition, defined, definedTip, image, label, address, tip] = groups;
    if (part.startsWith("{{")) {
      const title = /^\{\{([^]*?)(?:\}\}|\\?\||!!|##)/.exec(part)?.[1].trim();
      const written = title === from ? pick() : undefined;
      return written === undefined ? part : part.replace(from, () => written);
    }
    if (part.startsWith("[[")) {
      const link = MARKDOWN_SYNTAX.readLink(part);
      const to = link?.title === from ? pick() : undefined;
      if (to === undefined) return part;
      return link!.label ? `[[${link!.label}|${to}]]` : `[[${to}]]`;
    }
    if (definition !== undefined) {
      const to = addressTitle(defined!) === from ? pick() : undefined;
      return to === undefined ? part : `${definition}${rewritten(defined!, to)}${definedTip}`;
    }
    if (label === undefined) return part;
    // A linked image: the picture inside the label may name the note too.
    const inner = relinkMarkdown(label, from, pick);
    const to = addressTitle(address!) === from ? pick() : undefined;
    if (to === undefined) return inner === label ? part : part.replace(label, () => inner);
    const named = unescapeMarkdown(label) === from ? MARKDOWN_SYNTAX.writeLink(to).split("](")[0].slice(1) : inner;
    return `${image}[${named}](${rewritten(address!, to)}${tip})`;
  });

/**
 * `relinkMarkdown` on the targets that TiddlyWiki reads as links or pictures only, not on text such as
 * a footnote, indented code or a comment. A first pass writes a marker in each place, to see which are read.
 */
const relinkRead = (wiki: RelinkWiki, type: string, text: string, from: string, to: string): string => {
  let places = 0;
  const marked = relinkMarkdown(text, from, () => `tiddlyplace${places++}x`);
  if (!places) return text;
  const read = new Set<number>();
  const visit = (nodes: Node[] = []) => {
    for (const node of nodes) {
      for (const key of ["to", "href", "src", "source", "tiddler"]) {
        const place = /tiddlyplace(\d+)x/.exec(String(node.attributes?.[key]?.value));
        if (place) read.add(Number(place[1]));
      }
      visit(node.children);
    }
  };
  visit(wiki.parseText(type, marked).tree);
  let place = 0;
  return relinkMarkdown(text, from, () => (read.has(place++) ? to : undefined));
};

/**
 * The Org parser gives no positions, so it judges each rewrite: one that moves no link is in a code sample and stays.
 * `[[file:Old.org]]` names a file, which keeps its name.
 */
const relinkOrg = (wiki: RelinkWiki, text: string, from: string, to: string): string => {
  const targets = (source: string) => linksIn(wiki, ORG, source).map(target);
  const before = targets(text);
  if (!before.includes(from) || targets(`[[${to}]]`)[0] !== to) return text;
  const pieces = text.split(`[[${from}]`);
  const write = (chosen: number[]) =>
    pieces.reduce((all, piece, index) => `${all}[[${chosen.includes(index) ? to : from}]${piece}`);
  // One use of a macro is one more link, so the number of links says nothing about the places.
  const hasMacros = /^#\+macro:/im.test(text);
  const pick = (places: number[]): number[] => {
    if (!places.length) return [];
    const after = targets(write(places));
    const moved = after.filter((title, index) => title !== before[index]);
    const right = after.length === before.length && moved.every((title) => title === to);
    if (right && !moved.length) return [];
    if (right && (places.length === 1 || (moved.length === places.length && !hasMacros))) return places;
    if (places.length === 1) return [];
    const half = places.length >> 1;
    return [...pick(places.slice(0, half)), ...pick(places.slice(half))];
  };
  const isSampleLine = (index: number) => /(?:^|\n)[ \t]*: [^\n]*$/.test(pieces.slice(0, index).join(`[[${from}]`));
  return write(pick(pieces.map((_, index) => index).filter((index) => index && !isSampleLine(index))));
};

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
  if (type === ORG) return relinkOrg(wiki, text, from, to);
  if (type === EXCALIDRAW_TYPE) return relinkDrawing(text, from, to);
  if (type !== WIKITEXT && !MARKDOWN.includes(type)) return text;
  // A rename asks every Markdown note, so parse one only when its text would change.
  const markdown = type === WIKITEXT ? undefined : relinkRead(wiki, type, text, from, to);
  if (markdown === text) return text;
  // A title that braces cannot hold leaves the embeds of the note as they are.
  const links = linksIn(wiki, type, text).filter((link) => !isEmbed(link) || !/[{}|]|!!|##/.test(to));
  const next = markdown ?? relinkWikitext(text, links, from, to);
  if (next === text) return text;
  const found = linksIn(wiki, type, next)
    .filter((link) => !isEmbed(link) || !/[{}|]|!!|##/.test(to))
    .map(target);
  const right = links.every((link, index) => {
    const was = target(link);
    // A plain form that the rewrite does not read stays, and does not hold back the others.
    return found[index] === (was === from ? to : was) || (link.type !== "link" && found[index] === was);
  });
  return right && found.length === links.length ? next : text;
};

/** Points the `note`, `show` and `links` of dashboard tiles at `to`. A title that an attribute cannot hold stays. */
const relinkTiles = (wiki: RelinkWiki, text: string, from: string, to: string): string => {
  const tilesIn = (source: string) => readTiles(wiki.parseText(WIKITEXT, source).tree, source);
  let next = text;
  // From the end, so that the places of the earlier tiles stay right.
  for (const tile of tilesIn(text).reverse()) {
    const { written } = tile;
    let changed: Tile = tile;
    for (const name of ["note", "show"] as const) {
      if (tile[name] === from) changed = changeTile(changed, name, to);
    }
    const links = parseTwList(tile.links);
    if (links.includes(from)) {
      const list = stringifyTwList(links.map((link) => (link === from ? to : link)));
      if (parseTwList(list).includes(to)) changed = changeTile(changed, "links", list);
    }
    if (changed === tile || !written) continue;
    const rewritten = changed.written!.text;
    const [read] = tilesIn(rewritten);
    const isWhole = (["note", "show", "links"] as const).every((name) => read?.[name] === changed[name]);
    if (isWhole) next = next.slice(0, written.start) + rewritten + next.slice(written.start + written.text.length);
  }
  return next;
};

/** TiddlyWiki `relinker` module: links and tiles in other notes and drawings follow a renamed note. */
export const relink = (wiki: RelinkWiki, from: string, to: string): void => {
  const titles = new Set([...wiki.getTiddlerBacklinks(from), ...wiki.getTiddlerBacktranscludes(from)]);
  // The old title is gone by now, so TiddlyWiki no longer reads a link without "#" as one.
  // With Org-mode off it reads no link at all in an Org note, which shows as plain text.
  const unread = orgEnabled(wiki) ? MARKDOWN : [...MARKDOWN, ORG];
  // Of the system tiddlers, only a customised Home holds tiles of the user's.
  const holdsTiles = (title: string, { type, text }: Fields) =>
    (!title.startsWith("$:/") || title === HOME_VIEW_TITLE) &&
    String(type || WIKITEXT) === WIKITEXT &&
    String(text ?? "").includes("<$tile");
  wiki.each((tiddler, title) => {
    const isUnread = unread.includes(String(tiddler.fields.type)) && !title.startsWith("$:/");
    if (isUnread || holdsTiles(title, tiddler.fields)) titles.add(title);
  });
  for (const title of titles) {
    const fields = wiki.tiddlerExists(title) ? wiki.getTiddler(title)?.fields : undefined;
    if (!fields) continue;
    const text = String(fields.text ?? "");
    const linked = relinkText(wiki, { text, type: String(fields.type ?? "") }, from, to);
    const next = holdsTiles(title, fields) ? relinkTiles(wiki, linked, from, to) : linked;
    if (next === text) continue;
    const stamp = wiki.getModificationFields();
    // An .org file states `modifier` in a drawer: the rename must not add one.
    if (fields.type === ORG) delete stamp.modifier;
    wiki.addTiddler({ ...fields, text: next, ...stamp });
  }
};
