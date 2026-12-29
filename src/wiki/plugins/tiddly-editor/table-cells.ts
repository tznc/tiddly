// Each line of a table cell is a paragraph, and both formats store the break between two as `<br>`.
import { Extension } from "@tiptap/core";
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
      const { title, syntax } = node.attrs;
      lines.push([schema.text(syntax === "wikilink" ? `![[${title}]]` : `{{${title}}}`)]);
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
  const from = state.out.length;
  // tiptap-markdown writes into one string, so each line is taken back out of it.
  const line = (json: WikiNodeJSON) => {
    const at = state.out.length;
    state.renderInline(cellLine(cell.type.schema.nodeFromJSON(json)));
    const written = state.out.slice(at);
    state.out = state.out.slice(0, at);
    return written;
  };
  const source = cellSource(cell.toJSON().content, line);
  state.out = state.out.slice(0, from) + source.replaceAll("|", "\\|");
}

type Token = { type: string; content: string; children: Token[] | null };
type CoreState = { tokens: Token[]; Token: new (type: string, tag: string, nesting: number) => Token };
type MarkdownIt = { core: { ruler: { before(name: string, rule: string, run: (state: CoreState) => void): void } } };

const HTML_RE = /(<br\s*\/?>|<\/?(?:ul|ol|li)(?: start="\d+")?>)/i;
const isTag = (token: Token) => (token.type === "html_inline" ? cellTag(token.content) : null);

/** Marks each list whose items all start with a box, as a task list. */
function readTasks(tokens: Token[]): void {
  const lists: { open: Token; items: [Token, Token | undefined][] }[] = [];
  tokens.forEach((token, i) => {
    const tag = isTag(token);
    if (tag?.name === "li" && !tag.closing) lists.at(-1)!.items.push([token, tokens[i + 1]]);
    else if (tag && tag.name !== "li" && !tag.closing) lists.push({ open: token, items: [] });
    else if (tag && tag.name !== "li") {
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
  for (const cell of page.querySelectorAll("table :is(td, th, li)")) {
    if (!cell.querySelector(":scope > br")) continue;
    const blocks: Element[] = [];
    let line: Element | undefined = page.ownerDocument.createElement("p");
    for (const child of [...cell.childNodes]) {
      const block = /^(UL|OL)$/.test(child.nodeName);
      if (block || child.nodeName === "BR") {
        if (line) blocks.push(line);
        line = block ? undefined : page.ownerDocument.createElement("p");
        if (block) blocks.push(child as Element);
      } else (line ??= page.ownerDocument.createElement("p")).append(child);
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
        for (let row = 0; row < height; row++) {
          state.write("| ");
          for (let column = 0; column < width; column++) {
            if (column > 0) state.write(" | ");
            const at = map[row * width + column];
            if ((column > 0 && map[row * width + column - 1] === at) || map[(row - 1) * width + column] === at)
              continue;
            const cell = node.nodeAt(at)!;
            // An empty cell stays empty.
            if (cell.textContent.trim() || cell.content.childCount > 1 || cell.firstChild!.content.childCount)
              writeCell(state, cell);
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
