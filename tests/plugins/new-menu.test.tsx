import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twPutTiddler } from "../../src/lib/api";
import { TestWiki, waitForTiddlerSynced } from "../test-utils";

describe("New… menu", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openWiki = async () => {
    render(<App />);
    wiki = new TestWiki();
    const session = await wiki.open();
    const button = await session.iframeQueries.findByRole("button", { name: "New…" });
    return { ...session, button };
  };

  it("makes a plain note on a press and Enter, with its title ready to type", async () => {
    const { button, iframeQueries, iframeWin, user } = await openWiki();
    await user.click(button);
    const items = await iframeQueries.findAllByRole("menuitem");
    expect(items[0]).toBe(iframeQueries.getByRole("menuitem", { name: "Note" }));
    await waitFor(() => expect(iframeWin.document.activeElement).toBe(items[0]));
    await user.keyboard("{Enter}");
    const title = await iframeQueries.findByText("Untitled", { selector: ".tc-title" });
    await waitFor(() => expect(iframeWin.document.activeElement).toBe(title));
    expect(iframeWin.getSelection()?.toString()).toBe("Untitled");
  });

  it("lists plugin kinds with their descriptions, and shows markup as text", async () => {
    const { button, iframeQueries, iframeWin, user } = await openWiki();
    await twPutTiddler("Odd kind", {
      tags: "$:/tags/tiddly/note-type",
      caption: "<b>Odd</b>",
      description: "Has no such icon",
      icon: "constructor",
    });
    await waitForTiddlerSynced(iframeWin, "Odd kind");
    await user.click(button);
    for (const name of ["Journal entry", "Zettel", "Drawing", "Canvas"]) {
      expect(await iframeQueries.findByRole("menuitem", { name })).toBeTruthy();
    }
    const odd = iframeQueries.getByRole("menuitem", { name: "<b>Odd</b>", description: "Has no such icon" });
    expect(odd.querySelector("b")).toBeNull();
    expect(odd.querySelector("svg.lucide-file-text")).toBeTruthy();
  });

  it("moves by arrow keys and typing, and Escape returns to the button", async () => {
    const { button, iframeQueries, iframeWin, user } = await openWiki();
    await user.click(button);
    const note = await iframeQueries.findByRole("menuitem", { name: "Note" });
    await waitFor(() => expect(iframeWin.document.activeElement).toBe(note));
    await user.keyboard("{ArrowDown}");
    const focused = (name: string) =>
      waitFor(() => expect(iframeWin.document.activeElement).toBe(iframeQueries.getByRole("menuitem", { name })));
    await focused("Journal entry");
    await user.keyboard("dr");
    await focused("Drawing");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(iframeQueries.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(iframeWin.document.activeElement).toBe(button));
  });

  it("leaves other dialogs their own names", async () => {
    const { iframeQueries, user } = await openWiki();
    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    await user.click(await iframeQueries.findByRole("button", { name: "New event" }));
    await iframeQueries.findByRole("dialog", { name: "New event" });
  });
});
