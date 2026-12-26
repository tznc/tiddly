import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { loadDeadlineWarnings } from "../tiddly-org/agenda-wiki";
import { noteExtensions } from "./Editor";

const DISABLED = "$:/config/Plugins/Disabled/$:/plugins/tiddly-org";
const stubOrg = (on: boolean) =>
  vi.stubGlobal("$tw", {
    Wiki: { parsers: {} },
    wiki: {
      getTiddlerText: (title: string) => (title === DISABLED && !on ? "yes" : undefined),
      parseText: () => ({ tree: [] }),
    },
  });

Element.prototype.scrollIntoView = () => {};

let editor: Editor | undefined;
afterEach(() => {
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
  it("has no task shortcut and no Run button on code blocks", () => {
    stubOrg(false);
    const extensions = extensionsNamed(markdown);
    expect(extensions.orgShortcuts).toBeUndefined();
    expect((extensions.codeBlock.config as { addNodeView?: unknown }).addNodeView).toBeUndefined();
  });

  it("has both with Org-mode on", () => {
    stubOrg(true);
    const extensions = extensionsNamed(markdown);
    expect(extensions.orgShortcuts).toBeDefined();
    expect((extensions.codeBlock.config as { addNodeView?: unknown }).addNodeView).toBeDefined();
  });
});

describe("Org-mode off", () => {
  it.each([
    [false, "No matching commands"],
    [true, "Deadline"],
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
