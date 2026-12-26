import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { twPutTiddler } from "../src/lib/api";
import { emitEvent } from "./setup";
import { openTitles, TestWiki } from "./test-utils";

type Fields = Record<string, string | string[]>;
type PreviewWidget = { children: unknown[]; parentWidget: unknown };
type LiveWiki = {
  $tw: {
    Tiddler: new (fields: Fields) => unknown;
    rootWidget: unknown;
    wiki: {
      addTiddler(tiddler: unknown): void;
      getTiddlerData(title: string, fallback: unknown[]): { title: string }[];
      makeWidget(...args: unknown[]): PreviewWidget;
    };
  };
};

const NOTE = "Open note";

/* A rendered block is drawn outside the note's own widgets, so its links and buttons must be handed on to the story. */
describe("links and buttons in rendered blocks", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openNote = async (fields: Fields) => {
    render(<App />);
    wiki = new TestWiki();
    const session = await wiki.open();
    const { $tw } = session.iframeWin as unknown as LiveWiki;
    const previews: PreviewWidget[] = [];
    const { makeWidget } = $tw.wiki;
    $tw.wiki.makeWidget = (...args) => {
      const widget = makeWidget.apply($tw.wiki, args);
      if (widget.parentWidget === $tw.rootWidget) previews.push(widget);
      return widget;
    };
    const add = (tiddler: Fields) => $tw.wiki.addTiddler(new $tw.Tiddler(tiddler));
    add({ title: "Target", text: "Here it is." });
    add({ title: "Linking", text: "Read [[Target]] next" });
    add({ title: "Link template", text: "<$link/>" });
    add({ title: NOTE, ...fields });
    add({ title: "$:/StoryList", list: [NOTE, "GettingStarted"] });
    const editor = await waitFor(() => {
      const element = session.iframeDoc.querySelector<HTMLElement>(`[data-tiddler-title="${NOTE}"] .ProseMirror`);
      expect(element).toBeTruthy();
      return element as HTMLElement;
    });
    return { ...session, $tw, editor, note: within(editor), previews };
  };

  const press = async ({ iframeDoc, note, user }: Awaited<ReturnType<typeof openNote>>, name: string) => {
    const link = await note.findByText(name, { selector: ".tc-tiddlylink" });
    iframeDoc.elementFromPoint = () => link;
    await user.click(link);
    return link;
  };

  const clickAfterTheViewRedraws = async (element: HTMLElement) => {
    fireEvent.mouseDown(element);
    fireEvent.mouseUp(element);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(element.isConnected, "the element is still there for the click").toBe(true);
    fireEvent.click(element);
  };

  it("opens the linked note below this one from each kind of block, and does not edit the block", async () => {
    const session = await openNote({
      text: [
        '<<list-links filter:"Macro">>',
        "<div>Read [[HTML]] next</div>",
        '<$list filter="Widget"><$link/></$list>',
        "{{Template||Link template}}",
        "{{Linking}}",
      ].join("\n\n"),
    });
    await session.user.click(await session.note.findByRole("button", { name: "Expand Linking" }));

    for (const name of ["Macro", "HTML", "Widget", "Template", "Target"]) {
      const link = await press(session, name);
      await waitFor(() => expect(openTitles(session.iframeDoc).slice(0, 2)).toEqual([NOTE, name]));
      expect(session.editor.querySelector("textarea, input")).toBeNull();
      expect(link.closest("[contenteditable]")?.getAttribute("contenteditable")).toBe("false");
    }
  });

  it("opens the linked note from an embed in a Markdown note", async () => {
    const session = await openNote({ text: "{{Linking}}", type: "text/x-markdown" });
    await press(session, "Target");
    await waitFor(() => expect(openTitles(session.iframeDoc)).toEqual([NOTE, "Target", "GettingStarted"]));
  });

  it("opens the editor from the placeholder of an empty drawing, and does not edit the block", async () => {
    const session = await openNote({ text: "{{Sketch}}" });
    const { $tw, editor, iframeDoc } = session;
    const text = '{"type":"excalidraw","elements":[]}';
    $tw.wiki.addTiddler(new $tw.Tiddler({ title: "Sketch", type: "application/vnd.excalidraw+json", text }));
    const placeholder = await waitFor(() => {
      const element = editor.querySelector<HTMLElement>(".tiddly-excalidraw-empty");
      expect(element).toBeTruthy();
      return element as HTMLElement;
    });
    iframeDoc.elementFromPoint = () => placeholder;

    await clickAfterTheViewRedraws(placeholder);

    await waitFor(() => expect(iframeDoc.querySelector(".tiddly-excalidraw-overlay")).toBeTruthy());
    expect(editor.querySelector("input")).toBeNull();
  });

  it("switches the open drawing editor with the app's theme, and does not mount it again", async () => {
    const session = await openNote({ text: "{{Sketch}}" });
    const { $tw, editor, iframeDoc } = session;
    const { modules } = $tw as unknown as { modules: { titles: Record<string, { exports?: unknown }> } };
    const setDark = vi.fn();
    const mountEditor = vi.fn((_overlay: Element, _props: { onClose(): void }) => ({ setDark, unmount() {} }));
    modules.titles["$:/plugins/tiddly-excalidraw/editor.js"].exports = { mountEditor };
    const text = '{"type":"excalidraw","elements":[]}';
    $tw.wiki.addTiddler(new $tw.Tiddler({ title: "Sketch", type: "application/vnd.excalidraw+json", text }));
    await session.user.click(
      await waitFor(() => {
        const element = editor.querySelector<HTMLElement>(".tiddly-excalidraw-empty");
        expect(element).toBeTruthy();
        return element as HTMLElement;
      }),
    );

    emitEvent("toggle-theme", false);
    await waitFor(() => expect(setDark).toHaveBeenLastCalledWith(true));
    emitEvent("toggle-theme", true);
    await waitFor(() => expect(setDark).toHaveBeenLastCalledWith(false));
    expect(mountEditor).toHaveBeenCalledOnce();

    mountEditor.mock.calls[0][1].onClose();
    setDark.mockClear();
    emitEvent("toggle-theme", false);
    await waitFor(() => expect(iframeDoc.documentElement.classList.contains("dark")).toBe(true));
    expect(setDark).not.toHaveBeenCalled();
  });

  it("opens a missing note, and Ctrl-click opens a note without going to it", async () => {
    const { $tw, iframeDoc, note, user } = await openNote({ text: "<div>[[Target]] or [[Not written yet]]</div>" });
    const visited = () => $tw.wiki.getTiddlerData("$:/HistoryList", []).map(({ title }) => title);

    await user.keyboard("{Control>}");
    await user.click(await note.findByRole("link", { name: "Target" }));
    await user.keyboard("{/Control}");
    await waitFor(() => expect(openTitles(iframeDoc)).toEqual([NOTE, "Target", "GettingStarted"]));
    expect(visited()).not.toContain("Target");

    await user.click(note.getByRole("link", { name: "Not written yet" }));
    await waitFor(() => expect(openTitles(iframeDoc)).toEqual([NOTE, "Not written yet", "Target", "GettingStarted"]));
    expect(visited()).toContain("Not written yet");
  });

  it("opens drafts from buttons that make or edit a note", async () => {
    const { iframeDoc, note, user } = await openNote({
      text: '<div><$button message="tm-new-tiddler">New</$button> <$button message="tm-edit-tiddler">Edit</$button></div>',
    });

    await user.click(await note.findByRole("button", { name: "New" }));
    await waitFor(() =>
      expect(openTitles(iframeDoc)).toContainEqual(expect.stringContaining("Draft of 'New Tiddler'")),
    );
    await user.click(note.getByRole("button", { name: "Edit" }));
    await waitFor(() => expect(openTitles(iframeDoc)).toContainEqual(expect.stringContaining(`Draft of '${NOTE}'`)));
  });

  it("closes the note from its own button and destroys the rendered block", async () => {
    const { iframeDoc, note, previews, user } = await openNote({
      text: '<div>[[Target]] <$button message="tm-close-tiddler">Close</$button></div>',
    });
    const close = await note.findByRole("button", { name: "Close" });
    const [preview] = previews;
    expect(preview.children).not.toEqual([]);

    await user.click(close);

    await waitFor(() => expect(openTitles(iframeDoc)).toEqual(["GettingStarted"]));
    await waitFor(() => expect(preview.children).toEqual([]));
  });

  it("opens the linked note from a note expanded in the All view", async () => {
    const { iframeDoc, iframeQueries, user } = await openNote({ text: "" });
    await twPutTiddler("Linking", { text: "Read [[Target]] next" });

    await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
    await user.click(await iframeQueries.findByText("Linking", { selector: ".tiddly-all-manager *" }));
    await user.click(await iframeQueries.findByRole("link", { name: "Target" }));

    await waitFor(() => expect(openTitles(iframeDoc)[0]).toBe("Target"));
  });
});
