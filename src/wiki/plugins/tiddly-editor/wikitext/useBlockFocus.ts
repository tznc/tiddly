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
  const node = editor.state.doc.nodeAt(pos);
  // Atom blocks (htmlBlock, macroCallBlock, transcludeBlock, ...) have no addressable
  // interior — there's nothing at pos + 1 with inline content for a TextSelection to
  // land in, so ProseMirror throws ("TextSelection endpoint not pointing into a node
  // with inline content"). Only a NodeSelection over the block itself is valid there.
  // Non-atomic blocks (e.g. widgetBlock's "block+" content) do have real content to
  // place a cursor into, so a TextSelection just inside them still makes sense.
  if (node?.isAtom) {
    editor.chain().focus().setNodeSelection(pos).run();
  } else {
    editor
      .chain()
      .focus()
      .setTextSelection(pos + 1)
      .run();
  }
}

const pressedControl = (event: Event) => (event.target as Element).closest<HTMLElement>("button, .tc-tiddlylink");

// A press on a link or button in a rendered block is for that control. ProseMirror would take
// it as a press on the block, which opens the block for editing before the click arrives.
export const blockControlEvents = {
  mousedown: (_view: unknown, event: Event) => pressedControl(event) !== null,
  // Safari focuses a pressed link or button only if it has a tabindex, else the editor around it.
  pointerdown: (_view: unknown, event: Event) => {
    const control = pressedControl(event);
    if (control) control.tabIndex ||= 0;
    return false;
  },
};
