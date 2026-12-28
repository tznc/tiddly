// @vitest-environment node
import { createRequire } from "node:module";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import { uniqueReactIds } from "../src/build/react-ids";

type Page = { window: Window & { eval: (code: string) => void } };
const { JSDOM } = createRequire(import.meta.url)("jsdom") as { JSDOM: new (html: string, options: object) => Page };

const bundle = async (prefix: string) => {
  const result = await build({
    stdin: {
      contents: `
        import { createElement, useId } from "react";
        import { flushSync } from "react-dom";
        import { createRoot } from "react-dom/client";
        const Probe = () => createElement("p", { id: useId() });
        const root = createRoot(document.body.appendChild(document.createElement("div")));
        flushSync(() => root.render(createElement(Probe)));
      `,
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    format: "iife",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [uniqueReactIds(prefix)],
  });
  return result.outputFiles[0]?.text ?? "";
};

describe("wiki plugin bundles", () => {
  it("never give two elements of one page the same React id", async () => {
    const dom = new JSDOM("<body></body>", { runScripts: "outside-only", pretendToBeVisual: true });
    dom.window.eval(await bundle("editor"));
    dom.window.eval(await bundle("collab"));

    const ids = [...dom.window.document.querySelectorAll("p")].map((p) => p.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });
});
