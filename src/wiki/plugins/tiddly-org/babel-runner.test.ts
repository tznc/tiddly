import { describe, expect, it, vi } from "vitest";

import { formatOutput, runBlock, type RunnerDeps } from "./babel-runner";

const response = (stdout: string, extra: Partial<Parameters<typeof formatOutput>[0]> = {}) => ({
  stdout,
  stderr: "",
  exitCode: 0,
  timedOut: false,
  truncated: false,
  durationMs: 5,
  ...extra,
});

const makeDeps = (text: string, overrides: Partial<RunnerDeps> = {}) => {
  const texts: Record<string, string> = { Note: text, Data: "unused" };
  const deps: RunnerDeps = {
    getText: (title) => texts[title],
    getField: (title, field) => (title === "Data" && field === "caption" ? "cap" : undefined),
    filter: vi.fn((filter: string) => (filter === "[tag[x]]" ? ["A", "B"] : [])),
    setText: vi.fn((title: string, next: string) => {
      texts[title] = next;
    }),
    settings: vi.fn(async () => ({ enabled: true })),
    trustCheck: vi.fn(async () => ({ hash: "h", trusted: false })),
    trustGrant: vi.fn(async () => ({ hash: "h", trusted: true })),
    run: vi.fn(async () => response("hi\n")),
    confirm: vi.fn(async () => "once" as const),
    ...overrides,
  };
  return { deps, texts };
};

describe("runBlock", () => {
  it("refuses when code blocks are off on this device, without confirming or running", async () => {
    const { deps } = makeDeps("```sh\necho hi\n```", {
      settings: async () => ({ enabled: false }),
    });
    expect(await runBlock("Note", 0, deps)).toEqual({ status: "disabled" });
    expect(deps.confirm).not.toHaveBeenCalled();
    expect(deps.run).not.toHaveBeenCalled();
  });

  it("confirms an untrusted block with expanded code, runs it and writes results", async () => {
    const { deps, texts } = makeDeps("```sh :var c=Data!caption :dir sub\necho $c\n```");
    expect(await runBlock("Note", 0, deps)).toEqual({
      status: "done",
      output: "hi",
    });
    expect(deps.confirm).toHaveBeenCalledWith({
      title: "Note",
      lang: "sh",
      interpreter: "sh",
      dir: "sub",
      code: "c='cap'\necho $c",
    });
    const block = {
      title: "Note",
      lang: "sh",
      headerArgs: ":var c=Data!caption :dir sub",
      code: "c='cap'\necho $c",
    };
    expect(deps.trustCheck).toHaveBeenCalledWith(block);
    expect(deps.trustGrant).not.toHaveBeenCalled();
    expect(deps.run).toHaveBeenCalledWith({
      ...block,
      dir: "sub",
      timeoutMs: undefined,
      value: false,
    });
    expect(texts.Note).toBe("```sh :var c=Data!caption :dir sub\necho $c\n```\n\n```results\nhi\n```");
  });

  it("records trust when the user picks Trust this block", async () => {
    const { deps } = makeDeps("```python\nprint(1)\n```", {
      confirm: vi.fn(async () => "trust" as const),
    });
    await runBlock("Note", 0, deps);
    expect(deps.trustGrant).toHaveBeenCalledWith({
      title: "Note",
      lang: "python",
      headerArgs: "",
      code: "print(1)",
    });
    expect(deps.run).toHaveBeenCalled();
  });

  it("skips the dialog for trusted blocks and stops on cancel", async () => {
    const trusted = makeDeps("```sh\necho\n```", {
      trustCheck: async () => ({ hash: "h", trusted: true }),
    });
    await runBlock("Note", 0, trusted.deps);
    expect(trusted.deps.confirm).not.toHaveBeenCalled();
    const cancelled = makeDeps("```sh\necho\n```", {
      confirm: async () => "cancel" as const,
    });
    expect(await runBlock("Note", 0, cancelled.deps)).toEqual({
      status: "cancelled",
    });
    expect(cancelled.deps.run).not.toHaveBeenCalled();
    expect(cancelled.deps.setText).not.toHaveBeenCalled();
  });

  it("runs filter blocks in the wiki with vars and no Rust call or confirm", async () => {
    const { deps, texts } = makeDeps("```filter :var t=x\n[tag[x]]\n```", {
      settings: async () => ({ enabled: false }),
    });
    expect(await runBlock("Note", 0, deps)).toEqual({
      status: "done",
      output: "A\nB",
    });
    expect(deps.filter).toHaveBeenCalledWith("[tag[x]]", { t: "x" });
    expect(deps.run).not.toHaveBeenCalled();
    expect(deps.confirm).not.toHaveBeenCalled();
    expect(texts.Note).toContain("```results\nA\nB\n```");
  });

  it("leaves the text alone for :results silent and reports errors", async () => {
    const silent = makeDeps("```sh :results silent\necho\n```");
    expect(await runBlock("Note", 0, silent.deps)).toEqual({
      status: "done",
      output: "hi",
    });
    expect(silent.deps.setText).not.toHaveBeenCalled();
    const bad = makeDeps("```sh :var x=Nope!f\necho\n```");
    expect(await runBlock("Note", 0, bad.deps)).toEqual({
      status: "error",
      message: ":var x: Nope!f not found",
    });
    expect(await runBlock("Note", 3, bad.deps)).toEqual({
      status: "error",
      message: "Code block not found",
    });
  });

  it("writes the value, not what the block prints, for :results value", async () => {
    const outputOf = async (lang: string, extra: object) => {
      const run = vi.fn(async () => response("shown\n", { stderr: "warning\n", ...extra }));
      const { deps } = makeDeps(`\`\`\`${lang} :results value\nx\n\`\`\``, { run });
      const outcome = await runBlock("Note", 0, deps);
      expect(run).toHaveBeenCalledWith(expect.objectContaining({ value: true }));
      return (outcome as { output: string }).output;
    };
    expect(await outputOf("python", { value: "42" })).toBe("42");
    expect(await outputOf("sh", { value: "3", exitCode: 3 })).toBe("3");
    expect(await outputOf("python", { value: "", exitCode: 1 })).toBe("shown\nwarning\n[exit 1]");
    expect(await outputOf("node", { value: null, timedOut: true, exitCode: null })).toBe("shown\nwarning\n[timed out]");
  });

  it("runs in the session of the block, names it in the dialog, and says when it ended", async () => {
    const { deps, texts } = makeDeps("```sh :session a\nexit\n```", {
      run: vi.fn(async () => response("bye\n", { sessionEnded: true })),
    });
    await runBlock("Note", 0, deps);
    expect(deps.confirm).toHaveBeenCalledWith(expect.objectContaining({ session: "a" }));
    expect(deps.run).toHaveBeenCalledWith(expect.objectContaining({ session: "a" }));
    expect(texts.Note).toContain("```results\nbye\n[session ended]\n```");
    const stopped = makeDeps("```sh :session a\nx\n```", {
      run: async () => response("", { stopped: true, sessionEnded: true }),
    });
    expect(await runBlock("Note", 0, stopped.deps)).toEqual({ status: "stopped", sessionEnded: true });
  });

  it("reports a failing or timed out block with :results silent", async () => {
    const failed = makeDeps("```sh :results silent\nfalse\n```", {
      run: async () => response("", { stderr: "bad\n", exitCode: 1 }),
    });
    expect(await runBlock("Note", 0, failed.deps)).toEqual({ status: "error", message: "bad\n[exit 1]" });
    expect(failed.deps.setText).not.toHaveBeenCalled();
    const slow = makeDeps("```sh :results silent\nsleep 9\n```", {
      run: async () => response("", { exitCode: null, timedOut: true }),
    });
    expect(await runBlock("Note", 0, slow.deps)).toEqual({ status: "error", message: "[timed out]" });
    expect(slow.deps.setText).not.toHaveBeenCalled();
  });

  it("does not write results if the block changed while it ran", async () => {
    const { deps, texts } = makeDeps("```sh\necho\n```");
    deps.run = vi.fn(async () => {
      texts.Note = "```sh\necho changed\n```";
      return response("x");
    });
    expect(await runBlock("Note", 0, deps)).toEqual({
      status: "changed",
      message: "The code block changed while it ran; results were not written.",
    });
    expect(texts.Note).toBe("```sh\necho changed\n```");
  });

  it("keeps the old results when the run was stopped", async () => {
    const note = "```sh\necho\n```\n\n```results\nold\n```";
    const { deps, texts } = makeDeps(note, {
      run: async () => response("half", { exitCode: null, stopped: true }),
    });
    expect(await runBlock("Note", 0, deps)).toEqual({ status: "stopped" });
    expect(deps.setText).not.toHaveBeenCalled();
    expect(texts.Note).toBe(note);
  });
});

describe("formatOutput", () => {
  it("adds stderr and run status lines", () => {
    expect(formatOutput(response("ok\n"))).toBe("ok\n");
    expect(formatOutput(response("", { stderr: "bad\n", exitCode: 2 }))).toBe("bad\n[exit 2]");
    expect(formatOutput(response("x", { exitCode: null, timedOut: true, truncated: true }))).toBe(
      "x\n[timed out]\n[output truncated]",
    );
  });

  it("removes terminal escape sequences and keeps ordinary text", () => {
    const coloured = "\x1b[1;31mred\x1b[0m \x1b[2K\x1b[1Gdone\x1b(B\x1b[m [31m";
    expect(formatOutput(response(coloured))).toBe("red done [31m\n");
    const link = "\x1b]8;;https://example.com\x07one\x1b]8;;\x07 \x1b]0;title\x1b\\two";
    expect(formatOutput(response("", { stderr: link }))).toBe("one two");
  });

  it("reads very long unfinished sequences quickly", () => {
    const start = performance.now();
    formatOutput(response(`\x1b[${"1;".repeat(100_000)}`));
    formatOutput(response("\x1b]".repeat(100_000)));
    formatOutput(response(`\x1b${" ".repeat(200_000)}`));
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
