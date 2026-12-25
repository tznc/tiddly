import { afterEach, describe, expect, it } from "vitest";
import { buildRef, parseRef } from "./page-ref";
import { describeRange, indexPage, locate } from "./page-text";

const page = (html: string) => {
  document.body.innerHTML = html;
  return indexPage(document.body);
};
const at = (index: ReturnType<typeof indexPage>, text: string, nth = 0) => {
  let start = -1;
  for (let i = 0; i <= nth; i++) start = index.text.indexOf(text, start + 1);
  return index.range(start, start + text.length);
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("indexPage", () => {
  it("makes one line of each block, list item, table row, line break and line of code", () => {
    const index = page(`<h1>Title</h1> <p>One <b>bold</b>
      word<br>after break</p><ul><li>a</li><li>b</li></ul>
      <table><tr><td>x</td><td>y</td></tr></table><pre>let a;\nlet b;</pre>loose`);
    expect(index.text.split("\n")).toEqual([
      "Title",
      "One bold word",
      "after break",
      "a",
      "b",
      "x y",
      "let a;",
      "let b;",
      "loose",
    ]);
  });

  it("leaves out scripts, styles and its own controls", () => {
    expect(page(`<p>a</p><script>x</script><style>y</style><div data-tiddly-browser>z</div>`).text).toBe("a");
  });

  it("is empty for an empty page", () => {
    const index = page("");
    expect(index.text).toBe("");
    expect(locate(index, { url: "https://e.com", lines: [1, 1] })).toBeNull();
  });
});

describe("a selection becomes a reference and back", () => {
  const roundTrip = (index: ReturnType<typeof indexPage>, range: Range) => {
    const place = describeRange(index, range);
    if (!place) throw new Error("no place");
    const ref = parseRef(buildRef({ url: "https://e.com/", quote: place.quote, lines: place.lines }));
    return { place, found: locate(index, ref!)?.toString() };
  };

  it("across inline markup", () => {
    const index = page("<p>One <b>bold</b> word</p><p>two</p>");
    const { place, found } = roundTrip(index, at(index, "bold word"));
    expect(place).toEqual({ text: "bold word", quote: { start: "bold word" }, lines: [1, 1] });
    expect(found).toBe("bold word");
  });

  it("tells equal passages apart by what is around them", () => {
    const index = page("<p>the red fox ran</p><p>the blue fox sat</p>");
    const range = at(index, "fox", 1);
    const { place } = roundTrip(index, range);
    expect(place.lines).toEqual([2, 2]);
    expect(place.quote.prefix).toBe("the blue");
    const found = locate(index, { url: "", quote: place.quote });
    expect(found?.startContainer).toBe(range.startContainer);
  });

  it("tells equal lines apart by their number", () => {
    const index = page("<p>Yes</p><p>No</p><p>Yes</p>");
    const range = at(index, "Yes", 1);
    const { quote, lines } = describeRange(index, range)!;
    expect(locate(index, { quote, lines })?.startContainer).toBe(range.startContainer);
  });

  it("names a long passage by its first and last words", () => {
    const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
    const index = page(`<p>intro</p><p>${long}</p><p>closing line here</p>`);
    const range = document.createRange();
    range.setStart(document.querySelectorAll("p")[1].firstChild!, 0);
    range.setEnd(document.querySelectorAll("p")[2].firstChild!, 12);
    const { place, found } = roundTrip(index, range);
    expect(place.lines).toEqual([2, 3]);
    expect(place.quote.start.length).toBeLessThanOrEqual(60);
    expect(place.quote.end).toBe("closing line");
    expect(found).toBe(`${long}closing line`);
  });

  it("follows the text when the page got new lines above it", () => {
    const before = page("<p>first</p><p>the quote</p>");
    const { quote, lines } = describeRange(before, at(before, "the quote"))!;
    const after = page("<p>new</p><p>new too</p><p>first</p><p>the quote</p>");
    expect(locate(after, { url: "", quote, lines })?.toString()).toBe("the quote");
  });

  it("falls back to the lines when the text is gone, and to nothing when they are too", () => {
    const index = page("<p>a</p><p>b</p>");
    expect(locate(index, { url: "", quote: { start: "gone" }, lines: [2, 2] })?.toString()).toBe("b");
    expect(locate(index, { url: "", quote: { start: "gone" }, lines: [8, 9] })).toBeNull();
    expect(locate(index, { url: "", quote: { start: "gone" } })).toBeNull();
  });

  it("takes a selection that starts and ends in elements, not in text", () => {
    const index = page("<div><p>a b</p><p>c d</p></div><p>e</p>");
    const range = document.createRange();
    range.selectNodeContents(document.querySelector("div")!);
    expect(describeRange(index, range)).toMatchObject({ text: "a b\nc d", lines: [1, 2] });
  });

  it("ignores a selection without text", () => {
    const index = page("<p>a</p><img>");
    const range = document.createRange();
    range.selectNode(document.querySelector("img")!);
    expect(describeRange(index, range)).toBeNull();
  });
});
