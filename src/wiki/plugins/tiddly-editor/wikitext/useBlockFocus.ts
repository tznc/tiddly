import { useEffect, useState } from "react";
import type { Editor as TiptapEditor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

// Per-block "am I being edited" signal: true when the document selection intersects
// this node's range. Every custom block NodeView uses this to swap between its
// TW-rendered WikitextPreview and its editable form.
export function useBlockFocus(editor: TiptapEditor, getPos: () => number | undefined, node: ProseMirrorNode): boolean {
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    const update = () => {
      // Require actual DOM focus, not just a selection overlap: ProseMirror defaults
      // its initial selection to a NodeSelection over a document's sole atom node
      // (nothing else to place a cursor in), which would otherwise read as "focused"
      // before the user has clicked anything.
      if (!editor.isEditable || !editor.isFocused) {
        setFocused(false);
        return;
      }
      const pos = getPos();
      if (pos === undefined) {
        setFocused(false);
        return;
      }
      const from = pos;
      const to = pos + node.nodeSize;
      const { from: selFrom, to: selTo } = editor.state.selection;
      setFocused(selFrom < to && selTo > from);
    };
    update();
    editor.on("transaction", update);
    editor.on("selectionUpdate", update);
    editor.on("focus", update);
    editor.on("blur", update);
    return () => {
      editor.off("transaction", update);
      editor.off("selectionUpdate", update);
      editor.off("focus", update);
      editor.off("blur", update);
    };
  }, [editor, getPos, node]);

  return focused;
}

export function focusBlock(editor: TiptapEditor, getPos: () => number | undefined): void {
  const pos = getPos();
  if (pos === undefined) return;
  editor.chain().focus().setTextSelection(pos + 1).run();
}
