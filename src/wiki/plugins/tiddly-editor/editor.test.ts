import { describe, expect, it } from "vitest";

import { parseTwList, stringifyTwList } from "../shared-tags";

describe("tiddly-editor tag helpers", () => {
  it("parses undefined and non-string values as empty", () => {
    expect(parseTwList(undefined)).toEqual([]);
    expect(parseTwList(null)).toEqual([]);
    expect(parseTwList({})).toEqual([]);
  });

  it("parses array tags", () => {
    expect(parseTwList(["foo", " bar baz ", ""])).toEqual(["foo", "bar baz"]);
  });

  it("parses string tags with TW bracket syntax", () => {
    expect(parseTwList("foo [[bar baz]] qux")).toEqual(["foo", "bar baz", "qux"]);
  });

  it("stringifies spaces with brackets", () => {
    expect(stringifyTwList(["foo", "bar baz", "road/map"]))
      .toBe("foo [[bar baz]] road/map");
  });
});
