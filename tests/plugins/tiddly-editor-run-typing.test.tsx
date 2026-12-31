import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import App from "../../src/App";
import { SAVE_NOW_EVENT } from "../../src/wiki/plugins/lib/save-now";
import { TestWiki } from "../test-utils";

type Tw = {
  wiki: {
    addTiddler(fields: Record<string, unknown>): void;
    getTiddler(title: string): { fields: { text: string } } | undefined;
  };
};
type Live = HTMLElement & {
  editor: {
    state: {
      doc: {
        forEach(run: (node: { attrs: { language?: string }; textContent: string }, pos: number) => void): void;
      };
    };
    commands: {
      insertContent(text: string | { type: "text"; text: string }): boolean;
      focus(at?: string): boolean;
      setTextSelection(at: number): boolean;
      splitBlock(): boolean;
      exitCode(): boolean;
    };
  };
};

const BEFORE = "Intro line.\n\n```sh\necho done\n```\n\nTail line.";

describe("Typing while a code block runs", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  let frame: Window & typeof globalThis;
  const pastTheSaveDelay = async () => {
    for (let i = 0; i < 4; i++) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      frame.dispatchEvent(new frame.Event(SAVE_NOW_EVENT));
    }
  };

  const runNote = async (
    stdout: string,
    whileRunning: (element: Live) => unknown,
    type: string | undefined = "text/x-markdown",
    text = BEFORE,
  ) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    frame = iframeWin as typeof frame;
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    tw.wiki.addTiddler({
      title: "Host",
      text,
      ...(type && { type }),
    });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "Host" });
    const element = await waitFor(
      () => {
        const found = iframeBody.querySelector<Live>('[data-tiddler-title="Host"] .ProseMirror');
        expect(found).toBeTruthy();
        return found!;
      },
      { timeout: 15000 },
    );
    const saved = () => tw.wiki.getTiddler("Host")!.fields.text;
    const win = iframeWin as unknown as {
      __TW_TAURI_BRIDGE__?: object;
      parent: { __TW_TAURI_BRIDGE__?: object };
    };
    let finish = () => {};
    let running = false;
    Object.assign((win.__TW_TAURI_BRIDGE__ ?? win.parent.__TW_TAURI_BRIDGE__)!, {
      babel_settings_get: async () => ({ enabled: true }),
      babel_trust_check: async () => ({ hash: "h", trusted: true }),
      babel_run: () => {
        running = true;
        return new Promise((resolve) => {
          finish = () =>
            resolve({
              stdout,
              stderr: "",
              exitCode: 0,
              timedOut: false,
              truncated: false,
              durationMs: 1,
            });
        });
      },
    });
    await user.click(await within(element).findByRole("button", { name: "Run" }));
    await waitFor(() => expect(running).toBe(true));
    element.editor.commands.focus("end");
    await waitFor(() => expect(element.ownerDocument.activeElement === element).toBe(true));
    await whileRunning(element);
    finish();
    await pastTheSaveDelay();
    return { saved, iframeBody, element };
  };
  const type = (element: Live, text: string) => element.editor.commands.insertContent({ type: "text", text });

  it.each(["text/x-markdown", undefined])("keeps a space typed just before the results (%s)", async (noteType) => {
    const { saved, element } = await runNote("done\n", (live) => type(live, " w0 "), noteType ?? "");
    type(element, "w1");
    await pastTheSaveDelay();
    expect(saved()).toContain("Tail line. w0 w1");
    expect(saved()).toContain("done\n```");
  });

  it("keeps a space that was saved before the results arrived", async () => {
    const { saved, element } = await runNote("done\n", async (live) => {
      type(live, " hello ");
      await pastTheSaveDelay();
    });
    type(element, "world");
    await pastTheSaveDelay();
    expect(saved()).toContain("Tail line. hello world");
  });

  it.each([
    ["a space", (live: Live) => type(live, " ")],
    ["an empty line", (live: Live) => live.editor.commands.splitBlock()],
  ])("keeps a typed space when %s above the block is not in the text", async (_, above) => {
    const { saved, element } = await runNote("done\n", async (live) => {
      live.editor.commands.setTextSelection(1 + "Intro line.".length);
      above(live);
      live.editor.commands.focus("end");
      type(live, " hello ");
      await pastTheSaveDelay();
    });
    type(element, "world");
    await pastTheSaveDelay();
    expect(saved()).toContain("done\n```");
    expect(saved()).toContain("Tail line. hello world");
  });

  it.each(["- first\n\n  ```sh\n  echo done\n  ```", "> ```sh\n> echo done\n> ```"])(
    "shows the results of a block in a list or quote and keeps the typing %#",
    async (block) => {
      const { saved, element } = await runNote(
        "done\n",
        (live) => type(live, " w0"),
        "text/x-markdown",
        `${block}\n\nTail line.`,
      );
      expect([...element.querySelectorAll("pre")].map((pre) => pre.textContent)).toEqual(["echo done", "done"]);
      type(element, " w1");
      await pastTheSaveDelay();
      expect(saved()).toContain("Tail line. w0 w1");
      expect(saved()).toMatch(/results\n(  |> )done\n(  |> )```/);
    },
  );

  const endOfCode = (live: Live) => {
    let at = -1;
    live.editor.state.doc.forEach((node, pos) => {
      if (node.attrs.language === "sh") at = pos + 1 + node.textContent.length;
    });
    live.editor.commands.setTextSelection(at);
  };

  it.each([
    ["an empty line under the code", (live: Live) => live.editor.commands.exitCode()],
    ["a new line at the end of the code", (live: Live) => type(live, "\n")],
  ])("keeps a typed space next to old results, with %s", async (_, under) => {
    const old = BEFORE.replace("\n\nTail", "\n\n```results\nold\n```\n\nTail");
    const { saved, element } = await runNote(
      "done\n",
      async (live) => {
        endOfCode(live);
        under(live);
        live.editor.commands.focus("end");
        type(live, " hello ");
        await pastTheSaveDelay();
      },
      undefined,
      old,
    );
    type(element, "world");
    await pastTheSaveDelay();
    expect(saved()).toContain("```results\ndone\n```");
    expect(saved()).not.toContain("old");
    expect(saved()).toContain("Tail line. hello world");
  });

  it("keeps the last words when the output makes the note show its source", async () => {
    const { saved } = await runNote("a\n```\n# b\n", (element) => type(element, " w0"));
    expect(saved()).toContain("````results\na\n```\n# b\n````");
    expect(saved()).toContain("Tail line. w0");
  });

  it("does not write results for code that was edited just before the run ended", async () => {
    const {
      saved,
      iframeBody,
      element: live,
    } = await runNote("done\n", (element) => {
      endOfCode(element);
      type(element, " more");
    });
    await within(iframeBody).findByText(/changed while it ran/);
    expect(within(iframeBody).queryByRole("dialog")).toBeNull();
    expect(live.ownerDocument.activeElement === live).toBe(true);
    expect(saved()).toContain("echo done more");
    expect(saved()).not.toContain("```results");
  });
});
