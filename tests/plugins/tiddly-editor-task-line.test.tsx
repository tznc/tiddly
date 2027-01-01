import { act, render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import App from "../../src/App";
import { TestWiki } from "../test-utils";

type Tw = {
  wiki: {
    addTiddler(fields: Record<string, unknown>): void;
    getTiddler(title: string): { fields: Record<string, string> } | undefined;
  };
};

describe("Task line under a note's title", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("does not show with Org-mode off", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    tw.wiki.addTiddler({ title: "$:/config/Plugins/Disabled/$:/plugins/tiddly-app-org", text: "yes" });
    tw.wiki.addTiddler({ title: "Ship it", text: "Send it", todo: "TODO", deadline: "2026-12-26" });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "[[Ship it]]" });
    const note = await waitFor(
      () => {
        const element = iframeBody.querySelector<HTMLElement>('[data-tiddler-title="Ship it"]');
        expect(element?.textContent).toContain("Send it");
        return element!;
      },
      { timeout: 15000 },
    );
    expect(within(note).queryByRole("group", { name: "Task" })).toBeNull();
  });

  it("shows the task fields, cycles state and priority, and edits a date", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    tw.wiki.addTiddler({ title: "Plain", text: "Body" });
    tw.wiki.addTiddler({
      title: "Ship it",
      text: "Body",
      todo: "TODO",
      priority: "A",
      deadline: "2026-12-26 +1m",
      scheduled: "2026-12-24T09:00 .+2w -1d",
    });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "[[Ship it]] Plain" });

    const note = await waitFor(
      () => {
        const element = iframeBody.querySelector<HTMLElement>('[data-tiddler-title="Ship it"]');
        expect(element && within(element).queryByRole("button", { name: "TODO" })).toBeTruthy();
        return within(element!);
      },
      { timeout: 15000 },
    );
    const fields = () => tw.wiki.getTiddler("Ship it")!.fields;
    expect(note.getByRole("button", { name: "Due Dec 26, 2026 · every month" })).toBeTruthy();
    expect(note.getByRole("button", { name: "Scheduled Dec 24, 2026 · every 2 weeks after done" })).toBeTruthy();
    const plain = within(iframeBody.querySelector<HTMLElement>('[data-tiddler-title="Plain"]')!);
    expect(plain.queryByRole("group", { name: "Task" })).toBeNull();

    await user.click(note.getByRole("button", { name: "TODO" }));
    await waitFor(() => expect(fields().todo).not.toBe("TODO"));
    await user.click(note.getByRole("button", { name: "Priority A" }));
    await waitFor(() => expect(note.getByRole("button", { name: "Priority B" })).toBeTruthy());

    await user.click(note.getByRole("button", { name: /^Due/ }));
    const picker = within(await within(iframeBody.ownerDocument.body).findByRole("dialog", { name: "Deadline date" }));
    await user.click(picker.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(note.queryByRole("button", { name: /^Due/ })).toBeNull());
    expect(fields().deadline).toBeUndefined();
    const scheduled = note.getByRole("button", { name: /^Scheduled/ });
    await waitFor(() => expect(scheduled.ownerDocument.activeElement === scheduled).toBe(true));
    await user.click(scheduled);
    const second = within(await within(iframeBody.ownerDocument.body).findByRole("dialog", { name: "Scheduled date" }));
    await user.click(second.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(note.queryByRole("button", { name: /^Scheduled/ })).toBeNull());
    expect(scheduled.ownerDocument.activeElement?.classList.contains("tc-title")).toBe(true);
    expect(fields().text).toBe("Body");
  });

  it("offers Clear task only for a note that has a task field", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeQueries, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    tw.wiki.addTiddler({ title: "Idea", text: "Body" });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "Idea" });
    const openPalette = async () => {
      act(() => void iframeWin.dispatchEvent(new (iframeWin as typeof window).Event("tiddly-ui-cmdk-open")));
      const dialog = await iframeQueries.findByRole("dialog", { name: "Command Menu" });
      await waitFor(() => expect(dialog.style.pointerEvents).toBe("auto"));
      return within(dialog);
    };
    const clearOffered = (palette: ReturnType<typeof within>) =>
      !!palette.queryByRole("option", { name: "Clear task" });

    const palette = await openPalette();
    expect(clearOffered(palette)).toBe(false);
    await user.click(palette.getByRole("option", { name: "Cycle priority" }));
    await waitFor(() => expect(tw.wiki.getTiddler("Idea")!.fields.priority).toBe("A"));
    expect(clearOffered(await openPalette())).toBe(true);
  });
});
