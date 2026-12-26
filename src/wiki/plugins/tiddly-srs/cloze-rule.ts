/**
 * Wikitext inline rule: renders `{{c1::text}}` / `{{c1::text::hint}}` in notes as the plain text,
 * underlined, instead of letting core read it as a transclusion of a tiddler named "c1::text".
 * Built to `$:/plugins/tiddly-srs/cloze-rule.js` (module-type: wikirule). It is registered after
 * core, and the wikitext parser gives a tie at the same position to the later rule.
 */
import { CLOZE_PATTERN } from "./cloze";

declare const exports: Record<string, unknown>;
declare const $tw: { utils: { entityDecode: (entity: string) => string } };

// The deletion is shown as plain text, so `&lt;` (how an Anki import keeps `<`) is decoded here.
const decode = (text: string) => text.replace(/&#?[a-zA-Z0-9]{2,8};/g, (entity) => $tw.utils.entityDecode(entity));

interface RuleThis {
  parser: { pos: number };
  matchRegExp: RegExp;
  match: RegExpExecArray;
}

exports.name = "tiddlycloze";
exports.types = { inline: true };

exports.init = function (this: RuleThis, parser: RuleThis["parser"]) {
  this.parser = parser;
  this.matchRegExp = new RegExp(CLOZE_PATTERN.source, "mg");
};

exports.parse = function (this: RuleThis) {
  this.parser.pos = this.matchRegExp.lastIndex;
  const hint = decode(this.match[3]?.trim() ?? "");
  return [
    {
      type: "element",
      tag: "span",
      attributes: {
        class: { type: "string", value: "tiddly-cloze" },
        ...(hint ? { title: { type: "string", value: hint } } : {}),
      },
      children: [{ type: "text", text: decode(this.match[2] ?? "") }],
    },
  ];
};
