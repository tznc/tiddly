import { render, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import App from "../../src/App";
import { twPutTiddler } from "../../src/lib/api";
import { openNote, TestWiki, waitForTiddlerSynced } from "../test-utils";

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

  await user.type(await iframeQueries.findByRole("combobox", { name: "Tags" }), "два слова{Enter}");

  const draft = () => $tw.wiki.getTiddler("Draft of 'Shelf'").fields.tags;
  await waitFor(() => expect(draft()).toEqual(["a [b] c", "x/y", "[z]", "два слова"]));
  wiki.disposeWikiShellIframe();
});
