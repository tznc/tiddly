import { createRequire } from "node:module";
import { beforeEach, describe, expect, it } from "vitest";
import { HOME_VIEW_TITLE } from "../../template-src/shell-home";
import {
  createDashboard,
  isUnnamed,
  duplicateDashboard,
  removeTile,
  renameDashboard,
  resetHome,
  saveTiles,
  setStartPage,
  startPage,
  type ActionWiki,
} from "./dashboard-actions";
import { changeTile, readTiles } from "./dashboard-core";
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

  it("knows a dashboard that nobody has named", () => {
    expect(["New dashboard", "New dashboard 1"].map(isUnnamed)).toEqual([true, true]);
    expect(["Reading", "New dashboard copy"].map(isUnnamed)).toEqual([false, false]);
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

  it("refuses the name of a built-in page, in any case", () => {
    add("Reading", { tags: "$:/tags/Dashboard", text: "T" });
    for (const name of ["Home", "inbox", " CALENDAR ", "Reminders", "Archive"]) {
      expect(renameDashboard(wiki, "Reading", name)).toBe(`“${name.trim()}” already exists. Choose another name.`);
    }
    expect(text("Reading")).toBe("T");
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

  const reading = (inner: string) => `Before\n\n<$tiddly-dashboard class="x">\n${inner}\n</$tiddly-dashboard>\n\nAfter`;
  const addReading = (inner: string) => {
    add("Reading", { tags: "$:/tags/Dashboard", color: "red", text: reading(inner) });
    return readTiles(wiki.parseTiddler("Reading").tree, text("Reading"));
  };

  it("keeps everything it does not understand as it was written", () => {
    const [a, b, c] = addReading(
      `<!-- books -->\n<$tile   list=<<mine>> color='red'>in</$tile>\n!! Heading\n<$list filter="x"><$tile note="B" size=<<s>> z="1"/></$list>\n<$tile chart="c"/>\ntail`,
    );
    saveTiles(wiki, "Reading", [c, changeTile(a, "size", "wide"), changeTile(b, "size", ""), { note: "New" }]);
    expect(text("Reading")).toBe(
      reading(
        `<!-- books -->\n<$tile chart="c"/>\n!! Heading\n<$list filter="x"><$tile size="wide"   list=<<mine>> color='red'>in</$tile></$list>\n<$tile note="B" z="1"/>\ntail\n<$tile note="New"/>`,
      ),
    );
    expect(wiki.getTiddler("Reading")?.fields.color).toBe("red");
  });

  it("renames a tile, or gives it back its own name, without a change to the rest of it", () => {
    const names = [`Mum's "best"`, "", `"""It's"""`];
    const tiles = addReading(
      `<$tile list=<<mine>> z="1"/>\n<$tile title=<<old>> note="B"/>\n<$tile note='C' title="C"/>`,
    );
    saveTiles(
      wiki,
      "Reading",
      tiles.map((tile, index) => changeTile(tile, "title", names[index])),
    );
    expect(text("Reading")).toBe(
      reading(
        `<$tile title="""Mum's "best" """ list=<<mine>> z="1"/>\n<$tile note="B"/>\n<$tile note='C' title="""""It's"" """/>`,
      ),
    );
    const saved = readTiles(wiki.parseTiddler("Reading").tree);
    expect(saved.map((tile) => tile.title)).toEqual([`Mum's "best" `, undefined, `""It's"" `]);
  });

  it("changes the width and the height of a tile together", () => {
    const [tile] = addReading(`<$tile height="200" list=<<mine>> size='wide' z="1"/>`);
    saveTiles(wiki, "Reading", [changeTile(changeTile(tile, "size", "full"), "height", "320")]);
    expect(text("Reading")).toBe(reading(`<$tile height="320" list=<<mine>> size="full" z="1"/>`));
    const [saved] = readTiles(wiki.parseTiddler("Reading").tree, text("Reading"));
    saveTiles(wiki, "Reading", [changeTile(changeTile(saved, "height", ""), "size", "")]);
    expect(text("Reading")).toBe(reading(`<$tile list=<<mine>> z="1"/>`));
  });

  it("removes only the tile that was removed", () => {
    const [, b, c] = addReading('<!-- one -->\n<$tile note="A"/>\n<!-- two -->\n<$tile note="B"/>\n<$tile note="C"/>');
    saveTiles(wiki, "Reading", [b, c]);
    expect(text("Reading")).toBe(reading('<!-- one -->\n<!-- two -->\n<$tile note="B"/>\n<$tile note="C"/>'));
  });

  it("puts a removed tile back where it was, and keeps what changed since", () => {
    const written = '<!-- one -->\n<$tile note="A"/>\n!! Two\n<$tile note="B" z="1"/>\n<$tile note="C"/>';
    const undo = removeTile(wiki, "Reading", addReading(written), 1);
    undo(readTiles(wiki.parseTiddler("Reading").tree, text("Reading")), "Reading");
    expect(text("Reading")).toBe(reading(written));

    const undoLater = removeTile(wiki, "Reading", addReading(written), 1);
    undoLater(addReading('<$tile note="X"/>\n<$tile note="C"/>\nNew words'), "Reading");
    expect(text("Reading")).toBe(reading('<$tile note="X"/>\n<$tile note="B" z="1"/>\nNew words\n<$tile note="C"/>'));
  });

  it("keeps the place and size of a tile that is hidden on Home", () => {
    add("$:/b", { tags: "$:/tags/HomeWidget $:/tags/HomeWidgetHidden" });
    const home = (...tiles: string[]) => ["<$tiddly-home-grid>", ...tiles, "</$tiddly-home-grid>"].join("\n");
    add(HOME_VIEW_TITLE, {
      text: home('<$tile show="$:/a"/>', '<$tile show="$:/b" size="full"/>', '<$tile note="C"/>'),
    });
    const [a, , c] = readTiles(wiki.parseTiddler(HOME_VIEW_TITLE).tree, text(HOME_VIEW_TITLE));
    saveTiles(wiki, HOME_VIEW_TITLE, [c, a]);
    expect(text(HOME_VIEW_TITLE)).toBe(
      home('<$tile note="C"/>', '<$tile show="$:/b" size="full"/>', '<$tile show="$:/a"/>'),
    );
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
    add("Reading", { tags: "$:/tags/Dashboard" });
    add("Mine", { tags: "$:/tags/Filter", filter: "[prefix[D]]", description: "Starts with D" });
    const { tags, filters, notes } = tileChoices(wiki);
    expect(tags).toEqual(["Book", "To read"]);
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
