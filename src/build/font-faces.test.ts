import { describe, expect, it } from "vitest";
import { inlineFontFaces } from "./font-faces";

const fontsourceCss = `@font-face {
  font-family: 'Figtree Variable';
  font-weight: 300 900;
  src: url(./files/figtree-latin-wght-normal.woff2) format('woff2-variations');
  unicode-range: U+0000-00FF;
}
@font-face {
  font-family: 'DM Mono';
  font-weight: 400;
  src: url(./files/dm-mono-latin-400-normal.woff2) format('woff2'), url(./files/dm-mono-latin-400-normal.woff) format('woff');
}`;

describe("inlineFontFaces", () => {
  const read = (file: string) => Buffer.from(`bytes of ${file.split("/").pop()}`);

  it("inlines each woff2 src as a data URL, resolved from the stylesheet's folder", () => {
    const css = inlineFontFaces(fontsourceCss, "/pkg", read);
    const figtree = Buffer.from("bytes of figtree-latin-wght-normal.woff2").toString("base64");
    expect(css).toContain(`src: url(data:font/woff2;base64,${figtree}) format("woff2-variations")`);
    expect(css).not.toContain("./files/");
  });

  it("drops the woff fallback, which every webview the app supports never needs", () => {
    const css = inlineFontFaces(fontsourceCss, "/pkg", read);
    const mono = Buffer.from("bytes of dm-mono-latin-400-normal.woff2").toString("base64");
    expect(css).toContain(`src: url(data:font/woff2;base64,${mono}) format("woff2");`);
    expect(css).not.toContain(".woff)");
  });

  it("keeps the family, weight range and unicode-range", () => {
    const css = inlineFontFaces(fontsourceCss, "/pkg", read);
    expect(css).toContain("font-family: 'Figtree Variable'");
    expect(css).toContain("font-weight: 300 900");
    expect(css).toContain("unicode-range: U+0000-00FF");
  });
});
