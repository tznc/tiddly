import { describe, expect, it } from "vitest";
import { buildRef, pageUrl, parseRef, type PageRef, typedAddress } from "./page-ref";

const URL_ = "https://example.com/a?b=1";

describe("page references", () => {
  it("writes a text range that other browsers also follow", () => {
    expect(buildRef({ url: URL_, quote: { start: "a cat, a dog", end: "the end" } })).toBe(
      `${URL_}#:~:text=a%20cat%2C%20a%20dog,the%20end`,
    );
    expect(buildRef({ url: URL_, quote: { prefix: "no", start: "x-y", suffix: "go" } })).toBe(
      `${URL_}#:~:text=no-,x%2Dy,-go`,
    );
  });

  it("keeps the page's own anchor and drops an earlier reference", () => {
    expect(buildRef({ url: `${URL_}#intro:~:text=old`, quote: { start: "new" } })).toBe(`${URL_}#intro:~:text=new`);
  });

  it.each<PageRef>([
    { url: URL_, quote: { start: "100% [sure] | (yes) & 'ok', really-" } },
    { url: URL_, quote: { prefix: "a, b", start: "c-", end: "-d", suffix: "e&f" } },
    { url: `${URL_}#part`, quote: { start: "a" } },
    { url: URL_, asset: "https://cdn.example.com/i(1).png?x=[1]&y=2" },
  ])("reads back what it wrote: %j", (ref) => {
    expect(parseRef(buildRef(ref))).toEqual(ref);
  });

  it("holds nothing that ends a wikitext, Markdown or Org link", () => {
    const href = buildRef({ url: "https://e.com/x[1]_(y)|z", quote: { start: "]] | ) >" } });
    expect(href).not.toMatch(/[[\]()|<>\s"]/);
    expect(new URL(href).hostname).toBe("e.com");
  });

  it("reads text fragments made by other browsers", () => {
    expect(parseRef(`${URL_}#:~:text=one&text=two`)).toEqual({ url: URL_, quote: { start: "one" } });
  });

  it("is not a reference without a directive, off the web, or when broken", () => {
    expect(parseRef(URL_)).toBeNull();
    expect(parseRef("javascript:alert(1)#:~:text=x")).toBeNull();
    expect(parseRef("not a url#:~:text=x")).toBeNull();
    expect(parseRef(`${URL_}#:~:text=%E0%A4%A`)).toEqual({ url: URL_ });
  });

  it("compares pages without their anchors", () => {
    expect(pageUrl(`${URL_}#a:~:text=b`)).toBe(URL_);
    expect(pageUrl("nope")).toBe("");
  });

  it.each(["http://[::1]:3000/", "http://[::1]:3000/a?q=%5B1%5D", "http://[::1]"])(
    "leaves the brackets of the IPv6 host of %s alone",
    (url) => {
      const href = buildRef({ url });
      expect(new URL(href).href).toBe(new URL(url).href);
      expect(href).toContain("//[::1]");
      expect(href.endsWith("]")).toBe(false);
    },
  );

  it.each([
    ["example.com/a?b", "https://example.com/a?b"],
    [" HTTP://Example.com ", "http://example.com/"],
    ["localhost:3000/x", "http://localhost:3000/x"],
    ["two words.com", ""],
    ["word", ""],
    ["file:///etc/passwd", ""],
    ["javascript:alert(1.2)", ""],
    ["", ""],
  ])("reads the typed address %j as %j", (typed, url) => {
    expect(typedAddress(typed)).toBe(url);
  });
});
