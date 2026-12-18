import { describe, expect, it } from "vitest";
import { inlineExcalidrawFonts, isStubbedExcalidrawImport, STUBS } from "./excalidraw-bundle";

const read = (rel: string) => Buffer.from(`font:${rel}`);
const b64 = (rel: string) => Buffer.from(`font:${rel}`).toString("base64");

describe("inlineExcalidrawFonts", () => {
  it("inlines font paths in JS string literals as woff2 data URLs", () => {
    const js = 'a("./fonts/Excalifont/Excalifont-Regular-abc.woff2"),b(\'./fonts/Virgil/Virgil-Regular.woff2\')';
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
  });

  it("keeps the English locale and everything else", () => {
    expect(isStubbedExcalidrawImport("./locales/en-B4ZKOASM.js")).toBe(false);
    expect(isStubbedExcalidrawImport("./chunk-K2UTITRG.js")).toBe(false);
    expect(isStubbedExcalidrawImport("react")).toBe(false);
  });
});

describe("font-subset stub", () => {
  it("returns the whole font as a woff2 data URL, like Excalidraw's own toBase64", async () => {
    const stub = await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(STUBS["subset-shared"])}`);
    const font = new Uint8Array([1, 2, 3]).buffer;
    expect(await stub.subsetToBase64(font, [65])).toBe(`data:font/woff2;base64,${Buffer.from([1, 2, 3]).toString("base64")}`);
  });
});
