/**
 * Inline wikitext rule: an Org cookie typed as `[/]` or `[%]` renders as the
 * current tiddler's progress (`<$org-cookie>`), the way Org fills it in.
 * Built to `$:/plugins/tiddly-app-org/cookie-rule.js` (module-type: wikirule).
 */
import type { CookieKind } from "./cookies";

declare const exports: Record<string, unknown>;

interface RuleThis {
  parser: { pos: number };
  matchRegExp: RegExp;
  match: RegExpExecArray & { 1: CookieKind };
}

exports.name = "orgcookie";
exports.types = { inline: true };

exports.init = function (this: RuleThis, parser: RuleThis["parser"]) {
  this.parser = parser;
  this.matchRegExp = /\[([/%])\]/gm;
};

exports.parse = function (this: RuleThis) {
  this.parser.pos = this.matchRegExp.lastIndex;
  return [
    {
      type: "org-cookie",
      attributes: {
        kind: { type: "string", value: this.match[1] },
        empty: { type: "string", value: "show" },
      },
    },
  ];
};
