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

  describe("notes that share a title", () => {
    const openWithTwoTrashed = async () => {
      render(<App />);
      wiki = new TestWiki();
      const session = await openWiki();
      const { $tw } = session.iframeWin as Window & { $tw?: any };
      const text = (title: string): string | undefined => $tw.wiki.getTiddler(title)?.fields.text;
      const add = (title: string, body: string) => $tw.wiki.addTiddler({ title, text: body });
      const act = (actions: string) => $tw.rootWidget.invokeActionString(actions);
      for (const body of ["first", "second"]) {
        add("Untitled", body);
        act('<$action-movetotrash $tiddler="Untitled"/>');
      }
      await session.user.click(await session.iframeQueries.findByText("Trash", { selector: "button *" }));
      await waitFor(() => expect(session.iframeQueries.getAllByRole("button", { name: "Restore" }).length).toBe(2));
      return { ...session, text, add, act };
    };

    it("restores each one without touching the other or a live note", async () => {
      const { iframeQueries, user, text, add } = await openWithTwoTrashed();
      await user.click(iframeQueries.getAllByRole("button", { name: "Restore" })[1]);
      expect(text("Untitled")).toBe("second");
      add("Untitled", "live");
      await user.click(await iframeQueries.findByRole("button", { name: "Restore" }));
      expect(text("Untitled")).toBe("live");
      expect(text("Untitled (from trash)")).toBe("first");
      await iframeQueries.findByText("Trash is empty.");
    });

    it("restores both at once", async () => {
      const { act, text } = await openWithTwoTrashed();
      act('<$action-restorefromtrash $filter="[[Untitled]] [[Untitled (from trash)]]"/>');
      expect(text("Untitled")).toBe("first");
      expect(text("Untitled (from trash)")).toBe("second");
    });

    it("deletes stored copies forever and keeps live notes of the same name", async () => {
      const { act, add, iframeQueries, iframeWin, user, text } = await openWithTwoTrashed();
      add("Untitled", "live");
      add("Untitled (from trash)", "also live");
      act('<$action-deleteforeverfromtrash $tiddler="Untitled (from trash)"/>');
      await waitFor(() => expect(iframeQueries.getAllByRole("button", { name: "Restore" }).length).toBe(1));
      iframeWin.confirm = () => true;
      await user.click(iframeQueries.getByRole("button", { name: "Empty trash" }));
      await iframeQueries.findByText("Trash is empty.");
      expect(text("Untitled")).toBe("live");
      expect(text("Untitled (from trash)")).toBe("also live");
    });
  });
});
