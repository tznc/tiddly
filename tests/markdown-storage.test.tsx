import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { emitEvent } from "./setup";
import { TestWiki } from "./test-utils";

type IframeTw = {
  $tw: {
    wiki: { addTiddler(fields: Record<string, string>): void; getTiddlerText(title: string): string | undefined };
  };
};

/* The Settings dialog turns on Markdown storage for the open wiki. After that, a wikitext
 * note saved in the wiki iframe is written as a .md file when it converts cleanly. */
describe("markdown storage setting", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    cleanup();
  });

  const openSettings = async () => {
    await act(async () => {
      emitEvent("open-settings", null);
    });
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    await userEvent.click(within(dialog).getByRole("tab", { name: "Behaviour" }));
    return dialog;
  };

  it("is off by default and, once on, saves convertible notes as .md and the rest as .tid", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as IframeTw).$tw;

    const dialog = await openSettings();
    const toggle = await within(dialog).findByRole("switch", { name: "Store notes as Markdown" });
    await waitFor(() => expect(toggle.hasAttribute("disabled")).toBe(false));
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    await user.click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    await waitFor(() => expect(tw.wiki.getTiddlerText("$:/config/tiddly/MarkdownStorage")).toBe("yes"));

    act(() => {
      tw.wiki.addTiddler({ title: "Plain", text: "''bold'' and [[Other]]" });
      tw.wiki.addTiddler({ title: "Rich", text: "Intro {{Other}}" });
    });

    const dir = wiki.tiddlersDir;
    await waitFor(() => expect(existsSync(join(dir, "Plain.md"))).toBe(true), { timeout: 10000 });
    expect(readFileSync(join(dir, "Plain.md"), "utf8")).toBe("**bold** and [Other](<#Other>)");
    expect(readFileSync(join(dir, "Plain.md.meta"), "utf8")).toContain("type: text/x-markdown");
    expect(existsSync(join(dir, "Plain.tid"))).toBe(false);
    await waitFor(() => expect(existsSync(join(dir, "Rich.tid"))).toBe(true));
    expect(existsSync(join(dir, "Rich.md"))).toBe(false);
  }, 30000);

  it("offers to convert existing notes only once Markdown storage is on", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as IframeTw).$tw;
    const dir = wiki.tiddlersDir;

    act(() => {
      tw.wiki.addTiddler({ title: "Plain", text: "''bold''" });
      tw.wiki.addTiddler({ title: "Rich", text: "Intro {{Other}}" });
    });
    await waitFor(() => expect(existsSync(join(dir, "Plain.tid"))).toBe(true), { timeout: 10000 });

    const dialog = await openSettings();
    const toggle = await within(dialog).findByRole("switch", { name: "Store notes as Markdown" });
    await waitFor(() => expect(toggle.hasAttribute("disabled")).toBe(false));
    expect(within(dialog).queryByRole("button", { name: "Convert existing notes" })).toBeNull();

    await user.click(toggle);
    await waitFor(() => expect(tw.wiki.getTiddlerText("$:/config/tiddly/MarkdownStorage")).toBe("yes"));
    await user.click(await within(dialog).findByRole("button", { name: "Convert existing notes" }));

    await waitFor(
      () =>
        expect(within(dialog).getByRole("status").textContent).toBe(
          "Converted 2 notes. 1 note stays a .tid file because Markdown would change how it looks.",
        ),
      { timeout: 10000 },
    );
    await waitFor(() => expect(existsSync(join(dir, "Plain.md"))).toBe(true), { timeout: 10000 });
    expect(readFileSync(join(dir, "Plain.md"), "utf8")).toBe("**bold**");
    expect(existsSync(join(dir, "Plain.tid"))).toBe(false);
    expect(existsSync(join(dir, "Rich.tid"))).toBe(true);
    await waitFor(() => expect(existsSync(join(dir, "GettingStarted.md"))).toBe(true));
  }, 30000);
});
