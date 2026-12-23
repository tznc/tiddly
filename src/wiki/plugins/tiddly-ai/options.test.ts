import { describe, expect, it } from "vitest";

import { formatAnswers, parseOptionsBlock } from "./options";

const block = (json: string) => "Which one?\n\n```options\n" + json + "\n```";

describe("parseOptionsBlock", () => {
  it("returns the text unchanged when there is no options block", () => {
    expect(parseOptionsBlock("Just text")).toEqual({ text: "Just text", questions: [] });
  });

  it("extracts a single question and strips the block from the text", () => {
    const parsed = parseOptionsBlock(
      block('{"question":"Pick a layout","options":[{"label":"Kanban","description":"Columns"},{"label":"List"}]}'),
    );
    expect(parsed.text).toBe("Which one?");
    expect(parsed.questions).toEqual([
      {
        question: "Pick a layout",
        multiple: false,
        allowOther: true,
        options: [{ label: "Kanban", description: "Columns" }, { label: "List" }],
      },
    ]);
  });

  it("accepts a list of questions with multi-select and no Other option", () => {
    const parsed = parseOptionsBlock(
      block(
        '[{"question":"Tags?","multiple":true,"allowOther":false,"options":["a","b"]},{"question":"Name?","options":[]}]',
      ),
    );
    expect(parsed.questions.map((q) => [q.question, q.multiple, q.allowOther, q.options.length])).toEqual([
      ["Tags?", true, false, 2],
      ["Name?", false, true, 0],
    ]);
  });

  it("leaves malformed blocks as text", () => {
    const text = block("{not json");
    expect(parseOptionsBlock(text)).toEqual({ text, questions: [] });
  });
});

describe("formatAnswers", () => {
  it("lists each question with its chosen options and Other text", () => {
    const questions = parseOptionsBlock(
      block(
        '[{"question":"Layout?","options":["Kanban","List"]},{"question":"Tags?","multiple":true,"options":["a","b"]}]',
      ),
    ).questions;
    expect(
      formatAnswers(questions, [
        { selected: ["List"], other: "" },
        { selected: ["a"], other: "c" },
      ]),
    ).toBe("Layout?: List\nTags?: a, c");
  });
});
