import { afterEach, describe, expect, it, vi } from "vitest";

import { NOTE_STYLES } from "../lib/text-styles";
import { drawLikeEditor, markCodeLanguages } from "./drawn";

afterEach(() => document.body.replaceChildren());

const parsed = (html: string) =>
  Object.assign(document.body.appendChild(document.createElement("div")), { innerHTML: html });

const drawn = (html: string) => {
  const root = parsed(html);
  drawLikeEditor(root);
  return root;
};

const boxes = (root: Element) => [...root.querySelectorAll('[role="checkbox"]')].map((box) => box.ariaChecked);

describe("tasks in text that TiddlyWiki draws", () => {
  it("shows an inert box that says its state, and leaves the words to copy", () => {
    const root = drawn("<ul><li>[ ] open</li><li>[x] done<ul><li>[x]</li></ul></li></ul>");
    expect(boxes(root)).toEqual(["false", "true", "true"]);
    expect(root.textContent).toBe("opendone");
    const box = root.querySelectorAll('[role="checkbox"]')[1];
    expect(box.getAttribute("aria-disabled")).toBe("true");
    expect(box.getAttribute("aria-label")).toBe("Task");
    expect(box.hasAttribute("tabindex")).toBe(false);
    expect(box.querySelector("input")!.hasAttribute("inert")).toBe(true);
    expect(box.querySelector("input")!.checked).toBe(true);
  });

  it("reads a spaced Markdown list, and its capital X", () => {
    const root = drawn('<div class="markdown"><ul><li>\n<p>[X] done</p></li></ul></div>');
    expect([...boxes(root), root.querySelector("p")!.textContent]).toEqual(["true", "done"]);
  });

  it.each([
    ["a plain line", "<p>[ ] open</p>"],
    ["a numbered item", "<ol><li>[ ] open</li></ol>"],
    ["code", "<ul><li><code>[x] a</code></li></ul><pre><code>[x] b</code></pre>"],
    ["a capital X in wikitext", "<ul><li>[X] no</li></ul>"],
    ["a mark with no space after it", "<ul><li>[x]no</li></ul>"],
    ["a list in a cell that is not all tasks", "<table><tr><td><ul><li>[x] a</li><li>b</li></ul></td></tr></table>"],
  ])("leaves %s as text", (_what, html) => {
    const root = parsed(html);
    const before = root.innerHTML;
    drawLikeEditor(root);
    expect(boxes(root)).toEqual([]);
    expect(root.innerHTML).toBe(before);
  });

  it("follows what a refresh draws", async () => {
    const root = drawn("<ul><li>[ ] open</li></ul>");
    const item = root.querySelector("li")!;
    const redraw = async (text: string) => {
      item.lastChild!.replaceWith(text);
      await Promise.resolve();
    };
    await redraw("[x] done");
    expect(boxes(root)).toEqual(["true"]);
    expect(item.textContent).toBe("done");
    await redraw("no task now");
    expect(boxes(root)).toEqual([]);
    expect(item.textContent).toBe("no task now");
  });
});

it("names a code block's language, from hand-written HTML and from a fence each time it is drawn", () => {
  expect(drawn('<pre><code class="language-py">1</code></pre>').querySelector("pre")!.dataset.language).toBe("py");
  const before = vi.fn();
  const pre = document.createElement("pre");
  const proto = { postRender: before };
  markCodeLanguages(proto);
  proto.postRender.call({ language: "js", domNodes: [pre], document } as never);
  expect([before.mock.calls.length, pre.dataset.language]).toEqual([1, "js"]);
});

describe("a divider that TiddlyWiki draws in Markdown", () => {
  it("takes the editor's colour and space, over the Markdown plugin's own rule", () => {
    expect(NOTE_STYLES.split(" ")).toEqual(
      expect.arrayContaining(["[&_.markdown_hr]:my-4!", "[&_.markdown_hr]:border-border!"]),
    );
  });
});
