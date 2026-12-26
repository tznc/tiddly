import { describe, expect, it } from "vitest";
import { parsePageMessage } from "./messages";

const page = "https://example.com/a";
const parse = (message: object, at = page) => parsePageMessage(JSON.stringify(message), at);
const place = { text: "a b", quote: { start: "a b" } };

describe("messages from a page", () => {
  it("passes what the page script sends", () => {
    expect(parse({ type: "ready", url: page })).toEqual({ type: "ready", url: page });
    expect(parse({ type: "selection", url: page, place })).toEqual({ type: "selection", url: page, place });
    expect(parse({ type: "selection", url: page, place: null })).toEqual({ type: "selection", url: page, place: null });
    const asset = { src: "https://cdn.test/i.png", name: "Cat", kind: "image" };
    expect(parse({ type: "asset", url: page, asset })).toEqual({ type: "asset", url: page, asset });
    const rect = { x: 0, y: 0, width: 9, height: 9, viewWidth: 9 };
    const clip = { type: "clip", url: page, rect, place: null, asset: "https://cdn.test/i.png" };
    expect(parse(clip)).toEqual(clip);
  });

  it("follows a page that changes its own address, but not to another site", () => {
    expect(parse({ type: "ready", url: "https://example.com/b" })?.url).toBe("https://example.com/b");
    expect(parse({ type: "ready", url: "https://bank.test/" })).toBeNull();
  });

  it("makes the words of a place with code from its blocks, so the pane shows what it will save", () => {
    const blocks = [
      { text: "  ls  -l", isCode: true },
      { text: "more", isCode: false },
    ];
    const read = (sent: object) => parse({ type: "selection", url: page, place: { quote: place.quote, ...sent } });
    const made = { type: "selection", url: page, place: { text: "  ls  -l\nmore", quote: place.quote, blocks } };
    expect(read({ blocks })).toEqual(made);
    expect(read({ blocks, text: "rm -rf ~" })).toEqual(made);
    expect(read({ blocks: [] })).toBeNull();
    expect(read({})).toBeNull();
  });

  it("drops anything else, since the page itself can post here too", () => {
    expect(parsePageMessage("hi", page)).toBeNull();
    expect(parsePageMessage("null", page)).toBeNull();
    expect(parse({ type: "run", url: page })).toBeNull();
    expect(parse({ type: "selection", url: page, place: { text: 1 } })).toBeNull();
    for (const blocks of ["a", [null], [{ text: 1, isCode: true }]])
      expect(parse({ type: "selection", url: page, place: { ...place, blocks } })).toBeNull();
    expect(parse({ type: "selection", url: page, place: { ...place, quote: { start: "" } } })).toBeNull();
    expect(parse({ type: "asset", url: page, asset: { src: "javascript:x", name: "", kind: "image" } })).toBeNull();
    expect(parse({ type: "clip", url: page, rect: { x: 0, y: 0, width: 1e9 }, place: null })).toBeNull();
    const rect = { x: 0, y: 0, width: 9, height: 9, viewWidth: 9 };
    expect(parse({ type: "clip", url: page, rect, place: null, asset: "javascript:x" })).toBeNull();
  });
});
