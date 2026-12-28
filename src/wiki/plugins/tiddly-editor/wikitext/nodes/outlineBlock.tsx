import { type Editor, Node } from "@tiptap/core";
import type { Node as ProseMirrorNode, ResolvedPos } from "@tiptap/pm/model";
import { NodeSelection, Plugin, Selection, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { useState } from "react";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";

import { OutlineView } from "../../../tiddly-bullets/OutlineView";
import { shiftIndent } from "./indent";

// A click between the lines would select the whole block, and the next key would replace it.
function keepClickInOutline(box: HTMLElement | null) {
  box?.addEventListener("mousedown", (event) => {
    if ((event.target as Element).closest("input, button")) return;
    event.preventDefault();
    const distance = (row: Element) => {
      const { top, bottom } = row.getBoundingClientRect();
      return Math.max(top - event.clientY, event.clientY - bottom, 0);
    };
    const rows = [...box.querySelectorAll("[data-bullet-row]")].sort((a, b) => distance(a) - distance(b));
    const line = rows[0]?.querySelector<HTMLInputElement>("input[data-bullet-id]");
    line?.focus();
    line?.setSelectionRange(line.value.length, line.value.length);
  });
}

const isOutline = (node: ProseMirrorNode | null | undefined) => node?.type.name === "outlineBlock";

/** The position of an outline that comes right after (1) or before (-1) the block at `depth` around the cursor. */
function outlineBeside($from: ResolvedPos, dir: 1 | -1, depth: number): number | undefined {
  const edge = $from.doc.resolve(dir > 0 ? $from.after(depth) : $from.before(depth));
  const node = dir > 0 ? edge.nodeAfter : edge.nodeBefore;
  // The last block of a list or a quote: what comes next is beside the list or the quote.
  if (!node) return depth > 1 ? outlineBeside($from, dir, depth - 1) : undefined;
  if (isOutline(node)) return dir > 0 ? edge.pos : edge.pos - node.nodeSize;
}

const ARROWS = {
  ArrowUp: "up",
  ArrowLeft: "left",
  ArrowDown: "down",
  ArrowRight: "right",
} as const;

/** Arrows go into an outline's lines, and no key puts anything in place of a selected outline. */
function handleKeyDown(editor: Editor, event: KeyboardEvent): boolean {
  const { view } = editor;
  const { selection, doc } = view.state;
  const { key, shiftKey, ctrlKey, altKey, metaKey } = event;
  if (selection instanceof NodeSelection && isOutline(selection.node)) {
    // A held Backspace or Delete stops here, so only a second press removes the outline.
    // With Shift or Mod, Enter puts a line break in place of the selection.
    const held = event.repeat && (key === "Backspace" || key === "Delete");
    return held || (key === "Enter" && (shiftKey || ctrlKey || metaKey));
  }
  if (!(selection instanceof TextSelection) || !selection.empty) return false;
  const { $from } = selection;

  if (key === "Backspace" || key === "Delete") {
    const dir = key === "Backspace" ? -1 : 1;
    // An empty line is left to the editor, which removes the line and selects the outline.
    if ($from.parent.content.size === 0 || $from.parentOffset !== (dir < 0 ? 0 : $from.parent.content.size))
      return false;
    const edge = doc.resolve(dir < 0 ? $from.before() : $from.after());
    // Delete looks past the end of a list or a quote. Backspace at the start lifts the line out of it instead,
    // and neither key leaves a table cell.
    if (!(dir < 0 ? edge.nodeBefore : edge.nodeAfter) && (dir < 0 || $from.node(-1).type.spec.isolating)) return false;
    const pos = outlineBeside($from, dir, $from.depth);
    if (pos === undefined) return false;
    // An indented block loses its indent first, as Backspace does at the start of any other.
    const plainBackspace = dir < 0 && !(shiftKey || ctrlKey || altKey || metaKey);
    if (plainBackspace && $from.depth === 1 && shiftIndent(editor, -1)) return true;
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(doc, pos)).scrollIntoView());
    return true;
  }

  if (!(key in ARROWS) || shiftKey || ctrlKey || altKey || metaKey) return false;
  const arrow = key as keyof typeof ARROWS;
  const dir = arrow === "ArrowDown" || arrow === "ArrowRight" ? 1 : -1;
  if (!view.endOfTextblock(ARROWS[arrow])) return false;
  const pos = outlineBeside($from, dir, $from.depth);
  if (pos === undefined) return false;
  const lines = (view.nodeDOM(pos) as Element).querySelectorAll<HTMLInputElement>("input[data-bullet-id]");
  const line = lines[dir > 0 ? 0 : lines.length - 1];
  // An outline with no line yet is selected, as any block without text is.
  if (!line) return false;
  line.focus();
  const caret = dir > 0 ? 0 : line.value.length;
  line.setSelectionRange(caret, caret);
  return true;
}

// Unlike the other custom blocks (transcludeBlock, widgetBlock, ...) this always renders
// its live, interactive form -- there's no meaningful "raw source" edit mode distinct from
// the outline itself, so it doesn't toggle on useBlockFocus the way those do. It's an atom
// node with no ProseMirror content of its own: its "children" are the bullets, which are
// separate tiddlers reached through the host tiddler's own `list` field (see bullets-core.ts).
function OutlineBlockNodeView({ extension, editor, node, getPos }: NodeViewProps) {
  // From the first or last line, an arrow goes back to the text beside the outline.
  const leave = (dir: 1 | -1): boolean => {
    const pos = getPos();
    if (pos === undefined) return false;
    const { doc, tr } = editor.state;
    const next = Selection.findFrom(doc.resolve(dir > 0 ? pos + node.nodeSize : pos), dir, true);
    if (!next) return false;
    editor.view.dispatch(tr.setSelection(next).scrollIntoView());
    editor.view.focus();
    return true;
  };
  // Set by /outline, and taken by the block it inserts: a note that only opens keeps its focus.
  const [autoFocus] = useState(() => {
    const storage = editor.storage as unknown as { outlineBlock: { focusNext: boolean } };
    const focus = storage.outlineBlock.focusNext;
    storage.outlineBlock.focusNext = false;
    return focus;
  });
  const tiddlerTitle = String((extension.options as { tiddlerTitle?: string } | undefined)?.tiddlerTitle ?? "");
  if (!tiddlerTitle) return null;
  return (
    <NodeViewWrapper
      ref={keepClickInOutline}
      data-block="outlineBlock"
      className="rounded-[8px] border border-border bg-foreground/[0.015] px-1.5 py-1 [.ProseMirror-focused_.ProseMirror-selectednode>&]:outline-2 [.ProseMirror-focused_.ProseMirror-selectednode>&]:outline-primary"
    >
      <OutlineView rootTitle={tiddlerTitle} autoFocus={autoFocus} onExit={leave} />
    </NodeViewWrapper>
  );
}

export const OutlineBlock = Node.create({
  name: "outlineBlock",
  group: "block",
  atom: true,
  addOptions() {
    return { tiddlerTitle: "" };
  },
  addStorage() {
    return { focusNext: false };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="outlineBlock"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, "data-type": "outlineBlock" }];
  },
  addProseMirrorPlugins() {
    const selected = (view: EditorView) => {
      const { selection } = view.state;
      return selection instanceof NodeSelection && isOutline(selection.node);
    };
    // A typed or pasted letter would take the outline's place.
    const props = {
      handleKeyDown: (_: EditorView, event: KeyboardEvent) => handleKeyDown(this.editor, event),
      handleTextInput: selected,
      handlePaste: selected,
    };
    // A phone keyboard or an emoji picker types with no key press, and the browser would remove the outline itself.
    const beforeinput = (view: EditorView, event: InputEvent) => {
      if (!selected(view) || !event.inputType.startsWith("insert")) return false;
      event.preventDefault();
      return true;
    };
    return [new Plugin({ props: { ...props, handleDOMEvents: { beforeinput } } })];
  },
  addNodeView() {
    // ProseMirror takes no click or key from inside the block, so none selects it. It must still see a drop,
    // or text dragged here leaves the note. It must not see a dragstart, or it replaces the dragged text.
    return ReactNodeViewRenderer(OutlineBlockNodeView, {
      stopEvent: ({ event }) => event.type === "dragstart" || !/^(drag|drop)/.test(event.type),
    });
  },
});
