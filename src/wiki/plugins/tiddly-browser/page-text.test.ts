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

  it("reads an SVG page, one line for each text element", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><text>Jan</text><text>Feb <tspan>cold</tspan></text></svg>`;
    const { documentElement } = new DOMParser().parseFromString(svg, "image/svg+xml");
    expect(indexPage(documentElement).text).toBe("Jan\nFeb cold");
  });

  it("is empty for an empty page", () => {
    const index = page("");
    expect(index.text).toBe("");
    expect(locate(index, { quote: { start: "a" } })).toBeNull();
  });
});

describe("quoted code", () => {
  const whole = (selector: string) => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector(selector)!);
    return range;
  };
  const blocks = (html: string, selector = "div") => {
    const index = page(`<div>${html}</div>`);
    return describeRange(index, whole(selector))?.blocks;
  };

  it("is kept as written, apart from the text around it", () => {
    const code = "def f(x):\n    y = x  +  1\n\n    return y";
    expect(blocks(`<p>Try  this:</p>\n  <pre>${code}\n</pre>\n  <p>Done.</p>`)).toEqual([
      { text: "Try this:", isCode: false },
      { text: code, isCode: true },
      { text: "Done.", isCode: false },
    ]);
  });

  it("keeps the indent of its first line, but not from the middle of a line", () => {
    const index = page("<pre>if a:\n    b = 1\n    c = 2</pre>");
    expect(describeRange(index, at(index, "b = 1\nc"))?.blocks).toEqual([{ text: "    b = 1\n    c", isCode: true }]);
    expect(describeRange(index, at(index, "1\nc = 2"))?.blocks).toEqual([{ text: "1\n    c = 2", isCode: true }]);
  });

  it("has one line for each line that a highlighter draws", () => {
    const spans = "<span>a:<br></span><span>    <b>b</b><br></span><span><br></span><span>c<br></span>";
    expect(blocks(`<pre>${spans}</pre>`)).toEqual([{ text: "a:\n    b\n\nc", isCode: true }]);
    expect(blocks("<pre><div>a</div><div>&nbsp;&nbsp;b</div></pre>")).toEqual([{ text: "a\n  b", isCode: true }]);
  });

  it.each([
    ["a space", "<div> </div>", "\n"],
    ["a line break", "<div><br></div>", "\n"],
    ["two of them", "<div> </div><div> </div>", "\n\n"],
    ["nothing, which takes no height", "<div></div>", ""],
  ])("keeps a blank line that is a block of its own with %s", (_, blank, lines) => {
    expect(blocks(`<pre><div>a:</div>${blank}<div>  b</div></pre>`)).toEqual([
      { text: `a:\n${lines}  b`, isCode: true },
    ]);
  });

  it("stays in two blocks when it was in two", () => {
    expect(blocks("<pre>a</pre><pre>b</pre>")).toEqual([
      { text: "a", isCode: true },
      { text: "b", isCode: true },
    ]);
  });

  it("is not there for text without code, and matching still ignores the spacing", () => {
    expect(blocks("<p>a</p><p>b</p>")).toBeUndefined();
    const index = page("<pre>x  =  1\n    y</pre>");
    expect(locate(index, { quote: { start: "x = 1", end: "y" } })?.toString()).toBe("x  =  1\n    y");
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

  const shop = (name: string) =>
    `<h2>${name}</h2><p>Offers</p><ul><li>Blue mug 😀</li><li>Price 5</li><li>In stock</li></ul>`;
  const footer = "<p>Ask at the desk</p>";

  it("goes back over more lines until a passage in repeated blocks is the one selected", () => {
    const index = page(shop("North") + shop("South") + shop("West") + shop("East") + footer);
    for (const nth of [1, 2]) {
      const range = at(index, "Price 5", nth);
      const { place } = roundTrip(index, range);
      const ref = parseRef(buildRef({ url: "https://e.com/", quote: place.quote }))!;
      expect(ref.quote).toEqual(JSON.parse(JSON.stringify(place.quote)));
      expect(locate(index, ref)?.startContainer).toBe(range.startContainer);
      expect(place.quote.prefix!.length).toBeLessThanOrEqual(300);
    }
  });

  it("does not cut a character in two when it goes back over more lines", () => {
    const after = "<p>zz</p>".repeat(120);
    const block = (name: string) => `<p>${name}</p><p>${"😀".repeat(100)}</p><p>x</p><p>Yes</p>${after}`;
    const index = page(block("A") + block("B") + block("C"));
    const range = at(index, "Yes", 1);
    const { place } = roundTrip(index, range);
    expect(place.quote.prefix).toMatch(/^(B )?(😀)+ x$/u);
    expect(locate(index, { quote: place.quote })?.startContainer).toBe(range.startContainer);
  });

  it("goes on over the lines after a passage when those before it are all the same", () => {
    const same = "<p>again</p>".repeat(200);
    const index = page(`${same}<p>Yes</p>${same}<p>Yes</p><p>again</p><p>the end</p>`);
    const range = at(index, "Yes", 1);
    const { place } = roundTrip(index, range);
    expect(place.quote).toEqual({ prefix: "again", start: "Yes", suffix: "again the end" });
    expect(locate(index, { quote: place.quote })?.startContainer).toBe(range.startContainer);
  });

  it("keeps the short reference when no context up to the cap tells the passage apart", () => {
    const index = page("<p>same row</p>".repeat(200));
    expect(describeRange(index, at(index, "same row", 100))?.quote).toEqual({
      prefix: "same row",
      start: "same row",
      suffix: "same row",
    });
  });

  it("stays quick on 10,000 identical rows", () => {
    const rows = "same row\n".repeat(10_000);
    const text = `${rows}end`;
    const ranged = (start: number): [number, number] => [start, start + 8];
    const index = {
      text,
      code: [],
      offsetOf: (_: Node, offset: number) => offset,
    } as unknown as ReturnType<typeof indexPage>;
    const began = performance.now();
    for (const row of [5000, 9995]) {
      const [start, end] = ranged(row * 9);
      const range = { startOffset: start, endOffset: end } as Range;
      expect(describeRange(index, range)?.quote.start).toBe("same row");
    }
    expect(performance.now() - began).toBeLessThan(2000);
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
