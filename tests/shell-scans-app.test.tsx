import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

const RELEASE = { search: `?disabledPlugins=${encodeURIComponent('["$:/plugins/tiddly-app-srs"]')}` };

type Tw = {
  utils: { nextTick(callback: () => void): void };
  wiki: {
    addTiddler(fields: Record<string, unknown>): void;
    filterTiddlers(filter: string, ...rest: unknown[]): string[];
    getTiddler(title: string): unknown;
  };
};

/* The sidebar and the river header must not list, sort and scan every note for a change that cannot affect them. */
describe("shell scans in the app", () => {
  let testWiki: TestWiki | undefined;

  afterEach(() => {
    testWiki?.disposeWikiShellIframe();
    testWiki = undefined;
  });

  it("reads no other note for an interface state or a note's words, and still follows its tags", async () => {
    render(<App />);
    testWiki = new TestWiki();
    const { iframeWin, iframeDoc } = await testWiki.open(RELEASE);
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    const sidebar = () => iframeDoc.querySelector('[data-slot="sidebar"]')?.textContent ?? "";
    const inbox = () => iframeDoc.querySelector('[data-tiddly-part="sidebar:inbox"]')?.textContent;

    tw.wiki.addTiddler({ title: "Quiet", text: "stays", tags: "calm" });
    tw.wiki.addTiddler({ title: "Typed", text: "first", tags: "calm" });
    await waitFor(() => expect(sidebar()).toContain("calm2"));
    const badge = inbox();

    let scans = 0;
    let reads = 0;
    const { filterTiddlers, getTiddler } = tw.wiki;
    tw.wiki.filterTiddlers = function (filter, ...rest) {
      if (filter.startsWith("[all[tiddlers]!is[system]!has[draft.of]")) scans += 1;
      return filterTiddlers.call(this, filter, ...rest);
    };
    tw.wiki.getTiddler = function (title) {
      if (title === "Quiet" && new Error().stack?.includes("$:/plugins/tiddly-app-shell/")) reads += 1;
      return getTiddler.call(this, title);
    };
    const settle = () => new Promise<void>((resolve) => tw.utils.nextTick(() => setTimeout(resolve, 50)));
    await settle();
    scans = reads = 0;

    tw.wiki.addTiddler({ title: "$:/state/anything", text: "open" });
    await settle();
    tw.wiki.addTiddler({ title: "Typed", text: "first words", tags: "calm" });
    await settle();
    expect({ scans, reads }).toEqual({ scans: 0, reads: 0 });

    tw.wiki.addTiddler({ title: "Typed", text: "first words", tags: "loud", tag: "archive" });
    await waitFor(() => expect(sidebar()).toContain("loud1"));
    expect(sidebar()).toContain("calm1");
    expect(inbox()).not.toBe(badge);
    expect(scans).toBe(1);
  }, 30000);
});
