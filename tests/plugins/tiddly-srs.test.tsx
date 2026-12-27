import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../../src/App";
import { twGetTiddler, twPutTiddler } from "../../src/lib/api";
import { startFakeAnki } from "../fake-anki";
import { TestWiki } from "../test-utils";

/* Reviewing a flashcard from the Review view writes its schedule and a log line to disk. */
describe("flashcard review", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("shows a due card, reveals the answer and saves the grade", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: { wiki: { getTiddlerText(title: string): string | undefined } } }).$tw;
    await twPutTiddler("Geography", { text: "Capital of France :: Paris" });

    const reviewButton = await iframeQueries.findByRole("button", { name: "Review view" });
    await waitFor(() => expect(reviewButton.parentElement?.textContent).toContain("1"));
    await user.click(reviewButton);
    await iframeQueries.findByText("Capital of France");
    expect(iframeQueries.queryByText("Paris")).toBeNull();

    await user.click(await iframeQueries.findByRole("button", { name: /Show answer/ }));
    await iframeQueries.findByText("Paris");
    await user.click(await iframeQueries.findByRole("button", { name: /^Good/ }));
    await iframeQueries.findByText("All caught up");

    const marked = await waitFor(async () => {
      const text = String((await twGetTiddler("Geography"))?.text ?? "");
      expect(text).toMatch(/^Capital of France :: Paris <!--srs:[0-9a-z]+-->$/);
      return text;
    });
    const id = /<!--srs:([0-9a-z]+)-->/.exec(marked)![1]!;
    await waitFor(() => {
      const state = readFileSync(join(wiki!.tiddlersDir, `$__srs_state_${id}.tid`), "utf8");
      expect(state).toContain("srs-source: Geography");
      expect(state).toContain("srs-phase: learning");
    });
    const logName = wiki.listTidBasenames().find((name) => name.startsWith("$__srs_log_"));
    expect(readFileSync(join(wiki.tiddlersDir, logName ?? "missing"), "utf8")).toContain(`"cardId":"${id}"`);

    await twPutTiddler("Geography", { text: `What is the capital of France? :: Paris <!--srs:${id}-->` });
    iframeWin.postMessage({ type: "tiddly:window-focused" }, "*");
    await waitFor(() => expect(tw.wiki.getTiddlerText("Geography")).toContain("What is the capital"), {
      timeout: 10000,
    });
    await user.click(await iframeQueries.findByRole("button", { name: "Check again" }));
    await iframeQueries.findByText("All caught up");
    expect(iframeQueries.queryByText("What is the capital of France?")).toBeNull();
  });

  it("leaves data notes alone and shows a card's source text when it cannot be rendered", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeQueries, iframeWin, user } = await wiki.open();
    const tw = (
      iframeWin as unknown as {
        $tw: { wiki: { tiddlerExists(title: string): boolean; renderText(...args: string[]): string } };
      }
    ).$tw;
    const drawing = '{"elements":[{"type":"text","text":"input :: output"}]}';
    await twPutTiddler("Sketch", { text: drawing, type: "application/vnd.excalidraw+json" } as never);
    await twPutTiddler("Geography", { text: "Capital of <France> :: Paris" });
    await waitFor(() => expect(tw.wiki.tiddlerExists("Sketch") && tw.wiki.tiddlerExists("Geography")).toBe(true));
    tw.wiki.renderText = () => {
      throw new Error("widget failed");
    };

    await user.click(await iframeQueries.findByRole("button", { name: "Review view" }));
    await waitFor(() =>
      expect(iframeBody.querySelector(".tiddly-srs-question")?.textContent).toBe("Capital of <France>"),
    );
    expect(iframeBody.querySelector(".tiddly-srs-review")?.textContent).toContain("1 due");
  }, 30000);

  it.each([
    ["text/vnd.tiddlywiki", '<a href="http://example.invalid/x">source</a>'],
    ["text/x-markdown", "[source](http://example.invalid/x)"],
  ])(
    "fills in a %s note's title and fields, and opens its web links outside the app",
    async (type, link) => {
      render(<App />);
      wiki = new TestWiki();
      const { iframeBody, iframeQueries, iframeWin, user } = await wiki.open();
      const win = iframeWin as unknown as {
        $tw: { wiki: { tiddlerExists(title: string): boolean } };
        __TW_TAURI_BRIDGE__: { open_url(url: string): void };
      };
      const opened = vi.fn();
      win.__TW_TAURI_BRIDGE__.open_url = opened;
      const text = `${link} on <<currentTiddler>> :: {{!!capital}}`;
      await twPutTiddler("France", { text, type, capital: "Paris" } as never);
      await waitFor(() => expect(win.$tw.wiki.tiddlerExists("France")).toBe(true));

      await user.click(await iframeQueries.findByRole("button", { name: "Review view" }));
      const anchor = await iframeQueries.findByRole("link", { name: "source" });
      expect(iframeBody.querySelector(".tiddly-srs-question")?.textContent).toContain("on France");
      expect(fireEvent.click(anchor)).toBe(false);
      expect(opened).toHaveBeenCalledWith("http://example.invalid/x");
      await user.click(iframeQueries.getByRole("button", { name: /Show answer/ }));
      expect(iframeBody.querySelector(".tiddly-srs-answer")?.textContent).toContain("Paris");
    },
    30000,
  );

  it("keeps the words of cloze deletions while Flashcards is off", async () => {
    render(<App />);
    wiki = new TestWiki();
    const off = encodeURIComponent('["$:/plugins/tiddly-srs"]');
    const { iframeWin } = await wiki.open({ search: `?disabledPlugins=${off}` });
    const tw = (iframeWin as unknown as { $tw: { wiki: { renderText(...args: string[]): string } } }).$tw;

    for (const type of ["text/vnd.tiddlywiki", "text/x-markdown"]) {
      expect(tw.wiki.renderText("text/html", type, "The {{c1::Nile}} is long")).toContain(
        '<span class="tiddly-cloze">Nile</span> is long',
      );
      for (const text of ["{{c1::Paris}}", "Capital?\n\n{{c1::Paris}}\n\nDone", "{{c1::Paris}}\r\nDone"])
        expect(tw.wiki.renderText("text/html", type, text)).toContain('<p><span class="tiddly-cloze">Paris</span>');
    }
  }, 30000);

  it("reads links and formatting inside a cloze, so backlinks and rename see them", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin } = await wiki.open();
    const tw = (
      iframeWin as unknown as {
        $tw: {
          wiki: {
            addTiddler(fields: object): void;
            getTiddlerText(title: string): string;
            getTiddlerBacklinks(title: string): string[];
            relinkTiddler(from: string, to: string): void;
            renderText(...args: string[]): string;
          };
        };
      }
    ).$tw;
    for (const [type, wet] of [
      ["text/vnd.tiddlywiki", "''wet''"],
      ["text/x-markdown", "**wet**"],
    ] as const) {
      const cloze = `{{c1::${wet} [[the city|Paris]]::a|b}}`;
      for (const text of [`A ${cloze} day`, `${cloze} day`, cloze]) {
        const html = tw.wiki.renderText("text/html", type, text);
        expect(html).toContain('<span class="tiddly-cloze" title="a|b"><strong>wet</strong> <a');
        expect(html).toContain(">the city</a></span>");
        expect(html).not.toContain("{{");
      }
    }
    expect(tw.wiki.renderText("text/html", "text/vnd.tiddlywiki", "{{c1::a ''b}} and ''c''")).toContain(
      "</span> and <strong>c</strong>",
    );

    tw.wiki.addTiddler({ title: "Paris", text: "" });
    tw.wiki.addTiddler({ title: "Wiki", text: "See {{c1::[[Paris]]}}, {{c2::[[the city|Paris]]}}." });
    tw.wiki.addTiddler({ title: "Md", type: "text/x-markdown", text: "{{c1::[[Paris]]}} {{c2::[city](#Paris)}}" });
    expect(tw.wiki.getTiddlerBacklinks("Paris").sort()).toEqual(["Md", "Wiki"]);
    tw.wiki.relinkTiddler("Paris", "Lyon");
    expect(tw.wiki.getTiddlerText("Wiki")).toBe("See {{c1::[[Lyon]]}}, {{c2::[[the city|Lyon]]}}.");
    expect(tw.wiki.getTiddlerText("Md")).toBe("{{c1::[[Lyon]]}} {{c2::[city](<#Lyon>)}}");

    let from = "Lyon";
    tw.wiki.addTiddler({
      title: "Wiki",
      text: "[[Lyon]] and {{c1::[[Lyon]]::a city}}",
    });
    tw.wiki.addTiddler({
      title: "Md",
      type: "text/x-markdown",
      text: "[[Lyon]] {{c1::[[Lyon]]}} {{c2::[city](#Lyon)}}",
    });
    for (const to of ["std::vector", "a}}b", "Nice"]) {
      tw.wiki.addTiddler({ title: from, text: "" });
      tw.wiki.relinkTiddler(from, to);
      expect(tw.wiki.getTiddlerText("Wiki")).toBe(`[[${to}]] and {{c1::[[${to}]]::a city}}`);
      expect(tw.wiki.getTiddlerText("Md")).toBe(`[[${to}]] {{c1::[[${to}]]}} {{c2::[city](<#${to}>)}}`);
      expect(tw.wiki.getTiddlerBacklinks(to).sort()).toEqual(["Md", "Wiki"]);
      for (const title of ["Wiki", "Md"]) {
        const type = title === "Md" ? "text/x-markdown" : "text/vnd.tiddlywiki";
        const html = tw.wiki.renderText("text/html", type, tw.wiki.getTiddlerText(title));
        expect(html.match(/<span class="tiddly-cloze"[^>]*><a [^>]*>[^<]*<\/a><\/span>/g)).toHaveLength(
          title === "Md" ? 2 : 1,
        );
      }
      from = to;
    }
  }, 30000);

  it.each(["text/vnd.tiddlywiki", "text/x-markdown"])(
    "renders and asks cloze deletions in a %s note",
    async (type) => {
      render(<App />);
      wiki = new TestWiki();
      const { iframeBody, iframeQueries, iframeWin, user } = await wiki.open();
      const tw = (
        iframeWin as unknown as {
          $tw: {
            wiki: {
              tiddlerExists(title: string): boolean;
              renderText(output: string, type: string, text: string): string;
            };
          };
        }
      ).$tw;
      await twPutTiddler("Cell", { text: "{{c1::Mitochondria}} make {{c2::ATP::a molecule}}.", type } as never);
      await waitFor(() => expect(tw.wiki.tiddlerExists("Cell")).toBe(true));

      expect(
        tw.wiki.renderText("text/html", "text/vnd.tiddlywiki", "The {{c1::mitochondria::organelle}} works"),
      ).toContain('<span class="tiddly-cloze" title="organelle">mitochondria</span>');
      expect(tw.wiki.renderText("text/html", "text/x-markdown", "The {{c1::cell}} works")).toContain(
        "cell</span> works",
      );

      await user.click(await iframeQueries.findByRole("button", { name: "Review view" }));
      await waitFor(() =>
        expect(iframeBody.querySelector(".tiddly-srs-question")?.textContent?.trim()).toBe("[...] make ATP."),
      );
      await user.keyboard(" ");
      await waitFor(() =>
        expect(iframeBody.querySelector(".tiddly-srs-answer .tiddly-cloze-answer")?.textContent).toBe("Mitochondria"),
      );
      await user.keyboard("3");
      await waitFor(() =>
        expect(iframeBody.querySelector(".tiddly-srs-question")?.textContent?.trim()).toBe(
          "Mitochondria make [a molecule].",
        ),
      );

      await waitFor(async () => {
        expect(String((await twGetTiddler("Cell"))?.text ?? "")).toMatch(/<!--srs:[0-9a-z]+-->$/);
      });
    },
    30000,
  );

  it("reviews one filter deck at a time and shows due cards on Home", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeQueries, iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: { wiki: { tiddlerExists(title: string): boolean } } }).$tw;
    await twPutTiddler("Spanish", { text: "perro :: dog\ngato :: cat", tags: "Language" } as never);
    await twPutTiddler("Geography", { text: "Capital of France :: Paris" });
    await waitFor(() => expect(tw.wiki.tiddlerExists("Spanish") && tw.wiki.tiddlerExists("Geography")).toBe(true));

    await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
    const tile = await waitFor(() => {
      const element = iframeBody.querySelector(".tiddly-srs-home");
      expect(element?.textContent).toContain("3 due");
      return element as HTMLElement;
    });
    await user.click(within(tile).getByRole("button", { name: "Start review" }));

    await iframeQueries.findByRole("button", { name: /All cards/ });
    await user.click(await iframeQueries.findByRole("button", { name: "New deck" }));
    await user.type(await iframeQueries.findByLabelText("Deck name", { selector: "input" }), "Languages");
    await user.type(await iframeQueries.findByLabelText("Filter", { selector: "input" }), "[[tag[[Language]]");
    await iframeQueries.findByText("Matches 2 cards in 1 note");
    await user.click(await iframeQueries.findByRole("button", { name: "Save deck" }));

    await user.click(await iframeQueries.findByRole("button", { name: /Languages/ }));
    await waitFor(() => expect(iframeBody.querySelector(".tiddly-srs-question")?.textContent).toBe("perro"));
    expect(iframeBody.querySelector(".tiddly-srs-review")?.textContent).toContain("2 due");

    await waitFor(() => {
      const deck = readFileSync(join(wiki!.tiddlersDir, "$__plugins_tiddly-srs_decks_languages.tid"), "utf8");
      expect(deck).toContain("filter: [tag[Language]]");
    });
  }, 40000);

  it("saves a new deck with the Enter key", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, user } = await wiki.open();

    await user.click(await iframeQueries.findByRole("button", { name: "Review view" }));
    await user.click(await iframeQueries.findByRole("button", { name: "New deck" }));
    await user.type(await iframeQueries.findByLabelText("Deck name", { selector: "input" }), "Languages");
    await user.type(iframeQueries.getByLabelText("Filter", { selector: "input" }), "[[tag[[Language]]{Enter}");

    await iframeQueries.findByRole("button", { name: /Languages/ });
    expect(iframeQueries.queryByText("Save deck")).toBeNull();
  }, 30000);

  it("reviews an Anki deck through AnkiConnect in a sandboxed frame", async () => {
    const anki = await startFakeAnki([
      {
        id: "10",
        deck: "Spanish",
        question: "perro<script>parent.pwned = true</script>",
        answer: "dog",
        queue: "review",
      },
      { id: "11", deck: "Spanish", question: "gato", answer: "cat", queue: "new" },
    ]);
    process.env.TIDDLY_ANKICONNECT_URL = anki.url;
    try {
      render(<App />);
      wiki = new TestWiki();
      const { iframeQueries, user } = await wiki.open();
      await user.click(await iframeQueries.findByRole("button", { name: "Review view" }));
      await user.click(await iframeQueries.findByRole("button", { name: /Anki · Spanish/ }));

      const question = await iframeQueries.findByLabelText("Anki card question");
      expect(question.getAttribute("sandbox")).toBe("");
      expect(question.getAttribute("srcdoc")).toContain("perro");
      await user.click(await iframeQueries.findByRole("button", { name: /Show answer/ }));
      expect((await iframeQueries.findByLabelText("Anki card answer")).getAttribute("srcdoc")).toContain("dog");
      await user.click(await iframeQueries.findByRole("button", { name: /^Good/ }));

      await waitFor(() =>
        expect(iframeQueries.getByLabelText("Anki card question").getAttribute("srcdoc")).toContain("gato"),
      );
      expect(anki.answers).toEqual([{ cardId: "10", rating: "good" }]);
    } finally {
      delete process.env.TIDDLY_ANKICONNECT_URL;
      await anki.close();
    }
  });
});
