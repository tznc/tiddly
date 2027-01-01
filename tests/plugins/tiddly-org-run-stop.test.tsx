import { render, waitFor, within } from "@testing-library/react";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import App from "../../src/App";
import { babelSettingsSet, setPluginDisabled, twGetStatus } from "../../src/lib/api";
import { TestWiki } from "../test-utils";

type Tw = {
  wiki: {
    addTiddler(fields: Record<string, unknown>): void;
    getTiddler(title: string): { fields: { text: string } } | undefined;
  };
};

/* A running block is stopped through the real Rust commands, from both kinds of Run button. */
describe("stopping a running code block", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const block = (marker: string) =>
    `\`\`\`sh\ntouch ${marker}; sleep 20; echo new\n\`\`\`\n\n\`\`\`results\nold\n\`\`\``;

  it.each([
    ["the editor", "stopped-in-editor", "text/x-markdown", false],
    ["a rendered block", "stopped-in-view", "text/x-markdown", true],
  ])("from %s leaves the old results", async (_, marker, type, editorOff) => {
    await babelSettingsSet(true);
    await setPluginDisabled("$:/plugins/tiddly-app-editor", editorOff);
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    tw.wiki.addTiddler({ title: "Host", type, text: block(marker) });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "Host" });
    const win = iframeWin as unknown as {
      __TW_TAURI_BRIDGE__?: object;
      parent: { __TW_TAURI_BRIDGE__?: object };
    };
    Object.assign((win.__TW_TAURI_BRIDGE__ ?? win.parent.__TW_TAURI_BRIDGE__)!, {
      babel_trust_check: async () => ({ hash: "h", trusted: true }),
    });
    const host = await waitFor(
      () => {
        const found = iframeBody.querySelector<HTMLElement>('[data-tiddler-title="Host"]');
        expect(found).toBeTruthy();
        return found!;
      },
      { timeout: 15000 },
    );
    const { wikiRootPath } = await twGetStatus();

    await user.click(await within(host).findByRole("button", { name: "Run" }, { timeout: 15000 }));
    const stop = await within(host).findByRole("button", { name: "Stop" });
    await waitFor(() => expect(existsSync(join(wikiRootPath!, marker))).toBe(true), { timeout: 10000 });
    await user.click(stop);

    await within(iframeBody).findByText(/Run stopped/, {}, { timeout: 10000 });
    await within(host).findByRole("button", { name: "Run" });
    expect(tw.wiki.getTiddler("Host")!.fields.text).toBe(block(marker));
  });
});
