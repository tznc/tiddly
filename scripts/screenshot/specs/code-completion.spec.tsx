import type { Page } from "playwright-core";
import { expect, it } from "vitest";
import { screenshotBrowser, writeCapture } from "../capture";
import { serveWiki } from "../wiki-server";

type WikiWindow = { $tw: { wiki: { addTiddler(fields: object): void } } };

const openNote = async (page: Page, title: string, text: string) => {
  await page.evaluate(
    (note) => {
      const { wiki } = (window as unknown as WikiWindow).$tw;
      wiki.addTiddler(note);
      wiki.addTiddler({ title: "$:/StoryList", list: `[[${note.title}]]` });
    },
    { title, text },
  );
  const note = page.locator(`[data-tiddler-title="${title}"]`);
  await note.locator(".ProseMirror, .tiddly-source-note").first().waitFor();
  const cardTransition = 600;
  await page.waitForTimeout(cardTransition);
  return note;
};

it("completes code at the cursor, and opens details in place", async () => {
  const server = await serveWiki();
  const page = await (await screenshotBrowser()).newPage({
    viewport: { width: 1100, height: 700 },
    deviceScaleFactor: 2,
  });
  const capture = async (name: string, expectation: string) =>
    writeCapture(`code-completion-${name}`, await page.screenshot(), [expectation]);
  const names = () => page.getByRole("option").allTextContents();
  try {
    await page.goto(server.url);
    await page.getByRole("button", { name: "Settings" }).first().waitFor();

    let note = await openNote(page, "Details", "<details>\n<summary>More</summary>\n\nHidden text\n</details>\n\nEnd.");
    await note.getByText("More", { exact: true }).click();
    await note.getByText("Hidden text").waitFor();
    await capture("01-details", "The details are open in the editor: 'Hidden text' shows, and no HTML source.");
    await note.getByText("Hidden text").click();
    await note.locator("textarea").press("ControlOrMeta+a");
    await page.keyboard.type("<de");
    expect((await names())[1]).toBe("details");
    await capture("02-html", "A menu right below '<de' offers 'del' and 'details', with 'del' selected.");

    note = await openNote(page, "Macro", "<<now>>\n\nEnd.");
    await note.locator('[data-block="macroCallBlock"]').click();
    const name = note.getByPlaceholder("macro name");
    await name.press("ControlOrMeta+a");
    await name.pressSequentially("to");
    expect(await names()).toContain("toc-expandable");
    await capture("03-macro", "A menu below the macro name offers 'toc' and the macros that start with it.");

    note = await openNote(page, "Source", "A ''<<now>>'' b.\n\n");
    await note.locator(".tiddly-source-button").click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type('<$list filter="[ta');
    expect((await names()).slice(0, 2)).toEqual(["tag", "tagging"]);
    await capture(
      "04-filter",
      "In the plain source, a menu at the end of '[ta' offers the operators 'tag' and 'tagging'.",
    );
    await page.keyboard.press("Enter");
    expect(await names()).toContain("Macro");
    await capture("05-titles", "After 'tag[', the menu offers the titles of the notes.");

    note = await openNote(page, "Text", "Read this next.");
    await note.locator(".ProseMirror p").first().click();
    await page.keyboard.press("End");
    await page.keyboard.type(" See [[ma");
    expect(await names()).toContain("Macro");
    await capture("06-text", "In the text of a note, a menu right below '[[ma' offers the note 'Macro'.");
    await page.keyboard.press("Enter");
    await note.getByRole("link", { name: "Macro" }).waitFor();
    await page.keyboard.type(" and <<to");
    expect(await names()).toContain("toc");
    await capture("07-text-macro", "'Macro' is a link now, and '<<to' in the same line offers the toc macros.");
  } finally {
    await page.close();
    await server.close();
  }
}, 60_000);
