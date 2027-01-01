import type { Editor as TiptapEditor } from "@tiptap/core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Editor from "./Editor";

const TEXT = "Plain words";
const MARKDOWN = "text/x-markdown";

const HEADINGS = [
  ["Heading 1", `! ${TEXT}`, `# ${TEXT}`],
  ["Heading 2", `!! ${TEXT}`, `## ${TEXT}`],
  ["Heading 3", `!!! ${TEXT}`, `### ${TEXT}`],
] as const;

const FORMATS: [label: string, savedInWikitext: string, savedInMarkdown: string | null][] = [
  ["Bold", `''${TEXT}''`, `**${TEXT}**`],
  ["Italic", `//${TEXT}//`, `*${TEXT}*`],
  ["Strikethrough", `~~${TEXT}~~`, `~~${TEXT}~~`],
  ["Inline Code", `\`${TEXT}\``, `\`${TEXT}\``],
  ["Underline", `__${TEXT}__`, null],
  ["Highlight", `@@${TEXT}@@`, null],
  ["Quote", `> ${TEXT}`, `> ${TEXT}`],
];

const LISTS = [
  ["Bullet list", `* ${TEXT}`, `- ${TEXT}`],
  ["Numbered list", `# ${TEXT}`, `1. ${TEXT}`],
  ["Task list", `* [ ] ${TEXT}`, `- [ ] ${TEXT}`],
] as const;

describe.each([
  ["wikitext", undefined, 1],
  ["Markdown", MARKDOWN, 2],
] as const)("toolbar in a %s note", (_kind, type, column) => {
  let fields: Record<string, unknown>;
  let editor: TiptapEditor;

  beforeEach(() => {
    fields = { title: "Note", text: TEXT, ...(type ? { type } : {}) };
    vi.stubGlobal("$tw", {
      Wiki: { parsers: {} },
      Tiddler: class {
        constructor(...parts: { fields?: object }[]) {
          Object.assign(this, { fields: Object.assign({}, ...parts.map((part) => part.fields ?? part)) });
        }
      },
      wiki: {
        getTiddler: () => ({ fields }),
        filterTiddlers: () => [],
        addTiddler: (tiddler: { fields: Record<string, unknown> }) => {
          fields = tiddler.fields;
        },
      },
    });
    mount();
    editor.commands.selectAll();
  });

  const mount = () => {
    const { container } = render(<Editor tiddler={{ fields }} tiddlerTitle="Note" />);
    ({ editor } = container.querySelector(".ProseMirror") as unknown as { editor: TiptapEditor });
  };

  const openWithCursorIn = (text: string, word: string) => {
    cleanup();
    fields = { ...fields, text };
    mount();
    let at = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text?.includes(word)) at = pos + 1;
    });
    act(() => void editor.commands.setTextSelection(at));
  };

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each(FORMATS)("%s formats the text, saves it and switches off again", async (label, ...saved) => {
    const expected = saved[column - 1];
    if (expected === null) {
      expect(screen.queryByRole("button", { name: label })).toBeNull();
      return;
    }
    const button = () => screen.getByRole("button", { name: label });
    fireEvent.click(button());
    await waitFor(() => expect(String(fields.text).trim()).toBe(expected));
    expect(button().getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(button());
    await waitFor(() => expect(String(fields.text).trim()).toBe(TEXT));
    expect(button().getAttribute("aria-pressed")).toBe("false");
  });

  const style = () => screen.getByRole("button", { name: /^Text style/ });
  const list = () => screen.getByRole("button", { name: /^List:/ });
  const active = () => list().classList.contains("bg-foreground/8");
  const checked = () => screen.queryByRole("menuitemradio", { checked: true })?.textContent ?? null;
  const choose = async (name: string, trigger = style) => {
    await userEvent.click(trigger());
    await userEvent.click(screen.getByRole("menuitemradio", { name }));
    await waitFor(() => expect(document.activeElement).toBe(editor.view.dom));
  };

  describe("on a phone", () => {
    const inserts = ["Link", "Image", "Table", "Asset / Tiddler Embed", "Divider"];
    const more = () => screen.getByRole("button", { name: "More" });
    const pick = async (name: string) => {
      await userEvent.click(more());
      await userEvent.click(screen.getByRole("menuitem", { name }));
    };

    beforeEach(() => {
      cleanup();
      vi.stubGlobal("matchMedia", (media: string) => ({
        matches: media === "not all and (min-width: 40rem)",
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
      mount();
      openWithCursorIn(TEXT, TEXT);
    });

    it("keeps the insert commands in a More menu at the end of the row", async () => {
      for (const name of inserts) expect(screen.queryByRole("button", { name })).toBeNull();
      expect([...screen.getByRole("toolbar").querySelectorAll("button")].at(-1)).toBe(more());
      await userEvent.click(more());
      expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(inserts);
    });

    it("shortens the text style on the button, so that More does not cover Bold", async () => {
      const face = () => screen.getByRole("button", { name: /^Text style/ });
      expect(face().textContent).toBe("Text");
      expect(face().getAttribute("aria-label")).toBe("Text style: Normal text");
      await userEvent.click(face());
      await userEvent.click(screen.getByRole("menuitemradio", { name: "Heading 2" }));
      await waitFor(() => expect(face().textContent).toBe("H2"));
    });

    it("runs a command from the menu and returns to the text", async () => {
      await pick("Divider");
      await waitFor(() => expect(String(fields.text)).toContain("---"));
      await waitFor(() => expect(document.activeElement).toBe(editor.view.dom));
    });

    it("leaves the focus in the dialog that Link opens", async () => {
      await pick("Link");
      const address = await screen.findByRole("combobox", { name: "Note or web address" });
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      expect(document.activeElement).toBe(address);
    });
  });

  it("puts the text style menu first in the toolbar", () => {
    expect(screen.getByRole("toolbar").querySelector("button")).toBe(style());
    expect(style().textContent).toBe("Normal text");
  });

  it.each(HEADINGS)(
    "%s is set, saved, shown, kept when chosen again and turned back into normal text",
    async (label, ...saved) => {
      await choose(label);
      await waitFor(() => expect(String(fields.text).trim()).toBe(saved[column - 1]));
      expect(style().textContent).toBe(label);
      expect(style().getAttribute("aria-label")).toBe(`Text style: ${label}`);
      await choose(label);
      expect(style().textContent).toBe(label);
      await choose("Normal text");
      await waitFor(() => expect(String(fields.text).trim()).toBe(TEXT));
      expect(style().textContent).toBe("Normal text");
    },
  );

  const WHERE_WIKITEXT_MARKDOWN_STYLE = [
    ["a quote", "> Words", "> Words", "Normal text"],
    ["a heading in a quote", "<<<\n!! Words\n<<<", "> ## Words", "Heading 2"],
    ["a bullet list", "* One\n* Words\n* Three", "- One\n- Words\n- Three", "Normal text"],
    ["a nested list", "* One\n** Words\n* Two", "- One\n  - Words\n- Two", "Normal text"],
    ["a done task", "* [x] Words\n* [ ] Two", "- [x] Words\n- [ ] Two", "Normal text"],
  ] as const;

  it.each(WHERE_WIKITEXT_MARKDOWN_STYLE)(
    "choosing the current style in %s changes nothing",
    async (_where, wikitext, markdown, current) => {
      openWithCursorIn(column === 1 ? wikitext : markdown, "Words");
      const { doc, selection } = editor.state;
      expect(style().textContent).toBe(current);
      await choose(current);
      expect(editor.state.doc.toJSON()).toEqual(doc.toJSON());
      expect(editor.state.selection.toJSON()).toEqual(selection.toJSON());
    },
  );

  it.each(WHERE_WIKITEXT_MARKDOWN_STYLE)(
    "another style in %s does what the heading button did",
    async (_where, wikitext, markdown) => {
      const text = column === 1 ? wikitext : markdown;
      openWithCursorIn(text, "Words");
      act(() => void editor.commands.toggleHeading({ level: 3 }));
      const before = editor.state.doc.toJSON();
      openWithCursorIn(text, "Words");
      await choose("Heading 3");
      expect(editor.state.doc.toJSON()).toEqual(before);
      await waitFor(() => expect(String(fields.text)).toContain("Words"));
      await waitFor(() => expect(String(fields.text)).not.toBe(text));
      for (const word of text.match(/[A-Z][a-z]+/g)!) expect(String(fields.text)).toContain(word);
    },
  );

  it("goes to a heading and back inside a quote", async () => {
    openWithCursorIn("> Words", "Words");
    await choose("Heading 1");
    await waitFor(() => expect(String(fields.text).trim()).toBe(column === 1 ? "<<<\n! Words\n<<<" : "> # Words"));
    await choose("Normal text");
    await waitFor(() => expect(String(fields.text).trim()).toBe("> Words"));
  });

  it.each([
    ["text style", style],
    ["list", list],
  ])(
    "opens the %s menu for a finger on the tap, not as it touches, and keeps the selection",
    async (_menu, trigger) => {
      const { selection } = editor.state;
      act(() => editor.view.focus());
      const oneHand = userEvent.setup();
      await oneHand.pointer({ keys: "[TouchA>]", target: trigger() });
      expect(screen.queryByRole("menu")).toBeNull();
      await oneHand.pointer({ keys: "[/TouchA]", target: trigger() });
      expect(screen.getByRole("menu")).toBeTruthy();
      expect(screen.getByRole("toolbar").classList.contains("hidden")).toBe(false);
      expect(editor.state.selection.toJSON()).toEqual(selection.toJSON());
      await oneHand.pointer({ keys: "[TouchA>]", target: trigger() });
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      await oneHand.pointer({ keys: "[/TouchA]", target: trigger() });
      expect(screen.queryByRole("menu")).toBeNull();
    },
  );

  it("names a block the menu cannot set, and checks none of its choices", async () => {
    act(() => void editor.commands.setHeading({ level: 4 }));
    expect(style().textContent).toBe("Heading 4");
    await userEvent.click(style());
    expect(screen.queryByRole("menuitemradio", { checked: true })).toBeNull();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(editor.view.dom));
    act(() => void editor.chain().selectAll().setCodeBlock().run());
    expect(style().textContent).toBe("Code block");
  });

  it("says Mixed for a selection of two styles", () => {
    act(
      () =>
        void editor.commands.setContent({
          type: "doc",
          content: [
            { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "One" }] },
            { type: "paragraph", content: [{ type: "text", text: "Two" }] },
          ],
        }),
    );
    act(() => void editor.commands.selectAll());
    expect(style().textContent).toBe("Mixed");
  });

  it("has one list menu next to Quote, in place of the list buttons", () => {
    expect(list().nextElementSibling).toBe(screen.getByRole("button", { name: "Quote" }));
    expect(list().textContent).toBe("");
    expect(list().querySelectorAll("svg")).toHaveLength(2);
    expect(list().querySelector("svg.lucide-list")).toBeTruthy();
    expect(list().title).toBe("List: None");
    expect(screen.queryByRole("button", { name: /^(Bullet|Numbered|Task) List$/i })).toBeNull();
  });

  it.each(LISTS)("%s formats the text, saves it and switches off again", async (label, ...saved) => {
    await choose(label, list);
    await waitFor(() => expect(String(fields.text).trim()).toBe(saved[column - 1]));
    expect(list().getAttribute("aria-label")).toBe(`List: ${label}`);
    expect(list().title).toBe(`List: ${label}`);
    expect(active()).toBe(true);
    await userEvent.click(list());
    expect(checked()).toBe(label);
    await userEvent.click(screen.getByRole("menuitemradio", { name: label }));
    await waitFor(() => expect(String(fields.text).trim()).toBe(TEXT));
    expect(list().getAttribute("aria-label")).toBe("List: None");
    expect(active()).toBe(false);
  });

  it.each(LISTS.flatMap((from) => LISTS.filter((to) => to !== from).map((to) => [from[0], to[0], from, to] as const)))(
    "changes a %s into a %s",
    async (_from, label, from, to) => {
      openWithCursorIn(from[column], TEXT);
      await choose(label, list);
      await waitFor(() => expect(String(fields.text).trim()).toBe(to[column]));
      expect(list().title).toBe(`List: ${label}`);
    },
  );

  it("counts the innermost list around the cursor", async () => {
    openWithCursorIn(column === 1 ? "* One\n*# Words" : "- One\n  1. Words", "Words");
    expect(list().title).toBe("List: Numbered list");
    expect(list().querySelector("svg.lucide-list-ordered")).toBeTruthy();
    await userEvent.click(list());
    expect(checked()).toBe("Numbered list");
  });

  it("says Mixed for a selection over two list types, and checks none", async () => {
    openWithCursorIn(column === 1 ? "* One\n\n# Two" : "- One\n\n1. Two", "One");
    act(() => void editor.commands.selectAll());
    expect(list().title).toBe("List: Mixed");
    expect(active()).toBe(false);
    await userEvent.click(list());
    expect(checked()).toBeNull();
  });

  it("closes on Escape and returns to the text", async () => {
    await userEvent.click(list());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(editor.view.dom));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("goes from one menu straight to the other", async () => {
    await userEvent.click(style());
    await userEvent.click(list());
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.getByRole("menuitemradio", { name: "Task list" })).toBeTruthy();
    expect(screen.getByRole("toolbar").classList.contains("hidden")).toBe(false);
  });
});

describe("the toolbar stuck over a long note", () => {
  let editor: TiptapEditor;
  let toolbar: HTMLElement;
  let caretTop: number;

  beforeEach(() => {
    vi.stubGlobal("$tw", { Wiki: { parsers: {} }, wiki: { getTiddler: () => undefined, addTiddler: vi.fn() } });
    const { container } = render(<Editor tiddler={{ fields: { title: "Note", text: TEXT } }} tiddlerTitle="Note" />);
    ({ editor } = container.querySelector(".ProseMirror") as unknown as { editor: TiptapEditor });
    toolbar = screen.getByRole("toolbar", { name: "Formatting" });
    Object.defineProperty(toolbar, "offsetHeight", { value: 36 });
    Object.defineProperty(toolbar, "offsetTop", { value: -40, configurable: true });
    vi.spyOn(toolbar.parentElement!, "getBoundingClientRect").mockReturnValue({ top: 80 } as DOMRect);
    vi.spyOn(editor.view, "coordsAtPos").mockImplementation(() => ({
      top: caretTop,
      bottom: caretTop + 24,
      left: 0,
      right: 0,
    }));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const takesThePointer = () =>
    toolbar.className.includes("[[class*='group/editor']:focus-within_&]:pointer-events-auto");

  it("looks under a toolbar below its box, and not above it", () => {
    Object.defineProperty(toolbar, "offsetTop", { value: 4 });
    caretTop = 50;
    act(() => editor.view.dom.focus());
    act(() => void editor.commands.setTextSelection(3));
    expect(takesThePointer()).toBe(true);
    caretTop = 90;
    act(() => void editor.commands.setTextSelection(4));
    expect(takesThePointer()).toBe(false);
  });

  it("scrolls the caret clear of a toolbar at the bottom of the screen", async () => {
    expect(editor.view.props.scrollMargin).toMatchObject({ bottom: 5 });
    cleanup();
    const host = document.body.appendChild(document.createElement("div"));
    host.dataset.toolbarBelow = "";
    render(<Editor tiddler={{ fields: { title: "Note", text: TEXT } }} tiddlerTitle="Note" />, { container: host });
    const below = (host.querySelector(".ProseMirror") as unknown as { editor: TiptapEditor }).editor;
    await waitFor(() => expect(below.view.props.scrollMargin).toMatchObject({ top: 64, bottom: 72 }));
    expect(below.view.props.scrollThreshold).toMatchObject({ top: 64, bottom: 72 });
    host.remove();
  });

  it("lets the pointer through while the caret is under it, until the story scrolls", () => {
    caretTop = 50;
    act(() => editor.view.dom.focus());
    act(() => void editor.commands.setTextSelection(3));
    expect(takesThePointer()).toBe(false);
    caretTop = 200;
    fireEvent.scroll(document.body);
    expect(takesThePointer()).toBe(true);
  });

  it("lets the pointer through from the press, before the caret has moved there", () => {
    caretTop = 200;
    fireEvent.mouseDown(editor.view.dom, { clientY: 60 });
    act(() => editor.view.dom.focus());
    expect(takesThePointer()).toBe(false);
    fireEvent.mouseUp(window);
    act(() => void editor.commands.setTextSelection(3));
    expect(takesThePointer()).toBe(true);
  });

  it("can still take the focus from the keyboard while the caret is under it", () => {
    caretTop = 50;
    act(() => editor.view.dom.focus());
    act(() => void editor.commands.setTextSelection(3));
    expect(toolbar.classList.contains("invisible")).toBe(false);
    act(() => screen.getByRole("button", { name: "Bold" }).focus());
    expect(takesThePointer()).toBe(true);
  });
});
