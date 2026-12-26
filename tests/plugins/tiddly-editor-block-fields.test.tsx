import { fireEvent, render, waitFor } from "@testing-library/react";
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
    return { editor, user, field, saved, win: iframeWin };
  };

  it("takes the typing after a slash insert, and Enter or Escape goes back to the text", async () => {
    const { editor, user, field, saved, win } = await openNote("Slash", "Some text.");
    const newLine = async (command: string) => {
      (editor as unknown as { editor: { commands: { focus(at: string): void } } }).editor.commands.focus("end");
      await waitFor(() => expect(win.document.activeElement).toBe(editor));
      await user.keyboard(`{Enter}/${command}`);
      await user.keyboard("{Enter}");
    };

    await newLine("macro");
    const name = await field('input[placeholder="macro name"]');
    await user.keyboard("now");
    // Enter that ends an input method's composition stays in the field.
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
    await field('input[placeholder="Tiddler title"]');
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
});
