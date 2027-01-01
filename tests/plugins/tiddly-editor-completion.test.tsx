import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import App from "../../src/App";
import { TestWiki } from "../test-utils";

type Tw = {
  wiki: {
    addTiddler(fields: Record<string, unknown>): void;
    getTiddler(title: string): { fields: { text: string } } | undefined;
  };
};

describe("completion of the code in a note", () => {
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
    const find = <T extends HTMLElement>(selector: string) =>
      waitFor(
        () => {
          const element = iframeBody.querySelector<T>(`[data-tiddler-title="${title}"] ${selector}`);
          expect(element === null).toBe(false);
          return element!;
        },
        { timeout: 15000 },
      );
    const rows = () => [...iframeBody.querySelectorAll("[role=option]")].map((row) => row.textContent);
    const saved = () => tw.wiki.getTiddler(title)?.fields.text;
    return { find, user, rows, saved };
  };

  it("offers the wiki's own macros, the note's, and their parameters in a macro block", async () => {
    const { find, user, rows, saved } = await openNote("Call", "\\procedure greet(who) Hi\n\n<<now>>\n\nEnd.");
    await user.click(await find('[data-block="macroCallBlock"]'));
    const name = await find<HTMLInputElement>('input[placeholder="macro name"]');
    await user.clear(name);
    await user.type(name, "gre");
    expect(rows()).toEqual(["greet"]);
    await user.clear(name);
    await user.type(name, "toc-sel");
    expect(rows()[0]).toBe("toc-selective-expandable");
    await user.keyboard("{Enter}");
    await user.click(await find('input[placeholder="args"]'));
    await user.keyboard("ta{Enter}Books");
    await waitFor(() => expect(saved()).toContain('<<toc-selective-expandable tag:"Books">>'));
  });

  it("offers the attributes of a widget, and filter operators in its filter", async () => {
    const { find, user, rows, saved } = await openNote("Widget", "Text.");
    const editor = await find(".ProseMirror");
    (editor as unknown as { editor: { commands: { focus(at: string): void } } }).editor.commands.focus("end");
    await waitFor(() => expect(editor.ownerDocument.activeElement === editor).toBe(true));
    await user.keyboard("{Enter}/widget{Enter}");
    const attributes = await find<HTMLInputElement>('input[placeholder="attributes"]');
    await user.clear(attributes);
    await user.click(attributes);
    await user.keyboard("fil{Enter}[[taggi{Enter}");
    expect(rows()).toContain("Widget");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(saved()).toContain('<$list filter="[tagging[]">'));
  });

  it("completes links, and the macros of the wiki, in the text of a note", async () => {
    const { find, user, rows, saved } = await openNote("Text", "\\procedure greet(who) Hi\n\nText.");
    const editor = await find(".ProseMirror");
    (editor as unknown as { editor: { commands: { focus(at: string): void } } }).editor.commands.focus("end");
    await waitFor(() => expect(editor.ownerDocument.activeElement === editor).toBe(true));
    await user.keyboard(" [[[[te");
    expect(rows()).toContain("Text");
    await user.keyboard("xt{Enter} and <<gre");
    expect(rows()).toEqual(["greet"]);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(saved()).toContain("Text. [[Text]] and <<greet >>"));
  });

  it("completes the plain source of a note", async () => {
    const { find, user, rows, saved } = await openNote("Source", "A ''<<now>>'' b.");
    await user.click(await find(".tiddly-source-button"));
    const source = await find<HTMLTextAreaElement>("textarea");
    await user.clear(source);
    await user.type(source, "<det{Enter}More");
    await waitFor(() => expect(saved()).toBe("<details>\n<summary>More</summary>\n\n</details>"));
    await user.type(source, "<$butt");
    expect(rows()[0]).toBe("$button");
  });
});
