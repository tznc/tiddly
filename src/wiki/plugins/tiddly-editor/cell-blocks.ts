// A table row is one line in both formats, so a block in a cell is saved as the HTML that both of them draw. Only the
// tags below, with the attributes the save writes, are read back. Any other HTML stays as it is.
import type { WikiNodeJSON } from "./wikitext/types";

// `<br>` is not here: it is a line break, which the text on either side reads for itself.
const TAG_RE =
  /^<(\/?)(?:(ol)(?: start="(\d+)")?|(blockquote)(?: class="(tc-quote)")?|(code)(?: class="language-([^"<>|\s]*)")?|(ul|li|h[1-6]|pre|hr|dl|dt|dd))>$/;

export type CellTag = { name: string; closing: boolean; start?: string; class?: string };

export function cellTag(source: string): CellTag | null {
  const match = TAG_RE.exec(source);
  if (!match) return null;
  const [, slash, ol, start, quote, quoteClass, code, language, other] = match;
  return { closing: slash === "/", name: ol ?? quote ?? code ?? other, start, class: quoteClass ?? language };
}

const BLOCKS = ["ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "hr", "dl"];
/** The elements that each element holds; `""` is the cell. */
const HOLDS: Record<string, string[]> = {
  "": BLOCKS,
  ul: ["li"],
  ol: ["li"],
  li: BLOCKS,
  blockquote: BLOCKS,
  pre: ["code"],
  dl: ["dt", "dd"],
};
const HOLDS_NO_TEXT = new Set(["ul", "ol", "pre", "dl"]);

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

type Lines = (text: string) => WikiNodeJSON[];
type Children = CellElement<string>["children"];

/** The inline nodes of a heading or term, which may hold breaks. */
const inlineNodes = (children: Children, lines: Lines): WikiNodeJSON[] =>
  lines(children.join("")).flatMap((line, i) => [...(i ? [{ type: "hardBreak" }] : []), ...(line.content ?? [])]);

function listNode(element: CellElement<string>, lines: Lines): WikiNodeJSON {
  const items = element.children as CellElement<string>[];
  const task = element.tag.name === "ul" && items.every((item) => TASK_RE.test(String(item.children[0])));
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
  if (task) return { type: "taskList", content };
  if (element.tag.name === "ul") return { type: "bulletList", content };
  return { type: "orderedList", attrs: { start: Number(element.tag.start ?? 1) }, content };
}

const fromEntities = (text: string): string =>
  text.replaceAll("<br>", "\n").replace(/&#(\d+);/g, (entity, code: string) =>
    // A larger number is no character, and stays as text.
    Number(code) <= 0x10ffff ? String.fromCodePoint(Number(code)) : entity,
  );

function blockNode(element: CellElement<string>, lines: Lines): WikiNodeJSON {
  const { tag, children } = element;
  switch (tag.name) {
    case "ul":
    case "ol":
      return listNode(element, lines);
    case "hr":
      return { type: "horizontalRule" };
    case "blockquote": {
      const nodes = cellNodes(children, lines);
      const content = nodes.length ? nodes : [{ type: "paragraph" }];
      return { type: tag.class ? "quoteblock" : "blockquote", content };
    }
    case "pre": {
      const code = children[0] as CellElement<string> | undefined;
      const text = fromEntities(code?.children.join("") ?? "");
      const content = text ? [{ type: "text", text }] : [];
      return { type: "codeBlock", attrs: { language: code?.tag.class || null }, content };
    }
    case "dl": {
      const content = (children as CellElement<string>[]).map((part) => ({
        type: part.tag.name === "dt" ? "definitionTerm" : "definitionItem",
        content: inlineNodes(part.children, lines),
      }));
      return { type: "definitionList", content };
    }
    default:
      return { type: "heading", attrs: { level: Number(tag.name[1]) }, content: inlineNodes(children, lines) };
  }
}

/** The nodes of a cell, from its elements and the lines of text between them. */
export function cellNodes(children: Children, lines: Lines): WikiNodeJSON[] {
  return children.flatMap((child) => (typeof child === "string" ? lines(child) : [blockNode(child, lines)]));
}

// All ASCII punctuation, and a capital that would make a CamelCase link: neither parser then reads anything in code.
const LITERAL_RE = /[!-/:-@[-`{-~]|(?<=\p{Ll})\p{Lu}/gu;
const toEntities = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.replace(LITERAL_RE, (char) => `&#${char.codePointAt(0)};`))
    .join("<br>");

/** A language as a class of a cell's code: one word that no row, tag or Markdown rule can break. */
const languageName = (info: string): string => info.replace(/[^\p{L}\p{N}+#._-]+/gu, "-").replace(/^_+|_+$/g, "");

const element = (tag: string, content: string, attribute = ""): string => `<${tag}${attribute}>${content}</${tag}>`;

const LIST_TAGS: Record<string, string> = { bulletList: "ul", taskList: "ul", orderedList: "ol" };

/** The HTML of a block, or null when a cell holds only its lines of text. */
function blockSource(node: WikiNodeJSON, line: (node: WikiNodeJSON) => string): string | null {
  const inline = () => line({ type: "paragraph", content: node.content });
  switch (node.type) {
    case "bulletList":
    case "taskList":
    case "orderedList": {
      const start = Number(node.attrs?.start ?? 1);
      const items = (node.content ?? []).map((item) => {
        const box = node.type === "taskList" ? (item.attrs?.checked ? "[x] " : "[ ] ") : "";
        return element("li", box + cellSource(item.content, line));
      });
      return element(LIST_TAGS[node.type], items.join(""), start === 1 ? "" : ` start="${start}"`);
    }
    case "heading":
      return element(`h${Number(node.attrs?.level) || 1}`, inline());
    case "blockquote":
    case "quoteblock":
      return element(
        "blockquote",
        cellSource(node.content, line),
        node.type === "quoteblock" ? ' class="tc-quote"' : "",
      );
    case "codeBlock": {
      const language = languageName(String(node.attrs?.language ?? ""));
      const text = (node.content ?? []).map((part) => part.text ?? "").join("");
      // Blank lines alone are read back as none.
      const code = toEntities(text.replace(/^\n+$/, ""));
      return element("pre", element("code", code, language && ` class="language-${language}"`));
    }
    case "horizontalRule":
      return "<hr>";
    case "definitionList": {
      const parts = (node.content ?? []).map((part) =>
        element(part.type === "definitionTerm" ? "dt" : "dd", line({ type: "paragraph", content: part.content })),
      );
      return element("dl", parts.join(""));
    }
    default:
      return null;
  }
}

/** A cell as one line. `line` writes a paragraph, or the text of any other block, in the note's format. */
export function cellSource(nodes: WikiNodeJSON[] = [], line: (node: WikiNodeJSON) => string): string {
  let source = "";
  let afterLine = false;
  for (const node of nodes) {
    const block = blockSource(node, line);
    // Text out of a code block can hold new lines, which would end the row.
    source += block ?? `${afterLine ? "<br>" : ""}${line(node).replaceAll("\n", "<br>")}`;
    afterLine = block === null;
  }
  return source;
}
