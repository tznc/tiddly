import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";

// Pragmas (\rules, \import, \define, \function, \procedure, \widget) never render
// visible output in TW, so unlike the other opaque blocks there's nothing to delegate
// to the real renderer for — it's raw source in both states.
function PragmaBlockView({ node, updateAttributes, editor }: NodeViewProps) {
  const source = String(node.attrs.source ?? "");
  return (
    <NodeViewWrapper
      data-block="pragmaBlock"
      className="rounded-[8px] border border-dashed border-border bg-foreground/2 p-2"
    >
      <div className="mb-1 text-xs uppercase tracking-wide text-muted-foreground">Pragma</div>
      <textarea
        data-complete="|"
        value={source}
        readOnly={!editor.isEditable}
        onChange={(event) => updateAttributes({ source: event.target.value })}
        rows={Math.max(2, source.split("\n").length)}
        className="w-full resize-y bg-transparent font-mono text-sm text-foreground outline-none"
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
