/**
 * Wikitext rule (inline and block) for Org macro calls: `{{{name(arg1,arg2)}}}` and `{{{name}}}`.
 * It matches only when `name` is a defined Org macro, so `{{{ [tag[x]] }}}` and other filtered
 * transclusions keep going to core. It is registered after core, and the wikitext parser gives a
 * tie at the same position to the later rule. Markdown tiddlers do not get it: the markdown
 * plugin passes only the rules named in `$:/config/markdown/renderWikiTextPragma`.
 * Emits an `org-macro` widget (`macro-widget.ts`) that expands the macro at render time, with the
 * list widget core would have made as its child, for a tiddler that does not define the name.
 * Built to `$:/plugins/tiddly-app-org/macro-rule.js` (module-type: wikirule).
 */
import { type MacroWiki, orgMacroNames, splitMacroArgs } from "./macros-core";

declare const exports: Record<string, unknown>;

interface RuleThis {
  parser: {
    pos: number;
    source: string;
    wiki: MacroWiki;
    parseInlineRun(terminator: RegExp): unknown[];
  };
  is: { block?: boolean };
  matchRegExp: RegExp;
  match: RegExpExecArray | null;
}

const CALL = String.raw`\{\{\{\s*([A-Za-z][\w-]*)(?:\(([\s\S]*?)\))?\s*\}\}\}`;

exports.name = "orgmacro";
exports.types = { inline: true, block: true };

exports.init = function (this: RuleThis, parser: RuleThis["parser"]) {
  this.parser = parser;
  this.matchRegExp = new RegExp(CALL, "mg");
};

exports.findNextMatch = function (this: RuleThis, startPos: number) {
  // Cheap check first: markdown's boot-time rule setup parses "" before $tw.perf exists.
  if (!this.parser.source.includes("{{{", startPos)) return undefined;
  const names = orgMacroNames(this.parser.wiki);
  this.matchRegExp.lastIndex = startPos;
  for (let m = this.matchRegExp.exec(this.parser.source); m; m = this.matchRegExp.exec(this.parser.source)) {
    if (names.has(m[1])) {
      this.match = m;
      return m.index;
    }
    this.matchRegExp.lastIndex = m.index + 1;
  }
  this.match = null;
  return undefined;
};

exports.parse = function (this: RuleThis) {
  const match = this.match as RegExpExecArray;
  const lineEnd = /\r?\n|$/my;
  lineEnd.lastIndex = this.matchRegExp.lastIndex;
  if (this.is.block && !lineEnd.test(this.parser.source)) {
    // More text follows on the line: make the paragraph core would, so the inline rule expands
    // the call (core's block rule would read `{{{a}}} and {{{b}}}` as one filter).
    return [
      {
        type: "element",
        tag: "p",
        children: this.parser.parseInlineRun(/(\r?\n\r?\n)/gm),
      },
    ];
  }
  this.parser.pos = this.is.block ? lineEnd.lastIndex : this.matchRegExp.lastIndex;
  const filter = match[0].trim().slice(3, -3);
  return [
    {
      type: "org-macro",
      isBlock: !!this.is.block,
      attributes: {
        name: { type: "string", value: match[1] },
        args: {
          type: "string",
          value: JSON.stringify(splitMacroArgs(match[2])),
        },
      },
      children: [
        {
          type: "list",
          isBlock: !!this.is.block,
          attributes: { filter: { type: "string", value: filter } },
        },
      ],
    },
  ];
};
