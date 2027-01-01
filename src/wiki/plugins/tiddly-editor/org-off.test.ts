import { Editor } from "@tiptap/core";
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { loadDeadlineWarnings } from "../tiddly-org/agenda-wiki";
import NoteEditor, { noteExtensions } from "./Editor";

const DISABLED = "$:/config/Plugins/Disabled/$:/plugins/tiddly-app-org";
const stubOrg = (on: boolean) =>
  vi.stubGlobal("$tw", {
    wikiRules: {},
    config: {},
    Wiki: { parsers: {} },
    wiki: {
      getTiddler: () => undefined,
      getTiddlerList: () => [],
      getTiddlerDataCached: () => [],
      filterTiddlers: () => [],
      renderText: () => "",
      getTiddlerText: (title: string) => (title === DISABLED && !on ? "yes" : undefined),
      parseText: () => ({ tree: [] }),
    },
  });

Element.prototype.scrollIntoView = () => {};

let editor: Editor | undefined;
afterEach(() => {
  cleanup();
  editor?.destroy();
  editor = undefined;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const open = (content: string) => {
  const element = document.body.appendChild(document.createElement("div"));
  editor = new Editor({
    element,
    extensions: noteExtensions("Note", true),
    content,
  });
  return editor;
};

const extensionsNamed = (markdown: boolean) =>
  Object.fromEntries(noteExtensions("Note", markdown).map((extension) => [extension.name, extension]));

describe.each([true, false])("the editor with Org-mode off (markdown: %s)", (markdown) => {
  it.each([false, true])("has the task shortcut only with Org-mode on (%s)", (on) => {
    stubOrg(on);
    expect("orgShortcuts" in extensionsNamed(markdown)).toBe(on);
  });
});

describe("Org-mode off", () => {
  it.each([false, true])("shows a block's language, and Run only with Org-mode on (%s)", async (on) => {
    stubOrg(on);
    const fields = { title: "Note", type: "text/x-markdown", text: "```sh :results output\necho hi\n```" };
    render(createElement(NoteEditor, { tiddlerTitle: "Note", tiddler: { fields } }));
    expect((await screen.findByLabelText<HTMLInputElement>("Language")).value).toBe("sh");
    expect(Boolean(screen.queryByRole("button", { name: "Run" }))).toBe(on);
    expect(Boolean(screen.queryByLabelText("Header args"))).toBe(on);
  });

  it.each([
    [false, "No matching commands"],
    [true, "Set deadline…"],
  ])("with Org-mode on: %s, /dead offers %s", async (on, offered) => {
    stubOrg(on);
    open("").chain().focus().insertContent("/dead").run();
    await vi.waitFor(() => expect(document.body.lastElementChild?.textContent).toBe(offered));
  });

  it("keeps a code block's header args", () => {
    stubOrg(false);
    const note = "```sh :results output\necho hi\n```";
    const storage = open(note).storage as unknown as {
      markdown: { getMarkdown(): string };
    };
    expect(storage.markdown.getMarkdown()).toBe(note);
  });

  it("warns about no deadline", () => {
    const wiki = (off: boolean) => ({
      filterTiddlers: () => ["Task"],
      getTiddler: () => ({ fields: { todo: "TODO", deadline: "2026-12-01" } }),
      getTiddlerText: (title: string) => (title === DISABLED && off ? "yes" : undefined),
    });
    const now = new Date(2026, 11, 26);
    expect(loadDeadlineWarnings(wiki(false), now)).toHaveLength(1);
    expect(loadDeadlineWarnings(wiki(true), now)).toEqual([]);
  });
});
