/**
 * A Markdown note keeps a line holding only `<$user-books/>`, the tag of the user's own plugin, as
 * that widget: TiddlyWiki's Markdown parser already draws it. Other HTML stays escaped text.
 */
import { InputRule, Node } from "@tiptap/core";
import { isHistoryTransaction } from "@tiptap/pm/history";
import { type Node as DocNode } from "@tiptap/pm/model";
import { Plugin, TextSelection, type Transaction } from "@tiptap/pm/state";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import type MarkdownIt from "markdown-it";
import { WikitextPreview } from "./wikitext/WikitextPreview";

// Only attribute forms that TiddlyWiki reads one way: it also takes backticks and [[...]] around a value,
// where a quote is a plain character. No value holds a `<`, so no second widget can start in the line.
export const TAG =
  /^<\$user-[a-zA-Z0-9.-]+(?:[ \t]+[\w.:-]+(?:=(?:"[^"<`\r\n]*"|'[^'<`\r\n]*'|\{\{\{[^{}<`\r\n]+\}\}\}|\{\{[^{}<`\r\n]+\}\}|[\w.:-]+))?)*[ \t]*\/>$/;

/** Puts the widget in place of the paragraph at `pos`. A caret in that line moves to a new one below. */
const toWidget = (tr: Transaction, pos: number, paragraph: DocNode, widget: DocNode) => {
  const { from } = tr.selection;
  const inside = from > pos && from < pos + paragraph.nodeSize;
  tr.replaceWith(pos, pos + paragraph.nodeSize, inside ? [widget, paragraph.type.create()] : widget);
  if (inside) tr.setSelection(TextSelection.create(tr.doc, pos + widget.nodeSize + 1)).scrollIntoView();
};

const RULE = "tiddly_plugin_widget";

const setupMarkdownIt = (md: MarkdownIt) => {
  // tiptap-markdown runs setup on every parse; register once.
  if (md.block.ruler.getRules("").some((rule) => rule.name === RULE)) return;
  md.block.ruler.before("paragraph", RULE, (state, startLine, endLine, silent) => {
    const source = state.src.slice(state.bMarks[startLine] + state.tShift[startLine], state.eMarks[startLine]).trim();
    // TiddlyWiki reads the lines right after the tag as part of it, so a blank line or the end must follow.
    const alone = startLine + 1 >= endLine || state.isEmpty(startLine + 1);
    if (state.level !== 0 || !alone || !TAG.test(source)) return false;
    if (silent) return true;
    const token = state.push(RULE, "div", 0);
    token.content = source;
    token.map = [startLine, startLine + 1];
    state.line = startLine + 1;
    return true;
  });
  md.renderer.rules[RULE] = (tokens, index) =>
    `<div data-type="pluginWidget" data-source="${md.utils.escapeHtml(tokens[index].content)}"></div>\n`;
};

const PluginWidgetView = ({ node, selected, editor }: NodeViewProps) => (
  <NodeViewWrapper
    data-block="pluginWidget"
    contentEditable={false}
    className={selected && editor.isEditable ? "rounded-[8px] outline-2 outline-primary" : "rounded-[8px]"}
  >
    <WikitextPreview text={String(node.attrs.source)} />
  </NodeViewWrapper>
);

export const PluginWidget = Node.create({
  name: "pluginWidget",
  group: "block",
  atom: true,
  addAttributes() {
    return { source: { default: "", parseHTML: (element) => element.getAttribute("data-source") } };
  },
  parseHTML() {
    // Pasted HTML can name any source; only a plugin's tag is run.
    return [
      {
        tag: 'div[data-type="pluginWidget"]',
        getAttrs: (element) => TAG.test(element.getAttribute("data-source") ?? "") && null,
      },
    ];
  },
  renderHTML({ node }) {
    return ["div", { "data-type": "pluginWidget", "data-source": node.attrs.source }];
  },
  addStorage() {
    return {
      markdown: {
        serialize(state: { write(text: string): void; closeBlock(node: unknown): void }, node: DocNode) {
          state.write(String(node.attrs.source));
          state.closeBlock(node);
        },
        parse: { setup: setupMarkdownIt },
      },
    };
  },
  addInputRules() {
    // The keyboard: the `>` that finishes a line turns it into the widget.
    return [
      new InputRule({
        find: TAG,
        // Backspace would otherwise bring the line back as text, which is saved escaped.
        undoable: false,
        handler: ({ state, range, match }) => {
          const $from = state.doc.resolve(range.from);
          if ($from.depth !== 1 || $from.parentOffset !== 0 || range.to !== $from.end()) return null;
          toWidget(state.tr, $from.before(), $from.parent, this.type.create({ source: match[0] }));
        },
      }),
    ];
  },
  addProseMirrorPlugins() {
    const { type } = this;
    return [
      new Plugin({
        // A paste, such as of the tag that the Workshop shows: each new line that is a tag.
        appendTransaction: (transactions, oldState, newState) => {
          if (!transactions.some((tr) => tr.getMeta("uiEvent") === "paste" && !isHistoryTransaction(tr))) return null;
          const before = new Set<DocNode>();
          oldState.doc.forEach((node) => before.add(node));
          const found: [number, DocNode][] = [];
          newState.doc.forEach((node, pos) => {
            const plain =
              node.type.name === "paragraph" && node.childCount === 1 && node.firstChild?.marks.length === 0;
            if (plain && !before.has(node) && TAG.test(node.textContent)) found.unshift([pos, node]);
          });
          if (found.length === 0) return null;
          const { tr } = newState;
          // From the end, so that the earlier positions stay right.
          for (const [pos, node] of found) toWidget(tr, pos, node, type.create({ source: node.textContent }));
          return tr;
        },
      }),
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(PluginWidgetView);
  },
});
