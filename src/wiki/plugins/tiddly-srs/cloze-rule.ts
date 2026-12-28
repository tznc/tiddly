/**
 * Wikitext inline and block rule: renders `{{c1::text}}` / `{{c1::text::hint}}` in notes as the plain text,
 * underlined, instead of letting core read it as a transclusion of a tiddler named "c1::text".
 * Built to `$:/plugins/tauri-shim/cloze-rule.js` (module-type: wikirule), outside the tiddly-srs
 * pack, so turning Flashcards off does not hide the words. It is registered after core, and the
 * wikitext parser gives a tie at the same position to the later rule. The block rule takes a cloze
 * that is alone on its line at the start of a block, which core would transclude as a block.
 */
import { CLOZE_PATTERN } from "./cloze";

declare const exports: Record<string, unknown>;
declare const $tw: { utils: { entityDecode: (entity: string) => string } };

// The hint is a tooltip, not wikitext, so `&lt;` (how an Anki import keeps `<`) is decoded here.
const decode = (text: string) => text.replace(/&#?[a-zA-Z0-9]{2,8};/g, (entity) => $tw.utils.entityDecode(entity));

interface Parser {
  pos: number;
  source: string;
  sourceLength: number;
  inlineRules: { matchIndex?: number }[];
  blockRules: { matchIndex?: number }[];
  parseInlineRun(): object[];
}

interface RuleThis {
  is: { block?: boolean };
  parser: Parser;
  matchRegExp: RegExp;
  match: RegExpExecArray;
}

exports.name = "tiddlycloze";
exports.types = { inline: true, block: true };

/** Reads the hidden text as inline wikitext, at its real place in the source, so rename can rewrite its links. */
function parseWithin(parser: Parser, from: number, to: number): object[] {
  const { source, sourceLength } = parser;
  // Rules remember their next match, which the shorter source would leave wrong.
  const forget = () => [...parser.inlineRules, ...parser.blockRules].forEach((rule) => (rule.matchIndex = -1));
  forget();
  Object.assign(parser, { source: source.slice(0, to), sourceLength: to, pos: from });
  const tree = parser.parseInlineRun();
  Object.assign(parser, { source, sourceLength });
  forget();
  return tree;
}

exports.init = function (this: RuleThis, parser: Parser) {
  this.parser = parser;
  const end = this.is.block ? "(?:\\r?\\n|$)" : "";
  this.matchRegExp = new RegExp(CLOZE_PATTERN.source + end, "mg");
};

exports.parse = function (this: RuleThis) {
  const { match, parser } = this;
  const end = this.matchRegExp.lastIndex;
  const hint = decode(match[3]?.trim() ?? "");
  const from = match.index + match[0].indexOf("::") + 2;
  const children = parseWithin(parser, from, from + (match[2] ?? "").length);
  parser.pos = end;
  const nodes = [
    {
      type: "element",
      tag: "span",
      attributes: {
        class: { type: "string", value: "tiddly-cloze" },
        ...(hint ? { title: { type: "string", value: hint } } : {}),
      },
      children,
    },
  ];
  return this.is.block ? [{ type: "element", tag: "p", children: nodes }] : nodes;
};
