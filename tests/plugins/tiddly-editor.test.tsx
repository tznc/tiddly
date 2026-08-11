import path from "node:path";
import { readFileSync } from "node:fs";
import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import App from "../../src/App";
import { twPutTiddler, twRenameTiddler } from "../../src/lib/api";
import { TestWiki } from "../test-utils";

const findTidFileByTitle = (wiki: TestWiki, title: string): string | null => {
  for (const basename of wiki.listTidBasenames()) {
    const tidPath = path.join(wiki.tiddlersDir, basename);
    const text = readFileSync(tidPath, "utf8");
    if (text.includes(`title: ${title}\n`)) return tidPath;
  }
  return null;
};

const readTid = (tidPath: string): string => readFileSync(tidPath, "utf8");

const assertNoDraftFiles = (wiki: TestWiki): void => {
  const draftBasenames = wiki.listTidBasenames().filter((name) => name.includes("Draft of"));
  expect(draftBasenames).toEqual([]);
};

// Tiddlers are edited directly in view mode (Notion/Keep-style, no draft/edit-mode split),
// so writing to one is just: find its card, click into the already-editable body, type.
const typeBodyAndWait = async (
  wiki: TestWiki,
  iframeBody: HTMLElement,
  user: { click: (element: Element) => Promise<void>; keyboard: (text: string) => Promise<void>; tab: () => Promise<void> },
  title: string,
  text: string,
): Promise<void> => {
  const frame = await waitFor(() => {
    const element = iframeBody.querySelector(`.tc-tiddler-frame[data-tiddler-title="${title}"]`) as HTMLElement | null;
    expect(element?.querySelector(".ProseMirror")).toBeTruthy();
    return element as HTMLElement;
  }, { timeout: 15000 });

  const editor = frame.querySelector(".ProseMirror") as HTMLElement;
  await user.click(editor);
  await user.keyboard(text);
  await user.tab();
  await user.keyboard("{Meta>}{Enter}{/Meta}");

  await waitFor(() => {
    const tidPath = findTidFileByTitle(wiki, title);
    expect(tidPath).toBeTruthy();
    const tid = readTid(tidPath!);
    expect(tid).toContain(text);
  });
};

describe("tiddly-editor integration", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("creates an untitled live tiddler immediately when New note is triggered from cmdk", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeBody, user } = await wiki.open();

    await user.keyboard("{Meta>}k{/Meta}");
    const newNoteItem = await iframeQueries.findByText("New note", { selector: ".cmdk-item .lbl" });
    await user.click(newNoteItem);

    await waitFor(() => {
      const untitled = findTidFileByTitle(wiki!, "Untitled");
      expect(untitled).toBeTruthy();
      assertNoDraftFiles(wiki!);
    });

    await typeBodyAndWait(wiki, iframeBody, user, "Untitled", "cmdk-created-body");

    await waitFor(() => {
      const untitledPath = findTidFileByTitle(wiki!, "Untitled");
      expect(untitledPath).toBeTruthy();
      const tid = readTid(untitledPath!);
      expect(tid).toContain("title: Untitled");
      expect(tid).toContain("cmdk-created-body");
      assertNoDraftFiles(wiki!);
    });
  });

  it("can change the title of a new note", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, user } = await wiki.open();

    await user.click(await iframeQueries.findByRole("button", { name: "New note" }));
    await waitFor(() => expect(findTidFileByTitle(wiki!, "Untitled")).toBeTruthy());

    await twRenameTiddler("Untitled", "Renamed Note Live");

    await waitFor(() => {
      const renamedPath = findTidFileByTitle(wiki!, "Renamed Note Live");
      const untitledPath = findTidFileByTitle(wiki!, "Untitled");
      expect(renamedPath).toBeTruthy();
      expect(untitledPath).toBeNull();
      expect(readTid(renamedPath!)).toContain("title: Renamed Note Live");
      assertNoDraftFiles(wiki!);
    });
  });

  it("creates an untitled live tiddler immediately when New note button", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeBody, user } = await wiki.open();

    await user.click(await iframeQueries.findByRole("button", { name: "New note" }));
    await typeBodyAndWait(wiki, iframeBody, user, "Untitled", "river-button-created-body");

    await waitFor(() => {
      const untitledPath = findTidFileByTitle(wiki!, "Untitled");
      expect(untitledPath).toBeTruthy();
      expect(readTid(untitledPath!)).toContain("river-button-created-body");
      assertNoDraftFiles(wiki!);
    });
  });

  it("keeps readonly untitled as live tiddler without creating draft files", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeBody, iframeWin, user } = await wiki.open();

    await twPutTiddler("Untitled", {
      text: "Read-only untitled",
      type: "text/x-markdown",
      "editor.readonly": "yes",
    });

    // Wait for the field write to sync into the live wiki before triggering "New note",
    // so its existing-tiddler check sees the readonly field rather than racing it.
    await waitFor(() => {
      const tw = (iframeWin as unknown as { $tw: { wiki: { getTiddler(t: string): { fields?: Record<string, unknown> } | undefined } } }).$tw;
      expect(tw.wiki.getTiddler("Untitled")?.fields?.["editor.readonly"]).toBe("yes");
    });

    await user.click(await iframeQueries.findByRole("button", { name: "New note" }));

    const frame = await waitFor(() => {
      const element = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Untitled"]') as HTMLElement | null;
      expect(element?.querySelector(".ProseMirror")).toBeTruthy();
      return element as HTMLElement;
    }, { timeout: 15000 });
    const editor = frame.querySelector(".ProseMirror") as HTMLElement;
    expect(editor.getAttribute("contenteditable")).toBe("false");

    const untitledPath = findTidFileByTitle(wiki, "Untitled");
    expect(untitledPath).toBeTruthy();
    const before = readTid(untitledPath!);

    await user.click(editor);
    await user.keyboard("attempted-edit-on-readonly");
    await user.tab();

    await waitFor(() => {
      const after = readTid(untitledPath!);
      expect(after).toBe(before);
      assertNoDraftFiles(wiki!);
    });
  });

  it("can write markdown in the block editor that will get rendered correctly", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeBody, user } = await wiki.open();

    await user.click(await iframeQueries.findByRole("button", { name: "New note" }));
    await typeBodyAndWait(
      wiki,
      iframeBody,
      user,
      "Untitled",
      "# Heading One\n\n- item one\n- item two\n\n*emphasis*",
    );

    await waitFor(() => {
      const untitledPath = findTidFileByTitle(wiki!, "Untitled");
      expect(untitledPath).toBeTruthy();
      const tid = readTid(untitledPath!);
      expect(tid).toContain("# Heading One");
      expect(tid).toContain("- item one");
      expect(tid).toContain("*emphasis*");
    });
  });

  it("can write custom wikitext macros in the block editor that will get rendered correctly", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeBody, user } = await wiki.open();

    await user.click(await iframeQueries.findByRole("button", { name: "New note" }));
    await typeBodyAndWait(wiki, iframeBody, user, "Untitled", "<<now \"YYYY\">> custom-macro");

    await waitFor(() => {
      const untitledPath = findTidFileByTitle(wiki!, "Untitled");
      expect(untitledPath).toBeTruthy();
      const tid = readTid(untitledPath!);
      expect(tid).toContain("<<now \"YYYY\">> custom-macro");
      assertNoDraftFiles(wiki!);
    });
  });
});
