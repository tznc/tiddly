import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";

import { WikitextPreview } from "../WikitextPreview";
import { focusBlock, useBlockFocus } from "../useBlockFocus";

function macroCallSource(name: string, argsSource: string): string {
  return argsSource ? `<<${name} ${argsSource}>>` : `<<${name}>>`;
}

function MacroCallBlockView({ node, updateAttributes, editor, getPos }: NodeViewProps) {
  const focused = useBlockFocus(editor, getPos, node);
  const name = String(node.attrs.name ?? "");
  const argsSource = String(node.attrs.argsSource ?? "");

  if (!focused) {
    return (
      <NodeViewWrapper
        data-block="macroCallBlock"
        onClick={() => focusBlock(editor, getPos)}
        className="cursor-text rounded-[8px] outline-none [&:hover]:bg-[rgba(15,14,12,0.02)]"
      >
        <WikitextPreview text={macroCallSource(name, argsSource)} inline />
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper
      data-block="macroCallBlock"
      className="flex items-center gap-2 rounded-[8px] border border-[color:rgba(15,14,12,0.1)] bg-[rgba(15,14,12,0.02)] p-2 font-mono text-sm"
    >
      <span className="text-[#a09c92]">{"<<"}</span>
      <input
        value={name}
        onChange={(event) => updateAttributes({ name: event.target.value })}
        placeholder="macro name"
        className="w-28 bg-transparent text-[#1a1916] outline-none"
      />
      <input
        value={argsSource}
        onChange={(event) => updateAttributes({ argsSource: event.target.value })}
        placeholder="args"
        className="flex-1 bg-transparent text-[#1a1916] outline-none"
      />
      <span className="text-[#a09c92]">{">>"}</span>
    </NodeViewWrapper>
  );
}

export const MacroCallBlock = Node.create({
  name: "macroCallBlock",
  group: "block",
  atom: true,
  addAttributes() {
    return {
      name: { default: "" },
      argsSource: { default: "" },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="macroCallBlock"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, "data-type": "macroCallBlock" }];
  },
  addNodeView() {
    return ReactNodeViewRenderer(MacroCallBlockView);
  },
});
