/** Enter after a wikitext line that is only `<<macro args>>` makes it the block that it is when the note opens again. */
import { Extension } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";

import { macroCallCandidate } from "./wikitext/parseWikitext";

export const TypedMacros = Extension.create({
  name: "typedMacros",
  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const { schema, selection, tr } = editor.state;
        const { $from, empty } = selection;
        const line = $from.parent;
        const atEnd = empty && $from.depth === 1 && $from.parentOffset === line.content.size;
        const plain = line.type.name === "paragraph" && line.childCount === 1 && line.firstChild?.marks.length === 0;
        const call = atEnd && plain ? macroCallCandidate(line.textContent.trim()) : null;
        if (!call) return false;
        const block = schema.nodeFromJSON(call);
        const pos = $from.before();
        tr.replaceWith(pos, $from.after(), [block, line.type.create()]);
        editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + block.nodeSize + 1)).scrollIntoView());
        return true;
      },
    };
  },
});
