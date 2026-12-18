import { Editor as TiptapEditor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "tiptap-markdown";
import { describe, expect, it } from "vitest";

import {
  BabelCodeBlockBase,
  babelIndexAt,
  isMobileUserAgent,
  joinInfo,
  splitInfo,
} from "./babel-codeblock";

const markdownEditor = (content: string) =>
  new TiptapEditor({
    extensions: [
      StarterKit.configure({ codeBlock: false }),
      BabelCodeBlockBase,
      Markdown.configure({ html: false }),
    ],
    content,
  });

const getMarkdown = (editor: TiptapEditor) =>
  (
    editor.storage as unknown as { markdown: { getMarkdown(): string } }
  ).markdown.getMarkdown();

describe("babel code block info line", () => {
  it("splits and joins language and header args", () => {
    expect(splitInfo("sh :results output :dir x")).toEqual({
      lang: "sh",
      args: ":results output :dir x",
    });
    expect(splitInfo("")).toEqual({ lang: "", args: "" });
    expect(joinInfo("python", "  :var a=1 ")).toBe("python :var a=1");
    expect(joinInfo("node", "")).toBe("node");
  });

  it("detects mobile user agents", () => {
    expect(
      isMobileUserAgent(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)",
      ),
    ).toBe(true);
    expect(isMobileUserAgent("Mozilla/5.0 (Linux; Android 14; Pixel 8)")).toBe(
      true,
    );
    expect(
      isMobileUserAgent(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15",
      ),
    ).toBe(false);
  });
});

describe("BabelCodeBlockBase", () => {
  it("keeps header args through a Markdown round trip", () => {
    const text =
      "```sh :results output :var a=1\necho $a\n```\n\n```js\nplain\n```";
    const editor = markdownEditor(text);
    expect(editor.getJSON().content?.[0]?.attrs?.language).toBe(
      "sh :results output :var a=1",
    );
    expect(getMarkdown(editor)).toBe(text);
  });

  it("numbers babel blocks the way babel-core does", () => {
    const editor = markdownEditor(
      "```js\nx\n```\n\n```sh\na\n```\n\n```results\nr\n```\n\n```python :x\nb\n```",
    );
    const positions: number[] = [];
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "codeBlock") positions.push(pos);
    });
    expect(positions.map((pos) => babelIndexAt(editor.state.doc, pos))).toEqual(
      [-1, 0, -1, 1],
    );
  });
});
