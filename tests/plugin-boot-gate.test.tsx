import { render } from "@testing-library/react";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { approvePlugin, openDesktopPath, pluginBootState, pluginReview } from "../src/lib/api";
import { TestWiki } from "./test-utils";

const PACK = "$:/plugins/user/probe";
const MODULE = `${PACK}/probe.js`;

type BootedTw = {
  wiki: { isShadowTiddler: (title: string) => boolean };
  modules: { titles: Record<string, unknown> };
};

const writeProbePack = (wiki: TestWiki) => {
  const tiddlers = {
    [MODULE]: { title: MODULE, type: "application/javascript", "module-type": "library", text: "exports.ok = true;" },
    [`${PACK}/readme`]: { title: `${PACK}/readme`, text: "Probe" },
  };
  writeFileSync(
    join(wiki.tiddlersDir, "$__plugins_user_probe.tid"),
    `title: ${PACK}\ntype: application/json\nplugin-type: plugin\nname: Probe\n\n${JSON.stringify({ tiddlers })}\n`,
  );
};

/* Plugin JS on disk runs only after the user approves that exact content. */
describe("plugin boot gate", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("boots an unapproved pack disabled and reports it pending", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    writeProbePack(wiki);
    await openDesktopPath(wiki.rootPath);
    expect((await pluginBootState()).pending).toEqual([PACK]);

    render(<App />);
    const { iframeWin } = await wiki.open({ bootPlugins: (await pluginBootState()).approved });
    const tw = (iframeWin as unknown as { $tw: BootedTw }).$tw;
    expect(tw.modules.titles[MODULE]).toBeUndefined();
    expect(tw.wiki.isShadowTiddler(`${PACK}/readme`)).toBe(false);
  });

  it("preloads an approved pack so its module registers at boot", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    writeProbePack(wiki);
    await openDesktopPath(wiki.rootPath);
    await approvePlugin(PACK, (await pluginReview(PACK)).hash);
    const state = await pluginBootState();
    expect(state.pending).toEqual([]);
    expect(state.approved.map((fields) => fields.title)).toEqual([PACK]);

    render(<App />);
    const { iframeWin } = await wiki.open({ bootPlugins: state.approved });
    const tw = (iframeWin as unknown as { $tw: BootedTw }).$tw;
    expect(tw.modules.titles[MODULE]).toBeDefined();
    expect(tw.wiki.isShadowTiddler(`${PACK}/readme`)).toBe(true);
  });
});
