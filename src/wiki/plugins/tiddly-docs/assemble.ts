import type { DocRequest, DocSection } from "../../../lib/api";
import { parseTwList } from "../shared-tags";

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

/** A link with no description, which Org shows as a picture when it names an image. */
const ORG_PICTURE = /\[\[([^\][]+)\]\]/g;
/** A link written as a path. In any other link, "/" is part of the title. */
const ORG_PATH = /^(?:file:|\.{0,2}\/)/;

/** The image tiddlers an Org body shows, by the link as written: the exporter cannot read the wiki. */
const orgImages = (wiki: DocWiki, body: string): Record<string, string> => {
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
    if (data) images[path.startsWith("/") ? `file://${path}` : path] = data;
  }
  return images;
};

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
      const images = format === "org" ? orgImages(wiki, block.text) : {};
      return [{ title: null, format, source, ...(Object.keys(images).length && { images }) }];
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
 * (and template) it transcludes at block level. No rendering, so cheap enough to
 * decide on each wiki change whether a preview needs refreshing.
 */
export const docTitles = (wiki: DocWiki, title: string, seen: string[] = []): string[] => {
  if (seen.includes(title)) return seen;
  seen.push(title);
  for (const block of splitBlocks(String(wiki.getTiddler(title)?.fields.text ?? ""))) {
    if (block.kind !== "transclude") continue;
    docTitles(wiki, block.title, seen);
    if (block.template && !seen.includes(block.template)) seen.push(block.template);
  }
  return seen;
};
