import { describe, expect, it } from "vitest";
import { isOrgMacroName, parseMacrosField, splitMacroArgs, substituteMacroArgs } from "./macros-core";

describe("isOrgMacroName", () => {
  it("accepts identifiers and rejects filter syntax", () => {
    expect(isOrgMacroName("greet")).toBe(true);
    expect(isOrgMacroName("my-macro_2")).toBe(true);
    expect(isOrgMacroName("[tag[x]]")).toBe(false);
    expect(isOrgMacroName("2fast")).toBe(false);
    expect(isOrgMacroName("")).toBe(false);
  });
});

describe("splitMacroArgs", () => {
  it("splits on commas, trims, and unescapes \\,", () => {
    expect(splitMacroArgs(" a , b\\, c ,d")).toEqual(["a", "b, c", "d"]);
  });
  it("returns no args for blank input", () => {
    expect(splitMacroArgs("")).toEqual([]);
    expect(splitMacroArgs(undefined)).toEqual([]);
  });
  it("keeps empty middle args", () => {
    expect(splitMacroArgs("a,,b")).toEqual(["a", "", "b"]);
  });
});

describe("substituteMacroArgs", () => {
  it("replaces $n with the nth arg and missing args with nothing", () => {
    expect(substituteMacroArgs("Hello $1 and $2$3!", ["Ann", "Bo"])).toBe("Hello Ann and Bo!");
  });
  it("handles two-digit positions", () => {
    const args = Array.from({ length: 11 }, (_, i) => `a${i + 1}`);
    expect(substituteMacroArgs("$11|$1", args)).toBe("a11|a1");
  });
});

describe("parseMacrosField", () => {
  it("reads one name: replacement per line and skips junk", () => {
    expect(parseMacrosField("greet: Hi $1\n\n  bad line\nsig:  -- me \n2x: no")).toEqual({
      greet: "Hi $1",
      sig: "-- me",
    });
  });
  it("returns an empty map for a missing field", () => {
    expect(parseMacrosField(undefined)).toEqual({});
  });
});
