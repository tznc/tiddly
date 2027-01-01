import fs from "node:fs/promises";
import path from "node:path";
import postcss from "postcss";
import { describe, expect, it } from "vitest";
import { flattenGroupHas } from "../src/build/flatten-group-has";

const GENERATED = path.join(process.cwd(), "src/wiki/.generated/template/tiddlers");
type Fields = Record<string, string>;

async function stylesheets(): Promise<string[]> {
  const sheets: string[] = [];
  for (const name of (await fs.readdir(GENERATED)).filter((file) => file.endsWith(".tid"))) {
    const raw = await fs.readFile(path.join(GENERATED, name), "utf8");
    const split = raw.indexOf("\n\n");
    const header: Fields = Object.fromEntries(
      raw
        .slice(0, split)
        .split("\n")
        .map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trim()]),
    );
    const body = raw.slice(split + 2);
    const tiddlers: Fields[] = header["plugin-type"]
      ? Object.values((JSON.parse(body) as { tiddlers: Record<string, Fields> }).tiddlers)
      : [{ ...header, text: body }];
    for (const tiddler of tiddlers) if (tiddler.type === "text/css") sheets.push(tiddler.text);
  }
  return sheets;
}

function splitAtCombinators(selector: string): string[] {
  const parts = [""];
  let depth = 0;
  for (const char of selector.replace(/\\./g, "_")) {
    if (char === "(" || char === "[") depth++;
    if (char === ")" || char === "]") depth--;
    if (depth === 0 && /[\s>+~]/.test(char)) parts.push("");
    else parts[parts.length - 1] += char;
  }
  return parts.filter(Boolean);
}

const RARE_ENDINGS = /^(main|h1)\b|\[role="alert"\]|\[contenteditable\]/;

function restylesWholePage(selector: string): boolean {
  const parts = splitAtCombinators(selector);
  const last = parts.at(-1) ?? "";
  if (/:(is|where)\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*:has\((?:[^()]|\([^()]*\))*\) \*\)/.test(selector)) return true;
  if (!parts.slice(0, -1).some((part) => part.includes(":has("))) return false;
  const key = last.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, "");
  return !/[.#]|\[data-/.test(key) && !RARE_ENDINGS.test(key);
}

describe("the wiki's :has() rules", () => {
  it("flags the shapes that restyle the whole page", () => {
    expect(
      [
        ".a:is(:where(.group):has(:focus-visible) *)",
        ".a:has(>[data-align=end])>input",
        '.a:has(.b) [aria-label="Resize"]',
        ".a:has(.b) *",
      ].filter((selector) => !restylesWholePage(selector)),
    ).toEqual([]);
    expect(
      [
        ".a:has(:focus-visible)",
        ".a:has(>img)>input[data-slot]",
        "html:has(.app) .b",
        ".a:has(.b)>main",
        ".a:not(:has(>.b)):is(.dark *)",
      ].filter(restylesWholePage),
    ).toEqual([]);
  });

  it("writes group-has rules as descendant rules", async () => {
    const out = await postcss([flattenGroupHas]).process(
      ".a\\>b:is(:where(.group\\/x):has(:focus-visible) *)[data-on]{}.b:is(:where(.group):has(>input) *)::after{}",
      { from: undefined },
    );
    expect(out.css).toBe(
      ":where(.group\\/x):has(:focus-visible) .a\\>b[data-on]{}:where(.group):has(>input) .b::after{}",
    );
  });

  it("leaves a group-has rule inside other brackets as it is, for the check to flag", async () => {
    const nested = [
      ".a:not(:is(:where(.group):has(.on) *))",
      ":is(.a:is(:where(.group):has(.on) *)>*)",
      ":is(.a:is(:where(.group):has(.on) *) *)",
    ];
    const out = await postcss([flattenGroupHas]).process(nested.map((selector) => `${selector}{}`).join(""), {
      from: undefined,
    });
    expect(out.css).toBe(nested.map((selector) => `${selector}{}`).join(""));
    expect(nested.filter((selector) => !restylesWholePage(selector))).toEqual([]);
  });

  it("has none of those shapes in the built CSS", async () => {
    const selectors: string[] = [];
    for (const sheet of await stylesheets()) {
      postcss.parse(sheet).walkRules((rule) => {
        selectors.push(...rule.selectors.filter((selector) => selector.includes(":has(")));
      });
    }
    expect(selectors.length).toBeGreaterThan(50);
    expect(
      selectors.filter(restylesWholePage),
      "These :has() rules make every DOM change restyle the whole page, because Chromium looks for the elements they change " +
        "by the last part of the selector. End it in a class or a data attribute, not a tag, * or a common attribute, " +
        "and do not put :has() inside :is(... *) (Tailwind's group-has is rewritten by src/build/flatten-group-has.ts).",
    ).toEqual([]);
  });
});
