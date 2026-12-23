import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { formatInspectorTimestamp } from "../src/wiki/template-src/inspector-timestamp";

describe("formatInspectorTimestamp", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("formats compact TW timestamps as relative + short date and preserves full raw tooltip", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-12T10:00:00Z"));

    const result = formatInspectorTimestamp("20260510153045");

    expect(result.display).toContain("May");
    expect(result.display).toContain("2026");
    expect(result.display).toContain("·");
    expect(result.display).not.toBe("20260510153045");
    expect(result.full).toBe("20260510153045");
  });

  it("formats expanded date strings as relative + short date", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-12T10:00:00Z"));

    const result = formatInspectorTimestamp("Sat May 09 2026 10:20:00 GMT+0000");

    expect(result.display).toContain("May");
    expect(result.display).toContain("2026");
    expect(result.display).toContain("·");
    expect(result.display).not.toBe("Sat May 09 2026 10:20:00 GMT+0000");
    expect(result.full).toBe("Sat May 09 2026 10:20:00 GMT+0000");
  });

  it("falls back gracefully for invalid or empty timestamps", () => {
    expect(formatInspectorTimestamp("not-a-date")).toEqual({
      display: "not-a-date",
      full: "not-a-date",
    });
    expect(formatInspectorTimestamp("")).toEqual({ display: "—", full: "—" });
  });
});

describe("inspector timestamp rows", () => {
  it("render Created and Modified with the full timestamp in a popover", async () => {
    const sourcePath = path.join(process.cwd(), "src/wiki/template-src/tiddly-shell.tsx");
    const source = await fs.readFile(sourcePath, "utf8");

    expect(source).toMatch(
      /<span className="k">Created<\/span>\s*<InspectorTimestampValue label="Created" timestamp={createdTimestamp} \/>/,
    );
    expect(source).toMatch(
      /<span className="k">Modified<\/span>\s*<InspectorTimestampValue label="Modified" timestamp={modifiedTimestamp} \/>/,
    );
    expect(source).toMatch(
      /<PopoverTrigger asChild>[\s\S]*?\{timestamp\.display\}[\s\S]*?<PopoverContent[^>]*>\s*\{timestamp\.full\}\s*<\/PopoverContent>/,
    );
  });
});
