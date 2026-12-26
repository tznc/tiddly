import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useRef, type MouseEvent } from "react";

import { WikitextPreview } from "../WikitextPreview";
import { fieldKeys, focusBlock, useBlockFocus } from "../useBlockFocus";

function macroCallSource(name: string, argsSource: string): string {
  return argsSource ? `<<${name} ${argsSource}>>` : `<<${name}>>`;
}

function MacroCallBlockView({ node, updateAttributes, editor, getPos, extension }: NodeViewProps) {
  const focused = useBlockFocus(editor, getPos, node);
  const name = String(node.attrs.name ?? "");
  const argsSource = String(node.attrs.argsSource ?? "");
  // The placeholder is gone once it opens, so typing must go to the name field.
  const toName = useRef(false);
  const takeFocus = (input: HTMLInputElement | null) => {
    if (!input || !toName.current) return;
    toName.current = false;
    input.focus();
  };
  if (!focused && !name && !argsSource) {
    const open = () => {
      const pos = getPos();
      if (pos === undefined) return;
      toName.current = true;
      // Not `focusBlock`: its focus lands a frame later, and would take the field's.
      editor.view.focus();
      editor.commands.setNodeSelection(pos);
    };
    return (
      <NodeViewWrapper data-block="macroCallBlock">
        <button
          type="button"
          contentEditable={false}
          disabled={!editor.isEditable}
          // On the press: an open form above closes on it, which would move this button from under the click.
          onMouseDown={(event) => {
            event.preventDefault();
            open();
          }}
          // The keyboard.
          onClick={open}
          className="min-h-[44px] cursor-text rounded-[8px] text-sm text-muted-foreground outline-none hover:bg-foreground/2 focus-visible:ring-2 focus-visible:ring-ring md:min-h-0"
        >
          Empty macro
        </button>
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
        <WikitextPreview text={macroCallSource(name, argsSource)} inline title={extension.options.tiddlerTitle} />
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
        ref={takeFocus}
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
