import { render, within } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures building and saving an Anki CSV export path", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();

  await user.click(await iframeQueries.findByText("Anki", { selector: "button *" }));
  // Navigating to a shadow-only view tiddler for the first time briefly renders the
  // generic editor chrome before TW settles the story river on the manager widget --
  // wait for the real content instead of capturing that transient frame.
  await iframeQueries.findByText("Anki export", { selector: "div" });
  await captureDocument(iframeDoc, {
    name: "anki-export-01-empty",
    expectations: [
      "The left sidebar shows a highlighted/active 'Anki' entry alongside Home, Inbox, Journal, All, Trash and Settings.",
      "The main panel shows an 'Anki export' heading, a 'New export path' button, and says there are no export paths yet.",
    ],
  });

  await user.click(await iframeQueries.findByText("New export path", { selector: "button" }));
  const dialog = await iframeQueries.findByRole("dialog");
  const dialogQueries = within(dialog);
  await user.type(await dialogQueries.findByPlaceholderText("Spanish vocab"), "Spanish vocab");
  // userEvent.type() parses `[` as the start of a special-key sequence, so a literal
  // filter bracket would need escaping; paste() sidesteps that and types the string as-is.
  await user.click(await dialogQueries.findByPlaceholderText("[tag[Spanish]]"));
  await user.paste("[tag[Spanish]]");
  await captureDocument(iframeDoc, {
    name: "anki-export-02-dialog-filled",
    expectations: [
      "A dialog titled 'New export path' is open with the Name field showing 'Spanish vocab' and the Filter field showing '[tag[Spanish]]'.",
    ],
  });

  await user.click(dialogQueries.getByRole("button", { name: "Save" }));
  await iframeQueries.findByText("Spanish vocab", { selector: "div" });
  await captureDocument(iframeDoc, {
    name: "anki-export-03-saved",
    expectations: [
      "The 'New export path' dialog is closed and a card for 'Spanish vocab' is now listed with Export, Edit and Delete buttons.",
    ],
  });

  const exportButton = (await iframeQueries.findByRole("button", { name: "Export" })) as HTMLButtonElement;
  expect(exportButton.disabled).toBeFalsy();

  wiki.disposeWikiShellIframe();
}, 60000);
