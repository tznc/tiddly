import { describe, expect, it } from "vitest";

import { DEFAULT_TODO_SEQUENCE } from "./org-core";
import { childProgress, cookieKind, countCheckboxes, formatCookie, progressFor } from "./cookies";

const seq = DEFAULT_TODO_SEQUENCE;

describe("countCheckboxes", () => {
  it("counts Markdown task items the editor writes", () => {
    const text = "- [ ] buy milk\n- [x] call mum\n  - [X] nested done\n- plain item";
    expect(countCheckboxes(text)).toEqual({ done: 2, total: 3 });
  });

  it("counts wikitext and ordered list markers and Org's partial box", () => {
    const text = "* [ ] one\n** [x] two\n# [-] three\n1. [ ] four\n+ [x] five";
    expect(countCheckboxes(text)).toEqual({ done: 2, total: 5 });
  });

  it("counts a box after Org's list counter", () => {
    expect(countCheckboxes("5. [@5] [X] a\n- [@start:c] [ ] b\n- [@2] words")).toEqual({ done: 1, total: 2 });
  });

  it("ignores boxes that are not list items or sit in code fences", () => {
    const text = "Not a box: [ ] here\n```\n- [x] code\n```\n- [x] real";
    expect(countCheckboxes(text)).toEqual({ done: 1, total: 1 });
  });

  it("returns zero for no text", () => {
    expect(countCheckboxes(undefined)).toEqual({ done: 0, total: 0 });
  });
});

describe("childProgress", () => {
  it("counts every outline child, done by the sequence", () => {
    const children = [{ todo: "TODO" }, { todo: "DONE" }, { todo: "CANCELLED" }, { "outline-done": "yes" }, {}];
    expect(childProgress(children, seq)).toEqual({ done: 3, total: 5 });
  });

  it("counts nothing until some child has a task state", () => {
    expect(childProgress([{}, {}], seq)).toEqual({ done: 0, total: 0 });
  });
});

describe("progressFor", () => {
  it("prefers checkboxes and falls back to children", () => {
    const one = { done: 1, total: 2 };
    expect(progressFor("- [x] a\n- [ ] b", [{ todo: "DONE" }], seq)).toEqual(one);
    expect(progressFor("", [{ todo: "DONE" }, { todo: "TODO" }], seq)).toEqual(one);
  });
});

describe("cookieKind", () => {
  it("uses percent when a [%] cookie is typed in the title or text", () => {
    expect(cookieKind("Groceries [%]", "")).toBe("%");
    expect(cookieKind("Groceries", "Progress: [40%]")).toBe("%");
    expect(cookieKind("Groceries [/]", "[%] later")).toBe("/");
    expect(cookieKind("Groceries", "")).toBe("/");
  });
});

describe("formatCookie", () => {
  it("renders fraction and percent cookies", () => {
    expect(formatCookie({ done: 2, total: 5 }, "/")).toBe("[2/5]");
    expect(formatCookie({ done: 2, total: 5 }, "%")).toBe("[40%]");
    expect(formatCookie({ done: 1, total: 3 }, "%")).toBe("[33%]");
    expect(formatCookie({ done: 0, total: 0 }, "%")).toBe("[0%]");
  });
});
