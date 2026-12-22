import { describe, expect, it } from "vitest";

import { saveActionLabel } from "../src/sync/SaveToAccountBanner";

describe("saveActionLabel", () => {
  it("offers to save a wiki that only lives in this browser", () => {
    expect(saveActionLabel(null)).toBe("Save…");
  });

  it("is hidden once the wiki syncs to an account", () => {
    expect(saveActionLabel("w-1")).toBeNull();
  });

  it("asks to connect to open an account wiki", () => {
    expect(saveActionLabel(null, true)).toBe("Connect…");
  });

  it("is hidden until the sync status is known", () => {
    expect(saveActionLabel(undefined)).toBeNull();
  });
});
