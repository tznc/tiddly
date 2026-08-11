import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";

import { WikitextPreview } from "../WikitextPreview";
import { focusBlock, useBlockFocus } from "../useBlockFocus";

function transclusionSource(title: string, template: string): string {
  return template ? `{{${title}||${template}}}` : `{{${title}}}`;
}

function TranscludeBlockView({ node, updateAttributes, editor, getPos }: NodeViewProps) {
  const focused = useBlockFocus(editor, getPos, node);
  const title = String(node.attrs.title ?? "");
  const template = String(node.attrs.template ?? "");

  if (!focused) {
    return (
      <NodeViewWrapper
        data-block="transcludeBlock"
        onClick={() => focusBlock(editor, getPos)}
        className="cursor-text rounded-[8px] outline-none [&:hover]:bg-[rgba(15,14,12,0.02)]"
      >
        <WikitextPreview text={transclusionSource(title, template)} />
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper
      data-block="transcludeBlock"
      className="flex flex-col gap-1.5 rounded-[8px] border border-[color:rgba(15,14,12,0.1)] bg-[rgba(15,14,12,0.02)] p-2 text-sm"
    >
      <label className="flex items-center gap-2">
        <span className="w-16 shrink-0 text-[#a09c92]">Tiddler</span>
        <input
          value={title}
          onChange={(event) => updateAttributes({ title: event.target.value })}
          placeholder="Tiddler title"
          className="flex-1 bg-transparent text-[#1a1916] outline-none"
        />
      </label>
      <label className="flex items-center gap-2">
        <span className="w-16 shrink-0 text-[#a09c92]">Template</span>
        <input
          value={template}
          onChange={(event) => updateAttributes({ template: event.target.value })}
          placeholder="optional"
          className="flex-1 bg-transparent text-[#1a1916] outline-none"
        />
      </label>
    </NodeViewWrapper>
  );
}

export const TranscludeBlock = Node.create({
  name: "transcludeBlock",
  group: "block",
  atom: true,
  addAttributes() {
    return {
      title: { default: "" },
      template: { default: null },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="transcludeBlock"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, "data-type": "transcludeBlock" }];
  },
  addNodeView() {
    return ReactNodeViewRenderer(TranscludeBlockView);
  },
});
