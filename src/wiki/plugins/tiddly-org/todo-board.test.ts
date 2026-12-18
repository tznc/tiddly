import { describe, expect, it } from "vitest";

import { DEFAULT_TODO_SEQUENCE } from "./org-core";
import { buildTodoBoard } from "./todo-board";

const item = (title: string, fields: Record<string, unknown>) => ({
  title,
  fields,
});

describe("buildTodoBoard", () => {
  it("has one column per keyword, active then done, even when empty", () => {
    const board = buildTodoBoard([], {
      active: ["TODO", "NEXT"],
      done: ["DONE", "CANCELLED"],
    });
    expect(board.map((c) => [c.keyword, c.done])).toEqual([
      ["TODO", false],
      ["NEXT", false],
      ["DONE", true],
      ["CANCELLED", true],
    ]);
  });

  it("puts each item in its keyword's column, by priority then title", () => {
    const board = buildTodoBoard(
      [
        item("b", { todo: "TODO" }),
        item("a", { todo: "TODO" }),
        item("urgent", { todo: "TODO", priority: "A" }),
        item("shipped", { todo: "DONE" }),
      ],
      DEFAULT_TODO_SEQUENCE,
    );
    const todo = board.find((c) => c.keyword === "TODO");
    expect(todo?.cards.map((c) => c.title)).toEqual(["urgent", "a", "b"]);
    expect(todo?.cards[0].priority).toBe("A");
    expect(
      board.find((c) => c.keyword === "DONE")?.cards.map((c) => c.title),
    ).toEqual(["shipped"]);
  });

  it("adds a column for keywords missing from the sequence and skips items without one", () => {
    const board = buildTodoBoard(
      [item("legacy", { todo: "WAITING" }), item("plain", { todo: "" })],
      DEFAULT_TODO_SEQUENCE,
    );
    const extra = board[board.length - 1];
    expect([
      extra.keyword,
      extra.done,
      extra.cards.map((c) => c.title),
    ]).toEqual(["WAITING", false, ["legacy"]]);
    expect(board.flatMap((c) => c.cards).map((c) => c.title)).not.toContain(
      "plain",
    );
  });
});
