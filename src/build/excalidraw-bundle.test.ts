import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { inlineExcalidrawFonts, isStubbedExcalidrawImport, STUBS, stopIdleLaserLoop } from "./excalidraw-bundle";

const read = (rel: string) => Buffer.from(`font:${rel}`);
const b64 = (rel: string) => Buffer.from(`font:${rel}`).toString("base64");

describe("inlineExcalidrawFonts", () => {
  it("inlines font paths in JS string literals as woff2 data URLs", () => {
    const js = "a(\"./fonts/Excalifont/Excalifont-Regular-abc.woff2\"),b('./fonts/Virgil/Virgil-Regular.woff2')";
    expect(inlineExcalidrawFonts(js, read)).toBe(
      `a("data:font/woff2;base64,${b64("Excalifont/Excalifont-Regular-abc.woff2")}"),b('data:font/woff2;base64,${b64("Virgil/Virgil-Regular.woff2")}')`,
    );
  });

  it("inlines font paths in CSS url()", () => {
    const css = '@font-face{src:url("./fonts/Assistant/Assistant-Regular.woff2")}';
    expect(inlineExcalidrawFonts(css, read)).toBe(
      `@font-face{src:url("data:font/woff2;base64,${b64("Assistant/Assistant-Regular.woff2")}")}`,
    );
  });

  it("points the 13 MB CJK Xiaolai font at system fonts instead of a CDN", () => {
    expect(inlineExcalidrawFonts('x("./fonts/Xiaolai/Xiaolai-Regular-1.woff2")', read)).toBe('x("local:Xiaolai")');
  });
});

describe("isStubbedExcalidrawImport", () => {
  it("stubs mermaid, font-subsetting wasm and non-English locales", () => {
    expect(isStubbedExcalidrawImport("@excalidraw/mermaid-to-excalidraw")).toBe(true);
    expect(isStubbedExcalidrawImport("./subset-shared.chunk.js")).toBe("subset");
    expect(isStubbedExcalidrawImport("./subset-worker.chunk.js")).toBe("subset");
    expect(isStubbedExcalidrawImport("./locales/de-DE-XR44H4JA.js")).toBe(true);
    expect(isStubbedExcalidrawImport("./locales/kaa-6BPSNM3R.js")).toBe(true);
  });

  it("keeps the English locale and everything else", () => {
    expect(isStubbedExcalidrawImport("./locales/en-B4ZKOASM.js")).toBe(false);
    expect(isStubbedExcalidrawImport("./locales/percentages-YKFLWNK2.js")).toBe(false);
    expect(isStubbedExcalidrawImport("./chunk-K2UTITRG.js")).toBe(false);
    expect(isStubbedExcalidrawImport("react")).toBe(false);
  });
});

describe("font-subset stub", () => {
  it("returns the whole font as a woff2 data URL, like Excalidraw's own toBase64", async () => {
    const stub = await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(STUBS["subset-shared"])}`);
    const font = new Uint8Array([1, 2, 3]).buffer;
    expect(await stub.subsetToBase64(font, [65])).toBe(
      `data:font/woff2;base64,${Buffer.from([1, 2, 3]).toString("base64")}`,
    );
  });
});

describe("stopIdleLaserLoop", () => {
  it("ends the frame loop for the laser pointers of other people, which the app never shows", () => {
    const entry = path.join(createRequire(import.meta.url).resolve("@excalidraw/excalidraw"), "../../prod/index.js");
    const method = /onFrame\(\)\{[^}]*this\.updateCollabTrails\(\)[^}]*\}/.exec(
      stopIdleLaserLoop(readFileSync(entry, "utf8")),
    )?.[0];
    const trails = new Function(`return { updateCollabTrails() {}, ${method} }`)() as { onFrame: () => unknown };
    expect(trails.onFrame()).toBe(true);
  });

  it("stops the build when an Excalidraw upgrade renames the loop", () => {
    expect(() => stopIdleLaserLoop("onFrame(){this.other()}")).toThrow("laser");
  });
});

describe("Excalidraw package layout (guards upgrades)", () => {
  const dist = path.join(path.dirname(createRequire(import.meta.url).resolve("@excalidraw/excalidraw")));
  const imports = [
    ...new Set(
      readdirSync(dist)
        .filter((name) => name.endsWith(".js"))
        .flatMap((name) =>
          [...readFileSync(path.join(dist, name), "utf8").matchAll(/import\("([^"]+)"\)/g)].map((m) => m[1]),
        )
        .filter((spec) => !spec.includes("*")),
    ),
  ];
  const KEPT = [
    /^\.\/data\/image-[\w-]+\.js$/,
    /^\.\/locales\/(en|percentages)-[\w-]+\.js$/,
    /^canvas-roundrect-polyfill$/,
    /^image-blob-reduce$/,
    /^pica$/,
  ];

  it("every lazy import is either stubbed or known to be small", () => {
    const unknown = imports.filter((spec) => !isStubbedExcalidrawImport(spec) && !KEPT.some((re) => re.test(spec)));
    expect(unknown, "new lazy imports after an Excalidraw upgrade: stub them or add them to KEPT").toEqual([]);
  });

  it("each stub still matches something, so a renamed chunk cannot slip back in", () => {
    expect(imports).toContain("@excalidraw/mermaid-to-excalidraw");
    expect(imports.filter((spec) => isStubbedExcalidrawImport(spec) === "subset")).toHaveLength(2);
    expect(
      imports.filter((spec) => /\/locales\//.test(spec) && isStubbedExcalidrawImport(spec) === true).length,
    ).toBeGreaterThan(10);
  });
});
