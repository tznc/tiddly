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

  it("leaves out text that is there but not shown, such as a closed menu", () => {
    const menu = `<nav style="visibility:hidden">menu <b style="visibility:visible">open</b></nav>`;
    expect(page(`${menu}<p>a</p>`).text).toBe("open\na");
  });

  it("is empty for an empty page", () => {
    const index = page("");
    expect(index.text).toBe("");
    expect(locate(index, { quote: { start: "a" } })).toBeNull();
  });
});

describe("a selection becomes a reference and back", () => {
  const roundTrip = (index: ReturnType<typeof indexPage>, range: Range) => {
    const place = describeRange(index, range);
    if (!place) throw new Error("no place");
    const ref = parseRef(buildRef({ url: "https://e.com/", quote: place.quote }));
    return { place, found: locate(index, ref!)?.toString() };
  };

  it("across inline markup", () => {
    const index = page("<p>One <b>bold</b> word</p><p>two</p>");
    const { place, found } = roundTrip(index, at(index, "bold word"));
    expect(place).toEqual({ text: "bold word", quote: { start: "bold word" } });
    expect(found).toBe("bold word");
  });

  it("tells equal passages apart by what is around them", () => {
    const index = page("<p>the red fox ran</p><p>the blue fox sat</p>");
    const range = at(index, "fox", 1);
    const { place } = roundTrip(index, range);
    expect(place.quote.prefix).toBe("the blue");
    const found = locate(index, { quote: place.quote });
    expect(found?.startContainer).toBe(range.startContainer);
  });

  it("tells equal lines apart by the lines around them", () => {
    const index = page("<p>First</p><p>Yes</p><p>Second</p><p>Yes</p>");
    const range = at(index, "Yes", 1);
    const { place } = roundTrip(index, range);
    expect(place.quote).toEqual({ prefix: "Second", start: "Yes" });
    expect(locate(index, { quote: place.quote })?.startContainer).toBe(range.startContainer);
  });

  it("takes whole words, since browsers do not follow a link to a part of one", () => {
    const index = page("<p>I'm on GitHub. I lead observability.</p>");
    expect(roundTrip(index, at(index, "'m on GitHub. I lead observab"))).toMatchObject({
      place: { text: "I'm on GitHub. I lead observability" },
      found: "I'm on GitHub. I lead observability",
    });
    expect(describeRange(index, at(index, "GitHub"))?.text).toBe("GitHub");
  });

  it("names a long passage by its first and last words", () => {
    const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
    const index = page(`<p>intro</p><p>${long}</p><p>closing line here</p>`);
    const range = document.createRange();
    range.setStart(document.querySelectorAll("p")[1].firstChild!, 0);
    range.setEnd(document.querySelectorAll("p")[2].firstChild!, 12);
    const { place, found } = roundTrip(index, range);
    expect(place.quote.start.length).toBeLessThanOrEqual(60);
    expect(place.quote.end).toBe("closing line");
    expect(found).toBe(`${long}closing line`);
  });

  it("finds a passage whose last words also occur inside it", () => {
    const index = page("<p>Before you leave:</p><ul><li>shut the window</li><li>the door is locked</li></ul>");
    const range = document.createRange();
    range.setStart(document.querySelector("p")!.firstChild!, 0);
    range.setEnd(document.querySelectorAll("li")[1].firstChild!, "the".length);
    const { found } = roundTrip(index, range);
    expect(found).toBe("Before you leave:shut the windowthe");
  });

  it("does not run on from one repeated block into the next", () => {
    const card = (n: number) => `<h3>In stock</h3><p>Details</p><p>Colour red</p><p>Size M</p><p>Price ${n}</p>`;
    const index = page(card(10) + card(20));
    const range = document.createRange();
    range.setStart(document.querySelectorAll("p")[4].firstChild!, 0);
    range.setEnd(document.querySelectorAll("p")[6].firstChild!, "Size M".length);
    const { found } = roundTrip(index, range);
    expect(found).toBe("DetailsColour redSize M");
  });

  it("takes the shortest passage when its last words also occur inside it", () => {
    const card = (n: number) => `<h3>In stock</h3><p>Details</p><p>shut the window</p><p>the door ${n}</p>`;
    const index = page(card(10) + card(20));
    const range = document.createRange();
    range.setStart(document.querySelectorAll("p")[3].firstChild!, 0);
    range.setEnd(document.querySelectorAll("p")[5].firstChild!, "the".length);
    const { found } = roundTrip(index, range);
    expect(found).toBe("Detailsshut the windowthe");
  });

  it.each([
    ["first", `${"a".repeat(59)}𠮷${"b".repeat(80)}z`],
    ["last", `${"b".repeat(80)}𠮷${"a".repeat(59)}`],
  ])("does not cut a character in two in the %s words of a long passage", (_, long) => {
    const index = page(`<p>${long}</p>`);
    const { found } = roundTrip(index, at(index, long));
    expect(found).toBe(long);
  });

  it("does not cut a character in two in the lines around a passage", () => {
    const index = page(`<p>Yes</p><p>𠮷${"a".repeat(29)}</p><p>Yes</p><p>${"b".repeat(29)}𠮷</p>`);
    const range = at(index, "Yes", 1);
    const { place } = roundTrip(index, range);
    expect(place.quote).toEqual({ start: "Yes", prefix: "a".repeat(29), suffix: "b".repeat(29) });
    expect(locate(index, { quote: place.quote })?.startContainer).toBe(range.startContainer);
  });

  it("stays quick on a long page of repeated rows that lost the words after the passage", () => {
    const text = "from here up to there\n".repeat(40_000);
    const index = { text } as ReturnType<typeof indexPage>;
    const began = performance.now();
    expect(locate(index, { quote: { start: "from", end: "there", prefix: "there", suffix: "gone" } })).toBeNull();
    expect(performance.now() - began).toBeLessThan(5000);
  });

  it("finds nothing when the text is gone", () => {
    const index = page("<p>a</p><p>b</p>");
    expect(locate(index, { quote: { start: "gone" } })).toBeNull();
    expect(locate(index, {})).toBeNull();
  });

  it("takes a selection that starts and ends in elements, not in text", () => {
    const index = page("<div><p>a b</p><p>c d</p></div><p>e</p>");
    const range = document.createRange();
    range.selectNodeContents(document.querySelector("div")!);
    expect(describeRange(index, range)).toMatchObject({ text: "a b\nc d" });
  });

  it("ignores a selection without text", () => {
    const index = page("<p>a</p><img>");
    const range = document.createRange();
    range.selectNode(document.querySelector("img")!);
    expect(describeRange(index, range)).toBeNull();
  });
});
