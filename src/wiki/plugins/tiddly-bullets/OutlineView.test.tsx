import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { OutlineView } from "./OutlineView";

type Fields = Record<string, unknown>;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("OutlineView: editing a line", () => {
  it("keeps the line's text and fields, such as its card id", () => {
    const notes = new Map<string, Fields>([
      ["Host", { title: "Host", list: "[[a :: b]]" }],
      ["a :: b", { title: "a :: b", "outline-parent": "", "srs-id": "abc", text: "Body" }],
    ]);
    vi.stubGlobal("$tw", {
      Tiddler: class {
        fields: Fields;
        constructor(...parts: ({ fields?: Fields } | Fields | undefined)[]) {
          this.fields = Object.assign({}, ...parts.map((part) => part?.fields ?? part));
        }
      },
      wiki: {
        addTiddler: ({ fields }: { fields: Fields }) => notes.set(fields.title as string, fields),
        deleteTiddler: (title: string) => notes.delete(title),
        getTiddler: (title: string) => notes.has(title) && { fields: notes.get(title)! },
        getTiddlerText: (title: string, fallback = "") => (notes.get(title)?.text as string) ?? fallback,
        getTiddlerList: (title: string) =>
          [...String(notes.get(title)?.list ?? "").matchAll(/\[\[(.*?)\]\]/g)].map((match) => match[1]),
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    });
    render(<OutlineView rootTitle="Host" />);
    const input = screen.getByDisplayValue("a :: b");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "a :: c" } });
    fireEvent.blur(input);
    expect(notes.get("a :: c")).toMatchObject({ "srs-id": "abc", text: "Body" });
    expect(notes.has("a :: b")).toBe(false);
  });
});
