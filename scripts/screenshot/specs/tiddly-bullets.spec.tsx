import { render, waitFor } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { twPutTiddler } from "../../../src/lib/api";
import { captureDocument } from "../capture";

// TW encodes a tiddler's title into its on-disk filename by replacing "/" with "_",
// so a plain first-class page like "Launch checklist" lands at "Launch checklist.tid" --
// nothing under the hidden "$__" ($:/...) prefix the old $:/bullets/<id> tiddlers used.
const isPlainPageFile = (basename: string): boolean => basename === "Launch checklist.tid";

// Puts `title` alone into the story river so its `.tc-tiddler-frame` renders,
// mutating the live in-iframe wiki directly (not via the disk-backed bridge) so it
// takes effect immediately instead of waiting on the sync adaptor's poll cycle.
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

// Driving tiptap's "/" suggestion popup via simulated typing is unreliable in jsdom's
// contentEditable emulation (a harness limitation, not something this spec should chase --
// see editor.test.ts's "Outline command inserts a real outlineBlock node" for direct
// coverage of the slash-command wiring itself, against a live tiptap editor instance).
// This spec instead seeds the tiddler with the same wikitext the slash command produces,
// so it still exercises the real parse -> NodeView -> OutlineView rendering/interaction path.
it("captures an outline block with nested first-class pages, marking one done and opening one", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeBody, iframeWin, user } = await wiki.open();
  await twPutTiddler("Project Plan", { text: "<$tiddly-bullets-outline/>", type: "text/vnd.tiddlywiki" });

  await waitFor(
    () => {
      const tw = (iframeWin as unknown as { $tw: { wiki: { getTiddler(t: string): { fields?: Record<string, unknown> } | undefined } } }).$tw;
      expect(tw.wiki.getTiddler("Project Plan")?.fields?.text).toBe("<$tiddly-bullets-outline/>");
    },
    { timeout: 15000 },
  );
  openTiddler(iframeWin, "Project Plan");

  const frame = await waitFor(
    () => {
      const element = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Project Plan"]') as HTMLElement | null;
      expect(element?.querySelector('[data-block="outlineBlock"]')).toBeTruthy();
      return element as HTMLElement;
    },
    { timeout: 15000 },
  );
  const outlineBlock = frame.querySelector('[data-block="outlineBlock"]') as HTMLElement;

  await captureDocument(iframeDoc, {
    name: "tiddly-bullets-01-inserted",
    expectations: [
      "The 'Project Plan' note body shows an outline block containing only a dashed-border '+ Add your first bullet' button.",
    ],
  });

  const addFirstBullet = await waitFor(() => {
    const button = Array.from(outlineBlock.querySelectorAll("button")).find((el) => el.textContent?.includes("Add your first bullet"));
    expect(button).toBeTruthy();
    return button as HTMLButtonElement;
  });
  await user.click(addFirstBullet);
  await waitFor(() => expect(outlineBlock.querySelector("input[data-bullet-id]")).toBeTruthy());
  await user.keyboard("Launch checklist");
  await waitFor(() => expect((iframeDoc.activeElement as HTMLInputElement).value).toBe("Launch checklist"));

  await user.keyboard("{Enter}");
  await user.keyboard("Write the announcement");
  await waitFor(() => expect((iframeDoc.activeElement as HTMLInputElement).value).toBe("Write the announcement"));
  await user.keyboard("{Tab}");

  await user.keyboard("{Enter}");
  await user.keyboard("Ship it");
  await waitFor(() => expect((iframeDoc.activeElement as HTMLInputElement).value).toBe("Ship it"));
  await user.keyboard("{Control>}{Enter}{/Control}");

  const findRow = (title: string): HTMLElement =>
    Array.from(outlineBlock.querySelectorAll("[data-bullet-row]")).find(
      (row) => row.querySelector<HTMLInputElement>("input[data-bullet-id]")?.value === title,
    ) as HTMLElement;

  const shipItCheckbox = findRow("Ship it").querySelector<HTMLInputElement>('input[type="checkbox"]');
  expect(shipItCheckbox?.checked).toBe(true);

  await captureDocument(iframeDoc, {
    name: "tiddly-bullets-02-nested",
    expectations: [
      "Inside the outline block, a top-level bullet reads 'Launch checklist' with two indented child bullets beneath it: 'Write the announcement' and 'Ship it'.",
      "The 'Ship it' child bullet's text is shown with strikethrough styling, marking it done.",
    ],
  });

  const openButton = findRow("Launch checklist").querySelector<HTMLButtonElement>('button[aria-label="Open page"]')!;
  await user.click(openButton);

  await waitFor(() => {
    const openedFrame = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Launch checklist"]');
    expect(openedFrame).toBeTruthy();
  });
  await waitFor(() => expect(wiki.listTidBasenames().some(isPlainPageFile)).toBe(true));

  await captureDocument(iframeDoc, {
    name: "tiddly-bullets-03-opened-page",
    expectations: [
      "The story river now shows a tiddler titled 'Launch checklist' open as its own page, below the 'Project Plan' tiddler, proving the bullet was a real, separate, navigable tiddler.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
