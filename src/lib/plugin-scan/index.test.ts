import { describe, expect, it } from "vitest";
import { scanPack } from "./index";

const PACK = "$:/plugins/user/demo";
const pack = (tiddlers: Record<string, Record<string, string>>) => ({
  title: PACK,
  "plugin-type": "plugin",
  text: JSON.stringify({ tiddlers }),
});
const script = (text: string, extra: Record<string, string> = {}) =>
  pack({ [`${PACK}/a.js`]: { type: "application/javascript", "module-type": "library", text, ...extra } });
const kinds = (fields: Record<string, string>) => new Set(scanPack(fields).map(({ kind }) => kind));

describe("scanPack", () => {
  it("names the site, tiddler and line", () => {
    const findings = scanPack(script('const api = "https://api.example.com/v1";\n\nfetch(api + x)'));
    expect(findings).toEqual([
      { kind: "network", tiddler: `${PACK}/a.js`, line: 1, detail: "api.example.com", excerpt: expect.any(String) },
      { kind: "network", tiddler: `${PACK}/a.js`, line: 3, excerpt: "fetch(api + x)" },
    ]);
  });

  it("reports what a tiddler replaces and when it runs", () => {
    const js = { type: "application/javascript", text: "" };
    const found = scanPack(
      pack({
        "$:/boot/boot.js": js,
        "$:/plugins/tiddly-editor/widgets.js": js,
        "$:/plugins/tiddly-editor/styles.css": { type: "text/css", text: "" },
        "$:/core/ui/PageTemplate": { text: "" },
        [`${PACK}/sync.js`]: { ...js, "module-type": "syncadaptor" },
        [`${PACK}/start.js`]: { ...js, "module-type": "startup" },
        [`${PACK}/x.wasm`]: { type: "application/wasm", "module-type": "library", text: "AGFzbQE=" },
      }),
    );
    expect(found.map(({ kind, tiddler }) => [kind, tiddler])).toEqual([
      ["core", "$:/boot/boot.js"],
      ["override", "$:/core/ui/PageTemplate"],
      ["override", "$:/plugins/tiddly-editor/styles.css"],
      ["core", "$:/plugins/tiddly-editor/widgets.js"],
      ["startup", `${PACK}/start.js`],
      ["saving", `${PACK}/sync.js`],
      ["unchecked", `${PACK}/x.wasm`],
    ]);
  });

  // TiddlyWiki does not look at the type of a module in a plugin before it runs it.
  it.each(["", "text/plain", "application/json", "text/css", "image/png"])(
    "reads a module of type '%s' as code",
    (type) => {
      expect(kinds(script("eval(x)", { type }))).toContain("code");
    },
  );

  it("reads wikitext in every field", () => {
    const run = "<$action-deletetiddler $filter='[all[tiddlers]]'/>";
    expect(kinds(pack({ [`${PACK}/a`]: { text: "{{!!run}}", run } }))).toContain("delete");
    for (const type of ["text/plain", "text/x-unknown", "application/json"])
      expect(kinds(pack({ [`${PACK}/a`]: { type, text: run } }))).toContain("delete");
    const away = { type: "image/png", _canonical_uri: "https://example.com/a.png" };
    expect(scanPack(pack({ [`${PACK}/a`]: away }))).toMatchObject([{ kind: "network", detail: "example.com" }]);
  });

  it("scans a plugin inside a plugin", () => {
    const inner = { ...script("eval(x)"), type: "application/json" };
    expect(kinds(pack({ [`${PACK}/inner`]: inner }))).toContain("code");
  });

  it("does not call code it gave up on checked", () => {
    const large = `/*${"x".repeat(200)}*/`;
    expect(scanPack(script(large), { size: 100 })).toMatchObject([{ kind: "unchecked", detail: "too large" }]);
    expect(scanPack(script("1"), { time: 0 })).toMatchObject([{ kind: "unchecked", detail: "took too long" }]);
    const deep = `${"[".repeat(3_000)}${"]".repeat(3_000)};fetch(site)`;
    expect(scanPack(script(deep))).toMatchObject([{ kind: "unchecked", detail: "too complex" }]);
    expect(scanPack(script(`setTimeout(${JSON.stringify(deep)})`))).toContainEqual(
      expect.objectContaining({ kind: "unchecked", detail: "too complex" }),
    );
    const filled = "`<script>`{{note}}`fetch(site)</script>`";
    expect(kinds(pack({ [`${PACK}/page`]: { tags: "$:/tags/RawMarkupWikified", text: filled } }))).toContain(
      "unchecked",
    );
    expect(scanPack({ title: PACK, text: "nope" })).toMatchObject([{ kind: "unchecked", detail: "not a plugin" }]);
  });

  it.each([
    ["deep nesting", "(".repeat(50_000)],
    ["deep valid nesting", `${"[".repeat(20_000)}${"]".repeat(20_000)}`],
    ["long alias chain", `var a0=window;${Array.from({ length: 20_000 }, (_, i) => `var a${i + 1}=a${i};`).join("")}`],
    ["doubling text", `var a0="x";${Array.from({ length: 5_000 }, (_, i) => `var a${i + 1}=a${i}+a${i};`).join("")}`],
    [
      "circular names",
      `${Array.from({ length: 300 }, (_, i) => `a${i}=a${i + 1}||a${i + 2};`).join("")}a300=a0;a301=a1`,
    ],
    ["many findings", "eval(x);\n".repeat(50_000)],
  ])("finishes on %s", (_name, code) => {
    const start = performance.now();
    scanPack(script(code), { time: 1_000 });
    expect(performance.now() - start).toBeLessThan(5_000);
  });
});
