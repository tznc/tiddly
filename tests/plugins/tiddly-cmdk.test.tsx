import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twPutTiddler } from "../../src/lib/api";
import { TestWiki, waitForTiddlerSynced } from "../test-utils";

describe("cmdk integration", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("opens command palette and navigates to selected note", async () => {
    render(<App />);
    wiki = new TestWiki();

    const title = "Cmdk Target Note";
    const { iframeQueries, user } = await wiki.open();
    await twPutTiddler(title, { text: "palette target" });

    await user.keyboard("{Meta>}k{/Meta}");
    const searchInput = await iframeQueries.findByPlaceholderText("Search, jump, or run a command…");
    await user.type(searchInput, "Cmdk Target Note");
    const targetItem = await iframeQueries.findByText(title);
    await user.click(targetItem);
    await iframeQueries.findByText(title, { selector: ".tc-title" });
  });

  it("never lists the results of an earlier search under the text typed now", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await wiki.open();
    await twPutTiddler("Garden plan", { text: "beds and paths" });
    await twPutTiddler("Meeting notes", { text: "agenda" });
    iframeWin.postMessage({ type: "tiddly:window-focused" }, "*");
    await waitForTiddlerSynced(iframeWin, "Garden plan");
    await waitForTiddlerSynced(iframeWin, "Meeting notes");
    const bridge = (iframeWin as unknown as { __TW_TAURI_BRIDGE__: { semantic_search: unknown } }).__TW_TAURI_BRIDGE__;
    const searches: string[] = [];
    bridge.semantic_search = (query: string) => {
      searches.push(query);
      if (query !== "garden") return new Promise(() => undefined);
      return Promise.resolve({ results: [{ title: "Garden plan", score: 1, snippet: "", matchKinds: ["title"] }] });
    };

    await user.keyboard("{Meta>}k{/Meta}");
    const searchInput = await iframeQueries.findByPlaceholderText("Search, jump, or run a command…");
    await user.type(searchInput, "garden");
    await iframeQueries.findByLabelText("Match kinds");
    await user.clear(searchInput);
    await user.type(searchInput, "meet");

    expect(iframeQueries.getByRole("option", { name: "Meeting notes" })).toBeTruthy();
    expect(iframeQueries.queryByRole("option", { name: /Garden plan/ })).toBeNull();
    await waitFor(() => expect(searches).toEqual(["garden", "meet"]));
    expect(iframeQueries.queryByRole("option", { name: /Garden plan/ })).toBeNull();
  });

  it("Ctrl+K opens the command menu and Escape closes it", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, user } = await wiki.open();

    await user.keyboard("{Control>}k{/Control}");
    await iframeQueries.findByRole("dialog", { name: "Command Menu" });
    await iframeQueries.findByRole("option", { name: "New note" });

    await user.keyboard("{Escape}");
    await waitFor(() => expect(iframeQueries.queryByRole("dialog", { name: "Command Menu" })).toBeNull());
  });

  it("the New note action creates and opens a note", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeQueries, user } = await wiki.open();

    await user.keyboard("{Control>}k{/Control}");
    await user.click(await iframeQueries.findByRole("option", { name: "New note" }));

    await waitFor(() =>
      expect(iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Untitled"]')).toBeTruthy(),
    );
    await waitFor(() => expect(iframeQueries.queryByRole("dialog", { name: "Command Menu" })).toBeNull());
  });

  it("respects editor.readonly on existing untitled note", async () => {
    render(<App />);
    wiki = new TestWiki();

    const { iframeBody, iframeQueries, iframeWin, user } = await wiki.open();

    await twPutTiddler("Untitled", {
      text: "Read-only note",
      type: "text/x-markdown",
      "editor.readonly": "yes",
    });

    await waitFor(() => {
      const tw = (
        iframeWin as unknown as {
          $tw: { wiki: { getTiddler(t: string): { fields?: Record<string, unknown> } | undefined } };
        }
      ).$tw;
      expect(tw.wiki.getTiddler("Untitled")?.fields?.["editor.readonly"]).toBe("yes");
    });

    const newNoteButton = await iframeQueries.findByRole("button", { name: "New note" });
    await user.click(newNoteButton);

    await waitFor(() => {
      const frame = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Untitled"]');
      const editor = frame?.querySelector(".ProseMirror");
      expect(editor).toBeTruthy();
      expect(editor?.getAttribute("contenteditable")).toBe("false");
    });
  });
});
