import path from "node:path";
import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { TestWiki, Verifier } from "../test-utils";
import { twPutTiddler } from "../../src/lib/api";

describe("trash integration", () => {
  let wiki: TestWiki | undefined;
  const trashTidPath = () => path.join(wiki!.tiddlersDir, "$__TiddlyTrash.tid");
  const toTrashTidPath = () => path.join(wiki!.tiddlersDir, "ToTrash.tid");
  const openWiki = async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await wiki!.open();
      } catch (error) {
        const message = String(error);
        if (!message.includes("Unable to find an element with the title: TiddlyWiki") || attempt === 2) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    throw new Error("unreachable");
  };

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("moves to trash and restores from Trash view", async () => {
    render(<App />);
    wiki = new TestWiki();
    const body = `trash-target-body-${Date.now()}`;
    const { iframeBody, iframeQueries, user } = await openWiki();

    twPutTiddler("ToTrash", { text: body });
    await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
    await user.click(await iframeQueries.findByText("ToTrash"));
    await user.click(await iframeQueries.findByRole("button", { name: "Open" }));
    const note = await waitFor(() => within(iframeBody.querySelector<HTMLElement>('[data-tiddler-title="ToTrash"]')!));
    await user.click(await note.findByTitle("Move to trash"));
    await user.click(await iframeQueries.findByText("Trash", { selector: "button *" }));
    const restoreButton = await iframeQueries.findByRole("button", { name: "Restore" });

    await waitFor(() => {
      expect(Verifier.tiddlerContains(trashTidPath(), body)).toBeTruthy();
    });

    await user.click(restoreButton);

    await waitFor(() => {
      expect(Verifier.tiddlerContains(toTrashTidPath(), body)).toBeTruthy();
      expect(Verifier.tiddlerContains(trashTidPath(), body)).toBeFalsy();
    });
  });

  it("empties trash from the Trash view", async () => {
    render(<App />);
    wiki = new TestWiki();
    const body = `trash-delete-body-${Date.now()}`;
    const { iframeBody, iframeQueries, iframeWin, user } = await openWiki();

    twPutTiddler("ToTrash", { text: body });
    await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
    await user.click(await iframeQueries.findByText("ToTrash"));
    await user.click(await iframeQueries.findByRole("button", { name: "Open" }));
    const note = await waitFor(() => within(iframeBody.querySelector<HTMLElement>('[data-tiddler-title="ToTrash"]')!));
    await user.click(await note.findByTitle("Move to trash"));

    await user.click(await iframeQueries.findByText("Trash", { selector: "button *" }));
    await iframeQueries.findByRole("button", { name: "Restore" });

    iframeWin.confirm = () => true;
    await user.click(await iframeQueries.findByRole("button", { name: "Empty trash" }));
    await iframeQueries.findByText("Trash is empty.");

    await waitFor(() => {
      expect(Verifier.tiddlerContains(trashTidPath(), body)).toBeFalsy();
    });
  });

  it("closes a page that has no note yet and leaves the other notes alone", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await openWiki();

    const { $tw } = iframeWin as Window & { $tw?: any };

    $tw.wiki.addTiddler({ title: "Keep me", text: "still needed" });
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["Not written yet", "Keep me"] });
    const page = await waitFor(() => {
      const frame = iframeBody.querySelector<HTMLElement>('[data-tiddler-title="Not written yet"]');
      expect(frame).toBeTruthy();
      return within(frame!);
    });
    await user.click(await page.findByTitle("Move to trash"));

    await waitFor(() => expect($tw.wiki.getTiddlerList("$:/StoryList")).toEqual(["Keep me"]));
    expect($tw.wiki.tiddlerExists("Keep me")).toBe(true);
  });
});
