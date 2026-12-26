import { Node } from "@tiptap/core";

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
});
