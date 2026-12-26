import type { Node as ProseMirrorNode, NodeType } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";

import { SoftBreak } from "./soft-break";

/** A line that Markdown would read as the start of a block, or as the line that turns the one above into one. */
const BLOCK_RE = /^ {0,3}([-+*:](\s|$)|>|#{1,6}(\s|$)|1[.)](\s|$)|[=\-|:][=\-|:\s]*$|([*_]\s*){3,}$)/;

type MarkdownState = { out: string; inTable?: boolean; write(text: string): void };

function write(state: MarkdownState, node: ProseMirrorNode, parent: ProseMirrorNode, index: number) {
  const siblings = parent.content.content;
  const isText = (other: ProseMirrorNode) => other.type !== node.type;
  const next = siblings.slice(index + 1).find(isText);
  // One break between two lines, and none at an end of the paragraph.
  if (!next || !siblings.slice(0, index).some(isText) || siblings[index - 1]?.type === node.type) return;
  const joins = state.inTable || parent.type.name !== "paragraph";
  const block = next.isText && next.marks.length === 0 && BLOCK_RE.test(next.text!);
  // Two spaces in front of a line break would make it a hard break.
  state.out = state.out.replace(/[ \t]+$/, "");
  state.write(joins || block ? " " : "\n");
}

/** Takes a mark off a break at its edge. Markdown cannot close `**` at the start of a line. */
const marksOffEdges = (type: NodeType) =>
  new Plugin({
    appendTransaction: (transactions, _before, { doc, tr }) => {
      if (!transactions.some((transaction) => transaction.docChanged)) return null;
      doc.descendants((node, pos) => {
        if (node.type !== type || node.marks.length === 0) return;
        const $pos = doc.resolve(pos);
        const siblings = $pos.parent.content.content;
        const isText = (other: ProseMirrorNode) => other.type !== type;
        const previous = siblings.slice(0, $pos.index()).reverse().find(isText);
        const next = siblings.slice($pos.index() + 1).find(isText);
        for (const mark of node.marks) {
          if (!mark.isInSet(previous?.marks ?? []) || !mark.isInSet(next?.marks ?? []))
            tr.removeMark(pos, pos + 1, mark);
        }
      });
      return tr.docChanged ? tr : null;
    },
  });

/**
 * `SoftBreak` in a Markdown note, where a line of a paragraph stays a line. A paste turns `breaks` on: pasted
 * lines become hard breaks.
 */
export const MarkdownSoftBreak = SoftBreak.extend({
  addProseMirrorPlugins() {
    return [...(this.parent?.() ?? []), marksOffEdges(this.type)];
  },
  addStorage: () => ({
    markdown: {
      serialize: write,
      parse: {
        setup: (md: MarkdownIt) => {
          md.renderer.rules.softbreak = (_tokens, _index, { breaks }) => (breaks ? "<br>" : "<br data-soft-break>");
        },
      },
    },
  }),
});
