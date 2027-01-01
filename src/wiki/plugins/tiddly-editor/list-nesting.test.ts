import { Editor as TiptapEditor, type JSONContent } from "@tiptap/core";
import { Fragment } from "@tiptap/pm/model";
import { describe, expect, it, vi } from "vitest";

import { noteExtensions, serializeEditorContent, SLASH_ITEMS } from "./Editor";
import { parseWikitextToDoc } from "./wikitext/parseWikitext";
import { serializeDocToWikitext } from "./wikitext/serializeWikitext";

const SHORT = { bulletList: "ul", orderedList: "ol", taskList: "tl" } as Record<string, string>;
const node = (type: string, content: JSONContent[]): JSONContent => ({ type, content });
const item = (type: string, [text, ...lists]: (string | JSONContent)[]) =>
  node(type, [node("paragraph", [{ type: "text", text: text as string }]), ...(lists as JSONContent[])]);
type Items = (string | (string | JSONContent)[])[];
const list = (type: string, of: string, all: Items) =>
  node(
    type,
    Array.from(all, (one) => item(of, [one].flat())),
  );
const ul = (...items: Items) => list("bulletList", "listItem", items);
const ol = (...items: Items) => list("orderedList", "listItem", items);
const tl = (...items: Items) => list("taskList", "taskItem", items);
const MAKE = { ul, ol, tl };
const TOGGLE = { ul: "toggleBulletList", ol: "toggleOrderedList", tl: "toggleTaskList" } as const;
type Kind = keyof typeof MAKE;
const KINDS: Kind[] = ["ul", "ol", "tl"];
const PAIRS = KINDS.flatMap((a) => KINDS.filter((b) => b !== a).map((b): [Kind, Kind] => [a, b]));
const TASK_PAIRS = PAIRS.filter((pair) => pair.includes("tl"));

function outline({ type = "", content = [], text }: JSONContent): string {
  if (text !== undefined) return text;
  if (type === "paragraph") return content.map(outline).join("");
  const parts = content.map(outline).filter(Boolean);
  if (SHORT[type]) return `${SHORT[type]}(${parts.join(", ")})`;
  if (type === "doc" || type.endsWith("Item")) return parts.join(" ");
  return `${type}(${parts.join(" ")})`;
}

describe.each(["wikitext", "Markdown"])("lists in a %s note", (kind) => {
  const markdown = kind === "Markdown";
  const create = (content: JSONContent | string) =>
    new TiptapEditor({ element: document.createElement("div"), extensions: noteExtensions("N", markdown), content });
  const open = (...blocks: JSONContent[]) => create(node("doc", blocks));
  const at = (editor: TiptapEditor, text: string): number => {
    let found = -1;
    editor.state.doc.descendants((child, pos) => {
      if (child.isText && child.text === text) found = pos;
    });
    expect(found).toBeGreaterThan(-1);
    return found;
  };
  const cursor = (editor: TiptapEditor, from: string, to = from) =>
    editor.commands.setTextSelection({ from: at(editor, from), to: at(editor, to) });
  const press = (editor: TiptapEditor, key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key, ...init });
    return editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, event)) ?? false;
  };
  const tab = (editor: TiptapEditor) => press(editor, "Tab");
  const shiftTab = (editor: TiptapEditor) => press(editor, "Tab", { shiftKey: true });
  const save = (editor: TiptapEditor) =>
    markdown ? serializeEditorContent(editor) : serializeDocToWikitext(editor.getJSON() as never);
  const load = (text: string) => create(markdown ? text : (parseWikitextToDoc(text) as JSONContent));
  const checkShownAndReopened = (editor: TiptapEditor, expected: string) => {
    expect(outline(editor.getJSON())).toBe(expected);
    const reopened = load(save(editor));
    expect(outline(reopened.getJSON())).toBe(expected);
    if (!markdown) expect(save(reopened)).toBe(save(editor));
  };

  it("keeps the indent in the user's steps: Task List on a nested number, then Tab", () => {
    const editor = open(ol(["billet wer", ol("wwerw")]));
    cursor(editor, "wwerw");
    editor.commands.toggleTaskList();
    checkShownAndReopened(editor, "ol(billet wer tl(wwerw))");
    expect(save(editor)).toContain(markdown ? "   - [ ] wwerw" : "#* [ ] wwerw");
  });

  describe.each(TASK_PAIRS)("switching %s to %s", (from, to) => {
    it("converts the whole list at that level only, in one undo step", () => {
      const editor = open(ul(["top", MAKE[from](["a", ol("deep")], "b")], "end"));
      const before = outline(editor.getJSON());
      cursor(editor, "b");
      editor.commands[TOGGLE[to]]();
      checkShownAndReopened(editor, `ul(top ${to}(a ol(deep), b), end)`);
      expect(editor.state.selection.from).toBe(at(editor, "b"));
      editor.commands.undo();
      expect(outline(editor.getJSON())).toBe(before);
    });
  });

  it.each(KINDS)("switches a %s off with its own button, at the cursor or all of it", (type) => {
    const editor = open(MAKE[type]("a", "b"));
    editor.commands.selectAll();
    editor.commands[TOGGLE[type]]();
    expect(outline(editor.getJSON())).toBe("a b");
    editor.commands.undo();
    cursor(editor, "a", "b");
    editor.commands[TOGGLE[type]]();
    checkShownAndReopened(editor, "a b");
  });

  it.each(PAIRS)("joins a %s switched to a %s to its neighbours, and keeps the selection", (from, to) => {
    const editor = open(MAKE[to]("a"), MAKE[from]("b", "c"), MAKE[to]("d"));
    cursor(editor, "b", "c");
    editor.commands[TOGGLE[to]]();
    checkShownAndReopened(editor, `${to}(a, b, c, d)`);
    const { selection } = editor.state;
    expect([selection.from, selection.to]).toEqual([at(editor, "b"), at(editor, "c")]);
  });

  it("gets the change to the slash menu and the keyboard shortcut", () => {
    const [slash, keys] = [open(ol(["a", ol("b")])), open(ol(["a", ol("b")]))];
    cursor(slash, "b");
    cursor(keys, "b");
    const { from } = slash.state.selection;
    SLASH_ITEMS.find((entry) => entry.id === "task")!.run(slash, { from, to: from });
    expect(press(keys, "9", { ctrlKey: true, shiftKey: true, keyCode: 57 })).toBe(true);
    checkShownAndReopened(slash, "ol(a tl(b))");
    checkShownAndReopened(keys, "ol(a tl(b))");
  });

  it.each(PAIRS)("Tab moves the first items of a %s into the last item of the %s above", (lower, upper) => {
    const editor = open(MAKE[upper]("top", "last"), MAKE[lower]("a", "b", "c"));
    cursor(editor, "a", "b");
    expect(tab(editor)).toBe(true);
    expect(outline(editor.getJSON())).toBe(`${upper}(top, last ${lower}(a, b)) ${lower}(c)`);
    expect(editor.state.selection.from).toBe(at(editor, "a"));
    expect(editor.state.selection.to).toBe(at(editor, "b"));
    editor.commands.undo();
    expect(outline(editor.getJSON())).toBe(`${upper}(top, last) ${lower}(a, b, c)`);

    const joined = open(MAKE[upper](["last", MAKE[lower]("a")]), MAKE[lower]("b"));
    cursor(joined, "b");
    tab(joined);
    checkShownAndReopened(joined, `${upper}(last ${lower}(a, b))`);
  });

  it.each(TASK_PAIRS)("Shift+Tab moves a %s out of the %s around it, with its type", (inner, outer) => {
    const editor = open(MAKE[outer](["top", MAKE[inner]("a")]));
    cursor(editor, "a");
    expect(shiftTab(editor)).toBe(true);
    checkShownAndReopened(editor, `${outer}(top) ${inner}(a)`);
    expect(editor.state.selection.from).toBe(at(editor, "a"));
    editor.commands.undo();
    expect(outline(editor.getJSON())).toBe(`${outer}(top ${inner}(a))`);

    const split = open(MAKE[outer](["top", MAKE[inner]("a", "b", "c")], "end"));
    cursor(split, "b");
    shiftTab(split);
    checkShownAndReopened(split, `${outer}(top ${inner}(a)) ${inner}(b ${inner}(c)) ${outer}(end)`);
  });

  it.each([
    ["keeps the order of what follows the outdented list", ul(["top", tl("a"), ol("z")]), true, "ul(top) tl(a ol(z))"],
    ["outdents the inner item, not the task around it", tl(["x", ul(["y", ul("a")])]), true, "tl(x ul(y, a))"],
    ["does not indent an outer bullet on Tab", ul("x", ["y", tl("a")]), false, "ul(x, y tl(a))"],
    ["does not indent an outer task on Tab", tl("x", ["y", ul("a")]), false, "tl(x, y ul(a))"],
  ])("%s", (_name, content, shiftKey, expected) => {
    const editor = open(content);
    cursor(editor, "a");
    press(editor, "Tab", { shiftKey });
    expect(outline(editor.getJSON())).toBe(expected);
  });

  it("leaves Shift+Tab on an item that is not nested to the title", () => {
    const editor = open(tl("a"));
    const tiddler = document.createElement("div");
    tiddler.className = "tc-tiddler-frame";
    tiddler.innerHTML = '<div class="tc-title" contenteditable="true"></div>';
    document.body.appendChild(tiddler).append(editor.view.dom);
    cursor(editor, "a");
    expect(shiftTab(editor)).toBe(true);
    expect(outline(editor.getJSON())).toBe("tl(a)");
    tiddler.remove();
  });

  const cell = (...content: JSONContent[]) => node("tableCell", content);
  const table = (...cells: JSONContent[]) => node("table", [node("tableRow", cells)]);
  const para = (text: string) => node("paragraph", [{ type: "text", text }]);

  it("leaves Tab to the table for a table in a list item", () => {
    const editor = open(ul("a", ["b", table(cell(para("c")), cell(para("d")))]));
    const before = outline(editor.getJSON());
    cursor(editor, "c");
    expect(press(editor, "Tab")).toBe(true);
    expect(outline(editor.getJSON())).toBe(before);
    expect(editor.state.selection.$from.parent.textContent).toBe("d");
  });

  it.each([
    ["a list in a cell", () => table(cell(ul("a", "b")), cell(para("d"))), false],
    ["a nested list in a cell", () => table(cell(para("z")), cell(ul(["a", ul("b")]))), true],
  ])("indents and outdents %s", (_name, content, shiftKey) => {
    const editor = open(content());
    cursor(editor, "b");
    const before = outline(editor.getJSON());
    expect(press(editor, "Tab", { shiftKey })).toBe(true);
    expect(outline(editor.getJSON())).not.toBe(before);
    expect(editor.state.selection.$from.parent.textContent).toBe("b");
  });

  it.each([
    ["ul", "tl"],
    ["tl", "ul"],
  ] as [Kind, Kind][])("Tab puts a %s and a %s side by side in one item", (there, moved) => {
    const editor = open(MAKE[there](["x", MAKE[there]("y")]), MAKE[moved]("z"));
    cursor(editor, "z");
    expect(tab(editor)).toBe(true);
    checkShownAndReopened(editor, `${there}(x ${there}(y) ${moved}(z))`);
  });

  it("keeps a numbered list inside an item readable after Tab or an outdent", () => {
    const nested = open(ul("x"), { ...ol("a", "b"), attrs: { start: 5 } });
    cursor(nested, "a");
    tab(nested);
    checkShownAndReopened(nested, "ul(x ol(a)) ol(b)");

    const split = open(ul(["x", ol(["top", tl("a")], "end")]));
    cursor(split, "a");
    shiftTab(split);
    checkShownAndReopened(split, "ul(x ol(top) tl(a) ol(end))");
  });

  it("changes every list that is selected, and not the list around them", () => {
    const two = open(ol(["a", ul("deep")]), tl("b"));
    two.commands.selectAll();
    two.commands.toggleTaskList();
    checkShownAndReopened(two, "tl(a ul(deep), b)");
    for (const type of ["ol", "tl"] as const) {
      const editor = open(tl(["top", ol("a"), ul("b")], "z"));
      cursor(editor, "a", "b");
      editor.commands[TOGGLE[type]]();
      checkShownAndReopened(editor, `tl(top ${type}(a, b), z)`);
    }
    const quoted = open(ul(["a", tl(["b", node("blockquote", [para("c")])])]));
    cursor(quoted, "c");
    quoted.commands.toggleOrderedList();
    expect(outline(quoted.getJSON())).toBe("ul(a tl(b blockquote(ol(c))))");
  });

  it.each([
    ["a task put under a bullet", [ul(["a", ul("b")]), tl("c")], "c", "tl", "ul(a ul(b)) c"],
    ["a task put under a number", [ol(["a", ol("b")]), tl("c")], "c", "tl", "ol(a ol(b)) c"],
    ["a number made a task", [ul(["a", ul("b"), ol("c")])], "c", "tl tl", "ul(a ul(b)) c"],
    ["a bullet made a task", [ul(["a", ul("b")])], "b", "tl tl", "ul(a) b"],
    ["a bullet under a task", [tl(["a", ul("b")])], "b", "ul", "tl(a) b"],
    ["a task two levels down", [tl(["x", ol(["a", tl("b")], "c")])], "b", "tl", "tl(x ol(a)) b ol(c)"],
    ["an item with a sublist", [ul(["a", tl(["b", ul("c")])], "d")], "b", "tl", "ul(a) b ul(c, d)"],
    ["an item before others", [ol(["a", ul(["x", tl("b", "c")])], "d")], "b", "tl", "ol(a ul(x)) b tl(c) ol(d)"],
  ])("switching off %s leaves the outer lists, in order", (_name, blocks, text, presses, expected) => {
    const editor = open(...blocks);
    cursor(editor, text);
    if (blocks[1]) tab(editor);
    for (const key of presses.split(" ")) editor.commands[TOGGLE[key as Kind]]();
    checkShownAndReopened(editor, expected);
    expect(editor.state.selection.from).toBe(at(editor, text));
    if (expected.endsWith("ol(d)")) expect(editor.state.doc.child(editor.state.doc.childCount - 2).attrs.start).toBe(2);
  });

  if (markdown)
    it("opens a hand-written list that mixes bullets and tasks as separate lists", () => {
      expect(outline(create("- a\n- [x] b\n- c").getJSON())).toBe("ul(a) tl(b) ul(c)");
      expect(save(create("- a\n\n  a2\n\n- [ ] b"))).toContain("a\n\n  a2");
    });
});

describe("the check for text below a nested list", () => {
  it("does not walk the items a keystroke left as they were, and still finds new text below a list", () => {
    const editor = new TiptapEditor({
      element: document.createElement("div"),
      extensions: noteExtensions("N", false),
      content: node("doc", [ul(...Array.from({ length: 200 }, (_, i) => [`a${i}`, ul(`b${i}`)]))]),
    });
    const check = editor.state.plugins.find((plugin) =>
      (plugin as unknown as { key: string }).key.startsWith("textOrder$"),
    )!;
    editor.commands.insertContentAt(3, "x");
    const before = editor.state;
    const tr = before.tr.insertText("y", 3);
    const after = before.apply(tr);
    const walk = vi.spyOn(Fragment.prototype, "nodesBetween");
    check.spec.appendTransaction!.call(check, [tr], before, after);
    expect(walk.mock.calls.length).toBeLessThan(200);
    walk.mockRestore();

    editor.commands.insertContentAt(editor.state.doc.firstChild!.firstChild!.nodeSize, {
      type: "paragraph",
      content: [{ type: "text", text: "below" }],
    });
    expect(outline(editor.getJSON())).toContain("ul(b0 below)");
    editor.destroy();
  });
});
