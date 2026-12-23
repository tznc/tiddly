import path from "node:path";
import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { TestWiki, Verifier } from "../test-utils";
import { twPutTiddler } from "../../src/lib/api";

const confirmOnMacOs = () => false;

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

  const openTrashWith = async (titles: string[]) => {
    render(<App />);
    wiki = new TestWiki();
    const session = await openWiki();
    session.iframeWin.confirm = confirmOnMacOs;
    const { $tw } = session.iframeWin as Window & { $tw?: any };
    const items = Object.fromEntries(
      titles.map((title) => [
        title,
        { fields: { title, text: `body of ${title}` }, trashedAt: "2026-01-01T00:00:00Z" },
      ]),
    );
    const setTrash = (next: object) =>
      $tw.wiki.addTiddler({
        title: "$:/TiddlyTrash",
        type: "application/json",
        text: JSON.stringify({ version: 1, items: next }),
      });
    setTrash(items);
    await session.user.click(await session.iframeQueries.findByText("Trash", { selector: "button *" }));
    await session.iframeQueries.findAllByRole("button", { name: "Restore" });
    const trashed = () => Object.keys(JSON.parse($tw.wiki.getTiddlerText("$:/TiddlyTrash")).items);
    return { ...session, $tw, items, setTrash, trashed };
  };

  it("empties trash from the Trash view", async () => {
    const { iframeQueries, user } = await openTrashWith(["Plan", "Draft"]);
    await waitFor(() => expect(Verifier.tiddlerContains(trashTidPath(), "body of Plan")).toBeTruthy());

    await user.click(iframeQueries.getByRole("button", { name: "Empty trash" }));
    const dialog = await iframeQueries.findByRole("alertdialog", { name: "Delete 2 notes in the trash?" });
    await user.click(within(dialog).getByRole("button", { name: "Empty trash" }));
    await iframeQueries.findByText("Trash is empty.");
    expect(iframeQueries.queryByRole("button", { name: "Empty trash" })).toBeNull();

    await waitFor(() => {
      expect(Verifier.tiddlerContains(trashTidPath(), "body of")).toBeFalsy();
    });
  });

  it("deletes one note forever, and nothing on Cancel", async () => {
    const { iframeQueries, user, $tw, trashed } = await openTrashWith(["Draft", "Plan"]);
    $tw.wiki.addTiddler({ title: "Draft", text: "a new note with the same title" });
    const ask = async () => {
      await user.click(iframeQueries.getAllByRole("button", { name: "Delete forever" })[0]);
      return within(await iframeQueries.findByRole("alertdialog", { name: "Delete “Draft” forever?" }));
    };

    await user.click((await ask()).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(iframeQueries.queryByRole("alertdialog")).toBeNull());
    expect(trashed()).toEqual(["Draft", "Plan"]);

    await user.click((await ask()).getByRole("button", { name: "Delete forever" }));
    await waitFor(() => expect(trashed()).toEqual(["Plan"]));
    expect($tw.wiki.getTiddlerText("Draft")).toBe("a new note with the same title");
  });

  it("asks before it deletes the selected notes forever", async () => {
    const { iframeQueries, user, trashed } = await openTrashWith(["Draft", "Memo", "Plan"]);
    const press = () => user.click(iframeQueries.getByRole("button", { name: "Delete forever (selected)" }));
    await press();
    expect(iframeQueries.queryByRole("alertdialog")).toBeNull();

    const boxes = () => iframeQueries.getAllByRole("checkbox");
    await user.click(boxes()[0]);
    await user.click(boxes()[2]);
    await press();
    const question = { name: "Delete 2 notes forever?" };
    const first = within(await iframeQueries.findByRole("alertdialog", question));
    await user.click(first.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(iframeQueries.queryByRole("alertdialog")).toBeNull());
    expect(trashed()).toEqual(["Draft", "Memo", "Plan"]);

    await press();
    const second = within(await iframeQueries.findByRole("alertdialog", question));
    await user.click(second.getByRole("button", { name: "Delete forever" }));
    await waitFor(() => expect(trashed()).toEqual(["Memo"]));
  });

  it("deletes only what was in the trash when it asked and still is", async () => {
    const { iframeQueries, user, items, setTrash, trashed } = await openTrashWith(["Draft", "Plan"]);
    await user.click(iframeQueries.getByRole("button", { name: "Empty trash" }));
    const dialog = await iframeQueries.findByRole("alertdialog");
    setTrash({ Plan: items.Plan, "Trashed meanwhile": items.Plan });
    await user.click(within(dialog).getByRole("button", { name: "Empty trash" }));
    await waitFor(() => expect(trashed()).toEqual(["Trashed meanwhile"]));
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
      const { act, add, iframeQueries, user, text } = await openWithTwoTrashed();
      add("Untitled", "live");
      add("Untitled (from trash)", "also live");
      act('<$action-deleteforeverfromtrash $tiddler="Untitled (from trash)"/>');
      await waitFor(() => expect(iframeQueries.getAllByRole("button", { name: "Restore" }).length).toBe(1));
      await user.click(iframeQueries.getByRole("button", { name: "Empty trash" }));
      const dialog = await iframeQueries.findByRole("alertdialog");
      await user.click(within(dialog).getByRole("button", { name: "Empty trash" }));
      await iframeQueries.findByText("Trash is empty.");
      expect(text("Untitled")).toBe("live");
      expect(text("Untitled (from trash)")).toBe("also live");
    });
  });
});
