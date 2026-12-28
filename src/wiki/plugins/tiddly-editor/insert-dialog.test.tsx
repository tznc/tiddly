import type { Editor as TiptapEditor } from "@tiptap/core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import Editor from "./Editor";

declare const $tw: { wiki: { filterTiddlers(filter: string): string[]; tiddlerExists(title: string): boolean } };

const URL = "https://example.com/a";
const EMBED = "Asset / Tiddler Embed";
const user = userEvent.setup();
const promptInTheMacApp = () => null;

const note = { fields: {} as Record<string, unknown> };
const others = new Map<string, typeof note>();
const find = (title: string) => (title === "Note" ? note : others.get(title));
const saved = () => String(note.fields.text);
let editor: TiptapEditor;

const open = (text: string, type?: string) => {
  note.fields = { title: "Note", text, type };
  const { container } = render(<Editor tiddler={note} tiddlerTitle="Note" />);
  editor = (
    container.querySelector(".ProseMirror") as unknown as {
      editor: TiptapEditor;
    }
  ).editor;
};

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const field = (name: string) =>
  screen.findByRole<HTMLInputElement>(name === "Note or web address" ? "combobox" : "textbox", { name });
const fill = async (name: string, value: string) => fireEvent.change(await field(name), { target: { value } });

const answerWith = async (keys: string) => {
  await screen.findByRole("dialog");
  await user.keyboard(keys);
};

const typeSlashCommand = async (name: string) => {
  editor.chain().focus("end").splitBlock().insertContent(`/${name}`).run();
  await waitFor(() => expect(document.querySelector("body > div.fixed button")).not.toBeNull());
  fireEvent.keyDown(editor.view.dom, { key: "Enter" });
};

const WEB_ADDRESS = "Or paste a web address";
const choose = async (file: File) => {
  await screen.findByRole("dialog");
  await userEvent.upload(screen.getByLabelText("Image file"), file, {
    applyAccept: false,
  });
};
const picture = (name: string, type = "image/png") => new File(["pixels"], name, { type });
const shown = () => editor.view.dom.querySelector("img[alt]")?.getAttribute("src");

const EMBEDDED = "\n\n{{Shopping list}}\n\n";
const COMMANDS = [
  ["Link", "link", `${URL}{Tab}Site`, `[[Site|${URL}]]`, `[Site](${URL})`],
  ["Image", "image", `${URL}{Tab}Cat`, `[img[Cat|${URL}]]`, `![Cat](${URL})`],
  [EMBED, "embed", "shopping list", EMBEDDED, EMBEDDED],
];

beforeEach(() => {
  others.clear();
  vi.stubGlobal("prompt", promptInTheMacApp);
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("$tw", {
    Wiki: { parsers: {} },
    utils: { isLinkExternal: (to: string) => to.startsWith("https:"), decodeURIComponentSafe: decodeURIComponent },
    Tiddler: function (this: typeof note, ...parts: ({ fields?: object } & object)[]) {
      this.fields = Object.assign({}, ...parts.map((part) => part.fields ?? part));
    },
    wiki: {
      getTiddler: find,
      addTiddler: (changed: typeof note) =>
        changed.fields.title === "Note"
          ? Object.assign(note, changed)
          : others.set(String(changed.fields.title), changed),
      getTiddlerText: (title: string) => find(title)?.fields.text,
      getCreationFields: () => ({}),
      getModificationFields: () => ({}),
      filterTiddlers: () => ["Note", "Shopping and packing list", "Shopping list", "Odd {name}"],
      tiddlerExists: (title: string) => ["Plan.md", "Shopping list"].includes(title) || others.has(title),
      parseText: () => ({}),
      makeWidget: () => ({ render: () => {}, destroy: () => {} }),
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  });
});

describe.each([
  ["wikitext", undefined, 0],
  ["Markdown", "text/x-markdown", 1],
] as const)("Link, Image and Embed in a %s note", (_kind, type, column) => {
  it.each(COMMANDS)("the %s button puts it at the cursor", async (button, _slash, answer, ...expected) => {
    open("Before after", type);
    editor.commands.setTextSelection(7);
    press(button);
    await answerWith(`${answer}{Enter}`);
    await waitFor(() => expect(saved()).toContain(expected[column]));
    expect(saved().replace(expected[column], "|")).toMatch(/^Before\| ?after$/);
    await waitFor(() => expect(editor.view.hasFocus()).toBe(true));
  });

  it.each(COMMANDS)("the slash command for %s puts it in its place", async (_button, slash, answer, ...expected) => {
    open("Before", type);
    await typeSlashCommand(slash);
    await answerWith(`${answer}{Enter}`);
    await waitFor(() => expect(saved().trim()).toBe(`Before\n\n${expected[column].trim()}`));
  });

  it.each(COMMANDS)("Escape after the %s button or /%s changes nothing", async (button, slash) => {
    open("Before", type);
    editor.commands.setTextSelection({ from: 2, to: 4 });
    press(button);
    await answerWith("x{Escape}");
    await waitFor(() => expect(editor.view.hasFocus()).toBe(true));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(editor.state.selection).toMatchObject({ from: 2, to: 4 });
    await typeSlashCommand(slash);
    await answerWith("{Escape}");
    await waitFor(() => expect(editor.view.hasFocus()).toBe(true));
    expect(editor.getText().trim()).toBe("Before");
  });

  const modK = () => {
    const reachedPalette = vi.fn();
    window.addEventListener("keydown", reachedPalette);
    const notPrevented = fireEvent.keyDown(editor.view.dom, { key: "k", code: "KeyK", ctrlKey: true });
    window.removeEventListener("keydown", reachedPalette);
    return {
      dialog: Boolean(screen.queryByRole("dialog")),
      prevented: !notPrevented,
      reached: reachedPalette.mock.calls.length,
    };
  };

  it.each([
    ["selected words", "Before after", { from: 1, to: 7 }, "Add link", "Before"],
    ["the caret in a link", [`[[Site|${URL}]] end`, `[Site](${URL}) end`][column], 3, "Edit link", "Site"],
  ])("Mod+K with %s opens the link dialog, not the command palette", async (_name, text, selection, title, words) => {
    open(text, type);
    editor.commands.setTextSelection(selection);
    expect(modK()).toEqual({ dialog: true, prevented: true, reached: 0 });
    expect((await screen.findByRole("dialog")).textContent).toContain(title);
    expect((await field("Text")).value).toBe(words);
  });

  it.each([
    ["a caret in plain text", 3, true],
    ["a read-only note", { from: 1, to: 7 }, false],
  ])("Mod+K with %s is left to the command palette", (_name, selection, editable) => {
    open("Before after", type);
    editor.setEditable(editable);
    editor.commands.setTextSelection(selection);
    expect(modK()).toEqual({ dialog: false, prevented: false, reached: 1 });
  });

  it("links the selected text and keeps its formatting", async () => {
    open("Before after", type);
    editor.chain().setTextSelection({ from: 1, to: 7 }).toggleBold().run();
    press("Link");
    expect((await field("Text")).value).toBe("Before");
    await user.keyboard(`${URL}{Enter}`);
    await waitFor(() => expect(saved()).toContain(URL));
    expect(editor.getHTML()).toMatch(/<a [^>]*><strong>Before<\/strong><\/a> after/);
  });

  it("keeps a selected image when a link is added or changed", async () => {
    open([`[img[${URL}]]`, `[![](${URL})](https://a.co)`][column], type);
    editor.commands.setTextSelection({ from: 1, to: 2 });
    press("Link");
    await answerWith("https://b.co{Enter}");
    await waitFor(() => expect(saved()).toBe([`[img[${URL}]][[https://b.co]]`, `[![](${URL})](https://b.co)`][column]));
  });

  it("changes or removes the link around the cursor and keeps its address", async () => {
    open([`[[Site|Node.js]] end`, `[Site](Node.js) end`][column], type);
    editor.commands.setTextSelection(3);
    press("Link");
    expect([(await field("Note or web address")).value, (await field("Text")).value]).toEqual(["Node.js", "Site"]);
    await answerWith("{Tab}Home{Enter}");
    await waitFor(() => expect(saved()).toBe([`[[Home|Node.js]] end`, `[Home](Node.js) end`][column]));
    press("Link");
    await user.click(await screen.findByText("Remove link"));
    await waitFor(() => expect(saved()).toBe("Home end"));
  });

  it.each([
    ["Link", "Before", "", "Enter an address."],
    ["Image", "Before", " ", "Enter an address."],
    ["Link", "Before", "javascript:alert(1)", "Use an address that starts with https://."],
    ["Link", "Before", " JavaScript :alert(1)", "Use an address that starts with https://."],
    ["Image", "Before", "javascript:alert(1)", "Use an address that starts with https://."],
    ["Link", "```\ncode\n```", URL, "A code block cannot hold links or images."],
    ["Image", "```\ncode\n```", URL, "A code block cannot hold links or images."],
  ])("%s in %j with the address %j shows a message and adds nothing", async (button, text, address, message) => {
    open(text, type);
    const before = editor.getHTML();
    press(button);
    const label = button === "Link" ? "Note or web address" : WEB_ADDRESS;
    await fill(label, address);
    await user.click(screen.getByRole("button", { name: `Add ${button.toLowerCase()}` }));
    expect((await screen.findByRole("alert")).textContent).toBe(message);
    expect(document.activeElement).toBe(await field(label));
    expect(editor.getHTML()).toBe(before);
  });

  it.each([
    ["example.com/a", "https://example.com/a"],
    ["Plan.md", ["Plan.md", "#Plan.md"][column]],
    ["https://example.com/?a[]=1|2", "https://example.com/?a"],
    ["https://example.com/a b", "https://example.com/a"],
  ])("a link to %s is still a link when the note is opened again", async (address, start) => {
    open("", type);
    press("Link");
    await fill("Note or web address", address);
    await answerWith("{Tab}Site{Enter}");
    await waitFor(() => expect(saved()).toContain("Site"));
    cleanup();
    open(saved(), type);
    expect(editor.getText().trim()).toBe("Site");
    expect(editor.getHTML()).toContain(`href="${start}`);
  });

  it("stores a chosen picture as an image note, shows it and puts it at the cursor", async () => {
    open("Before after", type);
    editor.commands.setTextSelection(7);
    press("Image");
    await fill("Description", "Cat");
    await choose(picture("My cat.png"));
    const expected = ["[img[Cat|My-cat.png]]", "![Cat](My-cat.png)"][column];
    await waitFor(() => expect(saved()).toContain(expected));
    expect(saved().replace(expected, "|")).toMatch(/^Before\| ?after$/);
    expect(others.get("My-cat.png")?.fields).toMatchObject({
      type: "image/png",
      text: btoa("pixels"),
    });
    expect(shown()).toBe(`data:image/png;base64,${btoa("pixels")}`);
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(editor.view.hasFocus()).toBe(true));
  });

  it("keeps a picture that has the same name, and reads a name that is not ASCII", async () => {
    others.set("café.png", {
      fields: { title: "café.png", type: "image/png", text: "old" },
    });
    open("", type);
    press("Image");
    await choose(picture("café.png"));
    await waitFor(() => expect(saved()).toContain(["[img[café-2.png]]", "![](#caf%C3%A9-2.png)"][column]));
    expect(others.get("café.png")?.fields.text).toBe("old");
    cleanup();
    open(saved(), type);
    expect(editor.view.dom.querySelector("img[src]")?.getAttribute("src")).toContain(btoa("pixels"));
  });

  it("stores an SVG picture as text", async () => {
    open("", type);
    press("Image");
    await choose(picture("dot.svg", "image/svg+xml"));
    await waitFor(() => expect(others.get("dot.svg")?.fields.text).toBe("pixels"));
  });

  it.each([
    ["Before", picture("notes.txt", "text/plain"), "Choose a picture file."],
    ["```\ncode\n```", picture("cat.png"), "A code block cannot hold links or images."],
  ])("stores nothing and says why when a file cannot go into %j", async (text, file, message) => {
    open(text, type);
    const before = editor.getHTML();
    press("Image");
    await choose(file);
    expect((await screen.findByRole("alert")).textContent).toBe(message);
    expect(others.size).toBe(0);
    expect(editor.getHTML()).toBe(before);
  });

  it("offers the notes that can be embedded and says when none match", async () => {
    open("", type);
    press(EMBED);
    const rows = await screen.findAllByRole("option");
    expect(rows.map((row) => row.textContent)).toEqual(["Shopping and packing list", "Shopping list"]);
    await answerWith("zzz{Enter}");
    expect(screen.getByRole("dialog").textContent).toContain("No note has this title.");
  });

  const NOTE_LINK = ["[[Shopping list]]", "[Shopping list](#Shopping%20list)"][column];
  const options = () => screen.queryAllByRole("option").map((row) => row.textContent);

  const combobox = () => field("Note or web address");

  it("lists the matching notes under the field and links to the one that is chosen", async () => {
    open("", type);
    press("Link");
    expect((await combobox()).placeholder).toBe("Type a note title or paste a link");
    expect((await combobox()).getAttribute("aria-expanded")).toBe("false");
    expect(options()).toEqual([]);
    await user.keyboard("shop list");
    expect(options()).toEqual(["Shopping and packing list", "Shopping list"]);
    const input = await combobox();
    const list = screen.getByRole("listbox");
    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(input.getAttribute("aria-controls")).toBe(list.id);
    expect(screen.getByRole("dialog").contains(list)).toBe(true);
    await user.keyboard("{ArrowDown}");
    const second = screen.getByRole("option", { name: "Shopping list" });
    await waitFor(() => expect(input.getAttribute("aria-activedescendant")).toBe(second.id));
    await user.keyboard("{Enter}");
    expect(input.value).toBe("Shopping list");
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(options()).toEqual([]);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(saved().trim()).toBe(NOTE_LINK));
    press("Link");
    expect((await combobox()).value).toBe("Shopping list");
  });

  const ALL = ["Shopping and packing list", "Shopping list", "Odd {name}"];

  it("opens the full list with the button or ArrowDown, and a click picks", async () => {
    open("", type);
    press("Link");
    await combobox();
    await user.click(screen.getByRole("button", { name: "Show list" }));
    expect(options()).toEqual(ALL);
    expect(document.activeElement).toBe(await combobox());
    await user.click(screen.getByRole("option", { name: "Shopping list" }));
    expect((await combobox()).value).toBe("Shopping list");
    expect(options()).toEqual([]);
    await user.keyboard("{ArrowDown}");
    expect(options()).toEqual(ALL);
    const first = screen.getAllByRole("option")[0];
    await waitFor(async () => expect((await combobox()).getAttribute("aria-activedescendant")).toBe(first.id));
  });

  it("closes only the list with Escape, Tab or a click elsewhere in the dialog", async () => {
    open("", type);
    press("Link");
    await combobox();
    await user.keyboard("{ArrowDown}{Escape}");
    expect(options()).toEqual([]);
    expect(screen.queryByRole("dialog")).not.toBeNull();
    await user.keyboard("shop{Tab}");
    expect(options()).toEqual([]);
    expect(document.activeElement).toBe(await field("Text"));
    await user.click(screen.getByRole("button", { name: "Show list" }));
    await user.click(screen.getByText("Add link", { selector: "h2" }));
    expect(options()).toEqual([]);
    await user.click(await combobox());
    await user.keyboard("{ArrowDown}");
    expect(options()).not.toEqual([]);
    await user.keyboard("{Escape}{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("links to a note that is clicked and keeps the selected text", async () => {
    open("Before", type);
    editor.commands.selectAll();
    press("Link");
    await user.type(await field("Note or web address"), "shopping");
    await user.click(screen.getByRole("option", { name: "Shopping list" }));
    await user.click(screen.getByRole("button", { name: "Add link" }));
    const link = ["[[Before|Shopping list]]", "[Before](#Shopping%20list)"][column];
    await waitFor(() => expect(saved().trim()).toBe(link));
  });

  it("links to a note whose whole title is typed", async () => {
    open("", type);
    press("Link");
    await fill("Note or web address", "Shopping list");
    await user.click(screen.getByRole("button", { name: "Add link" }));
    await waitFor(() => expect(saved().trim()).toBe(NOTE_LINK));
  });

  it("offers no notes for a web address or for an image", async () => {
    vi.spyOn($tw.wiki, "filterTiddlers").mockReturnValue(["About example.com and https://example.com"]);
    open("", type);
    press("Link");
    await user.type(await field("Note or web address"), "example.com");
    expect(options()).toEqual([]);
    await user.clear(await field("Note or web address"));
    await user.type(await field("Note or web address"), "https://example.com{ArrowDown}");
    expect(options()).toEqual([]);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(saved()).toContain("https://example.com"));
    press("Image");
    await user.type(await field(WEB_ADDRESS), "example");
    expect(options()).toEqual([]);
  });

  it.each([
    ["list", "* one\n* two", "* one\n* two"],
    ["table", "|one|two|", "| one | two |\n| --- | --- |"],
  ])("keeps the whole note when a note is embedded in a %s", async (_place, ...text) => {
    open(text[column], type);
    editor.commands.setTextSelection(editor.state.selection.from + 3);
    press(EMBED);
    await user.click(await screen.findByRole("option", { name: "Shopping list" }));
    await waitFor(() => expect(saved()).toMatch(/one( |\n\n +)\{\{Shopping list\}\}[^]*two/));
  });
});

it("asks for link text that wikitext can save", async () => {
  open("a|b [c]");
  editor.commands.selectAll();
  press("Link");
  await answerWith(`${URL}{Enter}`);
  expect((await screen.findByRole("alert")).textContent).toBe("Leave out the characters [ ] and |.");
  await fill("Text", "a or b");
  await answerWith("{Enter}");
  await waitFor(() => expect(saved()).toBe(`[[a or b|${URL}]]`));
});

it.each(["Pipe|note", "Brackets [x]"])("says that wikitext cannot link to the note %s", async (title) => {
  vi.spyOn($tw.wiki, "tiddlerExists").mockReturnValue(true);
  open("Before");
  press("Link");
  await fill("Note or web address", title);
  await user.click(screen.getByRole("button", { name: "Add link" }));
  expect((await screen.findByRole("alert")).textContent).toBe("A wikitext link cannot hold a title with [ ] or |.");
  expect(editor.getText()).toBe("Before");
});

it("highlights the note whose title has the case that was typed", async () => {
  vi.spyOn($tw.wiki, "filterTiddlers").mockReturnValue(["Plan", "plan"]);
  open("");
  press("Link");
  await field("Note or web address");
  await user.keyboard("plan{Enter}");
  expect((await field("Note or web address")).value).toBe("plan");
});

it("removes the address error when a note is picked", async () => {
  open("");
  press("Link");
  await field("Note or web address");
  await user.keyboard("{Enter}");
  expect(screen.queryByRole("alert")).not.toBeNull();
  await user.keyboard("shop{Enter}");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("shows the picture note of a wikitext address with spaces around the title", () => {
  others.set("My cat.png", { fields: { title: "My cat.png", type: "image/png", text: "cat" } });
  open("[img[Cat| My cat.png ]]");
  expect(shown()).toBe("data:image/png;base64,cat");
});
