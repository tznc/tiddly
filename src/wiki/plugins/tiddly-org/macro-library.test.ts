import { describe, expect, it } from "vitest";
import {
  counterAt,
  inheritedField,
  isEvalMacro,
  strftimeToTw,
} from "./macro-library";

describe("strftimeToTw", () => {
  it("maps common strftime tokens to TW DateFormat", () => {
    expect(strftimeToTw("%Y-%m-%d %H:%M")).toBe("YYYY-0MM-0DD 0hh:0mm");
    expect(strftimeToTw("%A %e %B")).toBe("dddd DD MMM");
  });

  it("escapes literal letters so TW does not read them as tokens", () => {
    expect(strftimeToTw("Day %d of MM")).toBe("\\D\\a\\y 0DD \\o\\f \\M\\M");
    expect(strftimeToTw("100%%")).toBe("100%");
  });

  it("passes a format with no % through as TW DateFormat, and uses the fallback when blank", () => {
    expect(strftimeToTw("DDth MMM YYYY")).toBe("DDth MMM YYYY");
    expect(strftimeToTw("  ", "YYYY")).toBe("YYYY");
  });
});

describe("inheritedField", () => {
  const tiddlers: Record<string, Record<string, unknown>> = {
    Root: { owner: "Ada" },
    Mid: { "outline-parent": "Root" },
    Leaf: { "outline-parent": "Mid", status: "draft" },
    LoopA: { "outline-parent": "LoopB" },
    LoopB: { "outline-parent": "LoopA" },
  };
  const get = (title: string) => tiddlers[title];

  it("reads the field on the tiddler, else up the outline-parent chain", () => {
    expect(inheritedField(get, "Leaf", "status")).toBe("draft");
    expect(inheritedField(get, "Leaf", "owner")).toBe("Ada");
    expect(inheritedField(get, "Leaf", "missing")).toBe("");
  });

  it("stops on a parent cycle", () => {
    expect(inheritedField(get, "LoopA", "owner")).toBe("");
  });
});

describe("counterAt", () => {
  const text =
    "{{{n}}} {{{n}}} {{{n(fig)}}} {{{n(,-)}}} {{{n(fig,10)}}} {{{n(fig)}}} {{{n}}}";
  const at = (nth: number) =>
    counterAt(text, [...text.matchAll(/\{\{\{/g)][nth].index ?? 0);

  it("counts each call in text order, per counter name", () => {
    expect([0, 1, 2].map(at)).toEqual(["1", "2", "1"]);
  });

  it("prints without incrementing for -, and resets to a number", () => {
    expect([3, 4, 5, 6].map(at)).toEqual(["2", "10", "11", "3"]);
  });
});

describe("isEvalMacro", () => {
  it("spots Org (eval …) definitions", () => {
    expect(isEvalMacro('(eval (format "%s" $1))')).toBe(true);
    expect(isEvalMacro("  (eval x)")).toBe(true);
    expect(isEvalMacro("Hello $1")).toBe(false);
  });
});
