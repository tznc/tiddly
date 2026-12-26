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

describe("Macro Call block", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("is removed when it is left empty, and kept when it has a name", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    tw.wiki.addTiddler({ title: "Macros", text: "Some text." });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "Macros" });
    const editor = await waitFor(
      () => {
        const element = iframeBody.querySelector<HTMLElement>('[data-tiddler-title="Macros"] .ProseMirror');
        expect(element).toBeTruthy();
        return element!;
      },
      { timeout: 15000 },
    );
    const saved = () => tw.wiki.getTiddler("Macros")?.fields.text;
    const addBlock = async () => {
      const last = Array.from(editor.querySelectorAll(":scope > p")).at(-1)!;
      await user.pointer({ keys: "[MouseLeft]", target: last, offset: last.textContent!.length });
      await user.keyboard("{Enter}/macro");
      await user.keyboard("{Enter}");
      const block = await waitFor(() => {
        const element = editor.querySelector<HTMLElement>('[data-block="macroCallBlock"]');
        expect(element).toBeTruthy();
        return element!;
      });
      if (!block.querySelector("input")) await user.click(block);
      return waitFor(() => {
        const input = editor.querySelector<HTMLInputElement>('input[placeholder="macro name"]');
        expect(input).toBeTruthy();
        return input!;
      });
    };
    const elsewhere = document.createElement.call(iframeWin.document, "button") as HTMLButtonElement;
    iframeBody.append(elsewhere);

    const name = await addBlock();
    await user.click(name);
    await user.click(editor.querySelector('input[placeholder="args"]')!);
    expect(editor.querySelector('[data-block="macroCallBlock"]')).toBeTruthy();
    await user.click(elsewhere);
    await waitFor(() => expect(saved()?.trim()).toBe("Some text."));
    expect(editor.querySelector('[data-block="macroCallBlock"]')).toBeNull();

    await user.type(await addBlock(), "now");
    await user.click(elsewhere);
    await waitFor(() => expect(saved()).toContain("<<now>>"));
    expect(saved()).not.toContain("<<>>");
  });
});
