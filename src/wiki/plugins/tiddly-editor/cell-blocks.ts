// A table row is one line in both formats, so a block in a cell is saved as the HTML that both of them draw. Only the
// tags below, with the attributes the save writes, are read back. Any other HTML stays as it is.
import type { WikiNodeJSON } from "./wikitext/types";

const TAG_RE = /^<(\/?)(ul|ol|li)(?: start="(\d+)")?>$/;

export type CellTag = { name: string; closing: boolean; start?: string };

export function cellTag(source: string): CellTag | null {
  const match = TAG_RE.exec(source);
  return match && { closing: match[1] === "/", name: match[2], start: match[3] };
}

const BLOCKS = ["ul", "ol"];
/** The elements that each element holds; `""` is the cell. */
const HOLDS: Record<string, string[]> = { "": BLOCKS, ul: ["li"], ol: ["li"], li: BLOCKS };
const HOLDS_NO_TEXT = new Set(["ul", "ol"]);

export type CellElement<Text> = { tag: CellTag; children: (CellElement<Text> | Text)[] };

/** The elements of a cell, or null unless its tags are nested as the save nests them. */
export function cellTree<Text>(
  pieces: Text[],
  tagOf: (piece: Text) => CellTag | null,
): CellElement<Text>["children"] | null {
  const root: CellElement<Text> = { tag: { name: "", closing: false }, children: [] };
  const open = [root];
  for (const piece of pieces) {
    const top = open[open.length - 1];
    const tag = tagOf(piece);
    if (!tag) {
      if (HOLDS_NO_TEXT.has(top.tag.name)) return null;
      top.children.push(piece);
    } else if (tag.closing) {
      if (open.length === 1 || tag.name !== top.tag.name) return null;
      open.pop();
    } else {
      if (!HOLDS[top.tag.name]?.includes(tag.name)) return null;
      const element: CellElement<Text> = { tag, children: [] };
      top.children.push(element);
      if (tag.name !== "hr") open.push(element);
    }
  }
  return open.length === 1 ? root.children : null;
}

const TASK_RE = /^\[([ x])\] /;

/** The nodes of a cell, from its elements and the lines of text between them. */
export function cellNodes(
  children: CellElement<string>["children"],
  lines: (text: string) => WikiNodeJSON[],
): WikiNodeJSON[] {
  return children.flatMap((child) => {
    if (typeof child === "string") return lines(child);
    const items = child.children as CellElement<string>[];
    const task = child.tag.name === "ul" && items.every((item) => TASK_RE.test(String(item.children[0])));
    const content = items.map((item) => {
      const [first, ...rest] = item.children;
      const box = task ? TASK_RE.exec(String(first))! : null;
      const nodes = cellNodes(box ? [String(first).slice(box[0].length), ...rest] : item.children, lines);
      // A list item starts with a paragraph, as the editor makes it.
      if (nodes[0]?.type !== "paragraph") nodes.unshift({ type: "paragraph" });
      return box
        ? { type: "taskItem", attrs: { checked: box[1] === "x" }, content: nodes }
        : { type: "listItem", content: nodes };
    });
    if (task) return [{ type: "taskList", content }];
    if (child.tag.name === "ul") return [{ type: "bulletList", content }];
    return [{ type: "orderedList", attrs: { start: Number(child.tag.start ?? 1) }, content }];
  });
}

const LIST_TAGS: Record<string, string> = { bulletList: "ul", taskList: "ul", orderedList: "ol" };

/** The HTML of a block, or null when a cell holds only its lines of text. */
function blockSource(node: WikiNodeJSON, line: (node: WikiNodeJSON) => string): string | null {
  const tag = LIST_TAGS[node.type];
  if (!tag) return null;
  const start = Number(node.attrs?.start ?? 1);
  const items = (node.content ?? []).map((item) => {
    const box = node.type === "taskList" ? (item.attrs?.checked ? "[x] " : "[ ] ") : "";
    return `<li>${box}${cellSource(item.content, line)}</li>`;
  });
  return `<${tag}${start === 1 ? "" : ` start="${start}"`}>${items.join("")}</${tag}>`;
}

/** A cell as one line. `line` writes a paragraph, or the text of any other block, in the note's format. */
export function cellSource(nodes: WikiNodeJSON[] = [], line: (node: WikiNodeJSON) => string): string {
  let source = "";
  let afterLine = false;
  for (const node of nodes) {
    const block = blockSource(node, line);
    source += block ?? `${afterLine ? "<br>" : ""}${line(node)}`;
    afterLine = block === null;
  }
  return source;
}
