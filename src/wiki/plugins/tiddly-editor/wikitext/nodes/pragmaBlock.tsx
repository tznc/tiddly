import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";

// Pragmas (\rules, \import, \define, \function, \procedure, \widget) never render
// visible output in TW, so unlike the other opaque blocks there's nothing to delegate
// to the real renderer for — it's raw source in both states.
function PragmaBlockView({ node, updateAttributes }: NodeViewProps) {
  const source = String(node.attrs.source ?? "");
  return (
    <NodeViewWrapper
      data-block="pragmaBlock"
      className="rounded-[8px] border border-dashed border-[color:rgba(15,14,12,0.15)] bg-[rgba(15,14,12,0.02)] p-2"
    >
      <div className="mb-1 text-xs uppercase tracking-wide text-[#a09c92]">Pragma</div>
      <textarea
        value={source}
        onChange={(event) => updateAttributes({ source: event.target.value })}
        rows={Math.max(2, source.split("\n").length)}
        className="w-full resize-y bg-transparent font-mono text-sm text-[#1a1916] outline-none"
        spellCheck={false}
      />
    </NodeViewWrapper>
  );
}

export const PragmaBlock = Node.create({
  name: "pragmaBlock",
  group: "block",
  atom: true,
  addAttributes() {
    return { source: { default: "" } };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="pragmaBlock"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, "data-type": "pragmaBlock" }];
  },
  addNodeView() {
    return ReactNodeViewRenderer(PragmaBlockView);
  },
});
