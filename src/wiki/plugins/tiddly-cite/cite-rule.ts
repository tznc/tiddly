/**
 * Wikitext inline rule: turns Pandoc citations (`[@key]`, `[see @a, p. 12; -@b]`, bare `@key`)
 * into `<$tiddly-cite>` widgets. Markdown tiddlers get it too, because
 * `$:/config/markdown/renderWikiText` hands their inline text to the wikitext parser.
 * Built to `$:/plugins/tiddly-app-cite/cite-rule.js` (module-type: wikirule).
 */
import { CITATION_PATTERN, citationItems } from "./citations";

declare const exports: Record<string, unknown>;

interface RuleThis {
  parser: { pos: number };
  matchRegExp: RegExp;
  match: RegExpExecArray;
}

exports.name = "tiddlycite";
exports.types = { inline: true };

exports.init = function (this: RuleThis, parser: RuleThis["parser"]) {
  this.parser = parser;
  this.matchRegExp = new RegExp(CITATION_PATTERN.source, "g");
};

exports.parse = function (this: RuleThis) {
  this.parser.pos = this.matchRegExp.lastIndex;
  const source = this.match[0];
  const items = citationItems(this.match);
  if (!items) return [{ type: "text", text: source }];
  return [
    {
      type: "tiddly-cite",
      attributes: {
        source: { type: "string", value: source },
        items: { type: "string", value: JSON.stringify(items) },
      },
    },
  ];
};
