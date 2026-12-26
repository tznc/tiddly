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

describe("Empty Macro Call block", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("shows a placeholder that opens its fields, and keeps the saved <<>>", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    const text = "Some text.\n\n<<>>\n\nMore.";
    tw.wiki.addTiddler({ title: "Macros", text });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "Macros" });
    const editor = await waitFor(
      () => {
        const element = iframeBody.querySelector<HTMLElement>('[data-tiddler-title="Macros"] .ProseMirror');
        expect(element).toBeTruthy();
        return element!;
      },
      { timeout: 15000 },
    );
    const note = within(editor);
    const placeholder = await waitFor(() => note.getByRole("button", { name: "Empty macro" }));
    expect(tw.wiki.getTiddler("Macros")?.fields.text).toBe(text);

    // The press alone opens it: a form closing above would move it before the click.
    fireEvent.mouseDown(placeholder);
    await waitFor(() => expect(editor.querySelector('input[placeholder="macro name"]')).not.toBeNull());
    await user.click(note.getByText("More."));
    const again = await waitFor(() => note.getByRole("button", { name: "Empty macro" }));

    again.focus();
    await user.keyboard("{Enter}");
    const name = await waitFor(() => {
      const input = editor.querySelector<HTMLInputElement>('input[placeholder="macro name"]');
      expect(input).toBeTruthy();
      return input!;
    });
    expect(tw.wiki.getTiddler("Macros")?.fields.text).toBe(text);
    await user.type(name, "now");
    await waitFor(() =>
      expect(tw.wiki.getTiddler("Macros")?.fields.text.trim()).toBe("Some text.\n\n<<now>>\n\nMore."),
    );
  });
});
