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

describe("Edit source in the More menu of a note", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openNotes = async (...notes: Record<string, string>[]) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    for (const note of notes) tw.wiki.addTiddler(note);
    tw.wiki.addTiddler({ title: "$:/StoryList", list: notes.map(({ title }) => title).join(" ") });
    const find = <T extends HTMLElement>(title: string, selector: string) =>
      waitFor(
        () => {
          const element = iframeBody.querySelector<T>(`[data-tiddler-title="${title}"] ${selector}`);
          expect(element === null).toBe(false);
          return element!;
        },
        { timeout: 15000 },
      );
    const openMenu = async (title: string) => {
      await user.click(await find(title, '[aria-haspopup="menu"]'));
      return find(title, '[role="menu"]');
    };
    const saved = (title: string) => tw.wiki.getTiddler(title)?.fields.text;
    return { find, iframeBody, openMenu, saved, user };
  };

  it.each([
    ["", "Some ''bold'' text."],
    ["text/x-markdown", "Some **bold** text."],
  ])("opens the plain text of a note of type %j, saves it, and goes back", async (type, text) => {
    const { find, iframeBody, openMenu, saved, user } = await openNotes(
      { title: "Plan", text, ...(type && { type }) },
      { title: "Other", text: "Other text." },
    );
    await user.click(await find("Plan", ".ProseMirror"));
    await openMenu("Plan");
    await user.click(await find("Plan", '[role="menu"] [aria-label="Edit source"]'));

    const source = await find<HTMLTextAreaElement>("Plan", "textarea");
    expect(source.value).toBe(text);
    expect(source.ownerDocument.activeElement === source).toBe(true);
    expect(iframeBody.querySelector('[data-tiddler-title="Other"] textarea')).toBeNull();

    await user.type(source, " More.");
    await waitFor(() => expect(saved("Plan")).toContain("More."));
    await user.click(await find("Plan", ".tiddly-source-button"));
    expect((await find("Plan", ".ProseMirror")).textContent).toContain("More.");
  });

  it("shows what was typed just before", async () => {
    const { find, openMenu, user } = await openNotes({ title: "Plan", text: "One" });
    await user.type(await find("Plan", ".ProseMirror p"), " two");
    await openMenu("Plan");
    await user.click(await find("Plan", '[role="menu"] [aria-label="Edit source"]'));
    expect((await find<HTMLTextAreaElement>("Plan", "textarea")).value).toContain("two");
  });

  it("is not offered for a read-only note or one of another type", async () => {
    const { openMenu } = await openNotes(
      { title: "Style", text: "a {}", type: "text/css" },
      { title: "Skipped", text: "Text", "tiddly-editor-skip": "yes" },
    );
    for (const title of ["Style", "Skipped"]) {
      const menu = await openMenu(title);
      expect(menu.querySelector('[aria-label="Edit this tiddler"]')).not.toBeNull();
      expect(menu.querySelector('[role="menuitem"][aria-label="Edit source"]')).toBeNull();
    }
  });
});
