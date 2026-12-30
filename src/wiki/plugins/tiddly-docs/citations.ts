/**
 * Citations in exports: formats `[@key]` and `<<bibliography>>` with the same `cite_render` call,
 * sources and style as the wiki view. Does nothing while the Citations plugin is off.
 */
import type { CiteItem, CiteRendered, CslItem, DocRequest, DocSection } from "../../../lib/api";
import { bibliographyGroups } from "../tiddly-cite/bibliography";
import { CITATION_PATTERN, findCitations, KEY } from "../tiddly-cite/citations";
import { STYLE_CONFIG } from "../tiddly-cite/config";
import { savedReferences } from "../tiddly-cite/references";
import { safeCiteHtml } from "../tiddly-cite/safe-html";
import type { DocWiki } from "./assemble";

export type CiteWiki = Pick<DocWiki, "getTiddler"> & Partial<Pick<DocWiki, "filterTiddlers">>;

export type CiteBridge = {
  cite_render?: (groups: CiteItem[][], style?: string, saved?: CslItem[]) => Promise<CiteRendered>;
  docs_render?: (request: DocRequest, target: string) => Promise<string>;
};

type Cite = { source: string; items: CiteItem[] };
/** `groups` is set for a list with a filter; without one the list covers the whole document. */
type List = { groups?: CiteItem[][] };
type Part = Cite | List;
/** A section as citations and reference lists in order, plus how to write it back around them. */
type Parsed = { parts: Part[]; write: (texts: string[]) => DocSection };

/** Markdown where an `@` or `<<bibliography>>` is not a citation or a list: code, math, links, HTML. */
const MARKDOWN_PARTS = new RegExp(
  [
    // A filtered or plain reference list on its own line.
    /^[ \t]*(?:<<bibliography(?<macro>[^\n]*?)>>|<\$tiddly-bibliography(?<widget>[^\n]*?)\/>)[ \t]*$/.source,
    /^[ \t]*(?<fence>`{3,}|~{3,})[\s\S]*?(?:^[ \t]*\k<fence>[`~]*[ \t]*$|(?![\s\S]))/.source,
    // Indented code, but not the continuation of a list item or a footnote.
    /(?<=(?:^|\n)(?![ \t]|[-*+] |\d+[.)] |\[\^)[^\n]*\n(?:[ \t]*\n)+)(?: {4}|\t).*(?:\n(?: {4}|\t).*)*/.source,
    /(?<ticks>`+)(?:(?!\n[ \t]*\n)[\s\S])*?\k<ticks>/.source,
    /\$\$[\s\S]*?\$\$|\$(?!\s)[^$\n]+?(?<!\s)\$(?!\d)/.source,
    // A link definition is skipped; a footnote definition ("[^1]: …") is text.
    /<!--[\s\S]*?-->|<[A-Za-z/][^<>\n]*>|\]\([^)\n]*\)|^\[(?!\^)[^\]\n]+\]:.*$|\\./.source,
    // "^[…]" is an inline footnote, not a citation group. A superscript may end right before a group.
    /\^[^^\s[\]]+\^|\^\[/.source,
    `(?<=\\^\\[)@(?<noteKey>${KEY})`,
    `(?<cite>${CITATION_PATTERN.source})`,
  ].join("|"),
  "gm",
);

const filteredList = (wiki: CiteWiki, args: string): List => {
  const filter = args
    .trim()
    .replace(/^filter\s*[=:]\s*/, "")
    .replace(/^("""|"|'|\[\[(?=\[))([\s\S]*?)(\1|\]\])$/, "$2");
  if (!filter) return {};
  const titles = wiki.filterTiddlers?.(filter) ?? [];
  return {
    groups: bibliographyGroups(titles.map((title) => String(wiki.getTiddler(title)?.fields.text ?? ""))),
  };
};

const parseMarkdown = (wiki: CiteWiki, section: DocSection): Parsed => {
  const parts: Part[] = [];
  const pieces: string[] = [];
  let end = 0;
  for (const match of section.source.matchAll(MARKDOWN_PARTS)) {
    const { macro, widget, cite, noteKey } = match.groups!;
    let part: Part;
    if (macro !== undefined || widget !== undefined) part = filteredList(wiki, macro ?? widget);
    else if (cite !== undefined && findCitations(cite).length) part = findCitations(cite)[0];
    else if (noteKey !== undefined) part = { source: match[0], items: [{ key: noteKey, authorInText: true }] };
    else continue;
    pieces.push(section.source.slice(end, match.index));
    parts.push(part);
    end = match.index + match[0].length;
  }
  pieces.push(section.source.slice(end));
  const write = (texts: string[]) => ({
    ...section,
    source: pieces.map((piece, index) => piece + (texts[index] ?? "")).join(""),
  });
  return { parts, write };
};

/** Wikitext already rendered by TiddlyWiki: the citation widgets left their items on the elements. */
const parseHtml = (section: DocSection): Parsed => {
  const holder = document.createElement("template");
  holder.innerHTML = section.source;
  const elements = [...holder.content.querySelectorAll("span.tiddly-cite[data-items], div.tiddly-bibliography")];
  const parts = elements.map((element): Part => {
    const items = element.getAttribute("data-items");
    if (items)
      return {
        source: element.getAttribute("data-source") ?? element.textContent ?? "",
        items: JSON.parse(items) as CiteItem[],
      };
    const groups = element.getAttribute("data-groups");
    return groups ? { groups: JSON.parse(groups) as CiteItem[][] } : {};
  });
  const write = (texts: string[]) => {
    elements.forEach((element, index) => {
      const replacement = document.createElement("template");
      replacement.innerHTML = texts[index];
      element.replaceWith(replacement.content);
    });
    return { ...section, source: holder.innerHTML };
  };
  return { parts, write };
};

/** Weavon's citation HTML as Pandoc Markdown, so a Markdown section keeps italics, links and so on. */
const toMarkdown = (node: Node): string => {
  // Library text must not become markup: braces are attributes, "!" before a link is a picture.
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? "").replace(/[\\`*_[\]<>^~$@|&{}!]/g, "\\$&");
  const inner = [...node.childNodes].map(toMarkdown).join("");
  if (!(node instanceof Element)) return inner;
  const tag = node.tagName.toLowerCase();
  if (tag === "em" || tag === "i") return `*${inner}*`;
  if (tag === "strong" || tag === "b") return `**${inner}**`;
  if (tag === "sup") return `^${inner.replace(/ /g, "\\ ")}^`;
  if (tag === "sub") return `~${inner.replace(/ /g, "\\ ")}~`;
  const href = () => (node.getAttribute("href") ?? "").replace(/[<>\\\s`|]/g, encodeURIComponent);
  if (tag === "a") return `[${inner}](<${href()}>)`;
  if (node.classList.contains("smallcaps")) return `[${inner}]{.smallcaps}`;
  return inner;
};

const markdownOf = (html: string): string => {
  const holder = document.createElement("template");
  holder.innerHTML = html;
  // An entry that starts "1." or "A)" must not become a list.
  return toMarkdown(holder.content)
    .trim()
    .replace(/^(\w{1,4})([.)])/, "$1\\$2")
    .replace(/^[#+\-(:]/, "\\$&");
};

/** Library text is untrusted, so an export keeps only what the wiki view shows. */
const safe = (html: string): string => {
  const holder = document.createElement("div");
  holder.append(...safeCiteHtml(html));
  return holder.innerHTML;
};

/** A numbered style's number and reference are two blocks, or spans, that writers would split. */
const oneLine = (html: string): string => {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  for (const block of holder.querySelectorAll("div.csl-left-margin, div.csl-right-inline")) {
    block.replaceWith(...block.childNodes, " ");
  }
  return holder.innerHTML.trim();
};

const referenceList = (format: string, rendered: CiteRendered): string => {
  const entries = rendered.bibliography.map((entry) => oneLine(safe(entry.html)));
  if (format === "html") {
    const divs = entries.map((entry) => `<div class="csl-entry">${entry}</div>`).join("");
    return `<div id="refs" class="references">${divs}</div>`;
  }
  const divs = entries.map((entry) => `::: {.csl-entry}\n${markdownOf(entry)}\n:::\n\n`).join("");
  return `\n::: {#refs .references}\n\n${divs}:::\n`;
};

/**
 * Markdown keeps `[@key]` for Pandoc, with an empty `refs` block where a list was asked for. Rendered
 * wikitext would escape both, so it is converted here, with placeholders in their place.
 */
const keepKeys = async (bridge: CiteBridge, section: DocSection, { parts, write }: Parsed): Promise<DocSection> => {
  if (parts.length === 0) return section;
  const kept = parts.map((part) => ("source" in part ? part.source : "\n::: {#refs .references}\n:::\n"));
  if (section.format !== "html") return write(kept);
  const marks = parts.map((part, index) => ("source" in part ? `TWCITE${index}X` : `<p>TWCITE${index}X</p>`));
  const markdown = await bridge.docs_render!({ sections: [write(marks)] }, "markdown");
  const source = markdown.replace(/TWCITE(\d+)X/g, (_, index: string) => kept[Number(index)]);
  return { ...section, format: "markdown", source };
};

export const withCitations = async (
  wiki: CiteWiki,
  bridge: CiteBridge,
  request: DocRequest,
  target: string,
): Promise<DocRequest> => {
  if (!wiki.getTiddler("$:/plugins/tiddly-cite/cite-rule.js") || !bridge.cite_render) return request;
  const parsed = request.sections.map((section) => {
    if (section.format === "markdown") return parseMarkdown(wiki, section);
    return section.format === "html" ? parseHtml(section) : { parts: [], write: () => section };
  });
  if (target === "markdown") {
    const sections = request.sections.map((section, index) => keepKeys(bridge, section, parsed[index]));
    return { ...request, sections: await Promise.all(sections) };
  }

  const parts = parsed.flatMap((section) => section.parts);
  const cites = parts.filter((part): part is Cite => "source" in part);
  const lists = parts.filter((part): part is List => !("source" in part));
  if (cites.length === 0 && lists.every((list) => !list.groups?.length)) {
    // Nothing is cited: a list stays empty, as in the wiki, and everything else is left as it was.
    const sections = parsed.map(({ parts, write }, index) =>
      parts.length ? write(parts.map(() => "")) : request.sections[index],
    );
    return { ...request, sections };
  }

  const style = String(wiki.getTiddler(STYLE_CONFIG)?.fields.text ?? "").trim() || undefined;
  const render = (groups: CiteItem[][]) => {
    const keys = groups.flat().map((item) => item.key);
    const saved = savedReferences(keys, (title) => wiki.getTiddler(title)?.fields["cite-csl"] as string | undefined);
    return bridge.cite_render!(groups, style, saved);
  };
  // One call for every citation, in order, so numbered styles count through the whole document.
  const whole = await render(cites.map((cite) => cite.items));
  const filtered = new Map<List, CiteRendered>();
  for (const list of lists) if (list.groups?.length) filtered.set(list, await render(list.groups));

  // The whole-document list goes to the last place that asks for one, or else to the end.
  const main = lists.filter((list) => !list.groups).at(-1);
  let next = 0;
  const sections = parsed.map(({ parts, write }, index) => {
    const section = request.sections[index];
    if (parts.length === 0) return section;
    const format = (html: string) => (section.format === "html" ? html : markdownOf(html));
    return write(
      parts.map((part) => {
        if ("source" in part) {
          const html = safe(whole.citations[next++]);
          // As in the wiki, a bare @word that no source knows stays as it was written.
          const word = part.items.length === 1 && part.items[0].authorInText;
          if (!word || !whole.missing.includes(part.items[0].key)) return format(html);
          return section.format === "html" ? part.source.replace(/&/g, "&amp;").replace(/</g, "&lt;") : part.source;
        }
        if (part === main) return referenceList(section.format, whole);
        const own = filtered.get(part);
        return own ? referenceList(section.format, own) : "";
      }),
    );
  });
  if (lists.length === 0 && whole.bibliography.length > 0) {
    sections.push({
      title: null,
      format: "html",
      source: referenceList("html", whole),
    });
  }
  return { ...request, sections };
};
