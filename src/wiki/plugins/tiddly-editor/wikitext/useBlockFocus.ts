import { useEffect, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { Editor as TiptapEditor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Selection, type Transaction } from "@tiptap/pm/state";

// The block that was just opened by a click or the slash menu, whose first field takes the keys.
// Left in the editor, the next typing would replace the block.
const wantsField = new WeakMap<TiptapEditor, number>();
// The block that the slash menu just made. Undo in its field takes it back until something changes it.
const justInserted = new WeakMap<TiptapEditor, ProseMirrorNode>();

function focusField(editor: TiptapEditor, pos: number): boolean {
  const dom = editor.view.nodeDOM(pos) as Element | null;
  const field = dom?.querySelector<HTMLInputElement>("[data-form] :is(input, textarea)");
  if (!field) return false;
  field.focus();
  field.setSelectionRange(field.value.length, field.value.length);
  return true;
}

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
    // A click on a closed atom block opens it at the release, wherever the page moved to by then: the
    // editor's focus or a neighbour that closes can replace the block before the `click` event.
    const onPress = (event: MouseEvent) => {
      const pos = getPos();
      const target = event.target as Element;
      const dom = pos === undefined ? null : editor.view.nodeDOM(pos);
      if (event.button !== 0 || !editor.isEditable || !node.isAtom || !(dom instanceof Element)) return;
      if (!dom.contains(target) || dom.querySelector("[data-form]") || pressedControl(event)) return;
      const release = (up: MouseEvent) => {
        if (Math.hypot(up.clientX - event.clientX, up.clientY - event.clientY) > 4) return;
        // After ProseMirror's own handling of the release.
        setTimeout(() => focusBlock(editor, getPos));
      };
      view.ownerDocument.addEventListener("mouseup", release, { once: true });
    };
    view.addEventListener("mousedown", onPress);
    update();
    editor.on("transaction", onTransaction);
    editor.on("selectionUpdate", onTransaction);
    view.addEventListener("focusout", onFocusOut);
    return () => {
      editor.off("transaction", onTransaction);
      editor.off("selectionUpdate", onTransaction);
      view.removeEventListener("focusout", onFocusOut);
      view.removeEventListener("mousedown", onPress);
    };
  }, [editor, getPos, node]);

  useEffect(() => {
    const pos = getPos();
    if (!focused || pos === undefined || wantsField.get(editor) !== pos) return;
    wantsField.delete(editor);
    focusField(editor, pos);
  }, [focused, editor, getPos]);

  const atom = node.isAtom;
  useEffect(() => {
    // The content of a block such as a widget is drawn only now, so the caret can go into it.
    if (focused && !atom && editor.isFocused) editor.view.focus();
  }, [focused, atom, editor]);

  return focused;
}

function openBlock(editor: TiptapEditor, pos: number): void {
  // Not the `focus` command: that one waits a frame, and then takes the focus back from the field.
  editor.view.focus();
  editor.commands.setNodeSelection(pos);
  // A form that is not there yet takes the focus when it appears.
  if (focusField(editor, pos)) return;
  wantsField.set(editor, pos);
  // A selected drawing never gets a form: the wait must not pass to the block that takes its place.
  editor.once("update", () => wantsField.delete(editor));
}

/** Opens the block of this type that the slash menu just put at or after `from`. */
export function openInsertedBlock(editor: TiptapEditor, type: string, from: number): void {
  let found: number | undefined;
  editor.state.doc.descendants((node, pos) => {
    if (pos >= from && node.type.name === type) found ??= pos;
  });
  if (found === undefined) return;
  justInserted.set(editor, editor.state.doc.nodeAt(found)!);
  openBlock(editor, found);
}

export function focusBlock(editor: TiptapEditor, getPos: () => number | undefined): void {
  const pos = getPos();
  if (pos === undefined) return;
  // An atom block (htmlBlock, macroCallBlock, transcludeBlock) has only its fields to type in.
  // A widgetBlock has content, so a click puts the cursor inside it.
  if (editor.state.doc.nodeAt(pos)?.isAtom) {
    openBlock(editor, pos);
  } else {
    editor
      .chain()
      .focus()
      .setTextSelection(pos + 1)
      .run();
  }
}

/** Escape, or Enter in a one-line field, leaves a block's field for the text. So does Shift+Tab in the
 * first field: the browser would go to the editor with the block still selected, for typing to replace. */
export const fieldKeys = (editor: TiptapEditor, getPos: () => number | undefined) => (event: ReactKeyboardEvent) => {
  const { key, target, nativeEvent } = event;
  const oneLine = target instanceof editor.view.dom.ownerDocument.defaultView!.HTMLInputElement;
  const field = oneLine || (target as Element).tagName === "TEXTAREA";
  // Enter and Escape that end an input method's composition belong to it.
  if (!field || nativeEvent.isComposing || nativeEvent.keyCode === 229) return;
  const pos = getPos();
  const node = pos === undefined ? null : editor.state.doc.nodeAt(pos);
  if (key.toLowerCase() === "z" && (event.ctrlKey || event.metaKey) && !event.shiftKey) {
    if (!node || justInserted.get(editor) !== node) return;
    event.preventDefault();
    event.stopPropagation();
    editor.view.focus();
    editor.commands.undo();
    return;
  }
  const back = key === "Tab" && event.shiftKey && event.currentTarget.querySelector("input, textarea") === target;
  if (key !== "Escape" && !(key === "Enter" && oneLine) && !back) return;
  if (pos === undefined || !node) return;
  event.preventDefault();
  event.stopPropagation();
  // Enter goes on into a widget's content; otherwise the cursor goes after the block.
  const at = key === "Enter" && !node.isAtom ? pos + 1 : pos + node.nodeSize;
  const next =
    (back && Selection.findFrom(editor.state.doc.resolve(pos), -1, true)) ||
    Selection.findFrom(editor.state.doc.resolve(at), 1, true);
  editor.view.focus();
  if (next) editor.view.dispatch(editor.state.tr.setSelection(next).scrollIntoView());
};

const BUTTONS = "button, .tc-tiddlylink, .tiddly-excalidraw-preview a";
const pressedButton = (event: Event) => (event.target as Element).closest<HTMLElement>(BUTTONS);
// Fields count only in a block that shows a note or its own output, not in a widget's content.
export const pressedControl = (event: Event) =>
  pressedButton(event) ??
  (event.target as Element)
    .closest("input, textarea, select, label, summary")
    ?.closest('[data-block]:not([data-block="widgetBlock"])');

// A press on a link, button or field in a rendered block is for that control. ProseMirror would take
// it as a press on the block, which opens the block for editing before the click arrives.
export const blockControlEvents = {
  mousedown: (_view: unknown, event: Event) => Boolean(pressedControl(event)),
  // Safari focuses a pressed link or button only if it has a tabindex, else the editor around it.
  pointerdown: (_view: unknown, event: Event) => {
    const control = pressedButton(event);
    if (control) control.tabIndex ||= 0;
    return false;
  },
};
