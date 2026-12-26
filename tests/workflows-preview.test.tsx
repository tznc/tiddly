import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, waitFor, within } from "@testing-library/react";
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

describe("editing workflows from the Workflows view", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    localStorage.clear();
    cleanup();
  });

  type Note = { fields: Record<string, unknown>; getFieldStrings(): Record<string, string> };
  type ViewTw = {
    $tw: { wiki: { addTiddler(fields: Record<string, string>): void; getTiddler(title: string): Note } };
  };

  const openView = async (workflows: Record<string, string>[]) => {
    setFeatureEnabled("workflows", true);
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeBody, iframeQueries, user } = await wiki.open();
    const tw = (iframeWin as unknown as ViewTw).$tw;
    for (const fields of workflows) {
      tw.wiki.addTiddler({ type: "application/json", "workflow-enabled": "no", ...fields });
    }
    await user.click(await iframeQueries.findByRole("button", { name: "Workflows view" }));
    const card = async (title: string) => {
      const heading: HTMLElement = await iframeQueries.findByRole("button", { name: title });
      return within(heading.closest<HTMLElement>("[class*='flex-col']")!);
    };
    return { tw, user, card, iframeBody };
  };

  const steps = JSON.stringify({ actions: [{ type: "addTag", title: "Note", tag: "Done" }] });

  it("Enable changes only workflow-enabled, and Save keeps tags and created", async () => {
    const tags = "$:/tags/Workflow [[my stuff]] keep";
    const { tw, user, card, iframeBody } = await openView([
      { title: "Tidy up", tags, created: "20260101000000000", text: steps },
    ]);

    await user.click((await card("Tidy up")).getByRole("button", { name: "Enable" }));
    expect(tw.wiki.getTiddler("Tidy up").getFieldStrings()).toMatchObject({
      tags,
      created: "20260101000000000",
      text: steps,
      "workflow-enabled": "yes",
    });

    await user.click((await card("Tidy up")).getByRole("button", { name: "Edit" }));
    await user.click(within(iframeBody.ownerDocument.body).getByRole("button", { name: "Save" }));
    expect(tw.wiki.getTiddler("Tidy up").getFieldStrings()).toMatchObject({ tags, created: "20260101000000000" });
  }, 30000);

  it.each([
    ["broken JSON", '{"actions":[{"type":"addTag","title":"Note","tag":"Done"},]}'],
    ["an unknown action", '{"actions":[{"type":"sendMail","title":"Note"}]}'],
    ["a misspelled list", '{"action":[{"type":"addTag","title":"Note","tag":"Done"}]}'],
  ])(
    "keeps steps with %s and blocks Edit",
    async (_name, text) => {
      const { tw, user, card } = await openView([{ title: "Report", tags: "$:/tags/Workflow", text }]);

      const report = await card("Report");
      expect(report.getByText(/The steps cannot be read/)).toBeTruthy();
      expect(report.queryByText(/action\(s\)/)).toBeNull();
      expect(report.getByRole<HTMLButtonElement>("button", { name: "Edit" }).disabled).toBe(true);

      await user.click(report.getByRole("button", { name: "Enable" }));
      expect(tw.wiki.getTiddler("Report").getFieldStrings()).toMatchObject({ text, "workflow-enabled": "yes" });
    },
    30000,
  );
});
