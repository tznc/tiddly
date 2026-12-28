import type { ClipboardEvent } from "react";

/** A title typed in place, with the look of a note's in title-editor.tsx. app.css draws the line under it. */
export const TITLE_FIELD_CLASS =
  "tc-title w-full cursor-text whitespace-pre-wrap break-words border-none pb-1 text-[2.25rem] leading-[1.2] font-bold text-foreground outline-none empty:before:pointer-events-none empty:before:text-muted-foreground empty:before:content-[attr(aria-placeholder)]";

/** A title is one line: each line break, with the space around it, becomes one space. */
export const oneLine = (text: string) => text.replace(/\s*[\r\n]+\s*/g, " ");

/** Plain text keeps Ctrl/Cmd+B from styling a title. An engine without that value would make the field read-only. */
export const editableKind = () => {
  const probe = document.createElement("div");
  probe.setAttribute("contenteditable", "plaintext-only");
  return probe.contentEditable === "plaintext-only" ? "plaintext-only" : true;
};

/** Puts the clipboard's text at the cursor, without its formatting and line breaks. */
export const pasteOneLine = (event: ClipboardEvent<HTMLElement>) => {
  event.preventDefault();
  const field = event.currentTarget;
  const doc = field.ownerDocument;
  const text = oneLine(event.clipboardData.getData("text/plain"));
  // insertText keeps undo working. Without it, the text goes in by hand.
  if (!text || doc.execCommand?.("insertText", false, text)) return;
  const selection = doc.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  range.deleteContents();
  range.insertNode(doc.createTextNode(text));
  selection.collapseToEnd();
  field.dispatchEvent(new Event("input", { bubbles: true }));
};
