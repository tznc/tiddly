import { Node } from "@tiptap/core";
import { useState } from "react";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";

import { OutlineView } from "../../../tiddly-bullets/OutlineView";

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

// Unlike the other custom blocks (transcludeBlock, widgetBlock, ...) this always renders
// its live, interactive form -- there's no meaningful "raw source" edit mode distinct from
// the outline itself, so it doesn't toggle on useBlockFocus the way those do. It's an atom
// node with no ProseMirror content of its own: its "children" are the bullets, which are
// separate tiddlers reached through the host tiddler's own `list` field (see bullets-core.ts).
function OutlineBlockNodeView({ extension, editor }: NodeViewProps) {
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
      className="rounded-[8px] border border-border bg-foreground/[0.015] px-1.5 py-1"
    >
      <OutlineView rootTitle={tiddlerTitle} autoFocus={autoFocus} />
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
  addNodeView() {
    // ProseMirror takes no click or key from inside the block, so none selects it. It must still see a drop,
    // or text dragged here leaves the note. It must not see a dragstart, or it replaces the dragged text.
    return ReactNodeViewRenderer(OutlineBlockNodeView, {
      stopEvent: ({ event }) => event.type === "dragstart" || !/^(drag|drop)/.test(event.type),
    });
  },
});
