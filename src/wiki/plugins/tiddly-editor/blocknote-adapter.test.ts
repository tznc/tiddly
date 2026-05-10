import { afterEach, describe, expect, it, vi } from "vitest";

import { createDebouncedSaver, readMarkdownFromFields, writeMarkdownToDraft } from "./blocknote-adapter";

describe("blocknote adapter", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("reads markdown body from fields", () => {
    expect(readMarkdownFromFields({ text: "# Hello" })).toBe("# Hello");
    expect(readMarkdownFromFields(undefined)).toBe("");
  });

  it("writes markdown and explicit tags only to draft", () => {
    const addTiddler = vi.fn();
    const existing = { fields: { title: "Draft of 'A'" } };
    const FakeTiddler = function FakeTiddler(...parts: unknown[]) {
      return { parts };
    } as unknown as new (...parts: unknown[]) => unknown;
    vi.stubGlobal("$tw", {
      Tiddler: FakeTiddler,
      wiki: {
        getTiddler: vi.fn(() => existing),
        addTiddler,
      },
    });

    writeMarkdownToDraft("Draft of 'A'", "# Body", "work [[road map]]");

    expect(addTiddler).toHaveBeenCalledTimes(1);
    const saved = addTiddler.mock.calls[0][0] as { parts: unknown[] };
    expect(saved.parts[1]).toEqual({
      text: "# Body",
      type: "text/x-markdown",
      tags: "work [[road map]]",
    });
  });

  it("debounces repeated saves", async () => {
    vi.useFakeTimers();
    const save = vi.fn();
    const debounced = createDebouncedSaver(save, 150);

    debounced.schedule();
    debounced.schedule();
    debounced.schedule();
    expect(save).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(150);
    expect(save).toHaveBeenCalledTimes(1);
  });
});
