import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twPutTiddler } from "../../src/lib/api";
import { cardId } from "../../src/wiki/plugins/tiddly-srs/cards";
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
    const { iframeQueries, user } = await wiki.open();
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

    const id = cardId("Geography", "Capital of France");
    const statePath = join(wiki.tiddlersDir, `$__srs_state_${id}.tid`);
    await waitFor(() => {
      const state = readFileSync(statePath, "utf8");
      expect(state).toContain("srs-source: Geography");
      expect(state).toContain("srs-phase: learning");
    });
    const logName = wiki.listTidBasenames().find((name) => name.startsWith("$__srs_log_"));
    expect(readFileSync(join(wiki.tiddlersDir, logName ?? "missing"), "utf8")).toContain(`"cardId":"${id}"`);
  }, 20000);
});
