import path from "node:path";
import { render, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { TestWiki, Verifier, waitForTiddlerSynced } from "../../../tests/test-utils";
import { twPutTiddler, twReloadWikiStore } from "../../../src/lib/api";
import { captureDocument } from "../capture";

it("captures opening the canvas pane beside the story river", async () => {
  render(<App />);
  const wiki = new TestWiki();
  await twPutTiddler("Memory consolidation", { text: "Sleep moves new memories into the neocortex." });
  const { iframeDoc, iframeQueries, user } = await wiki.open();

  await user.click(await iframeQueries.findByText("Canvas", { selector: "button *" }));
  const select = await iframeQueries.findByRole("combobox", { name: "Canvas" });
  expect((select as HTMLSelectElement).value).toBe("Untitled canvas");
  await iframeQueries.findByText(/drag a tiddler from the story river/i);
  await captureDocument(iframeDoc, {
    name: "tiddly-canvas-01-pane-open",
    expectations: [
      "A canvas pane sits between the sidebar and the story river, with 'Untitled canvas' in its switcher.",
      "The pane shows the empty-state hint about dragging a tiddler from the story river.",
      "The story river is still visible to the right of the pane.",
    ],
  });

  await user.click(iframeQueries.getByRole("button", { name: "New canvas" }));
  await iframeQueries.findByRole("option", { name: "Untitled canvas 2" });
  expect((iframeQueries.getByRole("combobox", { name: "Canvas" }) as HTMLSelectElement).value).toBe(
    "Untitled canvas 2",
  );
  await captureDocument(iframeDoc, {
    name: "tiddly-canvas-02-new-canvas",
    expectations: ["The canvas switcher now shows 'Untitled canvas 2'."],
  });

  await user.click(iframeQueries.getByRole("button", { name: "Close canvas" }));
  expect(iframeQueries.queryByRole("combobox", { name: "Canvas" })).toBeNull();
  await captureDocument(iframeDoc, {
    name: "tiddly-canvas-03-closed",
    expectations: ["The canvas pane is gone and the story river fills the main area again."],
  });

  wiki.disposeWikiShellIframe();
}, 60000);

it("captures cards on a canvas", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
  await twPutTiddler("Memory consolidation", {
    text: "Sleep moves new memories from the hippocampus into the neocortex.",
  });
  await twPutTiddler("Sleep spindles", { text: "12 to 15 Hz bursts in stage 2 sleep." });
  await twPutTiddler("Walker 2017", { text: "Sleep after learning protects new memories from interference." });
  await twPutTiddler("Thesis map", {
    tags: "$:/tags/Canvas",
    type: "application/json",
    text: JSON.stringify({ "Walker 2017": "0,0", "Memory consolidation": "300,60", "Sleep spindles": "300,240" }),
  } as never);
  await twReloadWikiStore();
  await waitForTiddlerSynced(iframeWin, "Thesis map");

  await user.click(await iframeQueries.findByText("Canvas", { selector: "button *" }));
  await iframeQueries.findByRole("button", { name: /Sleep spindles/ }, { timeout: 10000 });
  await iframeQueries.findByText(/12 to 15 Hz bursts/);
  await captureDocument(iframeDoc, {
    name: "tiddly-canvas-04-cards",
    expectations: [
      "The canvas pane shows three cards: Walker 2017, Memory consolidation and Sleep spindles, each with a short excerpt.",
      "Zoom out, percentage, zoom in and Fit controls sit at the bottom left of the pane.",
    ],
  });

  await user.click(iframeQueries.getByRole("button", { name: "Zoom in" }));
  await iframeQueries.findByText("120%");
  await captureDocument(iframeDoc, {
    name: "tiddly-canvas-05-zoomed",
    expectations: ["The cards are larger than before and the zoom readout says 120%."],
  });

  await user.click(iframeQueries.getByRole("button", { name: /Sleep spindles/ }));
  const riverFrame = (title: string) =>
    iframeDoc.querySelector(`.tc-tiddler-frame[data-tiddler-title="${title}"]`) as HTMLElement | null;
  await waitFor(() => expect(riverFrame("Sleep spindles")).toBeTruthy(), { timeout: 10000 });
  await captureDocument(iframeDoc, {
    name: "tiddly-canvas-06-open-in-river",
    expectations: [
      "The Sleep spindles card has a focus ring on the canvas.",
      "The story river shows the Sleep spindles tiddler.",
    ],
  });

  // Select another card, then locate Sleep spindles from its toolbar in the river.
  await user.click(iframeQueries.getByRole("button", { name: /Walker 2017/ }));
  await waitFor(() => expect(riverFrame("Walker 2017")).toBeTruthy());
  await user.click(
    within(riverFrame("Sleep spindles") as HTMLElement).getByRole("button", { name: "Locate on canvas" }),
  );
  await waitFor(() =>
    expect(iframeQueries.getByRole("button", { name: /Sleep spindles/, pressed: true })).toBeTruthy(),
  );
  expect(iframeQueries.getByRole("button", { name: /Walker 2017/ }).getAttribute("aria-pressed")).toBe("false");

  // The river offers a drag handle while a canvas is open.
  expect(within(riverFrame("Sleep spindles") as HTMLElement).getByRole("img", { name: "Drag to canvas" })).toBeTruthy();

  // Move the Walker card with the pointer, then remove it from the canvas.
  const twWiki = (
    iframeWin as unknown as { $tw: { wiki: { getTiddlerText(t: string): string; tiddlerExists(t: string): boolean } } }
  ).$tw.wiki;
  const walker = iframeQueries.getByRole("button", { name: /^Walker 2017/ });
  await user.pointer([
    { keys: "[MouseLeft>]", target: walker, coords: { clientX: 20, clientY: 20 } },
    { target: walker, coords: { clientX: 80, clientY: 140 } },
    { keys: "[/MouseLeft]", target: walker },
  ]);
  await waitFor(() => expect(JSON.parse(twWiki.getTiddlerText("Thesis map"))["Walker 2017"]).toBe("50,100"));
  await captureDocument(iframeDoc, {
    name: "tiddly-canvas-07-moved",
    expectations: [
      "In the story river, Walker 2017 and Sleep spindles each show a drag handle (six dots) and a Locate on canvas icon in their toolbars.",
    ],
  });

  await user.click(walker);
  await user.click(iframeQueries.getByRole("button", { name: "Remove Walker 2017 from canvas" }));
  await waitFor(() => expect(JSON.parse(twWiki.getTiddlerText("Thesis map"))["Walker 2017"]).toBeUndefined());
  expect(twWiki.tiddlerExists("Walker 2017")).toBe(true);
  await captureDocument(iframeDoc, {
    name: "tiddly-canvas-08-removed",
    expectations: [
      "The canvas header reads 2 cards.",
      "Walker 2017 in the river no longer shows the Locate on canvas icon, while Sleep spindles still does.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);

it("captures drawing a canvas link between cards", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
  await twPutTiddler("Memory consolidation", { text: "Replay during sleep. See [[Sleep spindles]]." });
  await twPutTiddler("Sleep spindles", { text: "12 to 15 Hz bursts in stage 2 sleep." });
  await twPutTiddler("Walker 2017", { text: "Sleep after learning protects new memories." });
  await twPutTiddler("Thesis map", {
    tags: "$:/tags/Canvas",
    type: "application/json",
    text: JSON.stringify({ "Walker 2017": "20,20", "Memory consolidation": "20,220", "Sleep spindles": "20,420" }),
  } as never);
  await twReloadWikiStore();
  await waitForTiddlerSynced(iframeWin, "Thesis map");

  await user.click(await iframeQueries.findByText("Canvas", { selector: "button *" }));
  await iframeQueries.findByTestId("edge Memory consolidation→Sleep spindles", {}, { timeout: 10000 });

  await user.click(iframeQueries.getByRole("button", { name: /^Walker 2017/ }));
  await user.click(iframeQueries.getByRole("button", { name: "Link Walker 2017 to another card" }));
  await iframeQueries.findByText("Click a card to link Walker 2017 to it");
  await user.click(iframeQueries.getByRole("button", { name: /^Memory consolidation/ }));
  await iframeQueries.findByTestId("edge Walker 2017→Memory consolidation");
  await user.click(iframeQueries.getByRole("button", { name: /^Walker 2017/ }));
  await captureDocument(iframeDoc, {
    name: "tiddly-canvas-09-canvas-link",
    expectations: [
      "A solid line joins Walker 2017 to Memory consolidation, with a small remove button at its middle.",
      "A dashed line joins Memory consolidation to Sleep spindles, the ordinary wikilink.",
      "Walker 2017 in the river ends with a 'Canvas links · Thesis map' row linking Memory consolidation.",
    ],
  });

  const walkerFile = wiki.listTidBasenames().find((name) => name.startsWith("Walker 2017"));
  expect(
    Verifier.tiddlerContains(
      path.join(wiki.tiddlersDir, walkerFile as string),
      '<div class="tiddly-canvas-links" data-canvas="Thesis map">[[Memory consolidation]]</div>',
    ),
  ).toBe(true);

  wiki.disposeWikiShellIframe();
}, 60000);
