import { describe, expect, it } from "vitest";

import { durableIdFor, FLASHCARD_FIELD, ID_FIELD, newCardId, parseCards, withCardId } from "./cards";

describe("cards: parsing flashcards out of tiddlers", () => {
  it("reads one card per `question :: answer` line", () => {
    const cards = parseCards("Geography", {
      text: "Intro line\nCapital of France :: Paris\nCapital of Japan  ::  Tokyo",
    });
    expect(cards.map(({ question, answer }) => [question, answer])).toEqual([
      ["Capital of France", "Paris"],
      ["Capital of Japan", "Tokyo"],
    ]);
    expect(cards.every((card) => card.source === "Geography")).toBe(true);
  });

  it("reads a definition-list card: `; question` then one or more `: answer` lines", () => {
    const cards = parseCards("Bio", {
      text: "Intro\n\n; What does ATP do?\n: Stores energy\n: for the cell\n\nUnrelated",
    });
    expect(cards).toHaveLength(1);
    expect(cards[0]?.question).toBe("What does ATP do?");
    expect(cards[0]?.answer).toBe("Stores energy\n\nfor the cell");
  });

  it("skips a definition term with no answer lines", () => {
    expect(parseCards("Bio", { text: "; Lonely term\n\nText" })).toEqual([]);
  });

  it("ignores lines inside code fences and lines with an empty side", () => {
    const text = "```\na :: b\n```\n:: no question\nno answer ::\n";
    expect(parseCards("Code", { text })).toEqual([]);
  });

  it("needs spaces around :: so URLs and code like std::vector are not cards", () => {
    expect(parseCards("Links", { text: "See https://example.com\nstd::vector is a type\nJapan::Tokyo" })).toEqual([]);
  });

  it(`turns a whole tiddler into one card when ${FLASHCARD_FIELD} is yes`, () => {
    const [card] = parseCards("Mitochondria", { text: "Powerhouse of the cell", [FLASHCARD_FIELD]: "yes" });
    expect(card).toMatchObject({
      source: "Mitochondria",
      kind: "note",
      question: "Mitochondria",
      answer: "Powerhouse of the cell",
    });
  });

  it.each(["application/json", "application/vnd.excalidraw+json", "application/javascript", "text/css"])(
    "finds no cards in a %s tiddler",
    (type) => {
      expect(parseCards("Data", { type, text: '"label": "input :: output"' })).toEqual([]);
      expect(parseCards("Data", { type, text: "Body", [FLASHCARD_FIELD]: "yes" })).toEqual([]);
    },
  );

  it.each(["", "text/vnd.tiddlywiki", "text/x-markdown", "text/markdown", "text/plain", "text/x-org"])(
    "reads cards in a note of type %j",
    (type) => {
      expect(parseCards("Note", { type, text: "a :: b" })).toHaveLength(1);
    },
  );

  it("finds no cards in an empty tiddler", () => {
    expect(parseCards("Empty", {})).toEqual([]);
  });
});

describe("cards: durable ids", () => {
  it("gives a card without a marker a provisional id", () => {
    const [card] = parseCards("Geo", { text: "Capital of France :: Paris" });
    expect(card?.durable).toBe(false);
    expect(card?.id).toMatch(/^p[0-9a-z]+$/);
  });

  it("reads the id from a hidden marker and leaves the marker out of the card", () => {
    const [card] = parseCards("Geo", { text: "Capital of France :: Paris <!--srs:k3x9a2-->" });
    expect(card).toMatchObject({ id: "k3x9a2", durable: true, question: "Capital of France", answer: "Paris" });
  });

  it("keeps the id when the question and answer are both rewritten", () => {
    const [card] = parseCards("Geo", { text: "What is France's capital? :: Paris, on the Seine <!--srs:k3x9a2-->" });
    expect(card?.id).toBe("k3x9a2");
  });

  it("keeps a definition card's id on its term line", () => {
    const [card] = parseCards("Bio", { text: "; What does ATP do? <!--srs:atp1-->\n: Stores energy" });
    expect(card).toMatchObject({ id: "atp1", question: "What does ATP do?" });
  });

  it(`reads a whole-tiddler card's id from the ${ID_FIELD} field`, () => {
    const [card] = parseCards("Cell", { text: "Body", [FLASHCARD_FIELD]: "yes", [ID_FIELD]: "cell9" });
    expect(card).toMatchObject({ id: "cell9", durable: true });
  });

  it("keeps the id when text is typed after the marker", () => {
    const [inline] = parseCards("Geo", { text: "Capital of France :: Paris <!--srs:k3x9a2-->, on the Seine" });
    expect(inline).toMatchObject({ id: "k3x9a2", durable: true, answer: "Paris, on the Seine" });
    const [term] = parseCards("Bio", { text: "; What does <!--srs:atp1--> ATP do?\n: Stores energy" });
    expect(term).toMatchObject({ id: "atp1", question: "What does ATP do?" });
    const [cloze] = parseCards("Cell", { text: "{{c1::ATP}} <!--srs:cell7--> is made here" });
    expect(cloze).toMatchObject({
      id: "cell7-c1",
      answer: '<span class="tiddly-cloze-answer">ATP</span> is made here',
    });
  });

  it("reads the marker at the end of a definition's answer, where an earlier Anki import put it", () => {
    const [card] = parseCards("Art", { text: "; Primary colours\n: red\n: blue <!--srs:aa-->" });
    expect(card).toMatchObject({ id: "aa", durable: true, answer: "red\n\nblue" });
  });

  it("takes the first of two markers on a line and writes one back at the end", () => {
    const fields = { text: "A :: B <!--srs:old1--> c <!--srs:new2-->" };
    const [card] = parseCards("Geo", fields);
    expect(card).toMatchObject({ id: "old1", answer: "B c" });
    expect(withCardId(fields, card!, "old1").text).toBe("A :: B c <!--srs:old1-->");
  });

  it("leaves a marker quoted as code alone", () => {
    const [card] = parseCards("Doc", { text: "What marks a card? :: `<!--srs:id-->`" });
    expect(card).toMatchObject({ durable: false, answer: "`<!--srs:id-->`" });
  });

  it("writes a marker onto the card's own line and nowhere else", () => {
    const fields = { text: "Intro\nCapital of France :: Paris\nCapital of Japan :: Tokyo" };
    const [, japan] = parseCards("Geo", fields);
    const updated = withCardId(fields, japan!, "jp1");
    expect(updated.text).toBe("Intro\nCapital of France :: Paris\nCapital of Japan :: Tokyo <!--srs:jp1-->");
    expect(parseCards("Geo", updated).map((card) => card.durable)).toEqual([false, true]);
  });

  it.each([
    ["| Capital of France :: Paris |", "| Capital of France :: Paris <!--srs:fr1--> |"],
    ["|{{c1::Paris}}|France|", "|{{c1::Paris}}|France <!--srs:fr1-->|"],
    ["|Term :: Meaning|h", "|Term :: Meaning <!--srs:fr1-->|h"],
    ["|a :: b|<|~|", "|a :: b <!--srs:fr1-->|<|~|"],
    ["Capital of Peru :: Lima  ", "Capital of Peru :: Lima <!--srs:fr1-->  "],
    ["slash :: one\\", "slash :: one <!--srs:fr1-->\\"],
    ["a literal :: back\\\\", "a literal :: back\\\\ <!--srs:fr1-->"],
    ["Escape char :: \\", "Escape char :: <!--srs:fr1--> \\"],
    ["Logical OR in JS :: ||", "Logical OR in JS :: || <!--srs:fr1-->"],
    ["Absolute value :: |x|", "Absolute value :: |x| <!--srs:fr1-->"],
    ["> |a :: b|", "> |a :: b <!--srs:fr1-->|"],
  ])("keeps the end of the line %j when it writes a marker", (text, marked) => {
    const [card] = parseCards("Note", { text });
    const updated = withCardId({ text }, card!, "fr1");
    expect(updated.text).toBe(marked);
    const [again] = parseCards("Note", updated);
    expect(again).toMatchObject({ durable: true, question: card!.question, answer: card!.answer });
  });

  it("writes a whole-tiddler card's id into its field", () => {
    const fields = { text: "Body", [FLASHCARD_FIELD]: "yes" };
    const [card] = parseCards("Cell", fields);
    expect(withCardId(fields, card!, "cell9")).toEqual({ ...fields, [ID_FIELD]: "cell9" });
  });

  it("makes new ids that are short, lowercase and distinct", () => {
    const ids = new Set(Array.from({ length: 200 }, () => newCardId()));
    expect(ids.size).toBe(200);
    expect([...ids].every((id) => /^[0-9a-z]{8,}$/.test(id))).toBe(true);
  });
});

describe("cards: cloze deletions", () => {
  const text = "The {{c1::mitochondria}} makes {{c2::ATP}} for the cell.";

  it("makes one card per cloze number on a line", () => {
    const cards = parseCards("Cell", { text });
    expect(cards.map((card) => [card.kind, card.clozeNumber])).toEqual([
      ["cloze", 1],
      ["cloze", 2],
    ]);
    expect(cards[0]?.question).toBe('The <span class="tiddly-cloze-blank">[...]</span> makes ATP for the cell.');
    expect(cards[0]?.answer).toBe('The <span class="tiddly-cloze-answer">mitochondria</span> makes ATP for the cell.');
  });

  it("gives each cloze card on a marked line its own durable id", () => {
    const cards = parseCards("Cell", { text: `${text} <!--srs:cell7-->` });
    expect(cards.map((card) => card.id)).toEqual(["cell7-c1", "cell7-c2"]);
    expect(cards.every((card) => card.durable)).toBe(true);
  });

  it("gives unmarked cloze cards on one line different provisional ids", () => {
    const [first, second] = parseCards("Cell", { text });
    expect(first?.id).not.toBe(second?.id);
  });

  it("marks the line once and returns the card's own id", () => {
    const [, second] = parseCards("Cell", { text });
    const updated = withCardId({ text }, second!, "cell7");
    expect(updated.text).toBe(`${text} <!--srs:cell7-->`);
    expect(durableIdFor(second!, "cell7")).toBe("cell7-c2");
  });

  it.each(["text/vnd.tiddlywiki", "text/x-markdown"])(
    "shows an Anki cloze's back extra with the answer (%s)",
    (type) => {
      const note = { type, text: `${text} <!--srs:a1-->\n\nBack extra\n\nSecond line`, "anki-note-id": "1" };
      for (const card of parseCards("Cell", note)) {
        expect(card.answer).toMatch(/makes .*for the cell\.\n\nBack extra\n\nSecond line$/);
        expect(card.question).not.toContain("Back extra");
      }
      expect(parseCards("Cell", { ...note, "anki-note-id": undefined })[0]?.answer).not.toContain("Back extra");
    },
  );

  it("stops an Anki cloze's back extra before another cloze line", () => {
    const note = { text: "{{c1::A}}\n\nExtra <!--srs:x-->\n\n{{c1::B}}", "anki-note-id": "1" };
    expect(parseCards("Note", note)[0]?.answer).toBe('<span class="tiddly-cloze-answer">A</span>\n\nExtra');
  });

  it("does not also read a cloze line as a question :: answer card", () => {
    expect(parseCards("Note", { text: "{{c1::A}} :: B" }).map((card) => card.kind)).toEqual(["cloze"]);
  });
});

describe("cards: text that only looks like a card", () => {
  const found = (text: string, type = "text/vnd.tiddlywiki") =>
    parseCards("Note", { type, text }).map(({ question }) => question);

  it.each([
    "`a :: b` is code",
    "``a ` :: b`` is code",
    "```inline :: code```",
    "````\n```\nfenced :: inside\n```\n````",
    "~~~~\n~~~\nfenced :: inside\n~~~~",
    "<!-- note :: hidden -->",
    "<!--\nnote :: hidden\n-->",
    "<pre>x :: Int</pre>",
    "<pre>\nx :: Int\n</pre>",
    "$$$text/plain\nk :: v\n$$$",
    "see [[Title :: with colons]]",
    "[ext[doc :: page|https://example.com]]",
    "[doc :: page](https://example.com)",
  ])("finds no card in %j", (text) => {
    expect(found(text)).toEqual([]);
    expect(found(text, "text/x-markdown")).toEqual([]);
  });

  it("skips headings and Markdown indented code, by note type", () => {
    expect(found("! Heading :: not a card")).toEqual([]);
    expect(found("## Heading :: not a card", "text/x-markdown")).toEqual([]);
    expect(found("Intro\n\n    x :: Int\n\n\ty :: Int", "text/markdown")).toEqual([]);
    expect(found("# numbered :: item\n\n    indented :: wikitext")).toEqual(["# numbered", "indented"]);
  });

  it("still reads cards around them", () => {
    const text = "- item\n\n    in a list :: yes\n    - nested :: yes\nsee [[a]] :: `b :: c`\n";
    expect(found(text, "text/x-markdown")).toEqual(["in a list", "- nested", "see [[a]]"]);
    expect(found("x <!-- y\n--> after :: yes\nA stray <!-- :: opener")).toEqual(["--> after", "A stray <!--"]);
    const [card] = parseCards("Note", { text: "Q `a :: b` :: A `c :: d`" });
    expect(card).toMatchObject({
      question: "Q `a :: b`",
      answer: "A `c :: d`",
    });
  });

  it("reads the same card after it gets its marker", () => {
    const fields = { text: "Signature :: `x :: Int`" };
    const [card] = parseCards("Note", fields);
    const [again] = parseCards("Note", withCardId(fields, card!, "c1"));
    expect(again).toMatchObject({ id: "c1", question: "Signature", answer: "`x :: Int`" });
  });

  it("writes a marker before a comment that goes on to later lines", () => {
    const fields = { text: "a :: b <!-- todo\nlater\n-->" };
    const [card] = parseCards("Note", fields);
    expect(card).toMatchObject({ question: "a", answer: "b" });
    expect(withCardId(fields, card!, "c1").text).toBe("a :: b <!--srs:c1--> <!-- todo\nlater\n-->");
  });

  it.each(["## a :: b <!--srs:old-->", "`a :: b` <!--srs:old-->", "<!--\na :: b <!--srs:old-->\n-->"])(
    "keeps a card that already has a marker: %j",
    (text) => {
      expect(parseCards("Note", { type: "text/x-markdown", text })).toMatchObject([{ id: "old", durable: true }]);
    },
  );

  it.each([
    "; Capital of Japan\n\n: Tokyo",
    "; Capital of Japan\n<br>\n: Tokyo",
    "; Capital of Japan<br>\n: Tokyo",
    "; Capital of Japan<br />: Tokyo",
    "; Capital of Japan\\\n: Tokyo",
  ])("reads the definition %j", (text) => {
    const [card] = parseCards("Note", { text });
    expect(card).toMatchObject({
      question: "Capital of Japan",
      answer: "Tokyo",
      line: 0,
    });
    expect(parseCards("Note", withCardId({ text }, card!, "jp"))).toMatchObject([{ id: "jp", answer: "Tokyo" }]);
  });

  it.each([
    "Run `git {{c1::rebase}}` to replay commits",
    "`{{c1::ls -la}}`",
    "[{{c1::Paris}}](https://x.org) is the capital",
    "[[{{c1::Paris}}|Paris]]",
  ])("makes a cloze card from code or link text: %j", (text) => {
    expect(parseCards("Note", { text })).toMatchObject([{ kind: "cloze" }]);
    expect(parseCards("Note", { type: "text/x-markdown", text })).toMatchObject([{ kind: "cloze" }]);
  });

  const ids = (text: string) => parseCards("Note", { text }).map(({ id }) => id);

  it.each(["{{c1::Rebase}} is `git {{c2::rebase}}` <!--srs:abc-->", "{{c1::a}} <!-- {{c2::b}} --> <!--srs:abc-->"])(
    "keeps every cloze of a marked line: %j",
    (text) => {
      expect(ids(text)).toEqual(["abc-c1", "abc-c2"]);
    },
  );

  it("leaves a reviewed card on a ':' line after a blank line as it was", () => {
    expect(ids("; Energy\n\n: The {{c1::ATP}} molecule <!--srs:k1-->")).toEqual(["k1-c1"]);
    expect(ids("; Energy\n\n: ATP :: energy <!--srs:k2-->\n\n: ADP :: less <!--srs:k3-->")).toEqual(["k2", "k3"]);
    expect(ids("; Energy\n: fuel\n<br>\n: `a :: b` <!--srs:k4-->")).toEqual([expect.stringMatching(/^p/), "k4"]);
    const made = expect.stringMatching(/^p/);
    expect(ids("; Energy\n\n: intro\n: The {{c1::ATP}} molecule <!--srs:k5-->")).toEqual([made, "k5-c1"]);
    for (const before of ["\n\n: plain", "\n<br>\n: plain", "\n\n: {{c1::ATP}} unreviewed"])
      expect(ids(`; Energy${before}\n: ADP :: less <!--srs:k6-->`)).toEqual([made, "k6"]);
  });

  it("reads answers with blank lines between them", () => {
    const [card] = parseCards("Note", {
      text: "; Colours\n\n: red\n\n: blue <!--srs:aa-->\n\nMore",
    });
    expect(card).toMatchObject({ id: "aa", answer: "red\n\nblue", line: 0 });
  });
});

describe("cards: outline lines", () => {
  const line = { "outline-parent": "", text: "" };

  it("reads a `question :: answer` title of an outline line, and keeps its id in the id field", () => {
    const title = "Capital of Chile :: Santiago";
    const [card] = parseCards(title, line);
    expect(card).toMatchObject({ kind: "outline", question: "Capital of Chile", answer: "Santiago", durable: false });
    const marked = withCardId({ title, ...line }, card!, "abc");
    expect(marked).toEqual({ title, ...line, [ID_FIELD]: "abc" });
    expect(parseCards(title, marked)[0]).toMatchObject({ id: "abc", durable: true });
  });

  it.each([
    ["a note without outline-parent", "a :: b", { text: "" }],
    ["a line whose page has text", "a :: b", { ...line, text: "Body" }],
    ["a title with :: in code", "`a :: b`", line],
  ])("finds no card in the title of %s", (_name, title, fields) => {
    expect(parseCards(title, fields)).toEqual([]);
  });
});
