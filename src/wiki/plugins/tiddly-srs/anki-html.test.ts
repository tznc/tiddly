import { describe, expect, it } from "vitest";

import { cardDocument, inlineMedia, mediaNames } from "./anki-html";

/** Anki card HTML is untrusted: it is shown in a script-less sandboxed frame. */
describe("anki card html", () => {
  it("lists local media files once", () => {
    const html =
      '<img src="a.png"><img src=\'b b.jpg\'><img src="a.png"><img src="https://x/y.png"><img src="data:image/png;base64,AA">';
    expect(mediaNames(html)).toEqual(["a.png", "b b.jpg"]);
  });

  it("swaps media files for data urls", () => {
    expect(inlineMedia('<img src="a.png"> <img src="c.png">', { "a.png": "data:image/png;base64,AA" })).toBe(
      '<img src="data:image/png;base64,AA"> <img src="c.png">',
    );
  });

  it("builds a document that blocks scripts and remote loads", () => {
    const doc = cardDocument("<b>perro</b><script>alert(1)</script>", ".card { color: red; }");
    expect(doc).toContain("default-src 'none'");
    expect(doc).not.toContain("script-src");
    expect(doc).toContain('<div class="card"><b>perro</b>');
    expect(doc).toContain(".card { color: red; }");
  });

  it("keeps css from closing its style element", () => {
    expect(cardDocument("x", "</style><script>alert(1)</script>")).not.toContain("</style><script>");
  });
});
