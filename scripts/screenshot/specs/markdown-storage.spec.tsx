import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

type IframeTw = {
  $tw: {
    wiki: { addTiddler(fields: Record<string, string>): void; getTiddlerText(title: string): string | undefined };
  };
};

it("captures turning on Markdown storage from the Settings dialog", async () => {
  const shellUser = userEvent.setup();
  render(<App />);
  const wiki = new TestWiki();
  const { iframeQueries, iframeWin, user } = await wiki.open();
  const tw = (iframeWin as unknown as IframeTw).$tw;

  await user.click(await iframeQueries.findByText("Settings", { selector: "button *" }));
  const dialog = await screen.findByRole("dialog", { name: "Settings" });
  await shellUser.click(within(dialog).getByRole("tab", { name: "Behaviour" }));
  const toggle = await within(dialog).findByRole("switch", { name: "Store notes as Markdown" });
  await waitFor(() => expect(toggle.hasAttribute("disabled")).toBe(false));
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  await captureDocument(document, {
    name: "markdown-storage-01-off-by-default",
    expectations: [
      "The Behaviour tab is selected and shows a 'Storage' section above 'Code blocks'; 'Store notes as Markdown' has a 'Requires Editor plugin' badge.",
      "The 'Store notes as Markdown' row explains that notes become .md files only when Markdown shows them exactly as they look now.",
      "The 'Store notes as Markdown' switch is off, and there is no 'Convert existing notes' button.",
    ],
  });

  await shellUser.click(toggle);
  await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
  await waitFor(() => expect(tw.wiki.getTiddlerText("$:/config/tiddly/MarkdownStorage")).toBe("yes"));
  await captureDocument(document, {
    name: "markdown-storage-02-on",
    expectations: [
      "The 'Store notes as Markdown' switch is on; the Code blocks switch is unchanged.",
      "A new 'Existing notes' row with a 'Convert existing notes' button appears under the switch.",
    ],
  });

  act(() => {
    tw.wiki.addTiddler({ title: "Plain", text: "''bold'' and [[Other]]" });
  });
  await waitFor(() => expect(existsSync(join(wiki.tiddlersDir, "Plain.md"))).toBe(true), { timeout: 10000 });
  expect(readFileSync(join(wiki.tiddlersDir, "Plain.md"), "utf8")).toBe("**bold** and [Other](<#Other>)");
  expect(existsSync(join(wiki.tiddlersDir, "Plain.tid"))).toBe(false);

  await shellUser.click(within(dialog).getByRole("button", { name: "Convert existing notes" }));
  await waitFor(() => expect(within(dialog).getByRole("status").textContent).toMatch(/^Converted/), { timeout: 10000 });
  await captureDocument(document, {
    name: "markdown-storage-03-converted",
    expectations: [
      "Under the switch, an 'Existing notes' row explains that older notes stay .tid files until edited, with a 'Convert existing notes' button.",
      "Below that explanation, a line reports how many notes were converted.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 90000);
