import { Node } from "@tiptap/core";
import { isHistoryTransaction } from "@tiptap/pm/history";
import { Fragment, type NodeType, Slice } from "@tiptap/pm/model";
import { Plugin, type Transaction } from "@tiptap/pm/state";
import { Mapping, ReplaceStep } from "@tiptap/pm/transform";

/**
 * A code block takes text only. When a paragraph turns into one or joins one, ProseMirror removes each break by itself,
 * which would glue the words on both sides. Returns where those breaks were, in the last document.
 */
function removedInCode(transactions: readonly Transaction[], type: NodeType): number[] {
  const steps = transactions.flatMap((tr) =>
    // Undo and Redo replay the "\n" that was added, so their steps add none.
    tr.steps.map((step, i) => ({ step, doc: tr.docs[i], replayed: isHistoryTransaction(tr) })),
  );
  const doc = transactions[transactions.length - 1].doc;
  return steps.flatMap(({ step, doc: before, replayed }, i) => {
    if (replayed || !(step instanceof ReplaceStep) || step.slice.size || step.to - step.from !== 1) return [];
    if (before.nodeAt(step.from)?.type !== type) return [];
    const pos = new Mapping(steps.slice(i + 1).map((later) => later.step.getMap())).map(step.from);
    return doc.resolve(pos).parent.type.spec.code ? [pos] : [];
  });
}

/** `slice` with each break as text, as a code block holds it. */
function asText(slice: Slice, type: NodeType): Slice {
  const change = (content: Fragment): Fragment =>
    Fragment.fromArray(
      content.content.map((node) =>
        node.type === type ? type.schema.text("\n") : node.isText ? node : node.copy(change(node.content)),
      ),
    );
  return new Slice(change(slice.content), slice.openStart, slice.openEnd);
}

/**
 * A single line break inside a paragraph. It is saved as typed and TiddlyWiki shows it as a space. The editor shows a
 * new line, so that lines such as one flashcard each stay apart. A `<br>` is a `hardBreak`.
 */
export const SoftBreak = Node.create({
  name: "softBreak",
  group: "inline",
  inline: true,
  selectable: false,
  // Without it, the link dialog and the like would join the words on both sides.
  extendNodeSchema: (extension) => (extension.name === "softBreak" ? { leafText: () => " " } : {}),
  parseHTML: () => [{ tag: "br[data-soft-break]", priority: 60 }],
  renderHTML: () => ["br", { "data-soft-break": "" }],
  renderText: () => "\n",
  addProseMirrorPlugins() {
    const { type } = this;
    return [
      new Plugin({
        appendTransaction: (transactions, _before, { tr }) => {
          // From the end, so that an insert does not move the places still to come.
          for (const pos of removedInCode(transactions, type).sort((a, b) => b - a)) tr.insertText("\n", pos);
          return tr.docChanged ? tr : null;
        },
        props: {
          handleDOMEvents: {
            // What is dragged into a code block is fitted into it, and the fit leaves out a break.
            drop: (view, { clientX: left, clientY: top }) => {
              const at = view.posAtCoords({ left, top });
              if (view.dragging && at && view.state.doc.resolve(at.pos).parent.type.spec.code) {
                view.dragging.slice = asText(view.dragging.slice, type);
              }
              return false;
            },
          },
        },
      }),
    ];
  },
});
