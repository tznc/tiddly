/**
 * Wikitext block rule: renders ```lang :header args fences as code blocks. Core's
 * `codeblock` rule only accepts ```lang with nothing after the language, so without this a
 * babel block with header args shows as plain text in wikitext tiddlers. Markdown
 * tiddlers do not need it. Built to `$:/plugins/tiddly-org/babel-rule.js`.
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
  this.matchRegExp = /```(sh|bash|python|node|filter)[ \t]+:[^\n]*\r?\n/gm;
};

exports.parse = function (this: RuleThis) {
  this.parser.pos = this.matchRegExp.lastIndex;
  const end = /(\r?\n```$)/gm;
  end.lastIndex = this.parser.pos;
  const match = end.exec(this.parser.source);
  const text = this.parser.source.substring(
    this.parser.pos,
    match ? match.index : this.parser.sourceLength,
  );
  this.parser.pos = match
    ? match.index + match[0].length
    : this.parser.sourceLength;
  return [
    {
      type: "codeblock",
      attributes: {
        code: { type: "string", value: text },
        language: { type: "string", value: this.match[1] },
      },
    },
  ];
};
