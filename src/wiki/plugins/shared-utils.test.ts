import { describe, expect, it } from "vitest";

import { TRASH_STORE_TITLE } from "./tiddly-trash/trash-core";
import { createdOrModifiedKey, isProtectedTitle } from "./shared-utils";

describe("shared-utils", () => {
  it("isProtectedTitle marks system titles and trash store", () => {
    expect(isProtectedTitle("Hello")).toBe(false);
    expect(isProtectedTitle("$:/foo")).toBe(true);
    expect(isProtectedTitle(TRASH_STORE_TITLE)).toBe(true);
    expect(isProtectedTitle("")).toBe(true);
  });

  it("createdOrModifiedKey orders newest-first with localeCompare", () => {
    const older = { created: "20250101000000000", modified: "20250102000000000" };
    const newer = { created: "20250601000000000", modified: "20250602000000000" };
    expect(createdOrModifiedKey(newer).localeCompare(createdOrModifiedKey(older))).toBeGreaterThan(0);
  });
});
