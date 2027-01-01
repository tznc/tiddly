import { beforeEach, describe, expect, it } from "vitest";
import { addToNote } from "./notes";
import { installWiki } from "./test-wiki";

beforeEach(() => {
  installWiki();
});

describe("a new note named after a page", () => {
  const titleFor = (pageTitle: string) => addToNote("", pageTitle, () => "text");

  it.each(["constructor", "toString", "__proto__", "$:/constructor"])("can be saved when the page is %s", (name) => {
    const title = titleFor(name);
    expect(title in {}).toBe(false);
    expect(title).toBe(`${name.replace("$:/", "")} (web page)`);
  });

  it.each([`${"a".repeat(99)} more`, `${"a".repeat(98)} 😀`])("does not end in a space after the cut", (name) => {
    expect(titleFor(name)).toBe(name.slice(0, name.lastIndexOf(" ")));
  });

  it.each(["$:/$:/temp/gone", "$:/ $:/temp/gone", "$:/$:/$:/temp/gone"])(
    "is no system note when the page is %s",
    (name) => {
      expect(titleFor(name)).toBe("temp/gone");
    },
  );

  it("is not cut through the middle of an emoji", () => {
    expect(titleFor(`${"a".repeat(99)}😀 more`)).toBe("a".repeat(99));
  });
});
