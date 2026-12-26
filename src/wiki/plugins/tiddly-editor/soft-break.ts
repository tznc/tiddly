import { Node } from "@tiptap/core";
import type { NodeType } from "@tiptap/pm/model";
import { Plugin, type Transaction } from "@tiptap/pm/state";
import { Mapping, ReplaceStep } from "@tiptap/pm/transform";

/**
 * A code block takes text only. When a paragraph turns into one or joins one, ProseMirror removes each break by itself,
 * which would glue the words on both sides. Returns where those breaks were, in the last document.
 */
function removedInCode(transactions: readonly Transaction[], type: NodeType): number[] {
  const steps = transactions.flatMap(({ steps, docs }) => steps.map((step, i) => ({ step, doc: docs[i] })));
  const doc = transactions[transactions.length - 1].doc;
  return steps.flatMap(({ step, doc: before }, i) => {
    if (!(step instanceof ReplaceStep) || step.slice.size || step.to - step.from !== 1) return [];
    if (before.nodeAt(step.from)?.type !== type) return [];
    const pos = new Mapping(steps.slice(i + 1).map((later) => later.step.getMap())).map(step.from);
    return doc.resolve(pos).parent.type.spec.code ? [pos] : [];
  });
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
      }),
    ];
  },
});
