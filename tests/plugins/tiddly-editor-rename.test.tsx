import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import App from "../../src/App";
import { twGetTiddler } from "../../src/lib/api";
import { clickNewNote, TestWiki } from "../test-utils";

type TwWindow = Window & { $tw: { wiki: { addTiddler(fields: Record<string, unknown>): void } } };

const expectSaved = (title: string, text: string) =>
  waitFor(async () => expect((await twGetTiddler(title)).text).toBe(text));

describe("typing on after a note gets its name", () => {
  let wiki: TestWiki;

  beforeEach(() => {
    render(<App />);
    wiki = new TestWiki();
  });
  afterEach(() => wiki.disposeWikiShellIframe());

  const inNote = (body: HTMLElement, title: string, selector: string) =>
    waitFor(() => {
      const element = body.querySelector<HTMLElement>(`[data-tiddler-title="${title}"] ${selector}`);
      expect(element).toBeTruthy();
      return element!;
    });

  it("keeps the text typed in the body of a new note", async () => {
    const { iframeQueries, iframeBody, user } = await wiki.open();

    await clickNewNote(iframeQueries, user);
    await user.click(await inNote(iframeBody, "Untitled", ".tc-title"));
    await user.keyboard("{Control>}a{/Control}Groceries");
    await user.click(await inNote(iframeBody, "Untitled", ".ProseMirror"));
    await user.keyboard("eggs");

    await expectSaved("Groceries", "eggs");
    await waitFor(() => expect(twGetTiddler("Untitled")).rejects.toBeTruthy(), { timeout: 5000 });
  });

  it("starts a new note in its title and goes on to the body on Enter", async () => {
    const { iframeQueries, iframeDoc, user } = await wiki.open();

    await clickNewNote(iframeQueries, user);
    await waitFor(() => expect(iframeDoc.activeElement?.className).toContain("tc-title"));
    expect(iframeDoc.activeElement?.getAttribute("aria-placeholder")).toBe("Untitled");
    await user.keyboard("Groceries{Enter}eggs");

    await expectSaved("Groceries", "eggs");
  });

  it("points a note's links to itself at its new title", async () => {
    const { iframeBody, iframeWin, user } = await wiki.open();
    const { wiki: tw } = (iframeWin as unknown as TwWindow).$tw;
    tw.addTiddler({ title: "Shopping", text: "See [[Shopping]] or [[this|Shopping]]", type: "text/vnd.tiddlywiki" });
    tw.addTiddler({ title: "$:/StoryList", list: "Shopping" });
    await inNote(iframeBody, "Shopping", ".ProseMirror a");
    await user.click(await inNote(iframeBody, "Shopping", ".tc-title"));
    await user.keyboard("{Control>}a{/Control}Food{Enter}");

    await expectSaved("Food", "See [[Food]] or [[this|Food]]");
  });

  it.each([
    ["[me](<#Shopping>)", "[me](<#Food bank>)"],
    ["[me](Shopping)", "[me](Food%20bank)"],
    ["[me](#Shopping)", "[me](#Food%20bank)"],
    ["[me](<Shopping>)", "[me](<Food bank>)"],
  ])("points a Markdown note's link to itself at its new title: %s", async (before, after) => {
    const { iframeBody, iframeWin, user } = await wiki.open();
    const { wiki: tw } = (iframeWin as unknown as TwWindow).$tw;
    tw.addTiddler({ title: "Shopping", text: before, type: "text/x-markdown" });
    tw.addTiddler({ title: "$:/StoryList", list: "Shopping" });
    await inNote(iframeBody, "Shopping", ".ProseMirror a");
    await user.click(await inNote(iframeBody, "Shopping", ".tc-title"));
    await user.keyboard("{Control>}a{/Control}Food bank{Enter}");
    await inNote(iframeBody, "Food bank", ".ProseMirror a");

    await expectSaved("Food bank", after);
  });

  it("leaves a wikitext link to a title that only looks like the old one percent-encoded", async () => {
    const { iframeBody, iframeWin, user } = await wiki.open();
    const { wiki: tw } = (iframeWin as unknown as TwWindow).$tw;
    tw.addTiddler({ title: "My Shop", text: "[[a|My%20Shop]] [[My Shop]]", type: "text/vnd.tiddlywiki" });
    tw.addTiddler({ title: "$:/StoryList", list: "[[My Shop]]" });
    await inNote(iframeBody, "My Shop", ".ProseMirror a");
    await user.click(await inNote(iframeBody, "My Shop", ".tc-title"));
    await user.keyboard("{Control>}a{/Control}Food{Enter}");
    await inNote(iframeBody, "Food", ".ProseMirror a");

    await expectSaved("Food", "[[a|My%20Shop]] [[Food]]");
  });

  it("types where the tap was", async () => {
    const { iframeBody, iframeWin, user } = await wiki.open();
    const { wiki: tw } = (iframeWin as unknown as TwWindow).$tw;
    tw.addTiddler({ title: "Shopping", text: "milk and bread", type: "text/vnd.tiddlywiki" });
    tw.addTiddler({ title: "$:/StoryList", list: "Shopping" });
    const editor = await inNote(iframeBody, "Shopping", ".ProseMirror");
    await waitFor(() => expect(editor.textContent).toBe("milk and bread"));
    const focusThenPlaceCursorAsBrowsersDo = () => {
      editor.focus();
      iframeWin.getSelection()!.collapse(editor.querySelector("p")!.firstChild, 4);
    };

    await user.click(await inNote(iframeBody, "Shopping", ".tc-title"));
    await user.keyboard("{Control>}a{/Control}Groceries");
    focusThenPlaceCursorAsBrowsersDo();
    await user.keyboard(", eggs");

    await expectSaved("Groceries", "milk, eggs and bread");
  });
});
