// What can be typed at the caret. It reads only text: `completion-names.ts` asks the wiki for the names, and
// `completion-menu.ts` shows them.
import type { Completions, Names } from "./completion-core";
import { completeHtml } from "./completion-html";
import { completeWikitext } from "./completion-wikitext";

/** What can be typed at `caret`, or null where there is nothing to offer. */
export const complete = (text: string, caret: number, names: Names): Completions | null => {
  const before = text.slice(0, caret);
  // In a code block, `<` and `[` mean something else.
  if ((before.match(/^```/gm)?.length ?? 0) % 2) return null;
  const found = completeWikitext(text, caret, names) ?? completeHtml(before, text.slice(caret), names);
  return found?.options.length ? { from: caret - found.typed.length, to: caret, options: found.options } : null;
};
