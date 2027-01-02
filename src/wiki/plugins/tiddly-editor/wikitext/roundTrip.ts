// Can the rich editor save this note without changing what TiddlyWiki reads in it? Compares
// TiddlyWiki's own parse trees, not rendered HTML: HTML leaves out the text of a closed
// <$reveal> or an empty <$list>, so a loss there would go unseen.
import { EMBED_RE, serializeInline } from "./inline";
import type { WikiNodeJSON } from "./types";

export type ParseNode = { type?: string; tag?: string; text?: string; children?: ParseNode[]; [key: string]: unknown };

const POSITIONS = new Set(["start", "end", "rule", "openTagStart", "openTagEnd", "closeTagStart", "closeTagEnd"]);
const LIST_TAGS = new Set(["ul", "ol", "dl", "blockquote"]);
const MARK_TAGS = new Set(["strong", "em", "u", "strike", "sup", "sub"]);

// What TiddlyWiki does not put in its parse tree, or reads as plain text until a maths plugin
// is on: comments, Markdown link definitions and $$ formulas. These must stay as typed.
const HIDDEN_RE = /<!--[\s\S]*?-->|^\[[^\]\n]+\]:.*|\$\$[\s\S]*?\$\$/gm;

const plainText = (node: ParseNode): string | undefined => {
  if (node.type === "text") return String(node.text);
  const code = node.type === "entity" ? /^&#(\d+);$/.exec(String(node.entity)) : null;
  return code && Number(code[1]) <= 0x10ffff ? String.fromCodePoint(Number(code[1])) : undefined;
};

/** The nodes, with bold and the like kept as a list on each text, so that the order of nesting does not count. */
const runs = (nodes: ParseNode[] = [], parent?: string, marks: string[] = []): ParseNode[] =>
  nodes.flatMap((node) => {
    const tag = String(node.tag);
    // A Markdown list item reads the same with or without a paragraph around its text.
    if (parent === "li" && tag === "p") return runs(node.children, parent, marks);
    if (MARK_TAGS.has(tag) && Object.keys(node.attributes ?? {}).length === 0)
      return runs(node.children, parent, [...marks, tag].sort());
    const text = plainText(node);
    return { ...(text === undefined ? (meaning(node) as ParseNode) : { type: "text", text }), marks: marks.join(" ") };
  });

function children(nodes?: ParseNode[], parent?: string): unknown[] {
  const out: ParseNode[] = [];
  for (const node of runs(nodes, parent)) {
    const last = out[out.length - 1];
    if (node.type === "text" && last?.type === "text" && last.marks === node.marks) last.text += node.text!;
    else out.push(node);
  }
  out.forEach((node, i) => {
    if (node.type !== "text") return;
    node.text = node.text!.replace(/[ \t\r\n]+/g, " ");
    if (i === 0 || out[i - 1].tag === "br") node.text = node.text.trimStart();
    if (i === out.length - 1 || out[i + 1].tag === "br" || LIST_TAGS.has(String(out[i + 1].tag)))
      node.text = node.text.trimEnd();
  });
  return out.filter((node) => node.type !== "text" || node.text !== "");
}

/** `value` without source positions and without white space that never shows. */
export function meaning(value: unknown): unknown {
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

// Wikitext rules that the rich editor draws itself, or that still read well as typed, such as a
// flashcard's {{c1::word}}. Any other rule, a plugin's included, would show the reader its source.
const READABLE_RULES = new Set(
  (
    "bold italic underscore strikethrough superscript subscript styleinline codeinline " +
    "prettylink extlink wikilink wikilinkprefix syslink dash entity commentinline tiddlycite tiddlycloze orgcookie"
  ).split(" "),
);

const isPlaceholder = ({ rule, type, tag = "" }: ParseNode): boolean =>
  rule === "html" && type === "element" && String(document.createElement(tag)) === "[object HTMLUnknownElement]";

/** A macro call in a line of text, which the editor draws (macro-chips.ts). It cannot draw one over two lines. */
export const isMacroCall = (node: ParseNode, source: string): boolean =>
  node.rule === "macrocallinline" && !source.slice(Number(node.start), Number(node.end)).includes("\n");

const isSource = (node: ParseNode, source: string): boolean =>
  (node.rule !== undefined &&
    !READABLE_RULES.has(String(node.rule)) &&
    !isPlaceholder(node) &&
    !isMacroCall(node, source)) ||
  (node.children ?? []).some((child) => isSource(child, source));

/** True when the rich editor would show the source of a widget, transclusion or plugin rule in `node`. */
export function showsSource(node: WikiNodeJSON, parseInline: (text: string) => ParseNode[], inCell = false): boolean {
  // A widget block draws its own content.
  if (node.type === "widgetBlock" || node.type === "codeBlock") return false;
  const content = node.content ?? [];
  const text = content.filter(({ type }) => type === "text" || type === "softBreak");
  const cell = inCell || node.type === "tableCell" || node.type === "tableHeader";
  if (text.length === 0) return content.some((child) => showsSource(child, parseInline, cell));
  // In a table cell an embed is drawn with its note's name, not as its source.
  const typed = serializeInline(text, "\n");
  const source = cell ? typed.replace(EMBED_RE, "") : typed;
  // Letters, digits and plain punctuation need no parser.
  if (!/[^\p{L}\p{N}\s.,;:'"()?!-]/u.test(source)) return false;
  const nodes = parseInline(source);
  // A pragma, such as \whitespace, reads as nothing.
  return nodes.length === 0 || nodes.some((parsed) => isSource(parsed, source));
}
