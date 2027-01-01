import fs from "node:fs/promises";
import path from "node:path";
import postcss from "postcss";
import { describe, expect, it, vi } from "vitest";

const GENERATED = path.join(process.cwd(), "src/wiki/.generated/template/tiddlers");
const STARTUP = path.join(process.cwd(), "src/wiki/template/tiddlers/$__plugins_tauri-shim_overlay-styles.tid");

async function focusWithinSelectors(): Promise<string[]> {
  const selectors: string[] = [];
  for (const name of (await fs.readdir(GENERATED)).filter((file) => file.endsWith(".tid"))) {
    const raw = await fs.readFile(path.join(GENERATED, name), "utf8");
    const split = raw.indexOf("\n\n");
    const body = raw.slice(split + 2);
    const tiddlers: { type?: string; text?: string }[] = /^plugin-type: /m.test(raw.slice(0, split))
      ? Object.values(JSON.parse(body).tiddlers)
      : [{ type: /^type: (.*)$/m.exec(raw.slice(0, split))?.[1], text: body }];
    for (const { type, text = "" } of tiddlers) {
      if (type !== "text/css") continue;
      postcss.parse(text).walkRules((rule) => {
        selectors.push(...rule.selectors.filter((selector) => selector.includes(":focus-within")));
      });
    }
  }
  return selectors;
}

function restylesSubtreeOnFocus(selector: string): boolean {
  if (/:(is|where)\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*:focus-within \*\)/.test(selector)) return true;
  const parts = selector
    .replace(/\\./g, "_")
    .replace(/\[[^\]]*\]/g, "[]")
    .split(/\s*[>+~]\s*|\s+(?![^(]*\))/);
  const at = parts.findIndex((part) => part.includes(":focus-within"));
  return at < parts.length - 1 && !/[.#]|^\[\]/.test(parts.at(-1) ?? "");
}

describe("a dialog opening over a long note", () => {
  it("has no focus-within rule that restyles the whole note when the focus leaves it", async () => {
    expect(
      [".a:is(:where(.group):focus-within *)", '.table tr:is(:hover, :focus-within) input[type="checkbox"]'].filter(
        (selector) => !restylesSubtreeOnFocus(selector),
      ),
    ).toEqual([]);
    expect(
      [".a:focus-within", ".table tr:focus-within .check", "[class*='x']:focus-within > .sticky"].filter(
        restylesSubtreeOnFocus,
      ),
    ).toEqual([]);

    const selectors = await focusWithinSelectors();
    expect(selectors.length).toBeGreaterThan(10);
    expect(selectors.filter(restylesSubtreeOnFocus)).toEqual([]);
  });

  it("keeps what Radix adds to the page from restyling the note", async () => {
    const source = await fs.readFile(STARTUP, "utf8");
    const exports: { after?: string[]; startup?: () => void } = {};
    const page = document.createElement("div");
    document.body.replaceChildren(page);
    const registerProperty = vi.fn();
    vi.stubGlobal("CSS", { registerProperty });
    new Function("exports", "$tw", source.slice(source.indexOf("\n\n")))(exports, { pageContainer: page });
    exports.startup!();
    vi.unstubAllGlobals();

    expect(exports.after).toContain("render");
    expect(document.body.firstElementChild).not.toBe(page);
    expect(document.body.firstElementChild).toHaveProperty("hidden", true);
    expect(page.style.pointerEvents).toBe("auto");
    expect(registerProperty).toHaveBeenCalledWith(
      expect.objectContaining({ name: "--removed-body-scroll-bar-size", inherits: false }),
    );
  });
});
