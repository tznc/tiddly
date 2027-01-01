import { describe, expect, it } from "vitest";

import { complete } from "./completion";
import type { Names } from "./completion-core";

const names: Names = {
  calls: () => [
    { name: "toc", params: ["tag", "sort"] },
    { name: "toc-tabbed", params: ["tag"] },
    { name: "version", params: [] },
  ],
  widgets: () => ["action-log", "button", "link", "list"],
  attributes: (widget) => (widget === "list" ? ["filter", "template"] : []),
  operators: () => ["tag", "tagging", "sort"],
  titles: () => ["Getting Started", "Book list", "Pros|cons"],
};

const completeAt = (source: string) => {
  const caret = source.indexOf("|");
  const text = source.replace("|", "");
  const found = complete(text, caret, names);
  return { labels: found?.options.map((option) => option.label) ?? [], found, text };
};

const takeAt = (source: string, label: string) => {
  const { found, text } = completeAt(source);
  const option = found?.options.find((other) => other.label === label);
  if (!found || !option) throw new Error(`no ${label} in ${completeAt(source).labels.join()}`);
  const { insert, caret } = option;
  return `${text.slice(0, found.from)}${insert.slice(0, caret)}|${insert.slice(caret)}${text.slice(found.to)}`;
};

describe("complete", () => {
  it("offers HTML tags, those that start with the typed text first", () => {
    expect(completeAt("<de|").labels).toEqual(["del", "details", "aside", "code", "header", "video"]);
  });

  it.each([
    ["<det|", "details", "<details>\n<summary>|</summary>\n\n</details>"],
    ["<di|", "div", "<div>|</div>"],
    ["<b|", "br", "<br>|"],
    ["<im|", "img", '<img src="|">'],
    ["<di|>x</div>", "div", "<div|>x</div>"],
    ["<div>\n<spa|\n</div>", "span", "<div>\n<span>|</span>\n</div>"],
    ["<$li|", "$list", "<$list |></$list>"],
    ["<$act|", "$action-log", "<$action-log |/>"],
    ["<$li|>", "$list", "<$list|>"],
  ])("completes the tag in %s", (source, label, result) => {
    expect(takeAt(source, label)).toBe(result);
  });

  it("offers only widgets after <$", () => {
    expect(completeAt("<$l|").labels).toEqual(["$link", "$list", "$action-log"]);
  });

  it.each([
    ["<div cl|", "class", '<div class="|"'],
    ["<details op|>", "open", "<details open|>"],
    ["<$list fil|/>", "filter", '<$list filter="|"/>'],
    ["<$list filter=<<toc>> te|>", "template", '<$list filter=<<toc>> template="|">'],
    ["<div cl|='a'>", "class", "<div class|='a'>"],
  ])("completes the attribute in %s", (source, label, result) => {
    expect(takeAt(source, label)).toBe(result);
  });

  it("leaves out attributes that the tag has", () => {
    expect(completeAt('<$list filter="a" |>').labels).toEqual(["template"]);
  });

  it("closes the innermost open tag first", () => {
    expect(completeAt("<details>\n<summary>A</summary>\n<br><$list filter='[tag<x>]'><p>a</|").labels).toEqual([
      "p",
      "$list",
      "details",
    ]);
    expect(takeAt("<div>a</|", "div")).toBe("<div>a</div>|");
    expect(completeAt("a</|").labels).toEqual([]);
  });

  it.each([
    ["<<to|", "toc", "<<toc |>>"],
    ["<<ver|", "version", "<<version>>|"],
    ["<<to|>>", "toc", "<<toc|>>"],
    ["<<toc ta|>>", "tag", '<<toc tag:"|">>'],
    ['<<toc tag:"a b" |>>', "sort", '<<toc tag:"a b" sort:"|">>'],
    ["<$list filter=<<to|", "toc", "<$list filter=<<toc |>>"],
  ])("completes the macro call in %s", (source, label, result) => {
    expect(takeAt(source, label)).toBe(result);
  });

  it("offers what the text itself defines", () => {
    expect(takeAt('\\procedure greet(who, how:"Hi")\nHi\n\\end\n<<gre|', "greet")).toContain("<<greet |>>");
    expect(completeAt('\\define greet(who, how:"Hi, you")\n<<greet |>>').labels).toEqual(["who", "how"]);
  });

  it.each([
    ['<$list filter="[ta|">', "tag", '<$list filter="[tag[|]">'],
    ['<$list filter="[tag[a]!so|">', "sort", '<$list filter="[tag[a]!sort[|]">'],
    ['<$list filter="[tag<toc>so|">', "sort", '<$list filter="[tag<toc>sort[|]">'],
    ['<$list filter="[tag[boo|]]">', "Book list", '<$list filter="[tag[Book list|]]">'],
    ['<$list filter="[tag<to|">', "toc", '<$list filter="[tag<toc>|">'],
    ["{{{ [so|", "sort", "{{{ [sort[|]"],
  ])("completes the filter in %s", (source, label, result) => {
    expect(takeAt(source, label)).toBe(result);
  });

  it.each([
    ["{{boo|", "Book list", "{{Book list}}|"],
    ["[[get|]]", "Getting Started", "[[Getting Started|]]"],
    ["[[see|]]", "", ""],
    ["[[text/get|", "", ""],
  ])("completes the note title in %s", (source, label, result) => {
    if (label) expect(takeAt(source, label)).toBe(result);
    else expect(completeAt(source).labels).toEqual([]);
  });

  it("puts the caret after a title with a bar in it", () => {
    expect(complete("{{pro", 5, names)?.options).toEqual([{ label: "Pros|cons", insert: "Pros|cons}}", caret: 11 }]);
  });

  it("completes the note title after a link's text", () => {
    expect(complete("[[a|get", 7, names)?.options.map(({ insert }) => insert)).toEqual(["Getting Started]]"]);
  });

  it("completes a pragma at the start of a line", () => {
    expect(takeAt("\\proc|", "\\procedure")).toBe("\\procedure |()\n\n\\end");
    expect(completeAt("a \\proc|").labels).toEqual([]);
  });

  it.each(["plain|", "a < b|", "<div>text|", '<div class="ab|">', "<<<\nquote|", "```js\nif (a <b|\n```"])(
    "offers nothing in %s",
    (source) => {
      expect(completeAt(source).labels).toEqual([]);
    },
  );
});
