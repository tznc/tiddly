import { type Editor, Node } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";

import { serializeDocToWikitext } from "../serializeWikitext";
import { fieldKeys, focusBlock, useBlockFocus } from "../useBlockFocus";
import type { WikiNodeJSON } from "../types";
import { BlockPreview } from "./blockPreview";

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
        className="cursor-text rounded-[8px] outline-none [&:hover]:bg-foreground/2"
      >
        <BlockPreview editor={editor} getPos={getPos} text={wikitext} />
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper
      data-block="widgetBlock"
      data-form=""
      onKeyDown={fieldKeys(editor, getPos)}
      className="rounded-[8px] border border-border bg-foreground/2 p-2"
    >
      <div className="mb-1.5 flex items-center gap-2 font-mono text-sm">
        <span className="text-muted-foreground">{"<$"}</span>
        <input
          data-complete="<$|>"
          value={tag}
          onChange={(event) => updateAttributes({ tag: event.target.value })}
          placeholder="widget"
          className="w-24 bg-transparent text-foreground outline-none"
        />
        <input
          data-complete={`<$${tag} |>`}
          value={attrsSource}
          onChange={(event) => updateAttributes({ attrsSource: event.target.value })}
          placeholder="attributes"
          className="flex-1 bg-transparent text-foreground outline-none"
        />
        <span className="text-muted-foreground">{">"}</span>
      </div>
      <NodeViewContent className="rounded-[6px] border border-dashed border-border p-2" />
    </NodeViewWrapper>
  );
}

const WIDGET_LINE = /^<\$([A-Za-z][\w.-]*)((?:"[^"]*"|'[^']*'|[^"'>])*)\/>$/;

/** Turns a finished line such as `<$user-books/>` into the widget, so it shows while the note is open. */
const finishWidget = (editor: Editor) => {
  const { $from, empty } = editor.state.selection;
  const line = $from.parent;
  if (!empty || line.type.name !== "paragraph" || $from.parentOffset !== line.content.size) return false;
  const match = WIDGET_LINE.exec(line.textContent.trim());
  if (!match) return false;
  return editor.commands.command(({ tr, state, dispatch }) => {
    const { widgetBlock, paragraph } = state.schema.nodes;
    const widget = widgetBlock.createAndFill({ tag: match[1], attrsSource: match[2].trim() });
    if (!widget) return false;
    const start = $from.before();
    if (dispatch) {
      tr.replaceWith(start, $from.after(), [widget, paragraph.create()]);
      tr.setSelection(TextSelection.create(tr.doc, start + widget.nodeSize + 1)).scrollIntoView();
    }
    return true;
  });
};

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
  addKeyboardShortcuts() {
    return { Enter: ({ editor }) => finishWidget(editor) };
  },
  addNodeView() {
    return ReactNodeViewRenderer(WidgetBlockView);
  },
});
