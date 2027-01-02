import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import type { MouseEvent } from "react";

import { fieldKeys, focusBlock, useBlockFocus } from "../useBlockFocus";
import { BlockPlaceholder, BlockPreview } from "./blockPreview";

function macroCallSource(name: string, argsSource: string): string {
  return argsSource ? `<<${name} ${argsSource}>>` : `<<${name}>>`;
}

function MacroCallBlockView({ node, updateAttributes, editor, getPos, extension }: NodeViewProps) {
  const focused = useBlockFocus(editor, getPos, node);
  const name = String(node.attrs.name ?? "");
  const argsSource = String(node.attrs.argsSource ?? "");
  if (!focused && !name && !argsSource) {
    return (
      <NodeViewWrapper data-block="macroCallBlock">
        <BlockPlaceholder editor={editor} getPos={getPos} label="Empty macro" />
      </NodeViewWrapper>
    );
  }

  if (!focused) {
    return (
      <NodeViewWrapper
        data-block="macroCallBlock"
        onClick={() => focusBlock(editor, getPos)}
        className="cursor-text rounded-[8px] outline-none [&:hover]:bg-foreground/2"
      >
        <BlockPreview
          editor={editor}
          getPos={getPos}
          text={macroCallSource(name, argsSource)}
          inline
          title={extension.options.tiddlerTitle}
        />
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper
      data-block="macroCallBlock"
      // A press on the brackets, padding or gaps would take the focus from the form and close it.
      onMouseDown={(event: MouseEvent) => {
        if ((event.target as Element).tagName !== "INPUT") event.preventDefault();
      }}
      className="flex items-center gap-2 rounded-[8px] border border-border bg-foreground/2 p-2 font-mono text-sm"
      data-form=""
      onKeyDown={fieldKeys(editor, getPos)}
    >
      <span className="text-muted-foreground">{"<<"}</span>
      <input
        data-complete="<<|>>"
        value={name}
        onChange={(event) => updateAttributes({ name: event.target.value })}
        placeholder="macro name"
        className="w-28 bg-transparent text-foreground outline-none"
      />
      <input
        data-complete={`<<${name} |>>`}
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
