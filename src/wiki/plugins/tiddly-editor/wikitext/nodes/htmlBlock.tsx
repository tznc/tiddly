import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import type { MouseEvent } from "react";

import { fieldKeys, focusBlock, useBlockFocus } from "../useBlockFocus";
import { BlockPreview } from "./blockPreview";

function HtmlBlockView({ node, updateAttributes, editor, getPos }: NodeViewProps) {
  const focused = useBlockFocus(editor, getPos, node);
  const source = String(node.attrs.source ?? "");

  if (!focused) {
    return (
      <NodeViewWrapper
        data-block="htmlBlock"
        // A summary opens and closes its details. It is as wide as its text, so a click beside it still edits the block.
        onClick={(event: MouseEvent) => {
          if (!(event.target as Element).closest("summary")) focusBlock(editor, getPos);
        }}
        className="cursor-text rounded-[8px] outline-none [&:hover]:bg-foreground/2 [&_summary]:w-fit [&_summary]:cursor-pointer"
      >
        <BlockPreview
          editor={editor}
          getPos={getPos}
          // Only tags, as in the block that the slash menu makes.
          label={source.replace(/<[^>]*>/g, "").trim() ? undefined : "Empty HTML block"}
          text={source}
        />
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper
      data-block="htmlBlock"
      data-form=""
      onKeyDown={fieldKeys(editor, getPos)}
      className="rounded-[8px] border border-border bg-foreground/2 p-2"
    >
      <textarea
        data-complete="|"
        value={source}
        onChange={(event) => updateAttributes({ source: event.target.value })}
        rows={Math.max(3, source.split("\n").length)}
        className="w-full resize-y bg-transparent font-mono text-sm text-foreground outline-none"
        spellCheck={false}
      />
    </NodeViewWrapper>
  );
}

export const HtmlBlock = Node.create({
  name: "htmlBlock",
  group: "block",
  atom: true,
  addAttributes() {
    return { source: { default: "" } };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="htmlBlock"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, "data-type": "htmlBlock" }];
  },
  addNodeView() {
    return ReactNodeViewRenderer(HtmlBlockView);
  },
});
