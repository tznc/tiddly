// Can the rich editor save this note without changing what TiddlyWiki reads in it? Compares
// TiddlyWiki's own parse trees, not rendered HTML: HTML leaves out the text of a closed
// <$reveal> or an empty <$list>, so a loss there would go unseen.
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
  return code ? String.fromCodePoint(Number(code[1])) : undefined;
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
