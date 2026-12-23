import { readdirSync } from "node:fs";
import { render, waitFor } from "@testing-library/react";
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
      return panel !== null && panel.closest(".hidden") === null;
    },
  };
};

it("hides and shows the panel from the button and the shortcut, and keeps its tab", async () => {
  const { iframeQueries, isPanelShown, toggle, user } = await open();
  expect(isPanelShown()).toBe(true);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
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

it("shows a hidden panel when a graph node is selected, without changing the saved choice", async () => {
  const { iframeQueries, iframeWin, isPanelShown, show, toggle, user } = await open();
  await user.click(toggle);
  show("$:/plugins/tiddly-graph/ui/GraphView");
  await iframeQueries.findByRole("region", { name: "Graph" });
  const select = () =>
    iframeWin.dispatchEvent(
      new (iframeWin as unknown as typeof globalThis).CustomEvent("tiddly-graph:select-node", {
        detail: { title: "GettingStarted" },
      }),
    );
  await waitFor(() => {
    select();
    expect(isPanelShown()).toBe(true);
  });
  expect(iframeWin.localStorage.getItem("tiddly-details-panel")).toBe("closed");

  await user.click(toggle);
  expect(isPanelShown()).toBe(false);
  await waitFor(() => {
    select();
    expect(isPanelShown()).toBe(true);
  });
}, 30000);

it("covers the graph's panel, and is off on a page without details", async () => {
  const { iframeQueries, isPanelShown, show, toggle, user } = await open();
  await user.click(toggle);
  show("$:/plugins/tiddly-graph/ui/GraphView");
  await iframeQueries.findByRole("button", { name: "Analysis", hidden: true });
  expect(isPanelShown()).toBe(false);
  await user.click(toggle);
  expect(isPanelShown()).toBe(true);

  show("$:/plugins/tiddly-reminders/ui/RemindersView");
  await waitFor(() => expect((toggle as HTMLButtonElement).disabled).toBe(true));
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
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
