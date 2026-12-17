import type { DocRequest, DocSection } from "../../../lib/api";
import { parseTwList } from "../shared-tags";

/** A tiddler with this tag is a document whose `list` field orders its section tiddlers. */
export const DOC_TAG = "$:/tags/tiddly/Document";

/** The part of `$tw.wiki` that assembly needs. */
export type DocWiki = {
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  renderTiddler(outputType: string, title: string): string;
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
 * The Weavon reader for a tiddler type. Source formats Weavon reads pass through;
 * everything else (wikitext above all) is rendered to HTML by TiddlyWiki first, so
 * transclusions, macros and widgets resolve exactly as they display.
 */
export const sectionFormat = (type: unknown): string =>
  (typeof type === "string" && SOURCE_FORMATS[type]) || "html";

const section = (
  wiki: DocWiki,
  title: string,
  heading: string | null,
): DocSection => {
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) throw new Error(`Tiddler not found: ${title}`);
  const format = sectionFormat(tiddler.fields.type);
  const source =
    format === "html"
      ? wiki.renderTiddler("text/html", title)
      : String(tiddler.fields.text ?? "");
  return { title: heading, format, source };
};

/**
 * Builds the export request for a tiddler. A document tiddler (tagged {@link DOC_TAG})
 * yields its body, then each tiddler of its `list` in order, each under a heading
 * unless `doc-section-headings` is `no`. Any other tiddler is exported as is.
 */
export const buildDocRequest = (wiki: DocWiki, title: string): DocRequest => {
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) throw new Error(`Tiddler not found: ${title}`);
  const { fields } = tiddler;
  const meta = {
    title:
      typeof fields["doc-title"] === "string" && fields["doc-title"]
        ? fields["doc-title"]
        : title,
    authors: parseTwList(fields["doc-authors"]),
  };
  if (!parseTwList(fields.tags).includes(DOC_TAG)) {
    return { ...meta, sections: [section(wiki, title, null)] };
  }
  const headings = fields["doc-section-headings"] !== "no";
  const body = String(fields.text ?? "").trim()
    ? [section(wiki, title, null)]
    : [];
  const parts = parseTwList(fields.list).map((part) =>
    section(wiki, part, headings ? part : null),
  );
  return { ...meta, sections: [...body, ...parts] };
};
