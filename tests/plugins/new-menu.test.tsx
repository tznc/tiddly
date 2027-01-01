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
    await waitFor(() => {
      const title = iframeWin.document.querySelector('[data-tiddler-title="Untitled"] .tc-title');
      expect(title?.textContent).toBe("");
      expect(iframeWin.document.activeElement).toBe(title);
    });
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
    for (const name of ["Journal entry", "Event", "Zettel", "Drawing", "Canvas", "Workflow"]) {
      expect(await iframeQueries.findByRole("menuitem", { name })).toBeTruthy();
    }
    const odd = iframeQueries.getByRole("menuitem", { name: "<b>Odd</b>", description: "Has no such icon" });
    expect(odd.querySelector("b")).toBeNull();
    expect(odd.querySelector("svg.lucide-file-text")).toBeTruthy();
  });

  it("opens the dialog of a kind that needs more than a title, each time it is picked", async () => {
    const { button, iframeQueries, user } = await openWiki();
    const pick = async (name: string) => {
      await user.click(button);
      await user.click(await iframeQueries.findByRole("menuitem", { name }));
    };
    await pick("Event");
    await iframeQueries.findByRole("dialog", { name: "New event" });
    await user.type(await iframeQueries.findByPlaceholderText("Team sync"), "Lab meeting{Enter}");
    await iframeQueries.findByText("Lab meeting");
    await waitFor(() => expect(iframeQueries.queryByRole("dialog")).toBeNull());

    await pick("Event");
    await iframeQueries.findByRole("dialog", { name: "New event" });
    await user.click(iframeQueries.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(iframeQueries.queryByRole("dialog")).toBeNull());

    await pick("Workflow");
    await iframeQueries.findByRole("dialog", { name: "New workflow" });
  });

  it("offers a Reminder, whose dialog saves it without leaving the page", async () => {
    const { button, iframeQueries, iframeWin, user } = await openWiki();
    const { $tw } = iframeWin as unknown as {
      $tw: {
        wiki: { getTiddlerText(title: string, fallback?: string): string; getTiddlerList(title: string): string[] };
      };
    };
    const saved = () => $tw.wiki.getTiddlerText("$:/plugins/tiddly-app-reminders/Store", "");
    const story = () => $tw.wiki.getTiddlerList("$:/StoryList");
    const pick = async () => {
      await user.click(button);
      await user.click(
        await iframeQueries.findByRole("menuitem", { name: "Reminder", description: "Something to be reminded of" }),
      );
      await iframeQueries.findByRole("dialog", { name: "New reminder" });
      const input = iframeQueries.getByPlaceholderText("Remind me to…");
      await waitFor(() => expect(iframeWin.document.activeElement).toBe(input));
    };
    await waitFor(() => expect(story()).toContain("GettingStarted"));
    const storyBefore = story();

    await pick();
    await user.keyboard("Book dentist{Enter}");
    await waitFor(() => expect(iframeQueries.queryByRole("dialog")).toBeNull());
    expect(saved()).toContain("Book dentist");
    expect(story()).toEqual(storyBefore);

    await pick();
    await user.keyboard("Not this one");
    await user.click(iframeQueries.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(iframeQueries.queryByRole("dialog")).toBeNull());
    expect(saved()).not.toContain("Not this one");

    await user.keyboard("{Control>}k{/Control}");
    await user.type(await iframeQueries.findByRole("combobox"), "New reminder{Enter}");
    await iframeQueries.findByRole("dialog", { name: "New reminder" });
    await waitFor(() =>
      expect(iframeWin.document.activeElement).toBe(iframeQueries.getByPlaceholderText("Remind me to…")),
    );
  });

  it("keeps one Reminder dialog, and returns the focus to New… when it closes", async () => {
    const { button, iframeQueries, iframeWin, user } = await openWiki();
    const forms = () => iframeWin.document.querySelectorAll('[role="dialog"]');
    const input = () => iframeQueries.getByPlaceholderText("Remind me to…") as HTMLInputElement;
    const pick = async () => {
      await user.click(button);
      await user.click(await iframeQueries.findByRole("menuitem", { name: "Reminder" }));
      await waitFor(() => expect(iframeWin.document.activeElement).toBe(input()));
    };

    await pick();
    await user.keyboard("Book");
    await user.keyboard("{Control>}k{/Control}");
    const search = await iframeQueries.findByRole("combobox");
    await waitFor(() => expect(iframeWin.document.activeElement).toBe(search));
    await user.keyboard("New reminder{Enter}");
    await waitFor(() => expect(iframeQueries.queryByRole("combobox")).toBeNull());
    await waitFor(() => expect(iframeWin.document.activeElement).toBe(input()));
    expect(forms()).toHaveLength(1);
    expect(input().value).toBe("Book");

    await user.keyboard("{Escape}");
    await waitFor(() => expect(forms()).toHaveLength(0));
    await waitFor(() => expect(iframeWin.document.activeElement).toBe(button));

    await pick();
    await user.click(iframeQueries.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(iframeWin.document.activeElement).toBe(button));

    await pick();
    await user.keyboard("Book dentist{Enter}");
    await waitFor(() => expect(forms()).toHaveLength(0));
    await waitFor(() => expect(iframeWin.document.activeElement).toBe(button));
  });

  it("opens the Reminder dialog over the graph, and leaves the graph there", async () => {
    const { button, iframeQueries, iframeWin, user } = await openWiki();
    const { $tw } = iframeWin as unknown as { $tw: { wiki: { getTiddlerList(title: string): string[] } } };
    const story = () => $tw.wiki.getTiddlerList("$:/StoryList");
    await user.click(await iframeQueries.findByRole("button", { name: "Graph view" }));
    const graphStory = ["$:/plugins/tiddly-app-graph/ui/GraphView"];
    await waitFor(() => expect(story()).toEqual(graphStory));

    await user.click(button);
    await user.click(await iframeQueries.findByRole("menuitem", { name: "Reminder" }));
    await iframeQueries.findByRole("dialog", { name: "New reminder" });
    const input = iframeQueries.getByPlaceholderText("Remind me to…");
    await waitFor(() => expect(iframeWin.document.activeElement).toBe(input));
    expect(story()).toEqual(graphStory);
    await user.click(iframeQueries.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(iframeQueries.queryByRole("dialog")).toBeNull());

    await user.keyboard("{Control>}k{/Control}");
    await user.type(await iframeQueries.findByRole("combobox"), "New reminder{Enter}");
    await iframeQueries.findByRole("dialog", { name: "New reminder" });
    expect(story()).toEqual(graphStory);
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
