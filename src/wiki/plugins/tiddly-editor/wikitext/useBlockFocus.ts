import { useEffect, useState } from "react";
import type { Editor as TiptapEditor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";

// Per-block "am I being edited" signal: true when the document selection intersects
// this node's range. Every custom block NodeView uses this to swap between its
// TW-rendered WikitextPreview and its editable form.
export function useBlockFocus(editor: TiptapEditor, getPos: () => number | undefined, node: ProseMirrorNode): boolean {
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    const update = (field: unknown = document.activeElement) => {
      // Require actual DOM focus, not just a selection overlap: ProseMirror defaults
      // its initial selection to a NodeSelection over a document's sole atom node
      // (nothing else to place a cursor in), which would otherwise read as "focused"
      // before the user has clicked anything.
      const pos = getPos();
      if (!editor.isEditable || pos === undefined) {
        setFocused(false);
        return;
      }
      const from = pos;
      const to = pos + node.nodeSize;
      const { from: selFrom, to: selTo } = editor.state.selection;
      const selected = selFrom < to && selTo > from;
      if (editor.isFocused) {
        setFocused(selected);
        return;
      }
      // A field of the block's own form has the focus in place of the editor: an open form stays open.
      const dom = editor.view.nodeDOM(pos);
      setFocused((open) => open && selected && dom instanceof Element && dom.contains(field as Element | null));
    };
    // The focus is on no element yet while it moves, so the event says where it goes.
    const onTransaction = ({ transaction }: { transaction: Transaction }) =>
      update(transaction.getMeta("blur")?.event.relatedTarget ?? document.activeElement);
    const onFocusOut = (event: FocusEvent) => update(event.relatedTarget);
    const view = editor.view.dom;
    update();
    editor.on("transaction", onTransaction);
    editor.on("selectionUpdate", onTransaction);
    view.addEventListener("focusout", onFocusOut);
    return () => {
      editor.off("transaction", onTransaction);
      editor.off("selectionUpdate", onTransaction);
      view.removeEventListener("focusout", onFocusOut);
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
