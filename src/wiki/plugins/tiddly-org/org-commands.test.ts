import { describe, expect, it } from "vitest";

import { DEFAULT_TODO_SEQUENCE } from "./org-core";
import { clearTaskPatch, dateOptions, keywordOptions, resolveDateInput } from "./org-commands";

const today = "2026-12-18";

describe("resolveDateInput", () => {
  it.each([
    ["2026-12-20", "2026-12-20"],
    ["2026-12-20 9:00 +1w -2d", "2026-12-20T09:00 +1w -2d"],
    ["today", "2026-12-18"],
    ["tomorrow", "2026-12-19"],
    ["+3d", "2026-12-21"],
    ["+2w", "2027-01-01"],
    ["+1w 10:30", "2026-12-25T10:30"],
  ])("%s → %s", (input, expected) => {
    expect(resolveDateInput(input, today)).toBe(expected);
  });

  it("returns null for text that is not a date", () => {
    expect(resolveDateInput("2026-13-40", today)).toBeNull();
  });
});

describe("dateOptions", () => {
  it("offers quick dates, and removal when the field is set", () => {
    expect(dateOptions("", today, "2026-12-01")).toEqual([
      { label: "Today (2026-12-18)", value: "2026-12-18" },
      { label: "Tomorrow (2026-12-19)", value: "2026-12-19" },
      { label: "Next week (2026-12-25)", value: "2026-12-25" },
      { label: "Remove", value: "" },
    ]);
    expect(dateOptions("", today, "").map((o) => o.value)).not.toContain("");
  });

  it("keeps the time, repeater and warning of the current value when only the date changes", () => {
    const current = "2026-12-28T09:00 +1m -2d";
    expect(dateOptions("", today, current).map((o) => o.value)).toEqual([
      "2026-12-18T09:00 +1m -2d",
      "2026-12-19T09:00 +1m -2d",
      "2026-12-25T09:00 +1m -2d",
      "",
    ]);
    expect(dateOptions("2026-12-30", today, current)).toEqual([
      { label: "Set to Wed, Dec 30, 2026 09:00 · every month · 2 days early", value: "2026-12-30T09:00 +1m -2d" },
    ]);
    expect(dateOptions("+3d", today, "<2026-12-28 Mon +1m>")[0].value).toBe("2026-12-21 +1m");
  });

  it("replaces the whole value when the typed value says more than a date", () => {
    expect(dateOptions("+3d 10:00", today, "2026-12-28 +1m")[0].value).toBe("2026-12-21T10:00");
  });

  it("reads a date in words, and keeps the time and repeat of the current one", () => {
    expect(dateOptions("next tuesday", `${today}T10:00`, "2026-12-28T09:00 +1w")).toEqual([
      { label: "Set to Tue, Dec 22, 2026 09:00 · every week", value: "2026-12-22T09:00 +1w" },
    ]);
    expect(dateOptions("in 2 hours", `${today}T10:00`, "")[0].value).toBe("2026-12-18T12:00");
    expect(dateOptions("every monday", `${today}T10:00`, "2026-12-28")[0].value).toBe("2026-12-21 +1w");
  });

  it("offers the typed date once it parses", () => {
    expect(dateOptions("+3d", today, "")).toEqual([{ label: "Set to Mon, Dec 21, 2026", value: "2026-12-21" }]);
    expect(dateOptions("nonsense", today, "")).toEqual([]);
    expect(dateOptions("2026-12-20 10:00 +1w -2d", today, "")[0].label).toBe(
      "Set to Sun, Dec 20, 2026 10:00 · every week · 2 days early",
    );
  });
});

describe("keywordOptions", () => {
  it("lists the keyword sequence plus none, filtered by prefix", () => {
    expect(keywordOptions(DEFAULT_TODO_SEQUENCE, "").map((o) => o.value)).toEqual([
      "TODO",
      "NEXT",
      "WAIT",
      "DONE",
      "CANCELLED",
      "",
    ]);
    expect(keywordOptions(DEFAULT_TODO_SEQUENCE, "n").map((o) => o.label)).toEqual(["NEXT", "None"]);
  });
});

describe("clearTaskPatch", () => {
  it("removes every task field and keeps the rest", () => {
    expect(
      clearTaskPatch({
        todo: "TODO",
        priority: "A",
        scheduled: "2026-12-20",
        deadline: "2026-12-21",
        closed: "2026-12-18T10:00",
        "last-repeat": "2026-12-11T10:00",
        tags: "x",
      }),
    ).toEqual({
      todo: undefined,
      priority: undefined,
      scheduled: undefined,
      deadline: undefined,
      closed: undefined,
      "last-repeat": undefined,
    });
  });
});
