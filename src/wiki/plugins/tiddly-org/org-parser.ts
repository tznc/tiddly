/**
 * TiddlyWiki parser for `text/x-org` tiddlers: parses with orga and turns its AST into TW
 * parse-tree nodes, so links, `<$tiddly-cite>` and `<$org-macro>` are real widgets.
 * Also maps the `.org` file extension to `text/x-org`.
 * Built to `$:/plugins/tiddly-org/org-parser.js` (module-type: parser).
 */
import { getSettings, parse } from "orga";
import type { CiteItem } from "../../bridge";
import type { TwRequire } from "../lib/tw-widget";
import { parseCitationGroup } from "../tiddly-cite/citations";
import { TODO_KEYWORDS_CONFIG } from "./todo-actions";

declare const require: TwRequire;
declare const exports: Record<string, unknown>;
declare const $tw: {
  utils: {
    registerFileType(type: string, encoding: string, ext: string): void;
  };
};

interface OrgNode {
  type: string;
  children?: OrgNode[];
  position?: { start: { offset: number }; end: { offset: number } };
  [key: string]: unknown;
}

type TwNode = Record<string, unknown>;
type Attrs = Record<string, string | undefined>;

const attrs = (values: Attrs) =>
  Object.fromEntries(
    Object.entries(values)
      .filter(([, value]) => value !== undefined)
      .map(([name, value]) => [name, { type: "string", value }]),
  );
const el = (tag: string, children: TwNode[] = [], values: Attrs = {}): TwNode => ({
  type: "element",
  tag,
  attributes: attrs(values),
  children,
});
const text = (value: string): TwNode => ({ type: "text", text: value });

/** True when a widget module with this name is loaded (`tiddly-cite`, `org-macro` from #337). */
const hasWidget = (name: string): boolean => {
  const classes = (
    require("$:/core/modules/widgets/widget.js").widget.prototype as {
      widgetClasses?: object;
    }
  ).widgetClasses;
  return !!classes && name in classes;
};

type Wiki = {
  getTiddler(title: string): { fields: { type?: string } } | undefined;
  getTiddlerText(title: string): string | undefined;
};

/** What Org may hold outside a paragraph: a line that starts with a link has no paragraph of its own. */
const LOOSE_INLINES = new Set(["link", "text", "footnote.reference"]);
/** The extensions that the exporter also reads as a picture (`.pdf` aside). */
const IMAGE_URL = /\.(png|jpe?g|gif|svg|webp|avif)$/i;

const DONE_KEYWORDS = new Set(["DONE", "CANCELLED", "CANCELED"]);
const INLINE_SPECIALS = /\[cite(?:\/[\w/-]*)?:([^\]]*)\]|\{\{\{([A-Za-z][\w-]*)(?:\(([\s\S]*?)\))?\}\}\}/g;
const STYLE_TAGS: Record<string, string> = {
  bold: "strong",
  italic: "em",
  underline: "u",
  verbatim: "code",
  code: "code",
  strikeThrough: "s",
};

/** Org macro arguments: comma-separated, `\,` keeps a literal comma. */
const macroArgs = (raw: string | undefined): string[] =>
  raw === undefined ? [] : raw.split(/(?<!\\),/).map((arg) => arg.trim().replace(/\\,/g, ","));

const citation = (source: string, items: CiteItem[] | null): TwNode =>
  items && hasWidget("tiddly-cite")
    ? {
        type: "tiddly-cite",
        attributes: attrs({ source, items: JSON.stringify(items) }),
      }
    : el("span", [text(source)], {
        class: "tiddly-org-cite",
        "data-cite-keys": items?.map((item) => item.key).join(" "),
      });

/** Plain text, with `[cite:…]` and `{{{macro(…)}}}` turned into widgets where they exist. */
const textWithSpecials = (value: string): TwNode[] => {
  const out: TwNode[] = [];
  let last = 0;
  for (const match of value.matchAll(INLINE_SPECIALS)) {
    const index = match.index ?? 0;
    if (index > last) out.push(text(value.slice(last, index)));
    last = index + match[0].length;
    if (match[1] !== undefined) out.push(citation(match[0], parseCitationGroup(match[1])));
    else if (hasWidget("org-macro"))
      out.push({
        type: "org-macro",
        attributes: attrs({
          name: match[2],
          args: JSON.stringify(macroArgs(match[3])),
        }),
        children: [text(match[0])],
      });
    else out.push(text(match[0]));
  }
  if (last < value.length) out.push(text(value.slice(last)));
  return out;
};

/** `file:dir/notes.org::*Heading` → `notes`; other tiddler targets stay as written. */
const fileTarget = (path: string) =>
  path
    .replace(/::.*$/, "")
    .replace(/^.*\//, "")
    .replace(/\.org$/i, "");

class Converter {
  constructor(
    private source: string,
    private wiki?: Wiki,
  ) {}

  /** The image that a link with no description shows: an image address, or an image tiddler. */
  picture(protocol: string, value: string, written: string): string | undefined {
    const isImage = (title: string) => this.wiki?.getTiddler(title)?.fields.type?.startsWith("image/");
    // The link as written may be a title: orga reads "Tides: a guide" as the protocol "tides".
    if (isImage(written)) return written;
    if (protocol === "http" || protocol === "https") return IMAGE_URL.test(value.split(/[?#]/)[0]) ? value : undefined;
    return protocol === "file" && isImage(fileTarget(value)) ? fileTarget(value) : undefined;
  }

  raw(node: OrgNode): string {
    const pos = node.position;
    return pos ? this.source.slice(pos.start.offset, pos.end.offset).replace(/\r?\n$/, "") : "";
  }

  rawBlock(node: OrgNode): TwNode {
    return el("pre", [text(this.raw(node))], { class: "tiddly-org-raw" });
  }

  inlines(nodes: OrgNode[] = []): TwNode[] {
    return nodes.flatMap((node) => this.inline(node));
  }

  inline(node: OrgNode): TwNode[] {
    switch (node.type) {
      case "text": {
        const tag = STYLE_TAGS[node.style as string];
        const value = node.value as string;
        return tag ? [el(tag, [text(value)])] : textWithSpecials(value);
      }
      case "newline":
        return [text("\n")];
      case "emptyLine":
        return [];
      case "link":
        return [this.link(node)];
      case "footnote.reference":
        return [
          el("sup", [text(node.label as string)], {
            class: "tiddly-org-fnref",
          }),
        ];
      case "opening":
      case "closing":
      case "link.path":
      case "list.item.bullet":
        return [];
      default:
        return [el("span", [text(this.raw(node))], { class: "tiddly-org-raw" })];
    }
  }

  link(node: OrgNode): TwNode {
    const { protocol, value } = node.path as {
      protocol: string;
      value: string;
    };
    const label = this.inlines(node.children);
    const source = label.length ? undefined : this.picture(protocol, value, this.raw(node).slice(2, -2));
    if (source) return { type: "image", attributes: attrs({ source }), children: [] };
    const children = label.length
      ? label
      : [text(protocol === "id" || protocol === "denote" ? `${protocol}:${value}` : value)];
    if (protocol === "internal" || protocol === "file") {
      const to = protocol === "file" ? fileTarget(value) : value;
      return { type: "link", attributes: attrs({ to }), children };
    }
    if (protocol === "id" || protocol === "denote")
      return el("a", children, {
        class: "tc-tiddlylink tiddly-org-unresolved",
        "data-org-link-type": protocol,
        "data-org-link-target": value,
      });
    return el("a", children, {
      class: "tc-tiddlylink-external",
      href: value,
      target: "_blank",
      rel: "noopener noreferrer",
    });
  }

  blocks(nodes: OrgNode[] = []): TwNode[] {
    const out: TwNode[] = [];
    let planning: TwNode | undefined;
    // The children of the paragraph being built from loose inlines.
    let loose: TwNode[] | undefined;
    for (const node of nodes) {
      if (node.type === "emptyLine") loose = undefined;
      else if (node.type === "newline") loose?.push(text("\n"));
      if (node.type === "emptyLine" || node.type === "newline") continue;
      if (LOOSE_INLINES.has(node.type)) {
        if (!loose) out.push(el("p", (loose = [])));
        loose.push(...this.inline(node));
        planning = undefined;
        continue;
      }
      // orga starts a new paragraph at the next line, but Org reads it as the same one.
      const open = loose;
      loose = undefined;
      if (open && node.type === "paragraph") {
        open.push(...this.inlines(node.children));
        continue;
      }
      if (node.type === "planning") {
        if (!planning) out.push((planning = el("div", [], { class: "tiddly-org-planning-line" })));
        (planning.children as TwNode[]).push(this.planning(node));
        continue;
      }
      planning = undefined;
      out.push(...this.block(node));
    }
    return out;
  }

  planning(node: OrgNode): TwNode {
    const stamp = node.children?.find((child) => child.type === "planning.timestamp");
    const when = stamp ? this.raw(stamp).replace(/^[<[]|[>\]]$/g, "") : "";
    return el("span", [text(`${node.keyword} ${when}`)], {
      class: "tiddly-org-planning",
      "data-keyword": node.keyword as string,
    });
  }

  block(node: OrgNode): TwNode[] {
    switch (node.type) {
      case "keyword":
        return [];
      case "section":
        return this.blocks(node.children);
      case "headline":
        return [this.headline(node)];
      case "paragraph":
        return [el("p", this.inlines(node.children))];
      case "hr":
        return [el("hr")];
      case "list":
        return [this.list(node)];
      case "table":
        return [this.table(node)];
      case "drawer":
        return [
          el(
            "details",
            [
              el("summary", [text(node.name as string)]),
              el("pre", [text((node.value as string).replace(/^\n|\n\s*$/g, ""))]),
            ],
            { class: "tiddly-org-drawer" },
          ),
        ];
      case "footnote": {
        const body = (node.children ?? []).filter((child) => child.type !== "footnote.label");
        return [
          el("div", [el("sup", [text(node.label as string)]), text(" "), ...this.blocks(body)], {
            class: "tiddly-org-footnote",
          }),
        ];
      }
      case "block":
        return this.orgBlock(node);
      default:
        return [this.rawBlock(node)];
    }
  }

  headline(node: OrgNode): TwNode {
    const level = Math.min(node.level as number, 6);
    const children: TwNode[] = [];
    const tags: TwNode[] = [];
    for (const child of node.children ?? []) {
      if (child.type === "stars") continue;
      if (child.type === "todo") {
        const keyword = child.keyword as string;
        const done = DONE_KEYWORDS.has(keyword) || child.actionable === false;
        children.push(
          el("span", [text(keyword)], {
            class: `tiddly-org-chip tiddly-org-todo${done ? " tiddly-org-done" : ""}`,
            "data-keyword": keyword,
          }),
          text(" "),
        );
      } else if (child.type === "priority") {
        const priority = (child.value as string).replace(/^\[#|\]$/g, "");
        children.push(
          el("span", [text(`#${priority}`)], {
            class: "tiddly-org-chip tiddly-org-priority",
          }),
          text(" "),
        );
      } else if (child.type === "tags") {
        tags.push(
          el(
            "span",
            (child.tags as string[]).map((tag) => el("span", [text(tag)], { class: "tiddly-org-tag" })),
            { class: "tiddly-org-tags" },
          ),
        );
      } else children.push(...this.inline(child));
    }
    return el(`h${level}`, [...children, ...tags], {
      class: "tiddly-org-headline",
    });
  }

  list(node: OrgNode): TwNode {
    const items: TwNode[] = [];
    for (const child of node.children ?? []) {
      if (child.type === "list") {
        const last = items[items.length - 1];
        if (last) (last.children as TwNode[]).push(this.list(child));
        else items.push(el("li", [this.list(child)]));
      } else if (child.type === "list.item") items.push(this.listItem(child));
      else items.push(el("li", [this.rawBlock(child)]));
    }
    return el(node.ordered ? "ol" : "ul", items);
  }

  listItem(node: OrgNode): TwNode {
    const children: TwNode[] = [];
    for (const child of node.children ?? []) {
      if (child.type === "list.item.checkbox")
        children.push(
          el("input", [], {
            type: "checkbox",
            disabled: "true",
            checked: child.checked ? "true" : undefined,
          }),
        );
      else if (child.type === "list.item.tag") children.push(el("strong", [text(child.value as string)]), text(" — "));
      else if (child.type === "list") children.push(this.list(child));
      else children.push(...this.inline(child));
    }
    // Trailing newlines from the item's last line would leave a stray space.
    while (children.length && (children[children.length - 1] as { text?: string }).text === "\n") children.pop();
    return el("li", children);
  }

  table(node: OrgNode): TwNode {
    const head: TwNode[] = [];
    const body: TwNode[] = [];
    const rows = node.children ?? [];
    const hasHeader = rows.some((row) => row.type === "table.hr");
    let inBody = !hasHeader;
    for (const row of rows) {
      if (row.type === "table.hr") {
        inBody = true;
        continue;
      }
      const tag = inBody ? "td" : "th";
      const cells = (row.children ?? [])
        .filter((cell) => cell.type === "table.cell")
        .map((cell) => {
          const content = this.inlines(cell.children);
          for (const part of [content[0], content[content.length - 1]])
            if (part?.type === "text") part.text = (part.text as string).trim();
          return el(tag, content);
        });
      (inBody ? body : head).push(el("tr", cells));
    }
    return el("table", [...(head.length ? [el("thead", head)] : []), el("tbody", body)]);
  }

  orgBlock(node: OrgNode): TwNode[] {
    const value = node.value as string;
    switch ((node.name as string).toUpperCase()) {
      case "SRC":
        return [
          {
            type: "codeblock",
            attributes: attrs({
              code: value,
              language: ((node.params as string[])[0] ?? "") || undefined,
            }),
          },
        ];
      case "EXAMPLE":
        return [el("pre", [text(value)], { class: "tiddly-org-example" })];
      case "QUOTE":
        return [el("blockquote", new Converter(value, this.wiki).blocks(parse(value).children as OrgNode[]))];
      default:
        return [this.rawBlock(node)];
    }
  }
}

$tw.utils.registerFileType("text/x-org", "utf8", ".org");

function OrgParser(
  this: { tree: TwNode[]; source: string; type: string },
  type: string,
  source: string,
  options?: { wiki?: Wiki },
) {
  this.type = type;
  this.source = source;
  let body: TwNode[];
  try {
    // A byte-order mark would turn the first line into text.
    const org = source.replace(/^\uFEFF/, "");
    // orga reads keywords only from settings: the file's own #+TODO: lines, else the wiki's.
    const settings = getSettings(org);
    settings.todo ??= options?.wiki?.getTiddlerText(TODO_KEYWORDS_CONFIG) || "TODO | DONE";
    const document = parse(org, { settings }) as unknown as OrgNode;
    body = new Converter(org, options?.wiki).blocks(document.children);
  } catch {
    // orga 5.0.0 throws on some input, such as a heading holding only a keyword ("* TODO").
    body = [el("pre", [text(source)], { class: "tiddly-org-raw" })];
  }
  this.tree = [el("div", body, { class: "tiddly-org-body" })];
}

exports["text/x-org"] = OrgParser;
