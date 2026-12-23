import { createRequire } from "node:module";
import { beforeEach, describe, expect, it } from "vitest";
import { HOME_VIEW_TITLE } from "../../template-src/shell-home";
import {
  createDashboard,
  duplicateDashboard,
  renameDashboard,
  resetHome,
  saveTiles,
  setStartPage,
  startPage,
  type ActionWiki,
} from "./dashboard-actions";
import { readTiles } from "./dashboard-core";
import { tileChoices } from "./tile-choices";

const require = createRequire(import.meta.url);
type Tw = { boot: { argv: string[]; boot(callback: () => void): void }; wiki: ActionWiki };

/** @vitest-environment node (boots real TiddlyWiki) */
describe("dashboard actions", () => {
  let wiki: ActionWiki;
  const add = (title: string, fields: Record<string, string>) => wiki.addTiddler({ title, ...fields });
  const text = (title: string) => String(wiki.getTiddler(title)?.fields.text);

  beforeEach(async () => {
    const tw = require("tiddlywiki").TiddlyWiki() as Tw;
    tw.boot.argv = ["--version"];
    await new Promise<void>((resolve) => tw.boot.boot(resolve));
    wiki = tw.wiki;
  });

  it("creates dashboards without reusing a name", () => {
    expect([createDashboard(wiki), createDashboard(wiki)]).toEqual(["New dashboard", "New dashboard 1"]);
    expect(wiki.getTiddler("New dashboard")?.fields.tags).toEqual(["$:/tags/Dashboard"]);
  });

  it("renames a dashboard and keeps it as the start page", () => {
    add("Reading", { tags: "$:/tags/Dashboard", text: "T" });
    setStartPage(wiki, "Reading");
    expect(renameDashboard(wiki, "Reading", " Books ")).toBeNull();
    expect(text("Books")).toBe("T");
    expect(wiki.getTiddler("Reading")).toBeUndefined();
    expect(text("$:/DefaultTiddlers")).toBe("[[Books]]");
  });

  it("refuses a name that is empty, taken or reserved, and changes nothing", () => {
    add("Reading", { tags: "$:/tags/Dashboard", text: "T" });
    add("Shop", { text: "S" });
    expect(renameDashboard(wiki, "Reading", " ")).toMatch(/Enter a name/);
    expect(renameDashboard(wiki, "Reading", "Shop")).toMatch(/already/);
    expect(renameDashboard(wiki, "Reading", "$:/x")).toMatch(/\$:\//);
    expect(text("Reading")).toBe("T");
    expect(text("Shop")).toBe("S");
  });

  it("copies a dashboard's text as it is, and Home as the tiles it shows now", () => {
    add("Reading", { tags: "$:/tags/Dashboard", text: "Words\n\n<$tiddly-dashboard/>" });
    expect(duplicateDashboard(wiki, "Reading", [])).toBe("Reading copy");
    expect(text("Reading copy")).toBe("Words\n\n<$tiddly-dashboard/>");

    const tiles = [
      { show: "$:/a", size: "wide" },
      { list: '[tag["A"]]', title: "It's" },
    ];
    expect(duplicateDashboard(wiki, HOME_VIEW_TITLE, tiles)).toBe("Home copy");
    expect(readTiles(wiki.parseTiddler("Home copy").tree)).toEqual(tiles);
  });

  it("changes only the tiles of a dashboard and keeps the text around them", () => {
    const tiles = '<$tiddly-dashboard>\n<$tile note="A"/>\n<$tile list=<<mine>> title="B"/>\n</$tiddly-dashboard>';
    add("Reading", { tags: "$:/tags/Dashboard", color: "red", text: `Before\n\n${tiles}\n\nAfter` });
    const [first, second] = readTiles(wiki.parseTiddler("Reading").tree, text("Reading"));
    saveTiles(wiki, "Reading", [second, { ...first, size: "wide" }]);
    expect(text("Reading")).toBe(
      'Before\n\n<$tiddly-dashboard>\n<$tile title="B" list=<<mine>>/>\n<$tile note="A" size="wide"/>\n</$tiddly-dashboard>\n\nAfter',
    );
    expect(wiki.getTiddler("Reading")?.fields.color).toBe("red");
  });

  it("adds tiles to a dashboard that has no list of them yet", () => {
    add("Reading", { tags: "$:/tags/Dashboard", text: "Some words" });
    saveTiles(wiki, "Reading", [{ note: "A" }]);
    expect(text("Reading")).toBe('Some words\n\n<$tiddly-dashboard>\n<$tile note="A"/>\n</$tiddly-dashboard>');
  });

  it("saves Home with the widget name that older versions know", () => {
    add(HOME_VIEW_TITLE, { text: "<$tiddly-dashboard/>" });
    saveTiles(wiki, HOME_VIEW_TITLE, [{ show: "$:/a" }]);
    expect(text(HOME_VIEW_TITLE)).toBe('<$tiddly-home-grid>\n<$tile show="$:/a"/>\n</$tiddly-home-grid>');
  });

  it("offers tags, lists and notes that work as they are", () => {
    add("Dune", { tags: "Book [[To read]]", text: "Sand" });
    add("Plain", { text: "No tag" });
    add("Gone", { tags: "Book" });
    add("Reading", { tags: "$:/tags/Dashboard" });
    add("Mine", { tags: "$:/tags/Filter", filter: "[prefix[D]]", description: "Starts with D" });
    const { tags, filters, notes } = tileChoices(wiki, new Set(["Gone"]));
    expect(tags.map(({ label }) => label)).toEqual(["Book", "To read"]);
    expect(wiki.filterTiddlers(tags[1].tile.list!)).toEqual(["Dune"]);
    const list = (label: string) => wiki.filterTiddlers(filters.find((choice) => choice.label === label)!.tile.list!);
    expect(list("Starts with D")).toEqual(["Dune"]);
    expect(list("Notes without a tag")).toEqual(["Plain"]);
    expect(notes).toEqual(["Dune", "Mine", "Plain"]);
  });

  it("resets Home without touching a tile's own text", () => {
    add(HOME_VIEW_TITLE, { text: "changed" });
    add("Quote", { tags: "$:/tags/HomeWidget $:/tags/HomeWidgetHidden", text: "Less, but better" });
    resetHome(wiki);
    expect(wiki.getTiddler(HOME_VIEW_TITLE)).toBeUndefined();
    expect(wiki.getTiddler("Quote")?.fields).toMatchObject({ tags: ["$:/tags/HomeWidget"], text: "Less, but better" });
  });

  it("opens the chosen dashboard at start, Home when it is gone, and otherwise leaves the wiki alone", () => {
    add("Reading", { tags: "$:/tags/Dashboard" });
    add("Plan", { text: "A note" });
    const chosen = (defaults: string) => {
      add("$:/DefaultTiddlers", { text: defaults });
      return startPage(wiki, ["GettingStarted"]);
    };
    expect(chosen("[[Reading]]")).toBe("Reading");
    expect(chosen("[[Gone]]")).toBe(HOME_VIEW_TITLE);
    expect(chosen("[[Plan]]")).toBeNull();
    expect(chosen("[[GettingStarted]]")).toBeNull();
    expect(chosen("[[Reading]] [[Plan]]")).toBeNull();
  });
});
