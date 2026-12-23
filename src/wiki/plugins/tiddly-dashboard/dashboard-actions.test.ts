import { createRequire } from "node:module";
import { beforeEach, describe, expect, it } from "vitest";
import { createDashboard, renameDashboard, type ActionWiki } from "./dashboard-actions";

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

  it("renames a dashboard", () => {
    add("Reading", { tags: "$:/tags/Dashboard", text: "T" });
    expect(renameDashboard(wiki, "Reading", " Books ")).toBeNull();
    expect(text("Books")).toBe("T");
    expect(wiki.getTiddler("Reading")).toBeUndefined();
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
});
