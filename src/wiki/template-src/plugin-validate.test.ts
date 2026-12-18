import { describe, expect, it } from "vitest";
import { validatePack } from "./plugin-validate";

type Inner = Record<string, string>;
const TITLE = "$:/plugins/user/habits";
const pack = (tiddlers: Record<string, Inner>, extra: Record<string, string> = {}) => ({
  title: TITLE,
  type: "application/json",
  "plugin-type": "plugin",
  text: JSON.stringify({ tiddlers }),
  ...extra,
});
const widget = (text: string): Inner => ({ type: "application/javascript", "module-type": "widget", text });
const CORE_WIDGETS = ["list", "link", "button", "transclude"];

/* Checks an agent runs before asking the user to approve a pack. */
describe("validatePack", () => {
  it("passes a pack whose wikitext uses the widgets it exports", () => {
    const result = validatePack(
      pack({
        [`${TITLE}/widget.js`]: widget('exports["habits-grid"] = function () {};'),
        [`${TITLE}/page`]: { text: '<$habits-grid tag="Habit"/> <$list filter="[tag[Habit]]"><$link/></$list>' },
      }),
      CORE_WIDGETS,
    );
    expect(result).toEqual({ ok: true, errors: [], warnings: [], risks: [] });
  });

  it("reports wikitext that uses a widget no module exports", () => {
    const result = validatePack(
      pack({
        [`${TITLE}/widget.js`]: widget('exports["habit-grid"] = function () {};'),
        [`${TITLE}/page`]: { text: "<$habits-grid/>" },
      }),
      CORE_WIDGETS,
    );
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([
      { tiddler: `${TITLE}/page`, message: "Uses <$habits-grid>, but no widget module exports \"habits-grid\"." },
    ]);
  });

  it("reports JavaScript that does not parse, without running it", () => {
    const result = validatePack(pack({ [`${TITLE}/widget.js`]: widget("exports.x = function ( {") }), CORE_WIDGETS);
    expect(result.errors[0].tiddler).toBe(`${TITLE}/widget.js`);
    expect(result.errors[0].message).toMatch(/^JavaScript syntax error/);
  });

  it("refuses a pack outside the user namespace and overrides of protected tiddlers", () => {
    const result = validatePack(
      {
        ...pack({
          "$:/core/modules/startup/load-modules.js": widget(""),
          "$:/plugins/tauri-shim/user-plugins-preload": { text: "" },
          "$:/plugins/user/other/page": { text: "" },
          "$:/plugins/tiddly-inbox/styles.css": { type: "text/css", text: "" },
        }),
        title: "$:/plugins/acme/habits",
      },
      CORE_WIDGETS,
    );
    expect(result.errors.map((error) => error.message)).toEqual([
      "Agent-written plugins must be titled $:/plugins/user/<slug>.",
      "Overrides a protected tiddler.",
      "Overrides a protected tiddler.",
      "Overrides another user plugin's tiddler.",
    ]);
  });

  it("warns about unknown module types and flags code that reaches outside the wiki", () => {
    const result = validatePack(
      pack({
        [`${TITLE}/a.js`]: { type: "application/javascript", "module-type": "widgit", text: "" },
        [`${TITLE}/b.js`]: widget('fetch("https://x"); window.parent.__TW_TAURI_BRIDGE__.tw_put_tiddler(); eval("1")'),
      }),
      CORE_WIDGETS,
    );
    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual([{ tiddler: `${TITLE}/a.js`, message: 'Unknown module-type "widgit".' }]);
    expect(result.risks).toEqual([
      { tiddler: `${TITLE}/b.js`, message: "Uses the Tiddly bridge (disk, terminal and AI access)." },
      { tiddler: `${TITLE}/b.js`, message: "Reaches the parent window." },
      { tiddler: `${TITLE}/b.js`, message: "Makes network requests." },
      { tiddler: `${TITLE}/b.js`, message: "Evaluates code at runtime." },
    ]);
  });

  it("reports a body that is not a plugin pack", () => {
    expect(validatePack({ title: TITLE, "plugin-type": "plugin", text: "nope" }, CORE_WIDGETS).errors).toEqual([
      { tiddler: TITLE, message: "The plugin body is not JSON with a tiddlers object." },
    ]);
  });
});
