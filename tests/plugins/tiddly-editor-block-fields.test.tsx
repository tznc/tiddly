import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import App from "../../src/App";
import { TestWiki } from "../test-utils";

type Tw = {
  wiki: {
    addTiddler(fields: Record<string, unknown>): void;
    getTiddler(title: string): { fields: { text: string } } | undefined;
  };
};

describe("fields of macro, widget, HTML and embed blocks", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openNote = async (title: string, text: string) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    tw.wiki.addTiddler({ title, text });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: title });
    const editor = await waitFor(
      () => {
        const element = iframeBody.querySelector<HTMLElement>(`[data-tiddler-title="${title}"] .ProseMirror`);
        expect(element).toBeTruthy();
        return element!;
      },
      { timeout: 15000 },
    );
    const field = (selector: string) =>
      waitFor(() => {
        const element = editor.querySelector<HTMLInputElement>(`[data-block] ${selector}`);
        expect(element).toBeTruthy();
        expect(iframeWin.document.activeElement === element).toBe(true);
        return element!;
      });
    const saved = () => tw.wiki.getTiddler(title)?.fields.text;
    const newLine = async (command: string) => {
      (editor as unknown as { editor: { commands: { focus(at: string): void } } }).editor.commands.focus("end");
      await waitFor(() => expect(iframeWin.document.activeElement).toBe(editor));
      await user.keyboard(`{Enter}/${command}`);
      await user.keyboard("{Enter}");
    };
    return { editor, user, field, saved, newLine, win: iframeWin };
  };

  it("takes the typing after a slash insert, and Enter or Escape goes back to the text", async () => {
    const { editor, user, field, saved, newLine, win } = await openNote("Slash", "Some text.");
    await newLine("macro");
    const name = await field('input[placeholder="macro name"]');
    await user.keyboard("now");
    fireEvent.keyDown(name, { key: "Enter", isComposing: true });
    expect(win.document.activeElement).toBe(name);
    await user.click(editor.querySelector('input[placeholder="args"]')!);
    await field('input[placeholder="args"]');
    await user.keyboard("YYYY{Enter}after");
    await waitFor(() => expect(saved()).toContain("<<now YYYY>>\n\nafter"));

    await newLine("html");
    await field("textarea");
    await user.keyboard("{Enter}more{Escape}end");
    await waitFor(() => expect(saved()).toContain("</div>\nmore\n\nend"));

    await newLine("transclusion");
    await field('input[placeholder="Note title"]');
    await user.keyboard("Slash");

    await newLine("widget");
    const tag = await field('input[placeholder="widget"]');
    await user.clear(tag);
    await user.keyboard("button{Enter}Press");
    await waitFor(() => expect(saved()).toMatch(/\{\{Slash\}\}[\s\S]*<\$button[^>]*>\s*Press/));
  });

  it("opens a clicked block with its field ready, so typing does not replace the block", async () => {
    const { editor, user, field, saved } = await openNote("Click", "<div>one</div>\n\n<<now>>\n\nEnd.");
    const block = (kind: string) => editor.querySelector<HTMLElement>(`[data-block="${kind}"]`)!;

    await user.click(block("htmlBlock"));
    await field("textarea");
    await user.keyboard("!");
    await waitFor(() => expect(saved()).toContain("<div>one</div>!"));

    await user.click(block("macroCallBlock"));
    await field('input[placeholder="macro name"]');
    await user.keyboard("ab");
    await user.click(editor.querySelector('input[placeholder="args"]')!);
    await user.keyboard("cd");
    await waitFor(() => expect(saved()).toContain("<<nowab cd>>"));
    expect(saved()).toContain("<div>one</div>!");
  });

  it("goes back to the text above with Shift+Tab, so typing does not replace the block", async () => {
    const { editor, user, field, saved } = await openNote("Back", "Top.\n\n<<now>>\n\nEnd.");
    await user.click(editor.querySelector('[data-block="macroCallBlock"]')!);
    const name = await field('input[placeholder="macro name"]');
    expect(fireEvent.keyDown(name, { key: "Tab", shiftKey: true })).toBe(false);
    await user.keyboard("More");
    await waitFor(() => expect(saved()).toBe("Top.More\n\n<<now>>\n\nEnd."));
  });

  it("leaves a click on a field in an opened embed to that field", async () => {
    const { editor, user, saved, win } = await openNote("Host", "{{Tasks}}\n\nEnd.");
    (win as unknown as { $tw: Tw }).$tw.wiki.addTiddler({
      title: "Tasks",
      text: "<$edit-text tiddler='Tasks' field='todo'/> <label>Milk <input type='checkbox'/></label>",
    });
    await user.click(await waitFor(() => within(editor).getByRole("button", { name: /expand/i })));
    const field = await waitFor(() => {
      const input = editor.querySelector<HTMLInputElement>('[data-block] input:not([type="checkbox"])');
      expect(input).toBeTruthy();
      return input!;
    });
    const isFormOpen = () => editor.querySelector("[data-form]") !== null;
    await user.click(field);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(isFormOpen()).toBe(false);
    await user.click(within(editor).getByText("Milk"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(isFormOpen()).toBe(false);
    expect(saved()).toBe("{{Tasks}}\n\nEnd.");
  });

  it("leaves a click on a summary to its details, and opens the HTML from the rest of the block", async () => {
    const { editor, user, field } = await openNote(
      "Details",
      "<details open>\n<summary>More</summary>\n\nHidden\n</details>\n\nEnd.",
    );
    await user.click(await waitFor(() => within(editor).getByText("More")));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(editor.querySelector("[data-form]") === null).toBe(true);
    await user.click(editor.querySelector('[data-block="htmlBlock"]')!);
    await field("textarea");
  });

  it("takes back a block that was just inserted with undo", async () => {
    const { editor, field, newLine } = await openNote("Undo", "Some text.");
    await newLine("macro");
    const name = await field('input[placeholder="macro name"]');
    fireEvent.keyDown(name, { key: "z", ctrlKey: true });
    await waitFor(() => expect(editor.querySelector("[data-block]") === null).toBe(true));
    expect(editor.textContent).toContain("Some text.");
  });
});
