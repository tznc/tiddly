import { describe, expect, it } from "vitest";

import { tiddlerData } from "./tiddler-data";

const note = { title: "Ana", tags: "people [[book club]]", text: 'Lends "books"\n\nOften' };

describe("tiddlerData", () => {
  it("writes a .tid file with the text after the other fields", () => {
    expect(tiddlerData(note, "tid")).toBe('title: Ana\ntags: people [[book club]]\n\nLends "books"\n\nOften');
  });

  it("refuses a .tid file that would lose part of a field", () => {
    for (const [name, value] of [
      ["quote", "one\ntwo"],
      ["quote", " padded"],
      ["a:b", "c"],
    ]) {
      expect(() => tiddlerData({ ...note, [name]: value }, "tid")).toThrow(/cannot hold the field.*JSON/);
    }
  });

  it("writes JSON as a list, which TiddlyWiki imports", () => {
    expect(JSON.parse(tiddlerData(note, "json"))).toEqual([note]);
  });

  it("writes CSV with a header row and quoted values", () => {
    expect(tiddlerData(note, "csv")).toBe(
      '"title","tags","text"\n"Ana","people [[book club]]","Lends ""books""\n\nOften"\n',
    );
  });
});
