/**
 * TiddlyWiki parser for `text/x-org` tiddlers: parses with orga and turns its AST into TW
 * parse-tree nodes, so links, `<$tiddly-cite>` and `<$org-macro>` are real widgets.
 * Also maps the `.org` file extension to `text/x-org`.
 * Built to `$:/plugins/tiddly-app-org/org-parser.js` (module-type: parser).
 */
import { getSettings, parse } from "orga";
import type { CiteItem } from "../../bridge";
import type { TwRequire } from "../lib/tw-widget";
import { parseCitationGroup } from "../tiddly-cite/citations";
import { orgCode } from "./babel-org";
import type { Progress } from "./cookies";
import { isEvalMacro } from "./macro-library";
import { MAX_MACRO_DEPTH, substituteMacroArgs } from "./macros-core";
import { COUNTER_COOKIE, fileMacros, fillCookies, isDoneState, type OrgNode, sectionProgress } from "./org-keywords";
import { TODO_KEYWORDS_CONFIG } from "./todo-actions";

declare const require: TwRequire;
declare const exports: Record<string, unknown>;
declare const $tw: {
  utils: {
    registerFileType(type: string, encoding: string, ext: string): void;
  };
};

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
/** "[ ]", "[X]" or "[-]", half done. */
const checkbox = (checked: boolean, partial: boolean): TwNode =>
  el("input", [], {
    type: "checkbox",
    disabled: "true",
    checked: checked && !partial ? "true" : undefined,
    class: partial ? "tiddly-org-partial" : undefined,
    "aria-checked": partial ? "mixed" : undefined,
  });

/** The number `[@5]` or `[@c]` gives its item. */
const counterValue = (counter: string) =>
  /\d/.test(counter) ? counter : String(counter.toLowerCase().charCodeAt(0) - 96);

/** True when a widget module with this name is loaded (`tiddly-cite`, `org-macro` from #337). */
const hasWidget = (name: string): boolean => {
  const classes = (
    require("$:/core/modules/widgets/widget.js").widget.prototype as {
      widgetClasses?: object;
    }
  ).widgetClasses;
  return !!classes && name in classes;
};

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

// A bare or `<…>` web address.
const WEB_ADDRESS = /<(https?:\/\/[^<>\n]+)>|(?<!\w)https?:\/\/[^\s<>[\]"“”„«»。，、；：！？（）【】「」『』]+/g;

/** An image where the filter finds a tiddler, else `otherwise`. Chosen as the note is drawn, so it follows the wiki. */
const imageIf = (filter: string, title: string, otherwise: TwNode): TwNode => ({
  type: "list",
  attributes: attrs({ filter }),
  children: [
    { type: "image", attributes: attrs({ source: title }) },
    { type: "list-empty", children: [otherwise] },
  ],
});

const externalLink = (href: string, children: TwNode[]) =>
  el("a", children, { class: "tc-tiddlylink-external", href, target: "_blank", rel: "noopener noreferrer" });

/** Sentence punctuation after a bare address is not part of it, nor is a ")" that closes nothing in it. */
const trimAddress = (url: string): string => {
  let open = 0; // ")" without a "(". Counted once: an imported file can hold a very long run.
  for (const char of url) open += char === ")" ? 1 : char === "(" ? -1 : 0;
  let end = url.length;
  for (; end; end--) {
    const char = url[end - 1];
    if (char === ")" && open > 0) open--;
    else if (!".,;:!?'’}".includes(char)) break;
  }
  return url.slice(0, end);
};

const linkify = (value: string): TwNode[] => {
  const out: TwNode[] = [];
  let last = 0;
  for (const match of value.matchAll(WEB_ADDRESS)) {
    const url = match[1] ?? trimAddress(match[0]);
    if (match.index > last) out.push(text(value.slice(last, match.index)));
    out.push(externalLink(url, [text(url)]));
    last = match.index + (match[1] ? match[0] : url).length;
  }
  if (last < value.length) out.push(text(value.slice(last)));
  return out;
};

const drawer = (name: string, value: string): TwNode =>
  el("details", [el("summary", [text(name)]), el("pre", [text(value.replace(/^\n|\n\s*$/g, ""))])], {
    class: "tiddly-org-drawer",
  });

// The property drawer of the whole file, which only comments and blank lines may precede. orga reads it as text.
const FILE_DRAWER =
  /^(?:[ \t]*(?:#(?: [^\n]*)?)?\n)*[ \t]*:PROPERTIES:[ \t]*\n((?:[ \t]*:[^\n]*\n)*?)[ \t]*:END:[ \t]*(?:\n|$)/i;

// Nodes that orga leaves outside a paragraph, such as a link on its own line.
const LOOSE_INLINES = new Set(["link", "text", "newline", "footnote.reference"]);
// orga takes this line for text when it is indented, as below a code block in a list, or has a [hash].
const RESULTS_LINE = /^[ \t]*#\+results(?:\[[^\]\n]*\])?:.*\n?/gim;
// Fixed-width lines, the way Emacs writes code results. orga reads them as paragraph text.
const FIXED_WIDTH = /((?:^[ \t]*:(?: .*)?$\n?)+)/m;
const IMAGE_FILE = /\.(?:png|jpe?g|gif|svg|webp|avif|bmp)$/i;

type Wiki = {
  getTiddler?(title: string): unknown;
  getTiddlerText(title: string): string | undefined;
};

/** The file's own macros, and how far expanding them has gone. */
type FileMacros = { defs: Map<string, string>; depth: number; calls: number };
// A macro can call itself, twice over or with ever longer arguments: these end it.
const MAX_MACRO_CALLS = 1000; // Calls inside other macros, in the whole note.
const MAX_EXPANSION = 10_000;

/** Text, with `[cite:…]` and `{{{macro(…)}}}` turned into widgets where they exist. `plain` makes the rest. */
const textWithSpecials = (
  value: string,
  expand: (name: string, args: string[]) => TwNode[] | undefined,
  plain = linkify,
): TwNode[] => {
  const out: TwNode[] = [];
  let last = 0;
  for (const match of value.matchAll(INLINE_SPECIALS)) {
    const index = match.index ?? 0;
    if (index > last) out.push(...plain(value.slice(last, index)));
    last = index + match[0].length;
    if (match[1] !== undefined) {
      out.push(citation(match[0], parseCitationGroup(match[1])));
      continue;
    }
    const expanded = expand(match[2], macroArgs(match[3]));
    if (expanded) out.push(...expanded);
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
  if (last < value.length) out.push(...plain(value.slice(last)));
  return out;
};

/** `file:dir/notes.org::*Heading` → `notes`; other tiddler targets stay as written. */
const fileTarget = (path: string) =>
  path
    .replace(/::.*$/, "")
    .replace(/^.*\//, "")
    .replace(/\.org$/i, "");

/** The identifier of a `file:` link to a denote-named `.org` file, whose note has another title. */
const DENOTE_FILE = /(?:^|\/)(\d{8}T\d{6})--[^/]*\.org(?:::|$)/i;

class Converter {
  constructor(
    private source: string,
    private wiki?: Wiki,
    private macros: FileMacros = { defs: new Map(), depth: 0, calls: 0 },
  ) {}

  /** A macro the file defines, its text read as Org; undefined leaves the call to `org-macro`. */
  expand(name: string, args: string[]): TwNode[] | undefined {
    const body = this.macros.defs.get(name);
    if (body === undefined) return undefined;
    if (isEvalMacro(body))
      return [el("span", [text(`${name}: (eval …) not supported`)], { class: "tiddly-org-macro-unsupported" })];
    const value = substituteMacroArgs(body, args).replace(/\n/g, " ");
    const { depth, calls } = this.macros;
    if (depth >= MAX_MACRO_DEPTH || calls >= MAX_MACRO_CALLS || value.length > MAX_EXPANSION)
      return [text(`{{{${name}}}}`)];
    if (depth) this.macros.calls++;
    this.macros.depth++;
    const out = this.line(value);
    this.macros.depth--;
    return out;
  }

  /** One line with its inline markup, whatever it starts with. */
  line(value: string): TwNode[] {
    if (!value) return [];
    // "x " makes orga read the line as text.
    const source = `x ${value}`;
    const [first, ...others] = (parse(source).children as OrgNode[])[0].children ?? [];
    const inlines = first ? [{ ...first, value: (first.value as string).slice(2) }, ...others] : [];
    return new Converter(source, this.wiki, this.macros).inlines(inlines);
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
        if (!tag) return textWithSpecials(value, (name, args) => this.expand(name, args));
        return [el(tag, tag === "code" ? [text(value)] : linkify(value))];
      }
      case "newline":
        return [text("\n")];
      case "link":
        return [this.clip(node)];
      case "footnote.reference":
        return this.footnoteReference(node);
      case "opening":
      case "closing":
      case "link.path":
      case "list.item.bullet":
      case "emptyLine":
        return [];
      default:
        return [el("span", [text(this.raw(node))], { class: "tiddly-org-raw" })];
    }
  }

  /** The mark, then the words of an inline `[fn:: …]` footnote. */
  footnoteReference(node: OrgNode): TwNode[] {
    const label = node.label as string | undefined;
    const mark = label ? [el("sup", [text(label)], { class: "tiddly-org-fnref" })] : [];
    const words = this.inlines(
      (node.children ?? []).filter((child) => !["opening", "closing", "footnote.label"].includes(child.type)),
    );
    if (!words.length) return mark;
    if (words[0].type === "text") words[0].text = (words[0].text as string).trimStart();
    return [...mark, el("span", words, { class: "tiddly-org-fnnote" })];
  }

  /** A link with no description, as the Web browser's Clip writes, shows the image titled with its text. */
  clip(node: OrgNode): TwNode {
    const link = this.link(node);
    // The text as written: orga reads "Tides: clip.png" as a protocol, and "TCP/IP clip.png" as a path. A title
    // with "]" would end the filter operand, and a link with a description holds one.
    const title = /^\[\[([^\]]+)\]\]$/.exec(this.raw(node))?.[1];
    return title ? imageIf(`[[${title}]get[type]prefix[image/]]`, title, link) : link;
  }

  link(node: OrgNode): TwNode {
    const { protocol, value } = node.path as {
      protocol: string;
      value: string;
    };
    const web = protocol === "http" || protocol === "https";
    // An address in the label must not become a link inside the link.
    const label = (node.children ?? []).flatMap((child) => {
      if (child.type !== "text") return this.inline(child);
      const tag = STYLE_TAGS[child.style as string];
      const words = child.value as string;
      return tag
        ? [el(tag, [text(words)])]
        : textWithSpecials(
            words,
            (name, args) => this.expand(name, args),
            (rest) => [text(rest)],
          );
    });
    // As in Org, a link to an image with no label shows the image.
    const image = !label.length && IMAGE_FILE.test(web ? value.split(/[?#]/)[0] : value);
    if (image && web) return { type: "image", attributes: attrs({ source: value }) };
    const address = `${protocol}:${value}`;
    const bare = web || ["mailto", "internal", "file"].includes(protocol);
    const children = label.length ? label : [text(bare ? value : address)];
    const denoteId = protocol === "file" ? DENOTE_FILE.exec(value)?.[1] : undefined;
    if ((protocol === "id" || protocol === "denote" || denoteId) && hasWidget("org-link"))
      return {
        type: "org-link",
        attributes: attrs({
          link: denoteId ? `denote:${denoteId}` : address.replace(/::.*$/, ""),
          to: denoteId ? fileTarget(value) : undefined,
        }),
        children,
      };
    if (protocol === "internal" || protocol === "file") {
      const to = protocol === "file" ? fileTarget(value) : value;
      const link = { type: "link", attributes: attrs({ to }), children };
      if (!image || protocol !== "file") return link;
      // An Org link cannot contain "]".
      return imageIf(`[[${to}]has[title]]`, to, link);
    }
    if (protocol === "id" || protocol === "denote")
      return el("a", children, {
        class: "tc-tiddlylink tiddly-org-unresolved",
        "data-org-link-type": protocol,
        "data-org-link-target": value,
      });
    if (web) return externalLink(value, children);
    if (protocol === "mailto") return externalLink(address, children);
    // Any other scheme is not opened: the words stay text, and the address shows on hover.
    return el("span", children, { title: address });
  }

  blocks(nodes: OrgNode[] = []): TwNode[] {
    const out: TwNode[] = [];
    let planning: TwNode | undefined;
    let loose: OrgNode[] = [];
    const flush = () => {
      if (loose.some((node) => node.type !== "newline")) out.push(el("p", this.inlines(loose)));
      loose = [];
    };
    for (const node of nodes) {
      if (LOOSE_INLINES.has(node.type)) {
        loose.push(node);
        continue;
      }
      flush();
      if (node.type === "planning") {
        if (!planning) out.push((planning = el("div", [], { class: "tiddly-org-planning-line" })));
        (planning.children as TwNode[]).push(this.planning(node));
        continue;
      }
      planning = undefined;
      out.push(...this.block(node));
    }
    flush();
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
      case "emptyLine":
        return [];
      case "section": {
        const progress = sectionProgress(node, (box) => this.raw(box));
        return this.blocks(node.children?.map((child) => (child.type === "headline" ? { ...child, progress } : child)));
      }
      case "headline":
        return [this.headline(node)];
      case "paragraph":
        return this.paragraph(node);
      case "hr":
        return [el("hr")];
      case "list":
        return [this.list(node)];
      case "table":
        return [this.table(node)];
      case "drawer":
        return [drawer(node.name as string, node.value as string)];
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

  paragraph(node: OrgNode): TwNode[] {
    // Every second part is a run of fixed-width lines.
    const raw = this.raw(node);
    const shown = raw.replace(RESULTS_LINE, "");
    const parts = shown.split(FIXED_WIDTH);
    if (parts.length === 1 && shown !== raw) return this.nested(shown);
    if (parts.length === 1) return [el("p", this.inlines(node.children))];
    return parts.flatMap((part, index) => {
      if (index % 2 === 0) return this.nested(part);
      const value = part.replace(/^[ \t]*: ?/gm, "").replace(/\n$/, "");
      return [el("pre", [text(value)], { class: "tiddly-org-example" })];
    });
  }

  headline(node: OrgNode): TwNode {
    const level = Math.min(node.level as number, 6);
    const children: TwNode[] = [];
    const tags: TwNode[] = [];
    for (const child of node.children ?? []) {
      if (child.type === "stars") continue;
      if (child.type === "todo") {
        const keyword = child.keyword as string;
        const done = isDoneState(child);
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
      } else if (child.type === "text" && !STYLE_TAGS[child.style as string]) {
        const value = fillCookies(child.value as string, node.progress as Progress);
        children.push(...this.inline({ ...child, value }));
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
      } else if (child.type === "list.item") items.push(this.listItem(child, !!node.ordered));
      else if (child.type !== "newline" && child.type !== "emptyLine") items.push(el("li", [this.rawBlock(child)]));
    }
    return el(node.ordered ? "ol" : "ul", items);
  }

  listItem(node: OrgNode, ordered: boolean): TwNode {
    const children: TwNode[] = [];
    let counter: string | undefined;
    let first = true; // Only the words right after the bullet can be a counter cookie.
    for (let child of node.children ?? []) {
      if (child.type === "list.item.bullet") continue;
      const words = child.type === "list.item.tag" || (child.type === "text" && !STYLE_TAGS[child.style as string]);
      const cookie = first && words ? COUNTER_COOKIE.exec(child.value as string) : null;
      first = false;
      if (cookie) {
        const [whole, value, mark] = cookie;
        counter = counterValue(value);
        if (mark) children.push(checkbox(mark.toLowerCase() === "x", mark === "-"));
        child = { ...child, value: (child.value as string).slice(whole.length) };
      }
      if (child.type === "list.item.checkbox") {
        // orga calls "[-]", half done, checked.
        children.push(checkbox(!!child.checked, this.raw(child).includes("-")));
      } else if (child.type === "list.item.tag")
        children.push(el("strong", [text(child.value as string)]), text(" — "));
      else if (child.type === "list") children.push(this.list(child));
      else children.push(...this.inline(child));
    }
    // Trailing newlines from the item's last line would leave a stray space.
    while (children.length && (children[children.length - 1] as { text?: string }).text === "\n") children.pop();
    // As Org's HTML export: the number shows in an ordered list only.
    return el("li", children, { value: ordered ? counter : undefined });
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
          const [first, last] = [content[0], content[content.length - 1]];
          if (first?.type === "text") first.text = (first.text as string).trimStart();
          if (last?.type === "text") last.text = (last.text as string).trimEnd();
          return el(tag, content);
        });
      (inBody ? body : head).push(el("tr", cells));
    }
    const table = el("table", [...(head.length ? [el("thead", head)] : []), el("tbody", body)]);
    // The wrapper scrolls a wide table. A table that scrolls itself can lose its role.
    return el("div", [table], { class: "tiddly-org-table" });
  }

  orgBlock(node: OrgNode): TwNode[] {
    const value = node.value as string;
    switch ((node.name as string).toUpperCase()) {
      case "SRC":
        return [
          {
            type: "codeblock",
            attributes: attrs({
              // As it runs, not as orga reads it: orga keeps the commas and loses some indent.
              code: orgCode(this.raw(node).split("\n").slice(1, -1)),
              language: ((node.params as string[])[0] ?? "") || undefined,
            }),
          },
        ];
      case "EXAMPLE":
        return [el("pre", [text(value)], { class: "tiddly-org-example" })];
      case "QUOTE":
        return [el("blockquote", this.nested(value))];
      case "CENTER":
        return [el("div", this.nested(value), { class: "tiddly-org-center" })];
      case "VERSE":
        return [this.verse(node)];
      case "COMMENT":
        return [];
      default:
        return [this.rawBlock(node)];
    }
  }

  nested(source: string): TwNode[] {
    return new Converter(source, this.wiki, this.macros).blocks(parse(source).children as OrgNode[]);
  }

  /** Lines and their indent as written, each with its inline markup. */
  verse(node: OrgNode): TwNode {
    const lines = this.raw(node).split("\n").slice(1, -1);
    const margin = Math.min(...lines.filter((line) => line.trim()).map((line) => line.search(/\S/)));
    const children = lines.flatMap((line, index) => {
      const [, indent, rest] = /^(\s*)(.*)$/.exec(line.slice(margin)) as RegExpExecArray;
      return [text(`${index ? "\n" : ""}${indent}`), ...this.line(rest)];
    });
    return el("p", children, { class: "tiddly-org-verse" });
  }
}

$tw.utils.registerFileType("text/x-org", "utf8", ".org");

function OrgParser(
  this: { tree: TwNode[]; source: string; type: string },
  type: string,
  source: string,
  options?: { wiki?: { getTiddlerText(title: string): string | undefined } },
) {
  this.type = type;
  this.source = source;
  let body: TwNode[];
  try {
    // A byte-order mark would turn the first line into text. orga 5.0.0 drops most of a CRLF note, and loses
    // text or loops at a Unicode line separator. So the preview reads a copy; the note keeps its bytes.
    const org = source.replace(/^\uFEFF/, "").replace(/\r\n|[\u2028\u2029]/g, "\n");
    // orga reads keywords only from settings: the file's own #+TODO: lines, else the wiki's.
    const settings = getSettings(org);
    settings.todo ??= options?.wiki?.getTiddlerText(TODO_KEYWORDS_CONFIG) || "TODO | DONE";
    const file = FILE_DRAWER.exec(org);
    const rest = org.slice(file?.[0].length ?? 0);
    const document = parse(rest, { settings }) as unknown as OrgNode;
    const macros = { defs: fileMacros(document), depth: 0, calls: 0 };
    body = new Converter(rest, options?.wiki, macros).blocks(document.children);
    if (file) body.unshift(drawer("PROPERTIES", file[1]));
  } catch {
    // orga 5.0.0 throws on some input, such as "#+TODO: ( | DONE".
    body = [el("pre", [text(source)], { class: "tiddly-org-raw" })];
  }
  this.tree = [el("div", body, { class: "tiddly-org-body" })];
}

exports["text/x-org"] = OrgParser;
