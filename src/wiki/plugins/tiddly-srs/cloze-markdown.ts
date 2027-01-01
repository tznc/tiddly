/**
 * Startup module: the Markdown side of `cloze-rule.ts`. A Markdown note's links and formatting are
 * read by markdown-it, not by the wikitext parser, so markdown-it has to know clozes too.
 * Built to `$:/plugins/tauri-shim/cloze-markdown.js`, outside the tiddly-srs pack, like the rule.
 */
import { CLOZE_PATTERN } from "./cloze";

declare const exports: Record<string, unknown>;

interface State {
  src: string;
  pos: number;
  posMax: number;
  push(type: string, tag: string, nesting: 1 | -1): { attrs: [string, string][] | null };
  md: { inline: { tokenize(state: State): void } };
}

type Rule = (state: State, silent: boolean) => boolean;

declare const $tw: {
  Wiki: {
    parsers: Record<
      string,
      { prototype: { md: { inline: { ruler: { before(name: string, as: string, rule: Rule): void } } } } } | undefined
    >;
  };
};

const clozeRule: Rule = (state, silent) => {
  const pattern = new RegExp(CLOZE_PATTERN.source, "y");
  pattern.lastIndex = state.pos;
  const match = pattern.exec(state.src);
  if (!match || pattern.lastIndex > state.posMax) return false;
  if (!silent) {
    const { posMax } = state;
    const hint = match[3]?.trim();
    const attrs: [string, string][] = [["class", "tiddly-cloze"]];
    if (hint) attrs.push(["title", hint]);
    state.push("cloze_open", "span", 1).attrs = attrs;
    state.pos += match[0].indexOf("::") + 2;
    state.posMax = state.pos + (match[2] ?? "").length;
    state.md.inline.tokenize(state);
    state.push("cloze_close", "span", -1);
    state.posMax = posMax;
  }
  state.pos = pattern.lastIndex;
  return true;
};

exports.name = "tiddly-cloze-markdown";
exports.after = ["load-modules"];
exports.synchronous = true;
exports.startup = () => {
  $tw.Wiki.parsers["text/x-markdown"]?.prototype.md.inline.ruler.before("text", "tiddlycloze", clozeRule);
};
