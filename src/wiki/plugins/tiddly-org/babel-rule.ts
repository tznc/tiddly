/**
 * Wikitext block rule: renders ```lang :header args fences as code blocks. Core's
 * `codeblock` rule only accepts ```lang with nothing after the language, so without this a
 * babel block with header args shows as plain text in wikitext tiddlers. It also reads
 * a ```results fence of any length, which a Run writes. Markdown tiddlers do not need it.
 * Built to `$:/plugins/tiddly-app-org/babel-rule.js`.
 */
import type {} from "./babel-core";

declare const exports: Record<string, unknown>;

interface RuleThis {
  parser: { pos: number; source: string; sourceLength: number };
  matchRegExp: RegExp;
  match: RegExpExecArray;
}

exports.name = "babelcodeblock";
exports.types = { block: true };

exports.init = function (this: RuleThis, parser: RuleThis["parser"]) {
  this.parser = parser;
  this.matchRegExp = /(`{3,})results[ \t]*\r?\n|```(sh|bash|python|node|filter)[ \t]+:[^\n]*\r?\n/gm;
};

exports.parse = function (this: RuleThis) {
  this.parser.pos = this.matchRegExp.lastIndex;
  const [, ticks, lang] = this.match;
  // Results close with a fence at least as long as theirs, so output that holds ``` stays text.
  const end = ticks ? new RegExp(`^[ \\t]*\`{${ticks.length},}[ \\t]*\r?$`, "gm") : /(\r?\n```$)/gm;
  end.lastIndex = this.parser.pos;
  const match = end.exec(this.parser.source);
  let text = this.parser.source.substring(this.parser.pos, match ? match.index : this.parser.sourceLength);
  if (ticks) text = text.replace(/\r?\n$/, "");
  this.parser.pos = match ? match.index + match[0].length : this.parser.sourceLength;
  return [
    {
      type: "codeblock",
      attributes: {
        code: { type: "string", value: text },
        language: { type: "string", value: ticks ? "results" : lang },
      },
    },
  ];
};
