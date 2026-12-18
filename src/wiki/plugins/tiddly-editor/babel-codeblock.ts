// Code block node whose `language` attribute holds the whole fence info string
// ("sh :results output"), so Org header args survive the editor in both pipelines. The
// wikitext pipeline already keeps the full info; for Markdown, markdown-it only puts the
// first word in the code class, so the fence renderer also writes it to `data-info`.
import CodeBlock from "@tiptap/extension-code-block";
import type { Node as PmNode } from "@tiptap/pm/model";

import { BABEL_LANGUAGES } from "../tiddly-org/babel-core";

export const splitInfo = (info: string) => {
  const [lang = "", ...rest] = info.trim().split(/\s+/);
  return { lang, args: rest.join(" ") };
};

export const joinInfo = (lang: string, args: string) =>
  [lang.trim(), args.trim()].filter(Boolean).join(" ");

/** Run is hidden for process languages on phones and tablets: babel_run refuses there. */
export const isMobileUserAgent = (ua: string) =>
  /Android|iPhone|iPad|iPod/i.test(ua);

export const isBabelInfo = (info: string) =>
  (BABEL_LANGUAGES as readonly string[]).includes(splitInfo(info).lang);

/** Index among babel blocks (as `findCodeBlocks` counts them) of the code block at `pos`, or -1. */
export const babelIndexAt = (doc: PmNode, pos: number): number => {
  let index = 0;
  let result: number | undefined;
  doc.descendants((node, at) => {
    if (result !== undefined) return false;
    if (node.type.name !== "codeBlock") return true;
    const babel = isBabelInfo(String(node.attrs.language ?? ""));
    if (at === pos) result = babel ? index : -1;
    else if (babel) index++;
    return false;
  });
  return result ?? -1;
};

type FenceRule = (
  tokens: { info: string }[],
  idx: number,
  ...rest: unknown[]
) => string;
type MarkdownIt = {
  renderer: { rules: Record<string, FenceRule> };
  utils: { escapeHtml(text: string): string };
};
const PATCHED = Symbol("babel-fence");

export const BabelCodeBlockBase = CodeBlock.extend({
  addAttributes() {
    const parent = (this.parent?.() ?? {}) as Record<
      string,
      { parseHTML?: (element: HTMLElement) => unknown }
    >;
    return {
      ...parent,
      language: {
        ...parent.language,
        parseHTML: (element: HTMLElement) =>
          element.getAttribute("data-info") ??
          parent.language?.parseHTML?.(element) ??
          null,
      },
    };
  },

  addStorage() {
    return {
      markdown: {
        parse: {
          setup(md: MarkdownIt & { [PATCHED]?: boolean }) {
            if (md[PATCHED]) return;
            md[PATCHED] = true;
            const fence = md.renderer.rules.fence;
            md.renderer.rules.fence = (tokens, idx, ...rest) => {
              const html = fence(tokens, idx, ...rest);
              const info = tokens[idx].info.trim();
              return /\s/.test(info)
                ? html.replace(
                    "<pre>",
                    `<pre data-info="${md.utils.escapeHtml(info)}">`,
                  )
                : html;
            };
          },
          // Kept from tiptap-markdown's own code block spec, which this `parse` replaces.
          updateDOM(element: HTMLElement) {
            element.innerHTML = element.innerHTML.replace(
              /\n<\/code><\/pre>/g,
              "</code></pre>",
            );
          },
        },
      },
    };
  },
});
