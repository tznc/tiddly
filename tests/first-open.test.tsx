import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

describe("opening a folder of notes", () => {
  let wiki: TestWiki;

  afterEach(() => wiki.disposeWikiShellIframe());

  const open = async (title: string, text: string) => {
    wiki = new TestWiki();
    mkdirSync(wiki.tiddlersDir, { recursive: true });
    writeFileSync(join(wiki.tiddlersDir, `${title}.tid`), `title: ${title}\n\n${text}`);
    render(<App />);
    const { iframeDoc } = await wiki.open();
    return () => iframeDoc.querySelector('[data-tiddler-title="GettingStarted"] .tc-tiddler-body')?.textContent;
  };

  it("shows a Tiddly welcome and writes no GettingStarted file", async () => {
    const welcome = await open("Soup", "Onions");
    await waitFor(() =>
      expect(welcome()).toBe("Your notes are ready. Press Cmd/Ctrl+K to find one, or choose New to write one."),
    );
    expect(existsSync(join(wiki.tiddlersDir, "GettingStarted.tid"))).toBe(false);
  }, 40000);

  it("shows the folder's own GettingStarted instead", async () => {
    const welcome = await open("GettingStarted", "My garden diary");
    await waitFor(() => expect(welcome()).toContain("My garden diary"));
  }, 40000);
});
