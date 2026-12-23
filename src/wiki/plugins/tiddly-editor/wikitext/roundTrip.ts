// Can the rich editor save this note without changing what TiddlyWiki reads in it? Compares
// TiddlyWiki's own parse trees, not rendered HTML: HTML leaves out the text of a closed
// <$reveal> or an empty <$list>, so a loss there would go unseen.
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

import { serializeInline } from "./inline";
import type { WikiNodeJSON } from "./types";

export type ParseNode = { type?: string; tag?: string; text?: string; children?: ParseNode[]; [key: string]: unknown };

const POSITIONS = new Set(["start", "end", "rule", "openTagStart", "openTagEnd", "closeTagStart", "closeTagEnd"]);
const LIST_TAGS = new Set(["ul", "ol", "dl", "blockquote"]);

// What TiddlyWiki does not put in its parse tree, or reads as plain text until a maths plugin
// is on: comments, Markdown link definitions and $$ formulas. These must stay as typed.
const HIDDEN_RE = /<!--[\s\S]*?-->|^\[[^\]\n]+\]:.*|\$\$[\s\S]*?\$\$/gm;

const plainText = (node: ParseNode): string | undefined => {
  if (node.type === "text") return String(node.text);
  const code = node.type === "entity" ? /^&#(\d+);$/.exec(String(node.entity)) : null;
  return code ? String.fromCodePoint(Number(code[1])) : undefined;
};

function children(nodes: ParseNode[] = [], parent?: string): unknown[] {
  const out: ParseNode[] = [];
  for (const node of nodes) {
    const text = plainText(node);
    const last = out[out.length - 1];
    if (text === undefined) {
      // A Markdown list item reads the same with or without a paragraph around its text.
      if (parent === "li" && node.tag === "p") out.push(...(children(node.children) as ParseNode[]));
      else out.push(meaning(node) as ParseNode);
    } else if (last?.type === "text") last.text += text;
    else out.push({ type: "text", text });
  }
  out.forEach((node, i) => {
    if (node.type !== "text") return;
    node.text = node.text!.replace(/[ \t\r\n]+/g, " ");
    if (i === 0) node.text = node.text.trimStart();
    if (i === out.length - 1 || LIST_TAGS.has(String(out[i + 1].tag))) node.text = node.text.trimEnd();
  });
  return out.filter((node) => node.type !== "text" || node.text !== "");
}

/** `value` without source positions and without white space that never shows. */
function meaning(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(meaning);
  if (!value || typeof value !== "object") return value;
  const node = value as ParseNode;
  return Object.fromEntries(
    Object.keys(node)
      .filter((key) => !POSITIONS.has(key))
      .map((key) => [key, key === "children" ? children(node.children, node.tag) : meaning(node[key])]),
  );
}

/** True when TiddlyWiki reads `saved` exactly as it reads `text`. */
export function readsTheSame(text: string, saved: string, parse: (text: string) => ParseNode[]): boolean {
  if (saved.trim() === text.trim()) return true;
  const hidden = (source: string) => (source.match(HIDDEN_RE) ?? []).join("\n");
  const tree = (source: string) => JSON.stringify(children(parse(source)));
  return hidden(saved) === hidden(text) && tree(saved) === tree(text);
}

// Wikitext rules that the rich editor draws itself, or that still read well as typed. Any other
// rule, a plugin's included, would show the reader its source.
const READABLE_RULES = new Set(
  (
    "bold italic underscore strikethrough superscript subscript styleinline codeinline " +
    "prettylink extlink wikilink wikilinkprefix syslink image dash entity commentinline"
  ).split(" "),
);

const isPlaceholder = ({ rule, type, tag = "" }: ParseNode): boolean =>
  rule === "html" && type === "element" && String(document.createElement(tag)) === "[object HTMLUnknownElement]";

const isSizedImage = ({ rule, attributes = {} }: ParseNode): boolean =>
  rule === "image" && Object.keys(attributes as object).some((name) => name !== "source" && name !== "tooltip");

const isSource = (node: ParseNode): boolean =>
  isSizedImage(node) ||
  (node.rule !== undefined && !READABLE_RULES.has(String(node.rule)) && !isPlaceholder(node)) ||
  (node.children ?? []).some(isSource);

/** True when the rich editor would show the source of a macro, widget, transclusion or plugin rule in `doc`. */
export function showsSource(doc: ProseMirrorNode, parseInline: (text: string) => ParseNode[]): boolean {
  let found = false;
  doc.descendants((node) => {
    // A widget block draws its own content.
    if (found || node.type.name === "widgetBlock") return false;
    if (!node.isTextblock || node.type.spec.code) return true;
    const source = serializeInline((node.toJSON() as WikiNodeJSON).content);
    // Letters, digits and plain punctuation need no parser.
    if (!/[^\p{L}\p{N}\s.,;:'"()?!-]/u.test(source)) return false;
    const nodes = parseInline(source);
    // A pragma, such as \whitespace, reads as nothing.
    found = nodes.length === 0 || nodes.some(isSource);
    return false;
  });
  return found;
}
