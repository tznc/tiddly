// @vitest-environment node
import { createRequire } from "node:module";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const SCAN = "[all[tiddlers]!is[system]!has[draft.of]sort[title]]";
type Scans = typeof import("../src/wiki/template-src/shell-scans");
const globals = globalThis as { $tw?: unknown };

/* The shell's counts and lists come from a cache. Real TiddlyWiki store, so that the drop rules are real. */
describe("shell scans cache", () => {
  let scans: Scans;
  let loadReview: typeof import("../src/wiki/plugins/tiddly-srs/wiki-cards").loadReview;
  let wiki: Record<
    | "addTiddler"
    | "deleteTiddler"
    | "renameTiddler"
    | "readPluginInfo"
    | "registerPluginTiddlers"
    | "unpackPluginTiddlers",
    (...args: unknown[]) => void
  > & {
    filterTiddlers(filter: string): string[];
  };
  let listed: number;

  beforeAll(async () => {
    const tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki();
    tw.boot.argv = ["--version"];
    await new Promise<void>((resolve) => tw.boot.boot(resolve));
    globals.$tw = tw;
    wiki = tw.wiki;
    const filter = tw.wiki.filterTiddlers;
    tw.wiki.filterTiddlers = function (source: string, ...rest: unknown[]) {
      if (source === SCAN) listed += 1;
      return filter.call(this, source, ...rest);
    };
    scans = await import("../src/wiki/template-src/shell-scans");
    ({ loadReview } = await import("../src/wiki/plugins/tiddly-srs/wiki-cards"));
  });

  beforeEach(() => {
    for (const title of wiki.filterTiddlers("[all[tiddlers]!is[system]] [prefix[$:/srs/]]")) wiki.deleteTiddler(title);
    wiki.deleteTiddler("$:/TiddlyTrash");
    wiki.addTiddler({ title: "Alpha", text: "words", tags: "work inbox" });
    wiki.addTiddler({ title: "Beta", text: "See [[Alpha]]", tags: "$:/tags/Dashboard home/plan", tag: "archive" });
    listed = 0;
  });

  afterEach(() => void vi.useRealTimers());

  const read = () => {
    const lists = scans.noteLists();
    return {
      titles: lists.userTitles,
      tags: lists.tagTree.map((node) => `${node.path} ${node.totalCount}`),
      dashboards: lists.dashboards,
      inbox: scans.inboxCount(),
    };
  };
  const first = { titles: ["Alpha", "Beta"], tags: ["home 1", "work 1"], dashboards: ["Beta"], inbox: 1 };

  it("lists the notes once, and not again for an interface state, the story or a draft", () => {
    expect(read()).toEqual(first);
    const { tagTree } = scans.noteLists();
    for (const title of ["$:/state/x", "$:/temp/x", "$:/StoryList", "$:/HistoryList"]) {
      wiki.addTiddler({ title, text: "1", list: "Alpha" });
    }
    wiki.addTiddler({ title: "Draft of 'Alpha'", "draft.of": "Alpha", text: "typing", tags: "other" });
    wiki.addTiddler({ title: "Alpha", text: "more words", tags: "work inbox", modified: new Date() });
    wiki.deleteTiddler("Draft of 'Alpha'");
    expect(read()).toEqual(first);
    expect(scans.noteLists().tagTree).toBe(tagTree);
    expect(listed).toBe(1);
  });

  it("lists them again for a new tag, an archived note, a trashed one, a rename and a delete", () => {
    read();
    wiki.addTiddler({ title: "Alpha", text: "words", tags: "play inbox" });
    expect(read().tags).toContain("play 1");
    wiki.addTiddler({ title: "Alpha", text: "words", tags: "play", tag: "archive" });
    expect(read().inbox).toBe(0);
    wiki.addTiddler({ title: "$:/TiddlyTrash", text: JSON.stringify({ version: 1, items: { Alpha: {} } }) });
    expect(read().titles).toEqual(["Beta"]);
    wiki.addTiddler({ title: "$:/TiddlyTrash", text: JSON.stringify({ version: 1, items: {} }) });
    expect(read().titles).toEqual(["Alpha", "Beta"]);
    wiki.renameTiddler("Beta", "Gamma");
    expect(read().dashboards).toEqual(["Gamma"]);
    wiki.deleteTiddler("Gamma");
    expect(read()).toEqual({ titles: ["Alpha"], tags: ["play 1"], dashboards: [], inbox: 0 });
  });

  it("lists a note that a plugin ships only while the user has a copy of it", () => {
    const shipped = { GettingStarted: { title: "GettingStarted", text: "shipped" } };
    const plugin = { title: "$:/plugins/x", type: "application/json", "plugin-type": "plugin" };
    wiki.addTiddler({ ...plugin, text: JSON.stringify({ tiddlers: shipped }) });
    wiki.readPluginInfo();
    wiki.registerPluginTiddlers("plugin");
    wiki.unpackPluginTiddlers();
    expect(read()).toEqual(first);
    wiki.addTiddler({ title: "GettingStarted", text: "mine" });
    expect(read().titles).toContain("GettingStarted");
    wiki.deleteTiddler("GettingStarted");
    expect(read()).toEqual(first);
  });

  it("counts a snoozed note again when it is due, with no change to it", () => {
    vi.useFakeTimers({ now: new Date("2030-05-01T10:00:00Z"), toFake: ["Date"] });
    wiki.addTiddler({ title: "Later", tags: "", "inbox-snooze-until": "2030-05-01T11:00:00.000Z" });
    expect(scans.inboxCount()).toBe(1);
    vi.setSystemTime(new Date("2030-05-01T10:59:59Z"));
    listed = 0;
    expect(scans.inboxCount()).toBe(1);
    vi.setSystemTime(new Date("2030-05-01T11:00:00Z"));
    expect(scans.inboxCount()).toBe(2);
    vi.setSystemTime(new Date("2030-05-01T09:00:00Z"));
    expect(scans.inboxCount()).toBe(1);
    expect(listed).toBe(0);
  });

  it("follows deadlines through a new day and through Org-mode being turned off", () => {
    vi.useFakeTimers({ now: new Date(2030, 4, 1, 12), toFake: ["Date"] });
    wiki.addTiddler({ title: "Tax", text: "", deadline: "<2030-05-20 Mon>" });
    expect(scans.deadlineCount()).toBe(0);
    vi.setSystemTime(new Date(2030, 4, 10, 12));
    expect(scans.deadlineCount()).toBe(0);
    vi.setSystemTime(new Date(2030, 4, 20, 12));
    expect(scans.deadlineCount()).toBe(1);
    wiki.addTiddler({ title: "$:/config/Plugins/Disabled/$:/plugins/tiddly-app-org", text: "yes" });
    expect(scans.deadlineCount()).toBe(0);
    wiki.deleteTiddler("$:/config/Plugins/Disabled/$:/plugins/tiddly-app-org");
    expect(scans.deadlineCount()).toBe(1);
  });

  it("counts review cards again when one is written or comes due", () => {
    vi.useFakeTimers({ now: new Date("2030-05-01T10:00:00Z"), toFake: ["Date"] });
    wiki.addTiddler({ title: "Cards", text: "one :: two ^abc123" });
    expect(scans.reviewCount()).toBe(1);
    wiki.addTiddler({ title: "Cards", text: "one :: two ^abc123\nthree :: four" });
    expect(scans.reviewCount()).toBe(2);
    const [{ cardId }] = loadReview().queue;
    wiki.addTiddler({
      title: `$:/srs/state/${cardId}`,
      "srs-card": cardId,
      "srs-source": "Cards",
      "srs-due": "20300501101000000",
      "srs-phase": "learning",
    });
    expect(scans.reviewCount()).toBe(1);
    vi.setSystemTime(new Date("2030-05-01T10:10:00Z"));
    expect(scans.reviewCount()).toBe(2);
  });

  it("follows backlinks as the words change", () => {
    expect(scans.backlinksOf("Alpha")).toEqual(["Beta"]);
    wiki.addTiddler({ title: "Another", text: "[[Alpha]]" });
    expect(scans.backlinksOf("Alpha")).toEqual(["Another", "Beta"]);
    wiki.addTiddler({ title: "Beta", text: "no link", tags: "$:/tags/Dashboard home/plan" });
    expect(scans.backlinksOf("Alpha")).toEqual(["Another"]);
  });
});
