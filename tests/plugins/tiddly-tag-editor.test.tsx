import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import App from "../../src/App";
import { twPutTiddler } from "../../src/lib/api";
import { clickNewNote, openNote, TestWiki, waitForTiddlerSynced } from "../test-utils";

type Wiki = { addTiddler(fields: object): void; getTiddler(title: string): { fields: { tags?: string[] } } };

it("tag editor keeps awkward tags and adds a new one to the draft", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeQueries, iframeWin, user } = await wiki.open();
  const { $tw } = iframeWin as unknown as { $tw: { wiki: Wiki } };
  await twPutTiddler("Shelf", { text: "alpha", tags: "[[a [b] c]] x/y [z]" });
  await waitForTiddlerSynced(iframeWin, "Shelf");
  const { tags } = $tw.wiki.getTiddler("Shelf").fields;
  $tw.wiki.addTiddler({ title: "Draft of 'Shelf'", "draft.of": "Shelf", tags });
  openNote(iframeWin, "Draft of 'Shelf'");

  const field = await iframeQueries.findByRole("combobox", { name: "Tags" });
  await user.click(field);
  const rows = iframeQueries.getAllByRole("option").map((row: Element) => row.textContent);
  expect(rows).toEqual(["[z]", "a [b] c", "x", "x/y"]);
  await user.type(field, "два слова{Enter}");

  const draft = () => $tw.wiki.getTiddler("Draft of 'Shelf'").fields.tags;
  await waitFor(() => expect(draft()).toEqual(["a [b] c", "x/y", "[z]", "два слова"]));
  wiki.disposeWikiShellIframe();
});

it("adds a tag from the normal view and writes it to the note", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeWin, user } = await wiki.open();
  const { $tw } = iframeWin as unknown as { $tw: { wiki: Wiki } };
  await twPutTiddler("Shelf", { text: "alpha", tags: "Book" });
  await twPutTiddler("Other", { text: "beta", tags: "Novel" });
  await waitForTiddlerSynced(iframeWin, "Shelf");
  await waitForTiddlerSynced(iframeWin, "Other");
  openNote(iframeWin, "Shelf");

  const frame = () => iframeDoc.querySelector<HTMLElement>('.tc-tiddler-frame[data-tiddler-title="Shelf"]');
  await waitFor(() => expect(frame()).not.toBeNull());
  const note = within(frame()!);
  const picker = await note.findByRole("combobox", { name: "Add tag" });
  expect(note.queryByRole("button", { name: "Remove Book" })).toBeNull();

  await twPutTiddler("Style", { text: "css", tags: "$:/tags/Stylesheet" });
  await waitForTiddlerSynced(iframeWin, "Style");
  await user.click(picker);
  expect((await note.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Novel"]);
  await user.type(picker, "{Backspace}book");
  expect(note.queryByRole("option")).toBeNull();
  await user.clear(picker);
  await user.type(picker, "nov");
  await user.click(await note.findByRole("option", { name: "Novel" }));
  await user.type(picker, "Gift{Enter}");

  await waitFor(() => expect($tw.wiki.getTiddler("Shelf").fields.tags).toEqual(["Book", "Novel", "Gift"]));
  await waitFor(() => expect(iframeDoc.querySelectorAll(".tc-tags-wrapper .tc-tag-label")).toHaveLength(3));

  const addBeforeThePageRefreshes = (tag: string) => {
    fireEvent.change(picker, { target: { value: tag } });
    fireEvent.keyDown(picker, { key: "Enter" });
  };
  addBeforeThePageRefreshes("red");
  addBeforeThePageRefreshes("blue");
  expect($tw.wiki.getTiddler("Shelf").fields.tags).toEqual(["Book", "Novel", "Gift", "red", "blue"]);
  wiki.disposeWikiShellIframe();
});

it("offers no tag picker on plugin views, system notes, missing notes or a read-only wiki", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin } = await wiki.open();
  const { $tw } = iframeWin as unknown as { $tw: { wiki: Wiki } };
  $tw.wiki.addTiddler({ title: "$:/temp/system", text: "system" });
  $tw.wiki.addTiddler({ title: "Locked", text: "locked", "editor.readonly": "yes" });
  $tw.wiki.addTiddler({ title: "Plain", text: "plain" });
  const hidden = ["$:/plugins/tiddly-app-all/ui/AllView", "$:/temp/system", "Locked", "Nowhere"];
  const frames = () => [...iframeDoc.querySelectorAll(".tc-tiddler-frame")];
  $tw.wiki.addTiddler({ title: "$:/StoryList", list: [...hidden, "Plain"] });

  await iframeQueries.findByRole("combobox", { name: "Add tag" });
  await waitFor(() => expect(frames()).toHaveLength(5));
  expect(iframeQueries.getAllByRole("combobox", { name: "Add tag" })).toHaveLength(1);

  $tw.wiki.addTiddler({ title: "$:/status/IsReadOnly", text: "yes" });
  await waitFor(() => expect(iframeQueries.queryByRole("combobox", { name: "Add tag" })).toBeNull());
  wiki.disposeWikiShellIframe();
});

it("keeps the cursor in the tag field when the click on it renames the note", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
  const { $tw } = iframeWin as unknown as { $tw: { wiki: Wiki } };

  await clickNewNote(iframeQueries, user);
  const frame = (name: string) =>
    iframeDoc.querySelector<HTMLElement>(`.tc-tiddler-frame[data-tiddler-title="${name}"]`)!;
  await waitFor(() => expect(iframeDoc.activeElement?.closest(".tc-tiddler-frame")).toBe(frame("Untitled")));
  await user.keyboard("Groceries");
  await user.click(await within(frame("Untitled")).findByRole("combobox", { name: "Add tag" }));

  const note = () => frame("Groceries");
  await waitFor(() => {
    const field = within(note()).getByRole("combobox", { name: "Add tag" });
    expect(iframeDoc.activeElement === field).toBe(true);
  });
  await user.keyboard("errand{Enter}");

  await waitFor(() => expect($tw.wiki.getTiddler("Groceries").fields.tags).toEqual(["errand"]));
  expect(note().querySelector(".ProseMirror")!.textContent).toBe("");
  wiki.disposeWikiShellIframe();
});
