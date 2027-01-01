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
      { tiddler: `${TITLE}/page`, message: 'Uses <$habits-grid>, but no widget module exports "habits-grid".' },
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
          "$:/plugins/tiddly-app-inbox/styles.css": { type: "text/css", text: "" },
          "$:/plugins/user/other/page": { text: "" },
        }),
        title: "$:/plugins/acme/habits",
      },
      CORE_WIDGETS,
    );
    expect(result.errors.map((error) => error.message)).toEqual([
      "Agent-written plugins must be titled $:/plugins/user/<slug>.",
      "Overrides a protected tiddler.",
      "Overrides a protected tiddler.",
      "Overrides a protected tiddler.",
      "Overrides another user plugin's tiddler.",
    ]);
  });

  it("warns about unknown module types", () => {
    const result = validatePack(
      pack({
        [`${TITLE}/a.js`]: { type: "application/javascript", "module-type": "widgit", text: "" },
      }),
      CORE_WIDGETS,
    );
    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual([{ tiddler: `${TITLE}/a.js`, message: 'Unknown module-type "widgit".' }]);
  });

  it("reports a body that is not a plugin pack", () => {
    expect(validatePack({ title: TITLE, "plugin-type": "plugin", text: "nope" }, CORE_WIDGETS).errors).toEqual([
      { tiddler: TITLE, message: "The plugin body is not JSON with a tiddlers object." },
    ]);
  });

  it("refuses a name or an inner tiddler in the namespace of the built-in plugins", () => {
    const named = validatePack({ ...pack({}), title: "$:/plugins/user/tiddly-app-habits" }, CORE_WIDGETS);
    expect(named.errors[0].message).toMatch(/reserved/);
    const inner = validatePack(pack({ "$:/plugins/tiddly-app-graph/graph.js": widget("") }), CORE_WIDGETS);
    expect(inner.errors).toEqual([
      { tiddler: "$:/plugins/tiddly-app-graph/graph.js", message: "Overrides a protected tiddler." },
    ]);
  });
});
