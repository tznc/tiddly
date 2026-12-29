// Each line of a table cell is a paragraph, and both formats store the break between two as `<br>`.
import { Extension } from "@tiptap/core";
import { HardBreak } from "@tiptap/extension-hard-break";
import { Table } from "@tiptap/extension-table";
import { Fragment, Slice, type Node, type ResolvedPos } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { TableMap } from "@tiptap/pm/tables";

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

/** All that a cell holds as one line: a list, a code block or a nested table keeps its text, one line each. */
function cellLine(cell: Node): Node {
  const { schema } = cell.type;
  const lines: (readonly Node[])[] = [];
  cell.descendants((node) => {
    if (node.type.name === "embedBlock") {
      const { title, syntax } = node.attrs;
      lines.push([schema.text(syntax === "wikilink" ? `![[${title}]]` : `{{${title}}}`)]);
    } else if (node.type.name === "pluginWidget") {
      lines.push([schema.text(node.attrs.source)]);
    } else if (node.type.name === "codeBlock") {
      const code = node.textContent.split("\n").filter(Boolean);
      lines.push(...code.map((line) => [schema.text(line, [schema.marks.code.create()])]));
    } else if (node.isTextblock) lines.push(node.content.content);
    else return true;
    return false;
  });
  const br = schema.nodes.hardBreak.create();
  return schema.nodes.paragraph.create(
    null,
    lines.flatMap((line, i) => (i > 0 ? [br, ...line] : line)),
  );
}

/** Writes a cell's line, with each `|` as `\|`. */
function writeCell(state: SerializerState, line: Node): void {
  const from = state.out.length;
  state.renderInline(line);
  state.out = state.out.slice(0, from) + state.out.slice(from).replaceAll("|", "\\|");
}

type Token = { type: string; content: string; children: Token[] | null };
type CoreState = { tokens: Token[]; Token: new (type: string, tag: string, nesting: number) => Token };
type MarkdownIt = { core: { ruler: { before(name: string, rule: string, run: (state: CoreState) => void): void } } };

/** Reads `<br>` in a table cell as a break. Elsewhere, and in code, it stays text. */
function readCellBreaks({ tokens, Token }: CoreState): void {
  tokens.forEach((token, i) => {
    if (token.type !== "inline" || !/^t[hd]_open$/.test(tokens[i - 1]?.type)) return;
    token.children = token.children!.flatMap((child) => {
      // `&lt;br&gt;`, as a typed `<br>` is saved, is a `text_special` token here.
      if (child.type !== "text") return [child];
      return child.content.split(/<br\s*\/?>/i).flatMap((content, part) => {
        const text = Object.assign(new Token("text", "", 0), { content });
        return part > 0 ? [new Token("hardbreak", "br", 0), text] : [text];
      });
    });
  });
}

const parsers = new WeakSet<MarkdownIt>();

/** A break that is in no mark ends a paragraph of the cell. */
function splitLines(page: HTMLElement): void {
  for (const cell of page.querySelectorAll("td, th")) {
    if (!cell.querySelector(":scope > br")) continue;
    const lines = [page.ownerDocument.createElement("p")];
    for (const child of [...cell.childNodes]) {
      if (child.nodeName === "BR") lines.push(page.ownerDocument.createElement("p"));
      else lines.at(-1)!.append(child);
    }
    cell.replaceChildren(...lines);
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
            const line = cellLine(node.nodeAt(at)!);
            if (line.content.content.some((child) => !child.isText || child.text!.trim())) writeCell(state, line);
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
          markdownit.core.ruler.before("text_join", "tableCellBreaks", readCellBreaks);
        },
        updateDOM: splitLines,
      },
    },
  }),
});
