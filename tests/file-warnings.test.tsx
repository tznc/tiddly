import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { act, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { twReloadWikiStore } from "../src/lib/api";
import { setCommandHandler } from "./setup";
import { TestWiki } from "./test-utils";

describe("files that share a title", () => {
  it("tells the user where the different file went", async () => {
    render(<App />);
    const wiki = new TestWiki();
    mkdirSync(wiki.tiddlersDir, { recursive: true });
    writeFileSync(join(wiki.tiddlersDir, "Note.tid"), "title: Note\n\nTID BODY");
    writeFileSync(join(wiki.tiddlersDir, "Note.md"), "MD BODY");
    await wiki.open();

    await screen.findByText(/"Note" was in two files that differ\..*conflicts\/Note\./);
    expect(existsSync(join(wiki.tiddlersDir, "..", "conflicts"))).toBe(true);
    wiki.disposeWikiShellIframe();
  }, 40000);

  it("takes a notice away when it is no longer true, and when another wiki opens", async () => {
    const setInterval = vi.spyOn(window, "setInterval");
    const checkAgain = () =>
      act(async () => (setInterval.mock.calls.filter(([, ms]) => ms === 15_000).at(-1)![0] as () => void)());
    render(<App />);
    const wiki = new TestWiki();
    mkdirSync(wiki.tiddlersDir, { recursive: true });
    for (const title of ["Plan", "Note"]) {
      writeFileSync(join(wiki.tiddlersDir, `${title}.tid`), `title: ${title}\n\nbody`);
      writeFileSync(join(wiki.tiddlersDir, `${title} (copy).tid`), `title: ${title}\n\ncopy`);
    }
    await wiki.open();
    await screen.findByText(/titled "Plan"/);
    await screen.findByText(/titled "Note"/);

    rmSync(join(wiki.tiddlersDir, "Plan.tid"));
    await twReloadWikiStore();
    await checkAgain();
    await waitFor(() => expect(screen.queryByText(/titled "Plan"/)).toBeNull());
    expect(screen.queryByText(/titled "Note"/)).not.toBeNull();

    const other = new TestWiki();
    await other.open();
    await waitFor(() => expect(screen.queryByText(/titled "Note"/)).toBeNull());
    wiki.disposeWikiShellIframe();
    other.disposeWikiShellIframe();
  }, 40000);

  it("keeps a notice that the next wiki has too", async () => {
    let answersAfter = 0;
    setCommandHandler("wiki_file_warnings", async () => {
      await new Promise((resolve) => setTimeout(resolve, answersAfter));
      return ["Same notice"];
    });
    render(<App />);
    const wiki = new TestWiki();
    await wiki.open();
    await screen.findByText("Same notice");

    answersAfter = 60;
    const other = new TestWiki();
    await other.open();
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(screen.queryByText("Same notice")).not.toBeNull();
    wiki.disposeWikiShellIframe();
    other.disposeWikiShellIframe();
  }, 40000);
});
