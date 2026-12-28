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
