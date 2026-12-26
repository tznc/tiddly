import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { emitEvent } from "./setup";
import { TestWiki } from "./test-utils";

type TwWindow = {
  $tw: {
    Tiddler: new (...fields: unknown[]) => unknown;
    wiki: {
      addTiddler(tiddler: unknown): void;
      getTiddler(title: string): unknown;
      getTiddlerText(title: string): string | undefined;
    };
  };
};

const workflow = (title: string, actions: object[], fields: Record<string, string> = {}) => ({
  title,
  tags: "$:/tags/Workflow",
  type: "application/json",
  "workflow-enabled": "no",
  "workflow-trigger": "manual",
  text: JSON.stringify({ actions }),
  ...fields,
});
const append = (title: string, text: string) => ({ type: "appendText", title, text });

/* A run writes in Rust. The open wiki must show it at once, not at the next poll a minute later, or the
   next edit writes the old text back over it. */
describe("a workflow run and the open wiki", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    cleanup();
  });

  const open = async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeQueries, user } = await wiki.open();
    const tw = (iframeWin as unknown as TwWindow).$tw;
    const add = (fields: object) => tw.wiki.addTiddler(new tw.Tiddler(fields));
    const edit = (title: string, text: string) =>
      tw.wiki.addTiddler(new tw.Tiddler(tw.wiki.getTiddler(title), { title, text }));
    const text = (title: string) => tw.wiki.getTiddlerText(title);
    const file = (title: string) => join(wiki!.tiddlersDir, `${title}.tid`);
    const onDisk = (title: string) => readFileSync(file(title), "utf8");
    const saved = (title: string, part: string) =>
      waitFor(() => expect(onDisk(title)).toContain(part), { timeout: 5000 });
    const shows = (title: string, value: string) =>
      waitFor(() => expect(text(title)).toBe(value), { timeout: 5000 });
    const runNow = async (title: string) => {
      await user.click(await iframeQueries.findByRole("button", { name: "Workflows view" }));
      const heading: HTMLElement = await iframeQueries.findByRole("button", { name: title });
      const card = within(heading.closest<HTMLElement>("[class*='flex-col']")!);
      await user.click(card.getByRole("button", { name: "Run now" }));
      return card;
    };
    return { add, edit, text, file, onDisk, saved, shows, runNow, iframeQueries };
  };

  it("runs the steps and the note as they are now, and shows the result", async () => {
    const { add, edit, shows, onDisk, saved, runNow, iframeQueries } = await open();
    add({ title: "Log", text: "start" });
    await saved("Log", "start");

    // Neither edit has reached Rust yet.
    edit("Log", "typed");
    add(workflow("Append", [append("Log", "ran")]));
    const card = await runNow("Append");

    await shows("Log", "typed\nran");
    expect(onDisk("Log")).toContain("typed\nran");
    await waitFor(() => expect(card.getByText("success")).toBeTruthy());
    expect(iframeQueries.queryByText(/Failed to run/)).toBeNull();

    edit("Log", "typed\nran\nmore");
    await saved("Log", "typed\nran\nmore");
  }, 40000);

  it("shows what an on-save workflow wrote into the note just saved", async () => {
    const { add, shows, saved } = await open();
    add(
      workflow("Stamp", [append("Stamped", "[footer]")], {
        "workflow-enabled": "yes",
        "workflow-trigger": "onSave",
        "workflow-onsave-filter": "Stamped",
      }),
    );
    await saved("Stamp", "onSave");

    add({ title: "Stamped", text: "start" });
    await shows("Stamped", "start\n[footer]");
  }, 40000);

  it("shows what a scheduled run wrote", async () => {
    const { add, shows, saved, file, onDisk } = await open();
    add({ title: "Plan", text: "start" });
    await saved("Plan", "start");

    // What the scheduler does: write the note, then announce the run.
    writeFileSync(file("Plan"), onDisk("Plan").replace("start", "scheduled"));
    emitEvent("workflow-run-completed", { wikiId: "w", workflowTitle: "Nightly", status: "success" });

    await shows("Plan", "scheduled");
  }, 40000);
});
