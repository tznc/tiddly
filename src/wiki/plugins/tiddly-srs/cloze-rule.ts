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

interface RuleThis {
  is: { block?: boolean };
  parser: { pos: number };
  matchRegExp: RegExp;
  match: RegExpExecArray;
}

exports.name = "tiddlycloze";
exports.types = { inline: true, block: true };

exports.init = function (this: RuleThis, parser: RuleThis["parser"]) {
  this.parser = parser;
  const end = this.is.block ? "(?:\\r?\\n|$)" : "";
  this.matchRegExp = new RegExp(CLOZE_PATTERN.source + end, "mg");
};

exports.parse = function (this: RuleThis) {
  this.parser.pos = this.matchRegExp.lastIndex;
  const hint = this.match[3]?.trim();
  const nodes = [
    {
      type: "element",
      tag: "span",
      attributes: {
        class: { type: "string", value: "tiddly-cloze" },
        ...(hint ? { title: { type: "string", value: hint } } : {}),
      },
      children: [{ type: "text", text: this.match[2] ?? "" }],
    },
  ];
  return this.is.block ? [{ type: "element", tag: "p", children: nodes }] : nodes;
};
