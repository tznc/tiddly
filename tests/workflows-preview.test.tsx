import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { workflowHistory } from "../src/lib/api";
import { setFeatureEnabled } from "../src/lib/feature-flags";
import { TestWiki } from "./test-utils";

type IframeTw = { $tw: { wiki: { addTiddler(fields: Record<string, string>): void } } };

/* With the Workflows preview off, the app must not run workflows that are still enabled in the wiki. */
describe("on-save workflows and the Workflows preview", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    localStorage.clear();
    cleanup();
  });

  const filesFor = (title: string) => readdirSync(wiki!.tiddlersDir).filter((name) => name.startsWith(title));

  const saveWatchedNote = async (title: string) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin } = await wiki.open();
    const tw = (iframeWin as unknown as IframeTw).$tw;
    const workflow = `Workflow for ${title}`;
    tw.wiki.addTiddler({
      title: workflow,
      tags: "$:/tags/Workflow",
      type: "application/json",
      "workflow-enabled": "yes",
      "workflow-trigger": "onSave",
      "workflow-onsave-filter": title,
      text: JSON.stringify({ actions: [{ type: "createTiddler", title: `Made by ${title}`, text: "" }] }),
    });
    await waitFor(() => expect(filesFor(workflow)).not.toEqual([]));
    tw.wiki.addTiddler({ title, text: "saved" });
    await waitFor(() => expect(existsSync(join(wiki!.tiddlersDir, `${title}.tid`))).toBe(true));
    return workflowHistory(workflow);
  };

  it("runs them while the preview is on", async () => {
    setFeatureEnabled("workflows", true);
    expect(await saveWatchedNote("Watched on")).toHaveLength(1);
  }, 30000);

  it("does not run them while the preview is off", async () => {
    setFeatureEnabled("workflows", false);
    expect(await saveWatchedNote("Watched off")).toEqual([]);
  }, 30000);
});
