// A table cell holds lines, not paragraphs: both formats store a break in it as `<br>`.
import { Extension } from "@tiptap/core";
import { HardBreak } from "@tiptap/extension-hard-break";
import { Table } from "@tiptap/extension-table";
import { Fragment, Slice, type Node, type ResolvedPos } from "@tiptap/pm/model";
import { Plugin, TextSelection } from "@tiptap/pm/state";

const CELLS = new Set(["tableCell", "tableHeader"]);

/** True in a text block that sits right in a cell. Lists and other blocks in a cell keep their own keys. */
const inCell = ($pos: ResolvedPos) => $pos.depth > 1 && CELLS.has($pos.node(-1).type.name);

export const CellLines = Extension.create({
  name: "cellLines",
  addKeyboardShortcuts() {
    return {
      Enter: () => {
        const { selection } = this.editor.state;
        return selection instanceof TextSelection && inCell(selection.$from) && this.editor.commands.setHardBreak();
      },
    };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        // A paste can leave several paragraphs in a cell. A reload would show them as one with line breaks.
        appendTransaction: (transactions, _old, state) => {
          if (!transactions.some((transaction) => transaction.docChanged)) return null;
          const joins: number[] = [];
          state.doc.descendants((node, pos) => {
            if (!CELLS.has(node.type.name)) return true;
            node.forEach((child, offset, index) => {
              if (index > 0 && child.type.name === "paragraph" && node.child(index - 1).type === child.type) {
                joins.push(pos + 1 + offset);
              }
            });
            return false;
          });
          if (joins.length === 0) return null;
          const { tr, schema } = state;
          // From the end, so that the earlier positions still hold.
          for (const at of joins.reverse()) tr.replaceWith(at - 1, at + 1, schema.nodes.hardBreak.create());
          return tr;
        },
        props: {
          // Pasted as plain text, lines become paragraphs and the empty ones are lost.
          clipboardTextParser: (text, $context) => {
            const lines = text.replace(/\n$/, "").split(/\r\n?|\n/);
            // Null hands the text on to the default.
            if (lines.length === 1 || !inCell($context)) return null as unknown as Slice;
            const { schema } = $context.doc.type;
            const nodes = lines.flatMap((line, index) => [
              ...(index > 0 ? [schema.nodes.hardBreak.create()] : []),
              ...(line ? [schema.text(line, $context.marks())] : []),
            ]);
            return new Slice(Fragment.from(nodes), 0, 0);
          },
        },
      }),
    ];
  },
});

type SerializerState = {
  out: string;
  inTable?: boolean;
  /** The marks whose delimiters tiptap-markdown still has to move, by their place in `out`. */
  inlines: unknown[];
  render(node: unknown): void;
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

const EMPHASIS = new Set(["bold", "italic", "strike"]);

/**
 * A line in which a break is bold, italic or struck only between two parts that are. As the first or last thing in a
 * mark it would be split by the delimiters: `foo<**br>bar**`.
 */
function unmarkedBreaks(line: Node): Node {
  const parts = [...line.content.content];
  const text = (from: number, step: number) => {
    while (parts[from]?.type.name === "hardBreak") from += step;
    return parts[from]?.marks ?? [];
  };
  return line.copy(
    Fragment.from(
      parts.map((part, i) =>
        part.type.name !== "hardBreak"
          ? part
          : part.mark(
              part.marks.filter(
                (mark) => !EMPHASIS.has(mark.type.name) || (mark.isInSet(text(i, -1)) && mark.isInSet(text(i, 1))),
              ),
            ),
      ),
    ),
  );
}

/** Writes a cell's line, with each `|` as `\|`. */
function writeCell(state: SerializerState, line: Node): void {
  const from = state.out.length;
  state.renderInline(unmarkedBreaks(line));
  // tiptap-markdown moves the delimiters of a mark only when the next node is rendered. An empty text does that now,
  // while the places it noted still hold. What it leaves over would cut words out of a later cell.
  state.render({ type: { name: "text" }, text: "", marks: [] });
  state.inlines.length = 0;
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

/**
 * tiptap-markdown's table, but a `|` is saved as `\|`, which Markdown reads in links and code too, and a cell with
 * only an image is not left empty.
 */
export const MarkdownTable = Table.extend({
  addStorage: () => ({
    markdown: {
      serialize(state: SerializerState, node: Node) {
        const rows = node.content.content;
        const fits = rows.every((row, i) =>
          row.content.content.every(
            (cell) =>
              (cell.type.name === "tableHeader") === (i === 0) &&
              cell.attrs.colspan === 1 &&
              cell.attrs.rowspan === 1 &&
              cell.childCount === 1,
          ),
        );
        // What tiptap-markdown writes for a table that Markdown cannot hold, with `html` off.
        if (!fits) {
          state.write("[table]");
          return state.closeBlock(node);
        }
        state.inTable = true;
        rows.forEach((row, i) => {
          state.write("| ");
          row.forEach((cell, _offset, column) => {
            if (column > 0) state.write(" | ");
            const line = cell.firstChild!;
            if (!line.content.content.some((child) => !child.isText || child.text!.trim())) return;
            writeCell(state, line);
          });
          state.write(" |");
          state.ensureNewLine();
          if (i === 0) {
            state.write(`|${" --- |".repeat(row.childCount)}`);
            state.ensureNewLine();
          }
        });
        state.closeBlock(node);
        state.inTable = false;
      },
      parse: {
        setup(markdownit: MarkdownIt) {
          if (parsers.has(markdownit)) return;
          parsers.add(markdownit);
          markdownit.core.ruler.before("text_join", "tableCellBreaks", readCellBreaks);
        },
      },
    },
  }),
});
