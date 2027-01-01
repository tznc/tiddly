import type { DocRequest, DocSection } from "../../../lib/api";
import { parseTwList } from "../shared-tags";
import { EXPORT_FORMAT_VARIABLE, EXPORT_MARKDOWN_ATTRIBUTE } from "../lib/plugin-export";
import { CANVAS_TAG, parseLayout, readCanvasLinks } from "../tiddly-canvas/canvas-core";
import { markCitations } from "./citations";
import { imageSource } from "../tiddly-editor/note-image";
import { EXCALIDRAW_TYPE } from "../tiddly-excalidraw/excalidraw-core";
import { orgEnabled } from "../tiddly-org/enabled";
import { orgTasksAsText, taskLine } from "./task-lines";
import { TREE_ROOT_TAG } from "../tiddly-tree/tree-core";
import { TREES_VARIABLE, treeCards } from "../tiddly-tree/cards";

/** The part of `$tw.wiki` that assembly needs. */
export type DocWiki = {
  filterTiddlers(filter: string): string[];
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  getTiddlerText(title: string): string | undefined;
  isBinaryTiddler?(title: string): boolean | null;
  renderText(
    outputType: string,
    textType: string,
    text: string,
    options?: { variables?: Record<string, string> },
  ): string;
};

const SOURCE_FORMATS: Record<string, string> = {
  "text/x-markdown": "markdown",
  "text/markdown": "markdown",
  "text/x-latex": "latex",
  "application/x-tex": "latex",
  "text/x-typst": "typst",
  "text/x-org": "org",
};

/**
 * The Weavon reader for a tiddler type. Formats Weavon reads pass through as source;
 * anything else (wikitext above all) is rendered to HTML by TiddlyWiki first.
 */
export const sectionFormat = (type: unknown): string => (typeof type === "string" && SOURCE_FORMATS[type]) || "html";

/** A link with no description, which Org shows as a picture when it names an image. */
const ORG_PICTURE = /\[\[([^\][]+)\]\]/g;
/** A link written as a path. In any other link, "/" is part of the title. */
const ORG_PATH = /^(?:file:|\.{0,2}\/)/;

/** What the document holds for the data URI of a picture, which may be a redrawn one. */
export type Redraw = (src: string) => string;

/** The image tiddlers an Org body shows, by the link as written: the exporter cannot read the wiki. */
const orgImages = (wiki: DocWiki, body: string, redraw: Redraw): Record<string, string> => {
  const images: Record<string, string> = {};
  const dataUri = (title: string): string | undefined => {
    const { type, text } = wiki.getTiddler(title)?.fields ?? {};
    if (typeof type !== "string" || !type.startsWith("image/") || !text) return undefined;
    return type === "image/svg+xml"
      ? `data:${type},${encodeURIComponent(String(text))}`
      : `data:${type};base64,${text}`;
  };
  for (const [, written] of body.matchAll(ORG_PICTURE)) {
    const path = written.replace(/^file:/, "");
    const data =
      dataUri(written) ??
      (ORG_PATH.test(written) ? dataUri(path.replace(/::.*$/, "").replace(/^.*\//, "")) : undefined);
    // Keyed as the Org reader writes the target: it drops "file:" and adds "file://" to an absolute path.
    if (data) images[path.startsWith("/") ? `file://${path}` : path] = redraw(data);
  }
  return images;
};

export type Block =
  | { kind: "text"; text: string }
  | { kind: "transclude"; title: string; template: string | null }
  | { kind: "board"; title: string };

const TRANSCLUSION_LINE = /^\{\{([^{}|]+?)(?:\|\|([^{}]+?))?\}\}$/;
const BOARD_LINE = /^<\$tiddly-tree-board\s+tiddler=("""|"|')((?:(?!\1).)+)\1\s*(?:\/>|>\s*<\/\$tiddly-tree-board>)$/;

/** Splits a body at lines that are only a transclusion (`{{Title}}` or `{{Title||Template}}`) or a tree's board. */
export const splitBlocks = (text: string): Block[] => {
  const blocks: Block[] = [];
  let pending: string[] = [];
  const flush = () => {
    const chunk = pending.join("\n").trim();
    if (chunk) blocks.push({ kind: "text", text: chunk });
    pending = [];
  };
  for (const line of text.split("\n")) {
    const board = BOARD_LINE.exec(line.trim());
    if (board) {
      flush();
      blocks.push({ kind: "board", title: board[2] });
      continue;
    }
    const match = TRANSCLUSION_LINE.exec(line.trim());
    if (!match) {
      pending.push(line);
      continue;
    }
    flush();
    blocks.push({
      kind: "transclude",
      title: match[1].trim(),
      template: match[2]?.trim() ?? null,
    });
  }
  flush();
  return blocks;
};

const isCanvas = (wiki: DocWiki, title: string): boolean =>
  parseTwList(wiki.getTiddler(title)?.fields.tags).includes(CANVAS_TAG);

const textOf = (wiki: DocWiki, title: string): string => String(wiki.getTiddler(title)?.fields.text ?? "");

const escapeHtml = (text: string): string => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

const link = (title: string): string => `<a href="#${encodeURIComponent(title)}">${escapeHtml(title)}</a>`;

/** A canvas holds positions, so it is written as its cards, each with the links drawn from it. */
const writeCanvas = (wiki: DocWiki, canvas: string): string => {
  const layout = parseLayout(textOf(wiki, canvas));
  if (!layout) return "<p>This canvas could not be read.</p>";
  const cards = Object.keys(layout);
  if (!cards.length) return "<p>This canvas has no cards.</p>";
  const list = (items: string[]) =>
    items.length ? `<ul>${items.map((item) => `<li>${item}</li>`).join("")}</ul>` : "";
  const items = cards.map((card) => {
    const drawn = readCanvasLinks(textOf(wiki, card), canvas).filter((to) => to !== card && cards.includes(to));
    return link(card) + list(drawn.map(link));
  });
  return list(items);
};

const MULTILINE_DEFINITION = /^\\(define|procedure|function|widget)\s+\S+\([^)]*\)\s*$/;

/** The pragma lines (`\define`, `\whitespace`, …) at the top of a wikitext body. */
export const leadingPragmas = (text: string): string => {
  const kept: string[] = [];
  let inDefinition = false;
  for (const line of text.split("\n")) {
    if (inDefinition) {
      kept.push(line);
      if (line.trim() === "\\end") inDefinition = false;
    } else if (line.startsWith("\\")) {
      kept.push(line);
      inDefinition = MULTILINE_DEFINITION.test(line.trim());
    } else if (line.trim() !== "") {
      break;
    }
  }
  return kept.join("\n").trim();
};

// Code comes first, so that an image written in code stays as it is.
const CODE_OR_IMAGE = /(`+|~~~)[^]*?\1|(!\[(?:\\.|[^\]\\])*\]\()([^()\s]+)/g;

/** An exported file is read outside the wiki, so it carries the pictures of the image notes it shows. */
const withPictures = (wiki: DocWiki, markdown: string, redraw: Redraw): string =>
  markdown.replace(CODE_OR_IMAGE, (match, _code, open?: string, src?: string) => {
    if (!open) return match;
    const source = imageSource(wiki, src!);
    const shown = source.startsWith("data:") ? redraw(source) : source;
    return shown !== src ? `${open}${shown}` : match;
  });

const CITE_MACROS = "$:/plugins/tiddly-cite/macros";

/** A table cell holds the lines of its code as `<br>`, which a reader of HTML drops in code. */
const codeLines = (html: string): string =>
  html.replace(/<pre[^]*?<\/pre>/g, (code) => code.replace(/<br\s*\/?>/g, "\n"));

/** `trees` are the trees that the document already writes, so a board of one of them adds nothing. */
const renderWikitext = (
  wiki: DocWiki,
  owner: string,
  text: string,
  trees: string[],
  variables: Record<string, string> = {},
): DocSection => ({
  title: null,
  format: "html",
  // Rendering to a string does not import global procedures, so `<<bibliography>>` would vanish.
  source: codeLines(
    wiki.renderText(
      "text/html",
      "text/vnd.tiddlywiki",
      wiki.getTiddler(CITE_MACROS) ? `\\import ${CITE_MACROS}\n${text}` : text,
      { variables: { currentTiddler: owner, [TREES_VARIABLE]: JSON.stringify(trees), ...variables } },
    ),
  ),
});

const isTree = (fields: Record<string, unknown>): boolean => [fields.tags].flat().includes(TREE_ROOT_TAG);

/** A note whose text is a file, not writing. SVG is one too, though a wiki holds it as text. */
const isFile = (wiki: DocWiki, title: string, type: unknown): boolean =>
  type === "image/svg+xml" || !!wiki.isBinaryTiddler?.(title);

const enter = (path: string[], title: string): string[] => {
  if (path.includes(title)) throw new Error(`Circular transclusion: ${[...path, title].join(" → ")}`);
  return [...path, title];
};

/** A tree's cards as one linear text: the sections of each card, then those of its children. */
const expandCards = (wiki: DocWiki, root: string, path: string[], redraw: Redraw): DocSection[] => {
  const inside = enter(path, root);
  return treeCards(wiki, root).flatMap((card) => expand(wiki, card, inside, redraw));
};

/** A code block or a comment, which are skipped, or a board or a user's plugin that has its lines to itself. */
const MARKDOWN_WIDGETS =
  /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)*(`{3,}(?![^\n]*`)|~{3,})[\s\S]*?(?:^[ \t]*\1[`~]*[ \t]*$|$(?![\s\S]))|<!--[\s\S]*?-->|^( {0,3})(<\$(tiddly-board|user-[\w.-]+)(?:\s(?:"[^"]*"|'[^']*'|<<[^<>]*>>|[^'"<>])*)?(?:\/>|><\/\$\4>))[ \t]*$/gm;

/** Markdown would read this text after a list as a part of the list. In a list item, it can be the next item. */
const JOINS_LIST = /^\s*\n(?: {2}|\t| ?(?:[-*+]|\d+[.)])[ \t])/;

const escapeMarkdown = (text: string): string => text.replace(/[!-/:-@[-`{-~]/g, "\\$&");

/** Markdown with its boards written out, and its plugin tags replaced by what each plugin exports. The rest stays one text, so its footnotes still work. */
const writeWidgets = (wiki: DocWiki, owner: string, text: string, trees: string[]): string =>
  text.replace(MARKDOWN_WIDGETS, (part, _fence, indent, tag, name, at: number) => {
    if (!tag) return part;
    const { body } = new DOMParser().parseFromString(
      renderWikitext(wiki, owner, `${tag}\n`, trees, { [EXPORT_FORMAT_VARIABLE]: "markdown" }).source,
      "text/html",
    );
    const marks: Record<string, string> = { H3: "\n### ", LI: "- " };
    const isBoard = name === "tiddly-board";
    const lines = [...body.querySelectorAll("h3, li, p")].flatMap((element) => {
      const line = `${marks[element.tagName] ?? ""}${escapeMarkdown(element.textContent ?? "")}`;
      return element.matches("h3 + ul > li:first-child") ? ["", line] : [line];
    });
    const given = body.querySelector(`[${EXPORT_MARKDOWN_ATTRIBUTE}]`)?.textContent;
    const drawn = (isBoard ? lines.join("\n") : (given ?? escapeMarkdown(body.textContent ?? "")))
      .trim()
      .replace(/^(?=.)/gm, indent);
    return `\n${drawn}\n${!indent && JOINS_LIST.test(text.slice(at + part.length)) ? "\n<!-- -->\n" : ""}`;
  });

/** A code block, which is skipped, or a table. */
const FENCE_OR_TABLE = /^ {0,3}(```|~~~)[^]*?^ {0,3}\1|((?:^\|.*(?:\n|$))+)/gm;
/** What only TiddlyWiki draws in a table cell: a block written as HTML, or an embed. */
const DRAWN_BY_WIKI = /<(?:ul|ol|h[1-6]|blockquote|pre|hr)[ >]|(?<!\{)\{\{(?!c\d+::)[^{}]+\}\}/;
/** A footnote or link definition. Its text cannot be read in pieces. */
const DEFINITION = /^ {0,3}\[[^\]\n]+\]:/m;

/** Markdown, with each table that needs TiddlyWiki drawn to HTML by it. */
const drawTables = (wiki: DocWiki, owner: string, source: string): DocSection[] => {
  const sections: DocSection[] = [];
  let last = 0;
  const keep = (end: number) => {
    const text = source.slice(last, end).trim();
    if (text) sections.push({ title: null, format: "markdown", source: text });
  };
  for (const match of DEFINITION.test(source) ? [] : source.matchAll(FENCE_OR_TABLE)) {
    const table = match[2];
    if (!table || !DRAWN_BY_WIKI.test(table)) continue;
    keep(match.index);
    const drawn = wiki.renderText("text/html", "text/x-markdown", table, { variables: { currentTiddler: owner } });
    // Without the wrapper and attributes of the read view, which a Markdown export would show.
    // citations.ts finds a citation by its class.
    const bare = drawn
      .replace(/^<div class="markdown">|<\/div>$/g, "")
      .replace(/ (?:rel|target|class(?!="(?:language-|tiddly-(?:cite|bibliography)")))="[^"]*"/g, "");
    sections.push({ title: null, format: "html", source: codeLines(markCitations(wiki, bare)) });
    last = match.index + table.length;
  }
  keep(source.length);
  return sections;
};

const expand = (wiki: DocWiki, title: string, path: string[], redraw: Redraw): DocSection[] => {
  const inside = enter(path, title);
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) {
    throw new Error(
      path.length ? `Transcluded tiddler not found: ${title} (in ${path.at(-1)})` : `Tiddler not found: ${title}`,
    );
  }
  // A drawing's text is scene JSON: its widget writes the picture instead.
  if (tiddler.fields.type === EXCALIDRAW_TYPE) return [renderWikitext(wiki, title, "<$excalidraw/>", path)];
  const canvas = isCanvas(wiki, title);
  const file = isFile(wiki, title, tiddler.fields.type);
  const body = file || canvas ? "" : String(tiddler.fields.text ?? "");
  const format = sectionFormat(tiddler.fields.type);
  const pragmas = format === "html" ? leadingPragmas(body) : "";
  const task = orgEnabled(wiki) ? taskLine(tiddler.fields) : "";
  // A tree's writing is in its cards, which follow its own text unless that text places the board.
  const blocks = splitBlocks(body);
  const ownBoard = (block: Block): boolean => block.kind === "board" && block.title === title;
  const tree = isTree(tiddler.fields);
  if (tree && !blocks.some(ownBoard)) blocks.push({ kind: "board", title });
  const trees = tree ? inside : path;
  const sections = blocks.flatMap((block): DocSection[] => {
    if (block.kind === "board") return expandCards(wiki, block.title, ownBoard(block) ? path : inside, redraw);
    if (block.kind === "transclude") {
      if (block.template) return [renderWikitext(wiki, title, `{{${block.title}||${block.template}}}`, trees)];
      return expand(wiki, block.title, inside, redraw);
    }
    if (format !== "html") {
      let source = block.text;
      if (format === "markdown") {
        const drawn = drawTables(
          wiki,
          title,
          withPictures(wiki, writeWidgets(wiki, title, source, trees).trim(), redraw),
        );
        // A list filter in Markdown needs to know whose note it is in.
        return drawn.map((part) => (part.source.includes("bibliography") ? { ...part, owner: title } : part));
      }
      if (format === "org") source = orgTasksAsText(source);
      const images = format === "org" ? orgImages(wiki, source, redraw) : {};
      return [{ title: null, format, source, ...(Object.keys(images).length && { images }) }];
    }
    if (block.text === pragmas) return [];
    const text = pragmas && !block.text.startsWith(pragmas) ? `${pragmas}\n${block.text}` : block.text;
    return [renderWikitext(wiki, title, text, trees)];
  });
  if (canvas) sections.unshift({ title: null, format: "html", source: writeCanvas(wiki, title) });
  // The picture widget writes a picture, or else the note's name.
  if (file) sections.unshift(renderWikitext(wiki, title, "<$excalidraw/>", path));
  return task ? [{ title: null, format: "markdown", source: task }, ...sections] : sections;
};

/**
 * Builds the export request for any tiddler: its body in order, split at block-level
 * transclusions. Each transcluded tiddler is passed in its own format (expanded
 * recursively) and the text between them in the host's format, so a Markdown
 * document can hold LaTeX and Typst sections without flattening them.
 */
export const buildDocRequest = (wiki: DocWiki, title: string, redraw: Redraw = (src) => src): DocRequest => {
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) throw new Error(`Tiddler not found: ${title}`);
  const { fields } = tiddler;
  return {
    title: typeof fields["doc-title"] === "string" && fields["doc-title"] ? fields["doc-title"] : title,
    authors: parseTwList(fields["doc-authors"]),
    sections: expand(wiki, title, [], redraw),
  };
};

/**
 * Every title a tiddler's export depends on: itself and, depth first, each tiddler
 * (and template) it transcludes at block level, and the cards of a canvas. No rendering, so cheap enough to
 * decide on each wiki change whether a preview needs refreshing. `walked` holds those whose own
 * transclusions are in the list: a canvas's cards are not, until something transcludes them.
 */
export const docTitles = (wiki: DocWiki, title: string, seen: string[] = [], walked = new Set<string>()): string[] => {
  if (walked.has(title)) return seen;
  walked.add(title);
  if (!seen.includes(title)) seen.push(title);
  if (isCanvas(wiki, title)) {
    const cards = Object.keys(parseLayout(textOf(wiki, title)) ?? {});
    seen.push(...cards.filter((card) => !seen.includes(card)));
    return seen;
  }
  const fields = wiki.getTiddler(title)?.fields;
  const addCards = (root: string) => treeCards(wiki, root).forEach((card) => docTitles(wiki, card, seen, walked));
  for (const block of splitBlocks(String(fields?.text ?? ""))) {
    if (block.kind === "text") continue;
    docTitles(wiki, block.title, seen, walked);
    if (block.kind === "board") addCards(block.title);
    else if (block.template && !seen.includes(block.template)) seen.push(block.template);
  }
  if (fields && isTree(fields)) addCards(title);
  return seen;
};

/** Whether a wiki change can alter a document with these `docTitles`. A new card is not one of them yet, but its tree is. */
export const docChanged = (wiki: DocWiki, deps: string[], changed: Record<string, unknown>): boolean =>
  Object.keys(changed).some(
    (title) => deps.includes(title) || deps.includes(String(wiki.getTiddler(title)?.fields["tree-root"])),
  );
