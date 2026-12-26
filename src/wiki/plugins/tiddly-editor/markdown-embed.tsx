/**
 * Markdown embeds: a line holding only `{{Title}}` (TiddlyWiki) or `![[Title]]` (Obsidian) shows
 * that tiddler in place, so drawings and notes embed in Markdown tiddlers as they do in wikitext.
 */
import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import type MarkdownIt from "markdown-it";
import { useOpenNote, useTiddlerFields } from "./wikitext/nodes/transcludeBlock";
import { cardSummary, showsAsCard, TransclusionCard } from "./wikitext/nodes/transclusionCard";
import { WikitextPreview } from "./wikitext/WikitextPreview";

type Syntax = "curly" | "wikilink";

// Not `{{c1::...}}`, a cloze deletion.
const CURLY = /^\{\{(?!c\d+::)([^{}|]+)\}\}$/;
const WIKILINK = /^!\[\[([^[\]|#^]+)\]\]$/;
// `![[Photo.png]]` names a vault file, not a tiddler title; only drawings keep their extension.
const FILE_EXTENSION = /\.[A-Za-z0-9]{1,5}$/;
const DRAWING_EXTENSION = ".excalidraw";

/** The tiddler an embed shows: Obsidian names drawings by file, `Flow.excalidraw` is tiddler `Flow`. */
export const embedTitle = (target: string): string =>
  target.endsWith(DRAWING_EXTENSION) ? target.slice(0, -DRAWING_EXTENSION.length) : target;

const matchEmbed = (line: string): { title: string; syntax: Syntax } | null => {
  const curly = CURLY.exec(line);
  if (curly) return { title: curly[1].trim(), syntax: "curly" };
  const wikilink = WIKILINK.exec(line);
  if (!wikilink) return null;
  const target = wikilink[1].trim();
  if (FILE_EXTENSION.test(target) && !target.endsWith(DRAWING_EXTENSION)) return null;
  return { title: target, syntax: "wikilink" };
};

const escapeAttr = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const RULE = "tiddly_embed";

const setupMarkdownIt = (md: MarkdownIt) => {
  // tiptap-markdown runs setup on every parse; register once.
  if (md.block.ruler.getRules("").some((rule) => rule.name === RULE)) return;
  md.block.ruler.before(
    "paragraph",
    RULE,
    (state, startLine, _endLine, silent) => {
      const line = state.src.slice(state.bMarks[startLine] + state.tShift[startLine], state.eMarks[startLine]).trim();
      const embed = matchEmbed(line);
      if (!embed) return false;
      if (silent) return true;
      const token = state.push(RULE, "div", 0);
      token.meta = embed;
      token.map = [startLine, startLine + 1];
      state.line = startLine + 1;
      return true;
    },
    { alt: ["paragraph"] },
  );
  md.renderer.rules[RULE] = (tokens, index) => {
    const { title, syntax } = tokens[index].meta as { title: string; syntax: Syntax };
    return `<div data-type="embedBlock" data-title="${escapeAttr(title)}" data-syntax="${syntax}"></div>\n`;
  };
};

/** Schema and Markdown round trip, without the React node view (for tests and non-DOM use). */
export const EmbedBlockSchema = Node.create({
  name: "embedBlock",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      title: { default: "", parseHTML: (element) => element.getAttribute("data-title") ?? "" },
      syntax: { default: "curly", parseHTML: (element) => element.getAttribute("data-syntax") ?? "curly" },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="embedBlock"]' }];
  },
  renderHTML({ node }) {
    return ["div", { "data-type": "embedBlock", "data-title": node.attrs.title, "data-syntax": node.attrs.syntax }];
  },
  addStorage() {
    return {
      markdown: {
        serialize(
          state: { write(text: string): void; closeBlock(node: unknown): void },
          node: { attrs: { title: string; syntax: Syntax } },
        ) {
          const { title, syntax } = node.attrs;
          state.write(syntax === "wikilink" ? `![[${title}]]` : `{{${title}}}`);
          state.closeBlock(node);
        },
        parse: { setup: setupMarkdownIt },
      },
    };
  },
});

const EmbedBlockView = ({ node }: NodeViewProps) => {
  const title = embedTitle(String(node.attrs.title ?? ""));
  const fields = useTiddlerFields(title);
  const openNote = useOpenNote(title);
  const preview = <WikitextPreview text={`{{${title}}}`} />;
  // A field, an index or a cloze names no note, so it gets no card.
  const namesNote = !/!!|##|::/.test(title);
  return (
    <NodeViewWrapper data-block="embedBlock" contentEditable={false}>
      {namesNote && showsAsCard({ title, template: null, type: fields?.type }) ? (
        <TransclusionCard
          title={title}
          summary={cardSummary(fields)}
          preview={preview}
          onOpen={openNote}
          defaultExpanded
        />
      ) : (
        preview
      )}
    </NodeViewWrapper>
  );
};

export const EmbedBlock = EmbedBlockSchema.extend({
  addNodeView() {
    return ReactNodeViewRenderer(EmbedBlockView);
  },
});
