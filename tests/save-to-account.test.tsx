import { describe, expect, it } from "vitest";

import { saveState } from "../src/sync/SaveToAccountBanner";

describe("saveState", () => {
  it("says a browser wiki is saved and offers to save it to an account", () => {
    expect(saveState(null)).toEqual({ status: "Saved in this browser", action: "Save to account" });
  });

  it("is hidden once the wiki syncs to an account", () => {
    expect(saveState("w-1")).toBeNull();
  });

  it("asks to connect to open an account wiki", () => {
    expect(saveState(null, true)).toEqual({ status: "Not connected yet", action: "Connect to account" });
  });

  it("is hidden until the sync status is known", () => {
    expect(saveState(undefined)).toBeNull();
  });
});
