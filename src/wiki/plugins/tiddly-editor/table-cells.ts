// Each line of a table cell is a paragraph, and both formats store the break between two as `<br>`.
import { type Editor, Extension } from "@tiptap/core";
import { HardBreak } from "@tiptap/extension-hard-break";
import { Table } from "@tiptap/extension-table";
import { Fragment, Slice, type Node, type ResolvedPos } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { TableMap } from "@tiptap/pm/tables";

import { cellSource, cellTag, cellTree } from "./cell-blocks";
import type { WikiNodeJSON } from "./wikitext/types";

const CELLS = new Set(["tableCell", "tableHeader"]);

/** True in a text block that sits right in a cell. */
const inCell = ($pos: ResolvedPos) => $pos.depth > 1 && CELLS.has($pos.node(-1).type.name);

/** The slash commands for where the caret is: a cell holds no table, and nothing edited as a source of its own. */
export function cellSlashItems<Item extends { id: string }>(editor: Editor, items: Item[]): Item[] {
  const left = ["table", "custom", "snippet:data", "snippet:list", "htmlBlock", "widgetBlock", "outlineBlock"];
  return editor.isActive("table") ? items.filter((item) => !left.includes(item.id)) : items;
}

export const CellLines = Extension.create({
  name: "cellLines",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          // By default, plain text pasted into a cell loses its empty lines.
          clipboardTextParser: (text, $context) => {
            const lines = text.replace(/\n$/, "").split(/\r\n?|\n/);
            // Null hands the text on to the default.
            if (lines.length === 1 || !inCell($context)) return null as unknown as Slice;
            const { schema } = $context.doc.type;
            const marks = $context.marks();
            const nodes = lines.map((line) =>
              schema.nodes.paragraph.create(null, line ? schema.text(line, marks) : []),
            );
            return new Slice(Fragment.from(nodes), 1, 1);
          },
        },
      }),
    ];
  },
});

type SerializerState = {
  out: string;
  inTable?: boolean;
  write(text: string): void;
  renderInline(node: Node): void;
  ensureNewLine(): void;
  closeBlock(node: Node): void;
};

/** As tiptap-markdown writes a break, but `<br>` in a table, where it writes `[hardBreak]`. */
export const MarkdownHardBreak = HardBreak.extend({
  addStorage: () => ({
    markdown: {
      serialize(state: SerializerState, node: Node, parent: Node, index: number) {
        if (state.inTable) return state.write("<br>");
        for (let i = index + 1; i < parent.childCount; i++) {
          if (parent.child(i).type !== node.type) return state.write("\\\n");
        }
      },
    },
  }),
});

/** A paragraph as it is, or all the text of another block: a code block or a nested table, one line each. */
function cellLine(block: Node): Node {
  const { schema } = block.type;
  const lines: (readonly Node[])[] = [];
  const read = (node: Node) => {
    if (node.type.name === "embedBlock") {
      // `{{ }}` also for an `![[ ]]` embed, which only a line of its own is read as.
      lines.push([schema.text(`{{${node.attrs.title}}}`)]);
    } else if (node.type.name === "pluginWidget") {
      lines.push([schema.text(node.attrs.source)]);
    } else if (node.type.name === "codeBlock") {
      const code = node.textContent.split("\n").filter(Boolean);
      lines.push(...code.map((line) => [schema.text(line, [schema.marks.code.create()])]));
    } else if (node.isTextblock) lines.push(node.content.content);
    else node.forEach(read);
  };
  read(block);
  const br = schema.nodes.hardBreak.create();
  return schema.nodes.paragraph.create(
    null,
    lines.flatMap((line, i) => (i > 0 ? [br, ...line] : line)),
  );
}

/** Writes a cell, with each `|` as `\|`. */
function writeCell(state: SerializerState, cell: Node): void {
  // tiptap-markdown writes into one string. A cell is written into a short one of its own: to cut each cell back out
  // of the whole note would copy the note for every cell.
  const before = state.out;
  state.out = " ";
  const source = cellText(state, cell);
  state.out = before + source.replaceAll("|", "\\|");
}

function cellText(state: SerializerState, cell: Node): string {
  const blocks = cell.content.content.some((node) => node.type.name !== "paragraph");
  const render = (node: Node): string => {
    const at = state.out.length;
    state.renderInline(node);
    const written = state.out.slice(at);
    state.out = state.out.slice(0, at);
    return written;
  };
  // Most cells are one paragraph, which needs no copy of the cell as JSON.
  if (cell.childCount === 1 && !blocks) return render(cell.firstChild!).replaceAll("\n", "<br>");
  return cellSource(cell.toJSON().content, (json: WikiNodeJSON) => {
    const written = render(cellLine(cell.type.schema.nodeFromJSON(json)));
    // Beside a block, a space at the end of a line is not read back.
    return blocks ? written.trim() : written;
  });
}

type Token = { type: string; content: string; children: Token[] | null };
type CoreState = { tokens: Token[]; Token: new (type: string, tag: string, nesting: number) => Token };
type MarkdownIt = { core: { ruler: { before(name: string, rule: string, run: (state: CoreState) => void): void } } };

// No `<dl>`: a Markdown note has no definition lists.
// Only `<br>` takes capitals: `cellTag` reads the others in lower case alone.
const HTML_RE =
  /(<[bB][rR]\s*\/?>|<\/?(?:ul|ol(?: start="\d+")?|li|h[1-6]|blockquote|pre|code(?: class="language-[^"<>|\s]*")?|hr)>)/;
const isTag = (token: Token) => (token.type === "html_inline" ? cellTag(token.content) : null);

/** Marks each list whose items all start with a box, as a task list. */
function readTasks(tokens: Token[]): void {
  const lists: { open: Token; items: [Token, Token | undefined][] }[] = [];
  tokens.forEach((token, i) => {
    const tag = isTag(token);
    if (tag?.name === "li" && !tag.closing) lists.at(-1)!.items.push([token, tokens[i + 1]]);
    else if (tag?.name !== "ul" && tag?.name !== "ol") return;
    else if (!tag.closing) lists.push({ open: token, items: [] });
    else {
      const { open, items } = lists.pop()!;
      const boxes = items.map(([, text]) => (text?.type === "text" ? /^\[([ x])\] /.exec(text.content) : null));
      if (tag.name !== "ul" || !boxes.every(Boolean)) return;
      open.content = '<ul data-type="taskList">';
      items.forEach(([item, text], at) => {
        item.content = `<li data-type="taskItem" data-checked="${boxes[at]![1] === "x"}">`;
        text!.content = text!.content.slice(4);
      });
    }
  });
}

/** Reads `<br>` and the blocks the save writes, in a table cell. Elsewhere, and in code, they stay text. */
function readCells({ tokens, Token }: CoreState): void {
  tokens.forEach((token, i) => {
    if (token.type !== "inline" || !/^t[hd]_open$/.test(tokens[i - 1]?.type)) return;
    const children = token.children!.flatMap((child) => {
      // `&lt;br&gt;`, as a typed `<br>` is saved, is a `text_special` token here.
      if (child.type !== "text") return [child];
      return child.content.split(HTML_RE).flatMap((content, part) => {
        if (!content) return [];
        const type = part % 2 === 0 ? "text" : /^<br/i.test(content) ? "hardbreak" : "html_inline";
        return [Object.assign(new Token(type, "", 0), { content })];
      });
    });
    if (cellTree(children, isTag)) readTasks(children);
    // Not nested as the save nests them, so they are text.
    else for (const child of children) if (child.type === "html_inline") child.type = "text";
    token.children = children;
  });
}

const parsers = new WeakSet<MarkdownIt>();

/** A break that is in no mark ends a paragraph of the cell. */
function splitLines(page: HTMLElement): void {
  // In code, each `<br>` is a new line of it.
  for (const br of page.querySelectorAll("table pre br")) br.replaceWith("\n");
  for (const cell of page.querySelectorAll("table :is(td, th, li, blockquote)")) {
    // An item starts with a paragraph, or the block that is all it holds would leave it.
    if (cell.nodeName === "LI" && /^(UL|OL|H[1-6]|BLOCKQUOTE|PRE|HR)$/.test(cell.firstChild?.nodeName ?? ""))
      cell.prepend(page.ownerDocument.createElement("p"));
    if (!cell.querySelector(":scope > br")) continue;
    const blocks: Element[] = [];
    const paragraph = () => page.ownerDocument.createElement("p");
    // None before the first text, and right after a block: a `<br>` there is an empty line of its own.
    let line: Element | undefined;
    for (const child of Array.from(cell.childNodes)) {
      if (/^(UL|OL|H[1-6]|BLOCKQUOTE|PRE|HR)$/.test(child.nodeName)) {
        if (line) blocks.push(line);
        blocks.push(child as Element);
        line = undefined;
      } else if (child.nodeName === "BR") {
        blocks.push(line ?? paragraph());
        line = paragraph();
      } else (line ??= paragraph()).append(child);
    }
    if (line) blocks.push(line);
    cell.replaceChildren(...blocks);
  }
}

/**
 * In place of tiptap-markdown's table: a `|` is saved as `\|`, which Markdown reads in links and code too, and a cell with
 * only an image is not left empty.
 */
export const MarkdownTable = Table.extend({
  addStorage: () => ({
    markdown: {
      // Any table is written, never `[table]`: the first row is the header, and a merged cell leaves the others empty.
      serialize(state: SerializerState, node: Node) {
        const { map, width, height } = TableMap.get(node);
        state.inTable = true;
        // By position, once: `nodeAt` would walk the rows again for each cell.
        const cells = new Map<number, Node>();
        node.forEach((line, row) => line.forEach((cell, offset) => cells.set(row + 1 + offset, cell)));
        for (let row = 0; row < height; row++) {
          state.write("| ");
          for (let column = 0; column < width; column++) {
            if (column > 0) state.write(" | ");
            const at = map[row * width + column];
            if ((column > 0 && map[row * width + column - 1] === at) || map[(row - 1) * width + column] === at)
              continue;
            const cell = cells.get(at)!;
            // An empty cell stays empty.
            const [first] = cell.content.content;
            if (cell.childCount > 1 || first.type.name !== "paragraph" || first.content.size) writeCell(state, cell);
          }
          state.write(" |");
          state.ensureNewLine();
          if (row === 0) {
            state.write(`|${" --- |".repeat(width)}`);
            state.ensureNewLine();
          }
        }
        state.closeBlock(node);
        state.inTable = false;
      },
      parse: {
        setup(markdownit: MarkdownIt) {
          if (parsers.has(markdownit)) return;
          parsers.add(markdownit);
          markdownit.core.ruler.before("text_join", "tableCells", readCells);
        },
        updateDOM: splitLines,
      },
    },
  }),
});
