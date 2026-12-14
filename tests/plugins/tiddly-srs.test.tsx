import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twGetTiddler, twPutTiddler } from "../../src/lib/api";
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
    await waitFor(() => expect(tw.wiki.getTiddlerText("Geography")).toContain("What is the capital"), { timeout: 10000 });
    await user.click(await iframeQueries.findByRole("button", { name: "Check again" }));
    await iframeQueries.findByText("All caught up");
    expect(iframeQueries.queryByText("What is the capital of France?")).toBeNull();
  }, 20000);
});
