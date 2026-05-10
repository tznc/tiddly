import { describe, expect, it } from "vitest";

import {
  TRASH_STORE_TITLE,
  collectNewJournalTagsFromConfig,
  createdOrModifiedKey,
  emptyStore,
  isJournalByConfiguredTags,
  isTrashableTitle,
  listTrashedTitles,
  parseStore,
  removeTitles,
  serializeStore,
  tiddlerTagsFromListField,
  twTimestampToDate,
  uniqueRestoreTitle,
  upsertItem,
} from "./trash-core";

describe("trash-core", () => {
  it("parseStore accepts v1 payload", () => {
    const raw = JSON.stringify({
      version: 1,
      items: {
        A: { fields: { title: "A", text: "x" }, trashedAt: "2025-01-01T00:00:00.000Z" },
      },
    });
    const s = parseStore(raw);
    expect(s.items.A?.fields.text).toBe("x");
  });

  it("parseStore resets invalid JSON", () => {
    expect(parseStore("{not json")).toEqual(emptyStore());
  });

  it("isTrashableTitle rejects system and store", () => {
    expect(isTrashableTitle("Hello")).toBe(true);
    expect(isTrashableTitle("$:/foo")).toBe(false);
    expect(isTrashableTitle(TRASH_STORE_TITLE)).toBe(false);
    expect(isTrashableTitle("")).toBe(false);
  });

  it("upsertItem / removeTitles / listTrashedTitles", () => {
    let s = emptyStore();
    s = upsertItem(s, "N1", { title: "N1", text: "t" }, "t0");
    s = upsertItem(s, "N2", { title: "N2", text: "u" }, "t1");
    expect(listTrashedTitles(s)).toEqual(["N1", "N2"]);
    s = removeTitles(s, ["N1"]);
    expect(Object.keys(s.items)).toEqual(["N2"]);
    expect(serializeStore(s)).toContain('"N2"');
  });

  it("uniqueRestoreTitle avoids collisions", () => {
    const existing = new Set(["a", "a (from trash)"]);
    expect(uniqueRestoreTitle("a", existing)).toBe("a (from trash) 2");
  });

  it("twTimestampToDate parses compact TW timestamps", () => {
    const d = twTimestampToDate("20260102143000000");
    expect(d).not.toBeNull();
    expect(d!.getFullYear()).toBe(2026);
    expect(d!.getMonth()).toBe(0);
    expect(d!.getDate()).toBe(2);
    expect(d!.getHours()).toBe(14);
    expect(d!.getMinutes()).toBe(30);
  });

  it("collectNewJournalTagsFromConfig merges text and list field", () => {
    expect(collectNewJournalTagsFromConfig("foo bar", ["baz"])).toEqual(["foo", "bar", "baz"]);
    expect(collectNewJournalTagsFromConfig("", undefined)).toEqual([]);
  });

  it("isJournalByConfiguredTags", () => {
    expect(isJournalByConfiguredTags(["a", "journal"], ["journal"])).toBe(true);
    expect(isJournalByConfiguredTags(["a"], ["journal"])).toBe(false);
    expect(isJournalByConfiguredTags(["a"], [])).toBe(false);
  });

  it("tiddlerTagsFromListField", () => {
    expect(tiddlerTagsFromListField("x y")).toEqual(["x", "y"]);
    expect(tiddlerTagsFromListField(["p", "q"])).toEqual(["p", "q"]);
  });

  it("createdOrModifiedKey orders newest-first with localeCompare", () => {
    const older = { created: "20250101000000000", modified: "20250102000000000" };
    const newer = { created: "20250601000000000", modified: "20250602000000000" };
    expect(createdOrModifiedKey(newer).localeCompare(createdOrModifiedKey(older))).toBeGreaterThan(0);
  });
});
