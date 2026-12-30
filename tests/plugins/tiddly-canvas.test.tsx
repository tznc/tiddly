import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twPutTiddler } from "../../src/lib/api";
import { TestWiki, waitForTiddlerSynced } from "../test-utils";

describe("canvases as notes", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openWiki = async () => {
    render(<App />);
    wiki = new TestWiki();
    const session = await wiki.open();
    const { $tw } = session.iframeWin as unknown as {
      $tw: { wiki: { getTiddlerText(title: string): string | undefined } };
    };
    const frame = async (title: string) =>
      within(
        await waitFor(() => {
          const element = session.iframeBody.querySelector<HTMLElement>(`[data-tiddler-title="${title}"]`);
          if (!element) throw new Error(`${title} is not open`);
          return element;
        }),
      );
    const pane = () =>
      (session.iframeQueries.queryByRole("combobox", { name: "Canvas" }) as HTMLSelectElement | null)?.value;
    return { ...session, frame, pane, text: (title: string) => $tw.wiki.getTiddlerText(title) };
  };

  it("shows a new canvas in the pane, with its note ready to be named", async () => {
    const { frame, iframeQueries, iframeWin, pane, user } = await openWiki();
    await user.click(await iframeQueries.findByRole("button", { name: "New…" }));
    await user.click(await iframeQueries.findByRole("menuitem", { name: "Canvas" }));
    const title = (await frame("Untitled")).getByText("", { selector: ".tc-title" });
    await waitFor(() => expect(iframeWin.document.activeElement).toBe(title));
    expect(pane()).toBe("Untitled");
  });

  it("opens from search, and stays open with its links through a rename, Trash and back", async () => {
    const { frame, iframeQueries, iframeWin, pane, text, user } = await openWiki();
    await twPutTiddler("Draft", { text: "Chapter one" });
    await twPutTiddler("Plan", {
      text: '<div class="tiddly-canvas-links" data-canvas="Map">[[Draft]]</div>',
    });
    await twPutTiddler("Map", {
      tags: "$:/tags/Canvas",
      type: "application/json",
      text: '{"Plan":"40,60","Draft":"300,60"}',
    } as never);
    await waitForTiddlerSynced(iframeWin, "Map");

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(await iframeQueries.findByPlaceholderText("Search, jump, or run a command…"), "Map");
    await user.click(await iframeQueries.findByText("Map", { selector: ".cmdk-item .lbl" }));
    const map = await frame("Map");
    await waitFor(() => expect(pane()).toBe("Map"));
    expect(map.queryByText(/40,60/)).toBeNull();

    const title = map.getByText("Map", { selector: ".tc-title" });
    await user.clear(title);
    await user.type(title, "Atlas{Enter}");
    await waitFor(() => expect(pane()).toBe("Atlas"));
    expect(text("Plan")).toBe('<div class="tiddly-canvas-links" data-canvas="Atlas">[[Draft]]</div>');
    await iframeQueries.findByTestId("edge Plan→Draft");

    await user.click(await (await frame("Atlas")).findByTitle("More actions"));
    await user.click(await (await frame("Atlas")).findByTitle("Move to trash"));
    await waitFor(() => expect(pane()).toBeUndefined());
    await user.click(await iframeQueries.findByText("Trash", { selector: "button *" }));
    await user.click(await iframeQueries.findByRole("button", { name: "Restore “Atlas”" }));
    await waitFor(() => expect(pane()).toBe("Atlas"));
    await iframeQueries.findByTestId("edge Plan→Draft");
  });

  it("moves a renamed note's card on every canvas, and the links drawn to it", async () => {
    const { frame, iframeQueries, iframeWin, text, user } = await openWiki();
    const block = (to: string) => `<div class="tiddly-canvas-links" data-canvas="Map">[[${to}]]</div>`;
    const canvas = { tags: "$:/tags/Canvas", type: "application/json" };
    await twPutTiddler("Draft", { text: "Chapter one" });
    await twPutTiddler("Plan", { text: block("Draft") });
    await twPutTiddler("Notes", { text: block("Draft"), type: "text/x-markdown" } as never);
    await twPutTiddler("Map", { ...canvas, text: '{"Draft":"300,60"}' } as never);
    await twPutTiddler("Other", { ...canvas, text: '{"Draft":"1,2"}' } as never);
    await twPutTiddler("Empty", { ...canvas, text: "{}" } as never);
    await waitForTiddlerSynced(iframeWin, "Empty");

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(await iframeQueries.findByPlaceholderText("Search, jump, or run a command…"), "Draft");
    await user.click(await iframeQueries.findByText("Draft", { selector: ".cmdk-item .lbl" }));
    const title = (await frame("Draft")).getByText("Draft", { selector: ".tc-title" });
    await user.clear(title);
    await user.type(title, "Essay{Enter}");

    await waitFor(() => expect(JSON.parse(text("Map") ?? "")).toEqual({ Essay: "300,60" }));
    expect(JSON.parse(text("Other") ?? "")).toEqual({ Essay: "1,2" });
    expect(text("Empty")).toBe("{}");
    expect(text("Plan")).toBe(block("Essay"));
    expect(text("Notes")).toBe("Canvas links (Map): [Essay](<#Essay>)");
  });

  it("rewrites each Markdown link to a renamed note once, on a canvas links line and off it", async () => {
    const { frame, iframeQueries, iframeWin, text, user } = await openWiki();
    const note = (to: string, address: string) =>
      [
        `See [${to}](<#${to}>) and [my words](#${address}).`,
        `Canvas links (Map): [${to}](<#${to}>). Keep these words.`,
        `Canvas links (Other): [the old one](<#${to}>) and more`,
      ].join("\n\n");
    const canvas = { tags: "$:/tags/Canvas", type: "application/json", text: '{"Draft":"1,2"}' };
    await twPutTiddler("Draft", { text: "Chapter one" });
    await twPutTiddler("Notes", { text: note("Draft", "Draft"), type: "text/x-markdown" } as never);
    await twPutTiddler("Map", canvas as never);
    await twPutTiddler("Other", canvas as never);
    await waitForTiddlerSynced(iframeWin, "Other");

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(await iframeQueries.findByPlaceholderText("Search, jump, or run a command…"), "Draft");
    await user.click(await iframeQueries.findByText("Draft", { selector: ".cmdk-item .lbl" }));
    const title = (await frame("Draft")).getByText("Draft", { selector: ".tc-title" });
    await user.clear(title);
    await user.type(title, "Essay two{Enter}");

    await waitFor(() => expect(text("Essay two")).toBe("Chapter one"));
    await waitFor(() => expect(text("Notes")).toBe(note("Essay two", "Essay%20two")));
  });

  it.each([
    ["moves a canvas's links with it when a note has taken its title", {}, "Map (from trash)"],
    ["leaves the links to the canvas that has taken the title", { tags: "$:/tags/Canvas" }, "Map"],
  ])("restoring from Trash %s", async (_name, taker, expected) => {
    const { iframeQueries, iframeWin, text, user } = await openWiki();
    const block = (canvas: string) => `<div class="tiddly-canvas-links" data-canvas="${canvas}">[[Draft]]</div>`;
    const fields = { tags: "$:/tags/Canvas", type: "application/json", text: "{}" };
    const stored = { version: 1, items: { Map: { fields: { ...fields, title: "Map" }, trashedAt: "2026-01-01" } } };
    await twPutTiddler("Plan", { text: block("Map") });
    await twPutTiddler("Map", { ...taker, text: "{}" } as never);
    await twPutTiddler("$:/TiddlyTrash", { type: "application/json", text: JSON.stringify(stored) } as never);
    await waitForTiddlerSynced(iframeWin, "$:/TiddlyTrash");

    await user.click(await iframeQueries.findByText("Trash", { selector: "button *" }));
    await user.click(await iframeQueries.findByRole("button", { name: "Restore “Map”" }));
    await waitFor(() => expect(text("Map (from trash)")).toBe("{}"));
    expect(text("Plan")).toBe(block(expected));
  });

  it("opens a canvas it cannot read for editing, with its text unchanged", async () => {
    const { iframeQueries, iframeWin, text, user } = await openWiki();
    const damaged = '{"Plan":"40,60",}';
    await twPutTiddler("Map", { tags: "$:/tags/Canvas", type: "application/json", text: damaged } as never);
    await waitForTiddlerSynced(iframeWin, "Map");
    const { $tw } = iframeWin as unknown as { $tw: { wiki: { addTiddler(fields: object): void } } };
    $tw.wiki.addTiddler({ title: "$:/state/tiddly-canvas/open", text: "Map" });

    await user.click(await iframeQueries.findByRole("button", { name: "Edit note" }));
    await iframeQueries.findByText(damaged);
    expect(text("Map")).toBe(damaged);
  });
});
