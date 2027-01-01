import { readdirSync } from "node:fs";
import { render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

type TwWindow = Window & {
  $tw: { wiki: { addTiddler(fields: Record<string, unknown>): void; getTiddler(title: string): unknown } };
};

let wiki: TestWiki;

beforeEach(() => {
  localStorage.clear();
  render(<App />);
  wiki = new TestWiki();
});

afterEach(() => wiki.disposeWikiShellIframe());

const open = async () => {
  const session = await wiki.open();
  const { iframeDoc, iframeQueries, iframeWin } = session;
  await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");
  const { wiki: tw } = (iframeWin as unknown as TwWindow).$tw;
  return {
    ...session,
    toggle: await iframeQueries.findByRole("button", { name: "Details panel" }),
    show: (title: string) => tw.addTiddler({ title: "$:/StoryList", list: `[[${title}]]` }),
    isPanelShown: () => {
      const panel = iframeDoc.querySelector(".insp-tabs");
      return panel !== null && panel.closest(".invisible") === null;
    },
  };
};

it("hides and shows the panel from the tab on the window's edge and the shortcut, and keeps its tab", async () => {
  const { iframeQueries, isPanelShown, toggle, user } = await open();
  expect(isPanelShown()).toBe(true);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(toggle.closest("header")).toBeNull();
  await user.click(await iframeQueries.findByRole("button", { name: /Backlinks/ }));

  await user.click(toggle);
  expect(isPanelShown()).toBe(false);
  expect(toggle.getAttribute("aria-expanded")).toBe("false");

  await user.keyboard("{Control>}\\{/Control}");
  expect(isPanelShown()).toBe(true);
  expect(iframeQueries.getByText("No backlinks yet.")).toBeTruthy();
  await user.keyboard("{Meta>}\\{/Meta}");
  expect(isPanelShown()).toBe(false);
}, 30000);

it("is in the command palette, under the name of what it will do", async () => {
  const { iframeQueries, isPanelShown, user } = await open();
  await user.keyboard("{Control>}k{/Control}");
  await user.click(await iframeQueries.findByText("Hide details panel"));
  expect(isPanelShown()).toBe(false);
  await user.keyboard("{Control>}k{/Control}");
  expect(await iframeQueries.findByText("Show details panel")).toBeTruthy();
}, 30000);

it("is what Enter runs after typing its name in the palette", async () => {
  const { iframeQueries, iframeWin, isPanelShown, user } = await open();
  await user.keyboard("{Control>}k{/Control}");
  await user.type(await iframeQueries.findByPlaceholderText("Search, jump, or run a command…"), "hide details{Enter}");
  expect(isPanelShown()).toBe(false);
  expect((iframeWin as unknown as TwWindow).$tw.wiki.getTiddler("Untitled")).toBeUndefined();
}, 30000);

it("stays hidden when a graph node is selected, as the graph page shows the node itself", async () => {
  const { iframeQueries, iframeWin, isPanelShown, show, toggle, user } = await open();
  await user.click(toggle);
  show("$:/plugins/tiddly-app-graph/ui/GraphView");
  await iframeQueries.findByRole("region", { name: "Graph" });
  await waitFor(() => {
    iframeWin.dispatchEvent(
      new (iframeWin as unknown as typeof globalThis).CustomEvent("tiddly-graph:select-node", {
        detail: { title: "GettingStarted" },
      }),
    );
    expect(iframeQueries.getByText(/^Selected GettingStarted\./)).toBeTruthy();
  });
  expect(isPanelShown()).toBe(false);
}, 30000);

it("covers the graph's panel, and is off on a page without details", async () => {
  const { iframeQueries, isPanelShown, show, toggle, user } = await open();
  await user.click(toggle);
  show("$:/plugins/tiddly-app-graph/ui/GraphView");
  await iframeQueries.findByRole("button", { name: "Overview", hidden: true });
  expect(isPanelShown()).toBe(false);
  await user.click(toggle);
  expect(isPanelShown()).toBe(true);

  show("$:/plugins/tiddly-app-reminders/ui/RemindersView");
  await waitFor(() => expect(iframeQueries.queryByRole("button", { name: "Details panel" })).toBeNull());
  await user.keyboard("{Control>}\\{/Control}");
  show("GettingStarted");
  await waitFor(() => expect(isPanelShown()).toBe(true));
}, 30000);

it("remembers the choice on this device and writes nothing to the wiki folder", async () => {
  const { iframeWin, toggle, user } = await open();
  const before = readdirSync(wiki.tiddlersDir);
  await user.click(toggle);
  expect(iframeWin.localStorage.getItem("tiddly-details-panel")).toBe("closed");
  await new Promise((resolve) => setTimeout(resolve, 1500));
  expect(readdirSync(wiki.tiddlersDir)).toEqual(before);
}, 30000);

it("opens on its Info tab for the note whose menu has Details", async () => {
  const { iframeDoc, iframeWin, isPanelShown, toggle, user } = await open();
  const { wiki: tw } = (iframeWin as unknown as TwWindow).$tw;
  tw.addTiddler({ title: "Soup", text: "leek", servings: "4" });
  tw.addTiddler({ title: "$:/StoryList", list: "GettingStarted Soup" });
  const panel = () => within(iframeDoc.querySelector<HTMLElement>(".insp-tabs")!.closest("aside")!);
  const chooseDetails = async () => {
    const note = await waitFor(() => {
      const frame = iframeDoc.querySelector<HTMLElement>('[data-tiddler-title="Soup"]');
      expect(frame).toBeTruthy();
      return within(frame!);
    });
    await user.click(await note.findByTitle("More actions"));
    expect(note.queryByRole("menuitem", { name: "info" })).toBeNull();
    await user.click(await note.findByRole("menuitem", { name: "Details" }));
  };
  await user.click(panel().getByRole("button", { name: /Backlinks/ }));
  await user.click(toggle);

  await chooseDetails();
  await waitFor(() => expect(isPanelShown()).toBe(true));
  expect(panel().getAllByText("Soup").length).toBeGreaterThan(0);
  expect(panel().queryByText("servings")).toBeNull();
  await user.click(panel().getByRole("button", { name: "Raw" }));
  expect(panel().getByText("servings").nextElementSibling?.textContent).toBe("4");
  expect(panel().queryByText("text")).toBeNull();

  await user.click(toggle);
  await chooseDetails();
  await waitFor(() => expect(isPanelShown()).toBe(true));

  tw.addTiddler({ title: "$:/StoryList", list: "GettingStarted" });
  await waitFor(() => expect(panel().queryByText("Soup")).toBeNull());
  expect(panel().getAllByText("GettingStarted").length).toBeGreaterThan(0);
}, 30000);

it("lists a drawing that links to the note, and quotes its words, not its file", async () => {
  const { iframeDoc, iframeWin, show, user } = await open();
  const { wiki: tw } = (iframeWin as unknown as TwWindow).$tw;
  const elements = [
    { id: "r", type: "rectangle", link: "#Soup" },
    { id: "t", type: "text", text: "Stock first" },
  ];
  tw.addTiddler({ title: "Soup", text: "leek" });
  tw.addTiddler({
    title: "Plan",
    type: "application/vnd.excalidraw+json",
    text: JSON.stringify({ type: "excalidraw", version: 2, elements }),
  });
  show("Soup");
  const panel = () => within(iframeDoc.querySelector<HTMLElement>(".insp-tabs")!.closest("aside")!);
  await user.click(panel().getByRole("button", { name: /Backlinks/ }));
  await waitFor(() => expect(iframeDoc.querySelector(".bl-item-ctx")?.textContent).toBe("Soup Stock first"));
  expect(panel().getByText("Plan")).toBeTruthy();
}, 30000);
