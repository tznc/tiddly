import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";

import { OutlineView } from "../../../tiddly-bullets/OutlineView";

// Unlike the other custom blocks (transcludeBlock, widgetBlock, ...) this always renders
// its live, interactive form -- there's no meaningful "raw source" edit mode distinct from
// the outline itself, so it doesn't toggle on useBlockFocus the way those do. It's an atom
// node with no ProseMirror content of its own: its "children" are the bullets, which are
// separate tiddlers reached through the host tiddler's own `list` field (see bullets-core.ts).
function OutlineBlockNodeView({ extension }: NodeViewProps) {
  const tiddlerTitle = String((extension.options as { tiddlerTitle?: string } | undefined)?.tiddlerTitle ?? "");
  if (!tiddlerTitle) return null;
  return (
    <NodeViewWrapper
      data-block="outlineBlock"
      className="rounded-[8px] border border-[color:rgba(15,14,12,0.08)] bg-[rgba(15,14,12,0.015)] px-1.5 py-1"
    >
      <OutlineView rootTitle={tiddlerTitle} />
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
  parseHTML() {
    return [{ tag: 'div[data-type="outlineBlock"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, "data-type": "outlineBlock" }];
  },
  addNodeView() {
    return ReactNodeViewRenderer(OutlineBlockNodeView);
  },
});
