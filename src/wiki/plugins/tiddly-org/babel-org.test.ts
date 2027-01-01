import { describe, expect, it, vi } from "vitest";

import { findCodeBlocks, writeResults } from "./babel-core";
import { runBlock, type RunnerDeps } from "./babel-runner";

const ORG = "text/x-org";
const find = (text: string) => findCodeBlocks(text, ORG);
const write = (text: string, output: string, insert: "replace" | "append" = "replace") =>
  writeResults(text, find(text)[0], output, insert);

describe("code blocks of an Org note", () => {
  it("reads the language, header args without switches, and the code", () => {
    const [block, ...rest] = find("* A\n#+BEGIN_SRC sh -n -r :results output :dir sub\necho hi\n#+END_SRC\n");
    expect(rest).toEqual([]);
    expect(block).toMatchObject({ index: 0, lang: "sh", headerArgs: ":results output :dir sub", code: "echo hi" });
  });

  it("reads the code without its indent, blank ends and escaping commas", () => {
    const code = (body: string) => find(`#+begin_src sh\n${body}\n#+end_src`)[0].code;
    expect(code("\n    echo a\n  two\n\n      three\n\n")).toBe("  echo a\ntwo\n\n    three");
    expect(code(",* head\n,#+x\n,,* two\n  ,* in\n, plain")).toBe("* head\n#+x\n,* two\n  * in\n, plain");
    expect(code("")).toBe("");
  });

  it("reads header args from #+PROPERTY: and #+HEADER: lines, the nearest last", () => {
    const [sh, js] = find(
      [
        "#+PROPERTY: header-args :dir all :results silent",
        "#+property: header-args:sh :dir shell",
        "#+PROPERTY: header-args:sh+ :timeout 5",
        "#+HEADER: :var a=1",
        "#+NAME: one",
        "#+headers: :var b=2",
        "#+begin_src sh :dir here",
        "#+PROPERTY: header-args :dir code",
        "#+end_src",
        "#+HEADER: :dir lost",
        "Text",
        "#+begin_src js",
        "x",
        "#+end_src",
        "#+PROPERTY: header-args:js :dir below",
        "#+PROPERTY: other :dir other",
      ].join("\n"),
    );
    expect(sh.orgName).toBe("one");
    expect(sh.headerArgs).toBe(":dir all :results silent :dir shell :timeout 5 :dir here :var a=1 :var b=2");
    expect(js.headerArgs).toBe(":dir all :results silent :dir below");
  });

  it("starts again at a second #+PROPERTY: line for the same blocks, as Org does", () => {
    const text =
      "#+PROPERTY: header-args :dir a :timeout 5\n#+PROPERTY: header-args :dir b\n#+begin_src sh\nx\n#+end_src";
    expect(find(text)[0].headerArgs).toBe(":dir b");
  });

  it("runs js and shell blocks, only in an Org note", () => {
    const org = ["js", "javascript", "shell"].map((lang) => find(`#+begin_src ${lang}\nx\n#+end_src`)[0].lang);
    expect(org).toEqual(["node", "node", "sh"]);
    expect(findCodeBlocks("```js\nx\n```\n\n```shell\nx\n```")).toEqual([]);
  });

  it("leaves out blocks that the note does not show as code", () => {
    const src = "#+begin_src sh\nx\n#+end_src";
    for (const text of [
      `#+begin_example\n${src}\n#+end_example`,
      `#+begin_comment\n${src}\n#+end_comment`,
      `* H\n:NOTES:\n${src}\n:END:`,
      "#+begin_src sh\nx\n* Heading\n#+end_src",
      "#+begin_src ruby\nx\n#+end_src",
      "```sh\nx\n```",
    ])
      expect(find(text)).toEqual([]);
    expect(findCodeBlocks(src)).toEqual([]);
  });

  it("writes results as Org does and replaces them on the next run", () => {
    const text = "#+begin_src sh\nx\n#+end_src\n\n* Next\n";
    const once = write(text, "a\n\n* b\n");
    expect(once).toBe("#+begin_src sh\nx\n#+end_src\n\n#+RESULTS:\n: a\n:\n: * b\n\n* Next\n");
    expect(find(once)[0].results?.text).toBe("a\n\n* b");
    expect(write(once, "c\n")).toBe("#+begin_src sh\nx\n#+end_src\n\n#+RESULTS:\n: c\n\n* Next\n");
    expect(write(once, "c\n", "append")).toContain("#+RESULTS:\n: a\n:\n: * b\n: c\n\n* Next");
  });

  it("replaces what Emacs wrote: an example block, a table or a drawer", () => {
    for (const old of [
      "#+begin_example\n,* a\n#+end_example",
      "| 1 | 2 |\n| 3 | 4 |",
      ":results:\nany text\n:end:",
      "[[file:plot.png]]",
    ]) {
      const text = `#+begin_src sh\nx\n#+end_src\n\n#+RESULTS[0a1b]: plot\n${old}\nMine.\n`;
      expect(write(text, "new")).toBe("#+begin_src sh\nx\n#+end_src\n\n#+RESULTS[0a1b]: plot\n: new\nMine.\n");
    }
  });

  it("keeps text after the block that is not its results", () => {
    const block = "#+begin_src sh\nx\n#+end_src";
    expect(write(`${block}\n: mine\n`, "")).toBe(`${block}\n\n#+RESULTS:\n\n: mine\n`);
    expect(write(`${block}\n\n#+RESULTS:\nMy text.\n`, "a")).toBe(`${block}\n\n#+RESULTS:\n: a\nMy text.\n`);
    expect(write(`${block}\n\n#+RESULTS:\n\n: mine\n`, "a")).toBe(`${block}\n\n#+RESULTS:\n: a\n\n: mine\n`);
    expect(write(`${block}\n\n#+RESULTS:\n${block}\n`, "a")).toBe(`${block}\n\n#+RESULTS:\n: a\n${block}\n`);
    expect(write(`${block}\nText\n#+RESULTS:\n: b\n`, "a")).toContain(": a\n\nText\n#+RESULTS:\n: b\n");
  });

  it("keeps the indent of a list item, the name of the block and the file's line endings", () => {
    expect(write("- i\n  #+NAME: foo\n  #+begin_src sh\n  x\n  #+end_src", "a\n\nb")).toBe(
      "- i\n  #+NAME: foo\n  #+begin_src sh\n  x\n  #+end_src\n\n  #+RESULTS: foo\n  : a\n  :\n  : b",
    );
    const dos = "#+begin_src sh\r\nx\r\ny\r\n#+end_src\r\n";
    expect(find(dos)[0].code).toBe("x\ny");
    expect(write(dos, "a\nb")).toBe(`${dos}\r\n#+RESULTS:\r\n: a\r\n: b\r\n`);
  });
});

describe("running a block of an Org note", () => {
  it("asks first, as in a Markdown note, and reads the results of a named block", async () => {
    let text =
      "#+NAME: one\n#+begin_src sh\nx\n#+end_src\n\n#+RESULTS: one\n: 41\n\n#+begin_src sh :var n=#one\ny\n#+end_src";
    const confirm = vi.fn(async (): Promise<"once" | "cancel"> => "cancel");
    const run = vi.fn(async () => ({
      stdout: "42\n",
      stderr: "",
      exitCode: 0,
      timedOut: false,
      truncated: false,
      durationMs: 1,
    }));
    const deps: RunnerDeps = {
      getText: () => text,
      getField: (_title, field) => (field === "type" ? ORG : undefined),
      filter: () => [],
      setText: (_title, next) => (text = next),
      settings: async () => ({ enabled: true }),
      trustCheck: async () => ({ hash: "h", trusted: false }),
      trustGrant: async () => undefined,
      run,
      confirm,
    };
    const before = text;
    expect(await runBlock("Plan", 1, deps)).toEqual({ status: "cancelled" });
    expect(confirm).toHaveBeenCalledWith({ title: "Plan", lang: "sh", interpreter: "sh", dir: "", code: "n='41'\ny" });
    expect(run).not.toHaveBeenCalled();
    expect(text).toBe(before);

    confirm.mockResolvedValue("once");
    expect(await runBlock("Plan", 1, deps)).toEqual({ status: "done", output: "42" });
    expect(text).toBe(`${before}\n\n#+RESULTS:\n: 42`);
  });
});
