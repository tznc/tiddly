import type { DocRequest, DocSection } from "../../../lib/api";
import { parseTwList } from "../shared-tags";
import { CANVAS_TAG, parseLayout, readCanvasLinks } from "../tiddly-canvas/canvas-core";

/** The part of `$tw.wiki` that assembly needs. */
export type DocWiki = {
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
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

export type Block = { kind: "text"; text: string } | { kind: "transclude"; title: string; template: string | null };

const TRANSCLUSION_LINE = /^\{\{([^{}|]+?)(?:\|\|([^{}]+?))?\}\}$/;

/** Splits a body at lines that are only a transclusion (`{{Title}}` or `{{Title||Template}}`). */
export const splitBlocks = (text: string): Block[] => {
  const blocks: Block[] = [];
  let pending: string[] = [];
  const flush = () => {
    const chunk = pending.join("\n").trim();
    if (chunk) blocks.push({ kind: "text", text: chunk });
    pending = [];
  };
  for (const line of text.split("\n")) {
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

const renderWikitext = (wiki: DocWiki, owner: string, text: string): DocSection => ({
  title: null,
  format: "html",
  source: wiki.renderText("text/html", "text/vnd.tiddlywiki", text, {
    variables: { currentTiddler: owner },
  }),
});

/** A code block or a comment, which are skipped, or a board that has its lines to itself. */
const MARKDOWN_BOARDS =
  /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)*(`{3,}(?![^\n]*`)|~{3,})[\s\S]*?(?:^[ \t]*\1[`~]*[ \t]*$|$(?![\s\S]))|<!--[\s\S]*?-->|^( {0,3})(<\$tiddly-board(?:\s(?:"[^"]*"|'[^']*'|<<[^<>]*>>|[^'"<>])*)?(?:\/>|><\/\$tiddly-board>))[ \t]*$/gm;

/** Markdown would read this text after a list as a part of the list. In a list item, it can be the next item. */
const JOINS_LIST = /^\s*\n(?: {2}|\t| ?(?:[-*+]|\d+[.)])[ \t])/;

const escapeMarkdown = (text: string): string => text.replace(/[!-/:-@[-`{-~]/g, "\\$&");

/** Markdown with its boards written out as headings and lists. The rest stays one text, so its footnotes still work. */
const writeBoards = (wiki: DocWiki, owner: string, text: string): string =>
  text.replace(MARKDOWN_BOARDS, (part, _fence, indent, board, at: number) => {
    if (!board) return part;
    const { body } = new DOMParser().parseFromString(renderWikitext(wiki, owner, `${board}\n`).source, "text/html");
    const marks: Record<string, string> = { H3: "\n### ", LI: "- " };
    const lines = [...body.querySelectorAll("h3, li, p")].flatMap((element) => {
      const line = `${marks[element.tagName] ?? ""}${escapeMarkdown(element.textContent ?? "")}`;
      return element.matches("h3 + ul > li:first-child") ? ["", line] : [line];
    });
    const drawn = lines
      .join("\n")
      .trim()
      .replace(/^(?=.)/gm, indent);
    return `\n${drawn}\n${!indent && JOINS_LIST.test(text.slice(at + part.length)) ? "\n<!-- -->\n" : ""}`;
  });

const expand = (wiki: DocWiki, title: string, path: string[]): DocSection[] => {
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) {
    throw new Error(
      path.length ? `Transcluded tiddler not found: ${title} (in ${path.at(-1)})` : `Tiddler not found: ${title}`,
    );
  }
  if (isCanvas(wiki, title)) return [{ title: null, format: "html", source: writeCanvas(wiki, title) }];
  const body = String(tiddler.fields.text ?? "");
  const format = sectionFormat(tiddler.fields.type);
  const pragmas = format === "html" ? leadingPragmas(body) : "";
  return splitBlocks(body).flatMap((block): DocSection[] => {
    if (block.kind === "transclude") {
      if (block.template) return [renderWikitext(wiki, title, `{{${block.title}||${block.template}}}`)];
      if ([...path, title].includes(block.title)) {
        throw new Error(`Circular transclusion: ${[...path, title, block.title].join(" → ")}`);
      }
      return expand(wiki, block.title, [...path, title]);
    }
    if (format !== "html") {
      const source = format === "markdown" ? writeBoards(wiki, title, block.text).trim() : block.text;
      return [{ title: null, format, source }];
    }
    if (block.text === pragmas) return [];
    const text = pragmas && !block.text.startsWith(pragmas) ? `${pragmas}\n${block.text}` : block.text;
    return [renderWikitext(wiki, title, text)];
  });
};

/**
 * Builds the export request for any tiddler: its body in order, split at block-level
 * transclusions. Each transcluded tiddler is passed in its own format (expanded
 * recursively) and the text between them in the host's format, so a Markdown
 * document can hold LaTeX and Typst sections without flattening them.
 */
export const buildDocRequest = (wiki: DocWiki, title: string): DocRequest => {
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) throw new Error(`Tiddler not found: ${title}`);
  const { fields } = tiddler;
  return {
    title: typeof fields["doc-title"] === "string" && fields["doc-title"] ? fields["doc-title"] : title,
    authors: parseTwList(fields["doc-authors"]),
    sections: expand(wiki, title, []),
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
  for (const block of splitBlocks(String(wiki.getTiddler(title)?.fields.text ?? ""))) {
    if (block.kind !== "transclude") continue;
    docTitles(wiki, block.title, seen, walked);
    if (block.template && !seen.includes(block.template)) seen.push(block.template);
  }
  return seen;
};
