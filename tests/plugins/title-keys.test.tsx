import { render, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { Editor } from "@tiptap/core";
import App from "../../src/App";
import { TestWiki } from "../test-utils";

type Fields = Record<string, unknown>;
type Tw = {
  wiki: { getTiddler(title: string): { fields: Fields } | undefined; addTiddler(tiddler: unknown): void };
  Tiddler: new (...parts: unknown[]) => unknown;
};
type RichEditor = HTMLElement & { editor: Editor };

/* Tab and Shift+Tab move between a note's title and its body, and typing goes on at once. */
describe("title and body keys", () => {
  let user: UserEvent;
  let wiki: TestWiki;
  let doc: Document;
  let tw: Tw;

  const open = async () => {
    render(<App />);
    wiki = new TestWiki();
    const session = await wiki.open();
    doc = session.iframeDoc;
    user = session.user;
    tw = (session.iframeWin as unknown as { $tw: Tw }).$tw;
  };

  afterEach(() => wiki.disposeWikiShellIframe());

  const inNote = <T extends HTMLElement>(note: string, part: string) =>
    waitFor(() => {
      const element = doc.querySelector<T>(`.tc-tiddler-frame[data-tiddler-title="${note}"] ${part}`);
      expect(element).toBeTruthy();
      return element as T;
    });
  const openNote = async (title: string, fields: Fields, body = ".ProseMirror") => {
    tw.wiki.addTiddler(new tw.Tiddler({ title, ...fields }));
    tw.wiki.addTiddler(new tw.Tiddler({ title: "$:/StoryList", list: [title] }));
    return inNote<RichEditor>(title, body);
  };
  const textOf = (title: string) => tw.wiki.getTiddler(title)?.fields.text;
  const cursorIn = () =>
    ["tc-title", "ProseMirror", "cm-content"].find((part) => doc.activeElement?.classList.contains(part));
  const selected = ({ editor }: RichEditor) => {
    const { doc: text, selection } = editor.state;
    return text.textBetween(selection.from, selection.to);
  };
  const cursorAfter = ({ editor }: RichEditor, text: string) => {
    editor.state.doc.descendants((node, pos) => {
      if (node.text === text) editor.commands.setTextSelection(pos + text.length);
    });
    editor.view.focus();
  };

  for (const type of ["text/vnd.tiddlywiki", "text/x-markdown"]) {
    it(`goes from title to body and back in ${type}`, async () => {
      await open();
      const body = await openNote("Shopping", { type, text: "milk" });
      await user.click(await inNote("Shopping", ".tc-title"));
      await user.keyboard("{Tab}");
      expect(cursorIn()).toBe("ProseMirror");
      expect(tw.wiki.getTiddler("Shopping")).toBeTruthy();

      cursorAfter(body, "milk");
      await user.keyboard("{Shift>}{Tab}{/Shift}");
      expect(cursorIn()).toBe("tc-title");
      expect(doc.getSelection()?.toString()).toBe("Shopping");

      await user.keyboard("Groceries{Tab}, eggs");
      await waitFor(() => expect(textOf("Groceries")).toBe("milk, eggs"));
      expect(tw.wiki.getTiddler("Shopping")).toBeUndefined();
    });
  }

  it("names a note that has no name yet", async () => {
    await open();
    cursorAfter(await openNote("Untitled", { text: "milk" }), "milk");
    await user.keyboard("{Shift>}{Tab}{/Shift}Groceries{Tab}, eggs");
    await waitFor(() => expect(textOf("Groceries")).toBe("milk, eggs"));
    expect(tw.wiki.getTiddler("Untitled")).toBeUndefined();
  });

  it("outdents a nested list item before it goes to the title", async () => {
    await open();
    cursorAfter(await openNote("List", { text: "* one\n** two" }), "two");
    await user.keyboard("{Shift>}{Tab}{/Shift}");
    await waitFor(() => expect(textOf("List")).toBe("* one\n* two"));
    expect(cursorIn()).toBe("ProseMirror");
    await user.keyboard("{Shift>}{Tab}{/Shift}");
    expect(cursorIn()).toBe("tc-title");
    expect(textOf("List")).toBe("* one\n* two");
  });

  it("outdents an indented block before it goes to the title", async () => {
    await open();
    cursorAfter(await openNote("Deep", { text: "@@margin-left:2rem;\none\n@@" }), "one");
    await user.keyboard("{Shift>}{Tab}{/Shift}");
    await waitFor(() => expect(textOf("Deep")).toBe("one"));
    expect(cursorIn()).toBe("ProseMirror");
    await user.keyboard("{Shift>}{Tab}{/Shift}");
    expect(cursorIn()).toBe("tc-title");
  });

  it("outdents a paragraph that a selection from a list item reaches", async () => {
    await open();
    const note = await openNote("Mixed", { text: "* item\n\n@@margin-left:2rem;\npara\n@@" });
    cursorAfter(note, "item");
    const from = note.editor.state.selection.from - 2;
    cursorAfter(note, "para");
    note.editor.commands.setTextSelection({ from, to: note.editor.state.selection.from - 2 });
    await user.keyboard("{Shift>}{Tab}{/Shift}");
    await waitFor(() => expect(textOf("Mixed")).toBe("* item\n\npara"));
    expect(cursorIn()).toBe("ProseMirror");
  });

  it("goes back through the cells of a table before it goes to the title", async () => {
    await open();
    const table = await openNote("Table", { text: "|Oats|Milk|" });
    cursorAfter(table, "Milk");
    await user.keyboard("{Shift>}{Tab}{/Shift}");
    expect(cursorIn()).toBe("ProseMirror");
    expect(selected(table)).toBe("Oats");
    await user.keyboard("{Shift>}{Tab}{/Shift}");
    expect(cursorIn()).toBe("tc-title");
  });

  for (const [menu, keys, row] of [
    ["slash", "/", "Paragraph"],
    ["citation", "[[@", "Citation settings…"],
  ]) {
    it(`stays in the body while the ${menu} menu is open`, async () => {
      await open();
      await user.click(await openNote("Menu", { text: "" }));
      await user.keyboard(keys);
      await within(doc.body).findByRole("button", { name: row });
      await user.keyboard("{Shift>}{Tab}{/Shift}");
      expect(cursorIn()).toBe("ProseMirror");
      await user.keyboard("{Escape}{Shift>}{Tab}{/Shift}");
      expect(cursorIn()).toBe("tc-title");
    });
  }

  it("renames an Org note that is open as source", async () => {
    await open();
    await openNote("Plan", { type: "text/x-org", text: "* Review" }, ".tc-tiddler-body");
    await user.click(await inNote("Plan", "button[title='More actions']"));
    await user.click(await inNote("Plan", "button[title='Edit this tiddler']"));
    const draft = "Draft of 'Plan' by local";
    const source = await inNote(draft, ".cm-content");
    expect((await inNote(draft, ".tc-title")).textContent).toBe("Plan");

    source.focus();
    await user.keyboard("{Shift>}{Tab}{/Shift}Weekly plan{Tab}");
    expect(cursorIn()).toBe("cm-content");
    await user.click(await inNote(draft, "button[title='Confirm changes to this tiddler']"));
    await waitFor(() => expect(textOf("Weekly plan")).toBe("* Review"));
    expect(tw.wiki.getTiddler("Plan")).toBeUndefined();
  });

  it("keeps Tab in the text, and the note's buttons in reach of the keyboard", async () => {
    await open();
    const body = await openNote("Shopping", { text: "milk" });
    cursorAfter(body, "milk");
    await user.keyboard("{Alt>}{F10}{/Alt}");
    expect(doc.activeElement?.getAttribute("aria-label")).toBe("Text style: Normal text");

    cursorAfter(body, "milk");
    await user.keyboard("{Shift>}{Tab}{/Shift}{Shift>}{Tab}{/Shift}");
    expect(doc.activeElement?.closest(".tc-tiddler-controls")).toBeTruthy();

    cursorAfter(body, "milk");
    await user.keyboard("{Tab}");
    expect(cursorIn()).toBe("ProseMirror");
    expect(body.textContent).toBe("milk");
  });

  it("has no title to go to in a read-only note", async () => {
    await open();
    const body = await openNote("Locked", { text: "milk", "editor.readonly": "yes" });
    await user.click(body);
    await user.keyboard("{Shift>}{Tab}{/Shift}x");
    expect(doc.querySelectorAll('[data-tiddler-title="Locked"] .tc-title')).toHaveLength(0);
    expect(textOf("Locked")).toBe("milk");
  });
});
