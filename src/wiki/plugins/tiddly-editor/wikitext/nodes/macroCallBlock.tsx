import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useEffect, useRef } from "react";

import { WikitextPreview } from "../WikitextPreview";
import { focusBlock, useBlockFocus } from "../useBlockFocus";

function macroCallSource(name: string, argsSource: string): string {
  return argsSource ? `<<${name} ${argsSource}>>` : `<<${name}>>`;
}

function MacroCallBlockView({ node, updateAttributes, editor, getPos, extension }: NodeViewProps) {
  const focused = useBlockFocus(editor, getPos, node);
  const name = String(node.attrs.name ?? "");
  const argsSource = String(node.attrs.argsSource ?? "");
  const wasFocused = useRef(false);

  // A block that is left empty would be saved as `<<>>`. Undo brings it back.
  useEffect(() => {
    const left = wasFocused.current && !focused;
    wasFocused.current = focused;
    const pos = getPos();
    // Another window takes the focus without leaving the block.
    if (!left || name.trim() || argsSource.trim() || pos === undefined || !editor.view.dom.ownerDocument.hasFocus())
      return;
    editor.view.dispatch(editor.state.tr.delete(pos, pos + node.nodeSize));
  }, [focused, name, argsSource, editor, getPos, node]);

  if (!focused) {
    return (
      <NodeViewWrapper
        data-block="macroCallBlock"
        onClick={() => focusBlock(editor, getPos)}
        className="cursor-text rounded-[8px] outline-none [&:hover]:bg-foreground/2"
      >
        <WikitextPreview text={macroCallSource(name, argsSource)} inline title={extension.options.tiddlerTitle} />
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper
      data-block="macroCallBlock"
      className="flex items-center gap-2 rounded-[8px] border border-border bg-foreground/2 p-2 font-mono text-sm"
    >
      <span className="text-muted-foreground">{"<<"}</span>
      <input
        value={name}
        onChange={(event) => updateAttributes({ name: event.target.value })}
        placeholder="macro name"
        className="w-28 bg-transparent text-foreground outline-none"
      />
      <input
        value={argsSource}
        onChange={(event) => updateAttributes({ argsSource: event.target.value })}
        placeholder="args"
        className="flex-1 bg-transparent text-foreground outline-none"
      />
      <span className="text-muted-foreground">{">>"}</span>
    </NodeViewWrapper>
  );
}

export const MacroCallBlock = Node.create<{ tiddlerTitle?: string }>({
  name: "macroCallBlock",
  addOptions() {
    // The note the block is in, so macros such as <<bibliography>> see it as currentTiddler.
    return { tiddlerTitle: undefined };
  },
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
