import path from "node:path";
import { readFileSync } from "node:fs";
import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import App from "../../src/App";
import { twPutTiddler, twRenameTiddler } from "../../src/lib/api";
import { openNote, TestWiki, waitForTiddlerSynced } from "../test-utils";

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

const typeBodyAndWait = async (
  wiki: TestWiki,
  iframeBody: HTMLElement,
  user: {
    click: (element: Element) => Promise<void>;
    keyboard: (text: string) => Promise<void>;
    tab: () => Promise<void>;
  },
  title: string,
  text: string,
  verify: (tid: string) => void = (tid) => expect(tid).toContain(text),
): Promise<void> => {
  const frame = await waitFor(
    () => {
      const element = iframeBody.querySelector(
        `.tc-tiddler-frame[data-tiddler-title="${title}"]`,
      ) as HTMLElement | null;
      expect(element?.querySelector(".ProseMirror")).toBeTruthy();
      return element as HTMLElement;
    },
    { timeout: 15000 },
  );

  const editor = frame.querySelector(".ProseMirror") as HTMLElement;
  await user.click(editor);
  await user.keyboard(text.replace(/\n/g, "{Enter}"));
  await user.tab();
  await user.keyboard("{Meta>}{Enter}{/Meta}");

  await waitFor(() => {
    const tidPath = findTidFileByTitle(wiki, title);
    expect(tidPath).toBeTruthy();
    verify(readTid(tidPath!));
  });
};

const openTiddler = (iframeWin: Window, title: string): void => {
  const tw = (
    iframeWin as unknown as {
      $tw: {
        wiki: { getTiddler(t: string): { fields: Record<string, unknown> } | undefined; addTiddler(t: unknown): void };
        Tiddler: new (...parts: unknown[]) => unknown;
      };
    }
  ).$tw;
  const existing = tw.wiki.getTiddler("$:/StoryList");
  tw.wiki.addTiddler(new tw.Tiddler(existing, { list: `[[${title}]]` }));
};

const waitForSyncedText = async (iframeWin: Window, title: string, expectedText: string): Promise<void> => {
  await waitFor(
    () => {
      const tw = (
        iframeWin as unknown as {
          $tw: { wiki: { getTiddler(t: string): { fields?: Record<string, unknown> } | undefined } };
        }
      ).$tw;
      expect(tw.wiki.getTiddler(title)?.fields?.text).toBe(expectedText);
    },
    { timeout: 15000 },
  );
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

  it("saves the text as soon as the editor loses focus, so a quick New note cannot reopen it", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin } = await wiki.open();
    await twPutTiddler("Untitled", { text: "", type: "text/vnd.tiddlywiki" });
    await waitForTiddlerSynced(iframeWin, "Untitled");
    openNote(iframeWin, "Untitled");
    const body = await waitFor(() => {
      const element = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Untitled"] .ProseMirror');
      if (!element) throw new Error("the editor is not open");
      return element as HTMLElement & { editor: { commands: { insertContent(text: string): void } } };
    });
    const { $tw } = iframeWin as unknown as { $tw: { wiki: { getTiddlerText(title: string): string } } };

    body.focus();
    body.editor.commands.insertContent("Buy oat milk");
    body.blur();
    expect($tw.wiki.getTiddlerText("Untitled")).toBe("Buy oat milk");
  });

  it("keeps readonly untitled as live tiddler without creating draft files", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();

    await twPutTiddler("Untitled", {
      text: "Read-only untitled",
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

    openNote(iframeWin, "Untitled");

    const frame = await waitFor(
      () => {
        const element = iframeBody.querySelector(
          '.tc-tiddler-frame[data-tiddler-title="Untitled"]',
        ) as HTMLElement | null;
        expect(element?.querySelector(".ProseMirror")).toBeTruthy();
        return element as HTMLElement;
      },
      { timeout: 15000 },
    );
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

  it("saves Notion-style typed shortcuts as real wikitext syntax by default", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeBody, user } = await wiki.open();

    await user.click(await iframeQueries.findByRole("button", { name: "New note" }));
    await typeBodyAndWait(
      wiki,
      iframeBody,
      user,
      "Untitled",
      "# Heading One\n\n- item one\nitem two\n\n*emphasis*",
      (tid) => {
        expect(tid).toContain("! Heading One");
        expect(tid).toContain("* item one");
        expect(tid).toContain("* item two");
        expect(tid).toContain("//emphasis//");
        expect(tid).toContain("type: text/vnd.tiddlywiki");
      },
    );
  });

  it("keeps the legacy Markdown pipeline for tiddlers explicitly typed text/x-markdown", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();

    await twPutTiddler("Legacy Markdown Note", { text: "", type: "text/x-markdown" });
    await waitForSyncedText(iframeWin, "Legacy Markdown Note", "");
    openTiddler(iframeWin, "Legacy Markdown Note");

    await typeBodyAndWait(wiki, iframeBody, user, "Legacy Markdown Note", "# Heading One");

    await waitFor(() => {
      const tidPath = findTidFileByTitle(wiki!, "Legacy Markdown Note");
      expect(tidPath).toBeTruthy();
      const tid = readTid(tidPath!);
      expect(tid).toContain("# Heading One");
      expect(tid).toContain("type: text/x-markdown");
    });
  });

  it("renders a raw HTML block as one rendered block in presentation mode", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin } = await wiki.open();

    const htmlSource = '<div class="callout">Hello from raw HTML</div>';
    await twPutTiddler("Html Block Note", { text: htmlSource, type: "text/vnd.tiddlywiki" });
    await waitForSyncedText(iframeWin, "Html Block Note", htmlSource);
    openTiddler(iframeWin, "Html Block Note");

    const calloutDiv = await waitFor(
      () => {
        const frame = iframeBody.querySelector(
          '.tc-tiddler-frame[data-tiddler-title="Html Block Note"]',
        ) as HTMLElement | null;
        const div = frame?.querySelector<HTMLElement>('div[class~="callout"]');
        expect(div).toBeTruthy();
        return div as HTMLElement;
      },
      { timeout: 15000 },
    );
    expect(calloutDiv.textContent).toContain("Hello from raw HTML");
  });

  it("shows a floating table toolbar when editing a table, and inserts a row below via it", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();

    const tableText = "|!Name|!Age|\n|Alice|30|\n";
    await twPutTiddler("Table Note", { text: tableText, type: "text/vnd.tiddlywiki" });
    await waitForSyncedText(iframeWin, "Table Note", tableText);
    openTiddler(iframeWin, "Table Note");

    const cell = await waitFor(
      () => {
        const frame = iframeBody.querySelector(
          '.tc-tiddler-frame[data-tiddler-title="Table Note"]',
        ) as HTMLElement | null;
        const td = frame?.querySelector<HTMLElement>(".ProseMirror td");
        expect(td).toBeTruthy();
        return td as HTMLElement;
      },
      { timeout: 15000 },
    );

    expect(iframeBody.querySelector('button[aria-label="Insert row below"]')).toBeNull();

    const addRowBelow = await waitFor(async () => {
      await user.click(cell);
      const button = iframeBody.querySelector('button[aria-label="Insert row below"]') as HTMLButtonElement | null;
      expect(button).toBeTruthy();
      return button as HTMLButtonElement;
    });
    await user.click(addRowBelow);

    await waitFor(() => {
      const tidPath = findTidFileByTitle(wiki!, "Table Note");
      expect(tidPath).toBeTruthy();
      const tid = readTid(tidPath!);
      const rowLines = tid.split("\n").filter((line) => line.trim().startsWith("|"));
      expect(rowLines).toHaveLength(3);
      expect(tid).toContain("|Alice|30|");
    });
  });

  it("sets task fields from /todo, /deadline, /priority and Mod-Shift-T without touching the body", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeDoc, iframeWin, user } = await wiki.open();
    await twPutTiddler("Org Slash Note", { text: "", type: "text/vnd.tiddlywiki" });
    await waitForSyncedText(iframeWin, "Org Slash Note", "");
    openTiddler(iframeWin, "Org Slash Note");
    const fields = () =>
      (
        iframeWin as unknown as { $tw: { wiki: { getTiddler(t: string): { fields: Record<string, unknown> } } } }
      ).$tw.wiki.getTiddler("Org Slash Note").fields;
    const editor = await waitFor(
      () => {
        const el = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Org Slash Note"] .ProseMirror');
        expect(el).toBeTruthy();
        return el as HTMLElement;
      },
      { timeout: 15000 },
    );

    await user.click(editor);
    await user.keyboard("/todo");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(fields().todo).toBe("TODO"));
    await user.keyboard("/priority");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(fields().priority).toBe("A"));
    await user.keyboard("/deadline");
    await user.keyboard("{Enter}");
    const dateInput = await waitFor(() => {
      const el = iframeDoc.querySelector<HTMLInputElement>('input[aria-label="Deadline date"]');
      expect(el).toBeTruthy();
      return el as HTMLInputElement;
    });
    await user.clear(dateInput);
    await user.type(dateInput, "2026-12-20");
    await user.click(iframeDoc.querySelector('.tiddly-org-date-picker button[type="submit"]') as HTMLElement);
    await waitFor(() => expect(fields().deadline).toBe("2026-12-20"));
    expect(iframeDoc.querySelector(".tiddly-org-date-picker")).toBeNull();
    await user.keyboard("{Control>}{Shift>}t{/Shift}{/Control}");
    await waitFor(() => expect(fields().todo).toBe("NEXT"));
    await waitFor(() => expect(String(fields().text ?? "").trim()).toBe(""));
  });

  it("can write custom wikitext macros in the block editor that will get rendered correctly", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeBody, user } = await wiki.open();

    await user.click(await iframeQueries.findByRole("button", { name: "New note" }));
    await typeBodyAndWait(wiki, iframeBody, user, "Untitled", '<<now "YYYY">> custom-macro');

    await waitFor(() => {
      const untitledPath = findTidFileByTitle(wiki!, "Untitled");
      expect(untitledPath).toBeTruthy();
      const tid = readTid(untitledPath!);
      expect(tid).toContain('<<now "YYYY">> custom-macro');
      assertNoDraftFiles(wiki!);
    });
  });
});
