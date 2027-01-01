/**
 * The read view of a Markdown note: TiddlyWiki's Markdown parser shows `{{Title}}` in place but
 * reads `![[Title]]` as "!" and a link. A line holding only that is rendered as `{{Title}}`.
 * Built to `$:/plugins/tiddly-app-editor/markdown-read-embed.js` (module-type: startup).
 */
import type MarkdownIt from "markdown-it";
import { markCodeLanguages } from "./drawn";
import { embedTitle, matchEmbed } from "./markdown-embed-match";

declare const $tw: {
  Wiki: { parsers: Record<string, { prototype: { md?: MarkdownIt } } | undefined> };
  wiki: { getTiddlerText(title: string, fallback: string): string };
  modules: { execute(name: string): { codeblock: { prototype: { postRender?: () => void } } } };
};

export const addReadEmbeds = (md: MarkdownIt): void => {
  md.block.ruler.before(
    "paragraph",
    "tiddly_read_embed",
    (state, startLine, _endLine, silent) => {
      const line = state.src.slice(state.bMarks[startLine] + state.tShift[startLine], state.eMarks[startLine]).trim();
      const embed = matchEmbed(line);
      // Braces would end the `{{...}}` early.
      if (embed?.syntax !== "wikilink" || /[{}]/.test(embed.title)) return false;
      if (silent) return true;
      // The tokens of a paragraph, so lists and quotes treat it like a typed `{{Title}}`.
      state.push("paragraph_open", "p", 1).map = [startLine, startLine + 1];
      const inline = state.push("inline", "", 0);
      inline.content = `{{${embedTitle(embed.title)}}}`;
      inline.children = [];
      state.push("paragraph_close", "p", -1);
      // Shows only while the target is missing. The link keeps the note in its backlinks, and renames follow it.
      const { escapeHtml } = state.md.utils;
      const missing = escapeHtml(`[[${embedTitle(embed.title)}]!is[tiddler]!is[shadow]]`);
      const link = `<$link to=e"${escapeHtml(embed.title)}"/>`;
      state.push("html_block", "", 0).content = `<$list filter=e"${missing}">${link}</$list>`;
      state.line = startLine + 1;
      return true;
    },
    { alt: ["paragraph"] },
  );
};

export const name = "tiddly-editor-markdown-read-embed";
export const after = ["load-modules"];
export const synchronous = true;

export const startup = (): void => {
  markCodeLanguages($tw.modules.execute("$:/core/modules/widgets/codeblock.js").codeblock.prototype);
  const md = $tw.Wiki.parsers["text/x-markdown"]?.prototype.md;
  // With wikitext off, the parser would show `{{Title}}` as text.
  const wikitext = $tw.wiki.getTiddlerText("$:/config/markdown/renderWikiText", "").trim().toLowerCase() === "true";
  if (md && wikitext) addReadEmbeds(md);
};
