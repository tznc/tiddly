// @vitest-environment node
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";

import { buildInteractiveSite, buildStaticSite, pageSlugs, selectTiddlers, type SiteOptions, type Tw } from "./site";

const require = createRequire(import.meta.url);
let tw: Tw;

beforeAll(
  () =>
    new Promise<void>((resolve) => {
      const $tw = require("tiddlywiki").TiddlyWiki();
      $tw.boot.argv = ["--version"];
      $tw.boot.boot(() => {
        // The app's wiki ships the Markdown plugin (src/wiki/template/tiddlywiki.info).
        $tw.wiki.addTiddler($tw.loadPluginFolder(`${$tw.boot.corePath}/../plugins/tiddlywiki/markdown`));
        $tw.wiki.addTiddler($tw.loadPluginFolder(`${$tw.boot.corePath}/../themes/tiddlywiki/vanilla`));
        tw = $tw;
        resolve();
      });
    }),
);

const tiddlers = [
  { title: "Home", text: "Welcome. See [[Getting Started]] and [[Secret Plan]].", tags: "" },
  { title: "Getting Started", text: "! Steps\nFirst <<greet>>. Then {{Home}}.", tags: "Docs" },
  { title: "Secret Plan", text: "launch codes", tags: "private" },
  { title: "Leak", text: "Public, but transcludes: {{Secret Plan}}", tags: "" },
  { title: "Draft of 'Home'", text: "wip", "draft.of": "Home", tags: "" },
  { title: "Notes.md", text: "# Markdown title\n\nSome *md*.", type: "text/markdown", tags: "" },
  { title: "$:/StoryList", text: "", list: "Home" },
  { title: "$:/SiteTitle", text: "Alice's Notes" },
  { title: "$:/DefaultTiddlers", text: "[[Home]]" },
  { title: "$:/my/macros", text: "\\define greet() hello from a macro", tags: "$:/tags/Macro" },
];

const OPTIONS: SiteOptions = {
  username: "alice",
  slug: "notes",
  mode: "static",
  excludeTags: ["private"],
  publicOrigin: "https://pub.tiddly.app",
};

describe("selectTiddlers", () => {
  it("leaves out system, draft and private-tagged tiddlers with a reason", () => {
    const { included, excluded } = selectTiddlers(tiddlers, ["Private"]);
    expect(included).toEqual(["Getting Started", "Home", "Leak", "Notes.md"]);
    expect(excluded).toEqual([
      { title: "$:/DefaultTiddlers", reason: "system" },
      { title: "$:/SiteTitle", reason: "system" },
      { title: "$:/StoryList", reason: "system" },
      { title: "$:/my/macros", reason: "system" },
      { title: "Draft of 'Home'", reason: "draft" },
      { title: "Secret Plan", reason: "excluded tag: private" },
    ]);
  });
});

describe("pageSlugs", () => {
  it("makes readable, unique, path-safe slugs", () => {
    const slugs = pageSlugs(["Getting Started", "getting-started", "Ünïcode Title", "a/b", "...", "index"]);
    expect([...slugs.values()]).toEqual([
      "getting-started",
      "getting-started-2",
      "ünïcode-title",
      "a-b",
      "page",
      "index-2",
    ]);
  });
});

describe("buildStaticSite", () => {
  const build = () => buildStaticSite(tw, tiddlers, OPTIONS);

  it("writes one page per included tiddler plus the site files", () => {
    expect(Object.keys(build()).sort()).toEqual([
      "404.html",
      "getting-started/index.html",
      "home/index.html",
      "index.html",
      "leak/index.html",
      "notes-md/index.html",
      "sitemap.xml",
      "style.css",
    ]);
  });

  it("gives each page a title, description and canonical URL", () => {
    const page = build()["getting-started/index.html"];
    expect(page).toContain("<title>Getting Started · Alice&#39;s Notes</title>");
    expect(page).toContain('<link rel="canonical" href="https://pub.tiddly.app/alice/notes/getting-started/">');
    expect(page).toMatch(/<meta name="description" content="Steps First hello from a macro\. Then Welcome\./);
  });

  it("links pages to each other and drops links to excluded tiddlers", () => {
    const home = build()["home/index.html"];
    expect(home).toContain('href="../getting-started/"');
    expect(home).not.toContain("Secret Plan</a>");
    expect(home).toContain("Secret Plan");
  });

  it("never renders excluded content, even through transclusion", () => {
    const site = build();
    for (const html of Object.values(site)) expect(html).not.toContain("launch codes");
  });

  it("renders Markdown tiddlers like the app does", () => {
    expect(build()["notes-md/index.html"]).toContain("Markdown title");
  });

  it("uses the default tiddler as the home page and lists every page", () => {
    const index = build()["index.html"];
    expect(index).toContain("Welcome.");
    expect(index).toContain('href="getting-started/"');
    expect(index).toContain('<link rel="canonical" href="https://pub.tiddly.app/alice/notes/">');
  });

  it("lists every page in the sitemap", () => {
    const sitemap = build()["sitemap.xml"];
    expect(sitemap).toContain("<loc>https://pub.tiddly.app/alice/notes/</loc>");
    expect(sitemap).toContain("<loc>https://pub.tiddly.app/alice/notes/getting-started/</loc>");
    expect(sitemap).not.toContain("secret");
  });

  it("uses no inline scripts", () => {
    for (const html of Object.values(build())) expect(html).not.toMatch(/<script/i);
  });
});

describe("buildInteractiveSite", () => {
  it("ships a single TiddlyWiki with only the included tiddlers", () => {
    const site = buildInteractiveSite(tw, tiddlers, { ...OPTIONS, mode: "interactive" });
    const core = `tiddlywikicore-${tw.version}.js`;
    expect(Object.keys(site).sort()).toEqual(["index.html", core]);
    expect(site["index.html"]).toContain(`src="${core}"`);
    expect(site["index.html"]).toContain("Getting Started");
    expect(site["index.html"]).not.toContain("launch codes");
    expect(site["index.html"]).not.toContain("Draft of");
  });
});
