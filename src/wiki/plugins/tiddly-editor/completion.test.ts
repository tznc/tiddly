import { describe, expect, it } from "vitest";

import { complete } from "./completion";
import type { Names } from "./completion-core";

const names: Names = {
  widgets: () => ["action-log", "button", "link", "list"],
  attributes: (widget) => (widget === "list" ? ["filter", "template"] : []),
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

  it.each(["plain|", "a < b|", "<div>text|", '<div class="ab|">', "<<<\nquote|", "```js\nif (a <b|\n```"])(
    "offers nothing in %s",
    (source) => {
      expect(completeAt(source).labels).toEqual([]);
    },
  );
});
