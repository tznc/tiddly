import { Node } from "@tiptap/core";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";

import { serializeDocToWikitext } from "../serializeWikitext";
import { WikitextPreview } from "../WikitextPreview";
import { focusBlock, useBlockFocus } from "../useBlockFocus";
import type { WikiNodeJSON } from "../types";

function WidgetBlockView({ node, updateAttributes, editor, getPos }: NodeViewProps) {
  const focused = useBlockFocus(editor, getPos, node);
  const tag = String(node.attrs.tag ?? "");
  const attrsSource = String(node.attrs.attrsSource ?? "");

  if (!focused) {
    // Render the widget's real, expanded output (e.g. a <$list> filter's actual
    // results) rather than its static child blocks, which is what static children
    // alone would show.
    const wikitext = serializeDocToWikitext({ content: [node.toJSON() as WikiNodeJSON] });
    return (
      <NodeViewWrapper
        data-block="widgetBlock"
        onClick={() => focusBlock(editor, getPos)}
        className="cursor-text rounded-[8px] outline-none [&:hover]:bg-[rgba(15,14,12,0.02)]"
      >
        <WikitextPreview text={wikitext} />
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper data-block="widgetBlock" className="rounded-[8px] border border-[color:rgba(15,14,12,0.1)] bg-[rgba(15,14,12,0.02)] p-2">
      <div className="mb-1.5 flex items-center gap-2 font-mono text-sm">
        <span className="text-[#a09c92]">{"<$"}</span>
        <input
          value={tag}
          onChange={(event) => updateAttributes({ tag: event.target.value })}
          placeholder="widget"
          className="w-24 bg-transparent text-[#1a1916] outline-none"
        />
        <input
          value={attrsSource}
          onChange={(event) => updateAttributes({ attrsSource: event.target.value })}
          placeholder="attributes"
          className="flex-1 bg-transparent text-[#1a1916] outline-none"
        />
        <span className="text-[#a09c92]">{">"}</span>
      </div>
      <NodeViewContent className="rounded-[6px] border border-dashed border-[color:rgba(15,14,12,0.12)] p-2" />
    </NodeViewWrapper>
  );
}

export const WidgetBlock = Node.create({
  name: "widgetBlock",
  group: "block",
  content: "block+",
  addAttributes() {
    return {
      tag: { default: "" },
      attrsSource: { default: "" },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="widgetBlock"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, "data-type": "widgetBlock" }, 0];
  },
  addNodeView() {
    return ReactNodeViewRenderer(WidgetBlockView);
  },
});
