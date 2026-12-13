import { describe, expect, it } from "vitest";
import { serializeDocument } from "./capture";

describe("serializeDocument", () => {
  it("keeps the html and body attributes, so the theme class, data-theme and body.tc-body reach Chromium", () => {
    const doc = document.implementation.createHTMLDocument("t");
    doc.documentElement.classList.add("dark");
    doc.documentElement.dataset.theme = "dark";
    doc.body.className = "tc-body tc-dirty";
    doc.body.innerHTML = "<p>note</p>";

    const html = serializeDocument(doc, { css: "p{}", baseHref: "file:///wiki/" });

    expect(html).toMatch(/<html[^>]* class="dark"/);
    expect(html).toMatch(/<html[^>]* data-theme="dark"/);
    expect(html).toContain('<body class="tc-body tc-dirty"><p>note</p></body>');
    expect(html).toContain('<base href="file:///wiki/">');
    expect(html).toContain("<style>p{}</style>");
  });

  it("escapes attribute values", () => {
    const doc = document.implementation.createHTMLDocument("t");
    doc.body.setAttribute("data-x", 'a"b&c');
    expect(serializeDocument(doc, { css: "", baseHref: "/" })).toContain('<body data-x="a&quot;b&amp;c">');
  });
});
