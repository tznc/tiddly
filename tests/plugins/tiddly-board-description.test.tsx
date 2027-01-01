import { render, waitFor, within } from "@testing-library/react";
import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { afterEach, expect, it } from "vitest";

import App from "../../src/App";
import { TestWiki } from "../test-utils";

const TEXT = "! To do\n* [[Buy paint]]\n\n! Done\n";

let wiki: TestWiki | undefined;

afterEach(() => {
  wiki?.disposeWikiShellIframe();
  wiki = undefined;
});

it("edits a column's description in the note editor", async () => {
  render(<App />);
  wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
  const tw = (iframeWin as unknown as { $tw: any }).$tw;
  tw.wiki.deleteTiddler("$:/config/Plugins/Disabled/$:/plugins/tiddly-app-board");
  tw.wiki.addTiddler({ title: "Plan", tags: "$:/tags/Board", text: TEXT });
  tw.wiki.addTiddler({ title: "$:/StoryList", list: ["Plan"] });
  const text = () => tw.wiki.getTiddlerText("Plan");
  const field = () => iframeQueries.queryByLabelText("Description of To do") as TiptapEditorHTMLElement | null;
  const type = (value: string) => field()!.editor!.commands.insertContent(value);
  const undo = async () => {
    const board = iframeDoc.querySelector<HTMLElement>(".tiddly-board")!;
    await user.click(within(board).getAllByRole("button", { name: "Undo" })[0]);
  };
  const open = async (item: string) => {
    await user.click(await iframeQueries.findByRole("button", { name: "Column actions for To do" }));
    await user.click(await iframeQueries.findByRole("menuitem", { name: item }));
    await waitFor(() => expect(iframeDoc.activeElement).toBe(field()));
  };

  await open("Add description");
  type("Max three");
  await waitFor(() => expect(text()).toBe("! To do\nMax three\n\n* [[Buy paint]]\n\n! Done\n"));
  type(" at a time");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(field()).toBeNull());
  expect(text()).toBe("! To do\nMax three at a time\n\n* [[Buy paint]]\n\n! Done\n");
  expect(iframeDoc.activeElement?.getAttribute("aria-label")).toBe("Column actions for To do");
  await undo();
  await waitFor(() => expect(text()).toBe(TEXT));

  await open("Add description");
  type("Written before a click");
  await user.click(iframeQueries.getAllByRole("button", { name: "Add card" })[1]);
  await waitFor(() => expect(field()).toBeNull());
  expect(text()).toContain("! To do\nWritten before a click\n");
  expect(iframeDoc.activeElement?.getAttribute("aria-label")).toBe("Card title");

  await open("Edit description");
  field()!.editor!.commands.clearContent();
  type("/");
  await user.keyboard("{Escape}");
  expect(field()).not.toBeNull();
  field()!.editor!.commands.clearContent();
  tw.wiki.addTiddler({ title: "$:/StoryList", list: [] });
  await waitFor(() => expect(tw.wiki.filterTiddlers("[prefix[$:/temp/tiddly-board/]]")).toEqual([]));
  expect(text()).toBe(TEXT);
}, 60000);
