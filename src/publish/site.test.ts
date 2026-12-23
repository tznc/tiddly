// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";

import {
  buildInteractiveSite,
  buildStaticSite,
  defaultHome,
  pageSlugs,
  selectTiddlers,
  type SiteOptions,
  type Tw,
  WELCOME_TEXTS,
} from "./site";

const require = createRequire(import.meta.url);
let tw: Tw;

beforeAll(
  () =>
    new Promise<void>((resolve) => {
      const $tw = require("tiddlywiki").TiddlyWiki();
      $tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
      $tw.boot.boot(() => {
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
    const { included, excluded, images } = selectTiddlers(tiddlers, ["Private"]);
    expect(images).toEqual([]);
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
  const build = () => buildStaticSite(tw, tiddlers, OPTIONS).files;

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

describe("links within a page", () => {
  const text = [
    "Kept short.[^1] See [setup](#set-up-the-tent), [again](#Set%20up%20the%20tent) and [rules](#whats-new).",
    "Also [camp](#camp), [other](#Getting%20Started), [nowhere](#nowhere) and [secret](#Secret%20Plan).",
    "## Set up the tent",
    "## What's *new*?",
    "## Set up the tent",
    '<h3 id="camp">Camp</h3>',
    "[^1]: The footnote.",
  ].join("\n\n");
  const build = () =>
    buildStaticSite(tw, [...tiddlers, { title: "Trip", text, type: "text/markdown" }], OPTIONS).files[
      "trip/index.html"
    ];
  const link = (html: string, label: string) => html.match(new RegExp(`<(a|span)[^>]*>${label}</`))?.[0] ?? "";
  const idsOf = (html: string) => [...html.matchAll(/ id="([^"]*)"/g)].map((m) => m[1]);

  it("keeps footnote links in both directions", () => {
    const html = build();
    const ids = idsOf(html);
    const targets = [...html.matchAll(/class="footnote-(?:ref|backref)" href="#([^"]*)"/g)].map((m) => m[1]);
    expect(targets).toHaveLength(2);
    for (const target of targets) expect(ids).toContain(target);
  });

  it("points heading links at the heading", () => {
    const html = build();
    expect(link(html, "setup")).toContain('href="#set-up-the-tent"');
    expect(link(html, "again")).toContain('href="#set-up-the-tent"');
    expect(link(html, "rules")).toContain('href="#what-s-new"');
    expect(link(html, "camp")).toContain('href="#camp"');
    expect(link(html, "setup")).not.toContain("missing");
    expect(html).toContain('<h2 id="set-up-the-tent">Set up the tent</h2>');
    expect(idsOf(html)).toEqual([...new Set(idsOf(html))]);
  });

  it("still links to pages, and unlinks what is neither", () => {
    const html = build();
    expect(link(html, "other")).toContain('href="../getting-started/"');
    expect(link(html, "nowhere")).toMatch(/^<span/);
    expect(link(html, "secret")).toMatch(/^<span/);
  });
});

describe("images", () => {
  const wiki = [
    { title: "Home", text: "{{Photo.png}} [img[Logo]] and the photo again: [img width=40 [Photo.png]]" },
    { title: "Trip", text: "![the coast](Coast)", type: "text/markdown" },
    { title: "Gallery", text: '<$list filter="[is[image]]"><$link/><$image source=<<currentTiddler>>/></$list>' },
    { title: "Named", text: "[img[Tagged]] [[Unused]]" },
    { title: "Diary", text: "[img[Passport]]", tags: "private" },
    { title: "$:/DefaultTiddlers", text: "Home" },
    { title: "Photo.png", type: "image/png", _size: "300" },
    { title: "Logo", type: "image/svg+xml", _size: "40" },
    { title: "Coast", type: "image/jpeg", _size: "500" },
    { title: "Passport", type: "image/jpeg", _size: "900" },
    { title: "Unused", type: "image/png", _size: "10" },
    { title: "Tagged", type: "image/png", tags: "private", _size: "10" },
    { title: "Elsewhere", type: "image/png", _canonical_uri: "https://example.com/a.png" },
  ];
  const USED = [
    { path: "images/coast.jpg", tiddler: "Coast", size: 500 },
    { path: "images/logo.svg", tiddler: "Logo", size: 40 },
    { path: "images/photo-png.png", tiddler: "Photo.png", size: 300 },
  ];
  const srcs = (html: string) => [...html.matchAll(/<img[^>]*src="([^"]*)"/g)].map((m) => m[1]);

  it("never uploads or names an image that only a private tiddler shows", () => {
    for (const site of [
      buildStaticSite(tw, wiki, OPTIONS),
      buildInteractiveSite(tw, wiki, { ...OPTIONS, mode: "interactive" }),
    ]) {
      expect(site.images).toEqual(USED);
      expect(Object.values(site.files).join()).not.toContain("Passport");
    }
  });

  it("links each used image as one file, with no page or index entry", () => {
    const { files } = buildStaticSite(tw, wiki, OPTIONS);
    const photo = "images/photo-png.png";
    expect(srcs(files["index.html"])).toEqual([photo, "images/logo.svg", photo]);
    expect(srcs(files["home/index.html"])).toEqual([`../${photo}`, "../images/logo.svg", `../${photo}`]);
    expect(srcs(files["trip/index.html"])).toEqual(["../images/coast.jpg"]);
    expect(Object.keys(files).filter((path) => /photo|logo|coast/.test(path))).toEqual([]);
    expect(files["index.html"].split("<nav>")[1]).not.toMatch(/Photo|Logo|Coast/);
    expect(files["sitemap.xml"]).not.toMatch(/photo|logo|coast/);
  });

  it("keeps images as separate files in an interactive wiki", () => {
    const { files } = buildInteractiveSite(tw, wiki, { ...OPTIONS, mode: "interactive" });
    expect(files["index.html"]).toContain('"_canonical_uri":"images/photo-png.png"');
  });

  it("points at an image kept elsewhere instead of uploading it", () => {
    const { files, images } = buildStaticSite(tw, [{ title: "Page", text: "{{Elsewhere}}" }, wiki.at(-1)!], OPTIONS);
    expect(images).toEqual([]);
    expect(srcs(files["page/index.html"])).toEqual(["https://example.com/a.png"]);
  });

  it("lists images apart from the tiddlers that get a page", () => {
    const { included, images, excluded } = selectTiddlers(wiki, ["private"]);
    expect(included).toEqual(["Gallery", "Home", "Named", "Trip"]);
    expect(images).toEqual(["Coast", "Elsewhere", "Logo", "Passport", "Photo.png", "Unused"]);
    expect(excluded).toContainEqual({ title: "Tagged", reason: "excluded tag: private" });
  });
});

describe("buildInteractiveSite", () => {
  it("ships a single TiddlyWiki with only the included tiddlers", () => {
    const site = buildInteractiveSite(tw, tiddlers, { ...OPTIONS, mode: "interactive" }).files;
    const core = `tiddlywikicore-${tw.version}.js`;
    expect(Object.keys(site).sort()).toEqual(["index.html", core]);
    expect(site["index.html"]).toContain(`src="${core}"`);
    expect(site["index.html"]).toContain("Getting Started");
    expect(site["index.html"]).not.toContain("launch codes");
    expect(site["index.html"]).not.toContain("Draft of");
  });
});

describe("the home page", () => {
  const welcome = { title: "GettingStarted", text: WELCOME_TEXTS[0] };
  const opens = (text: string) => ({ title: "$:/DefaultTiddlers", text });
  const starter = [welcome, { title: "Tomatoes", text: "Stake them early." }, opens("[[GettingStarted]]")];
  const homeOf = (list: { title: string; text: string }[]) =>
    defaultHome(tw, list, selectTiddlers(list, ["private"]).included);
  const defaultsIn = (html: string) => {
    const w = new tw.Wiki();
    const store = JSON.parse(html.match(/<script class="tiddlywiki-tiddler-store"[^>]*>([\s\S]*?)<\/script>/)![1]);
    for (const t of store) w.addTiddler(t);
    return w.filterTiddlers("[{$:/DefaultTiddlers}enlist-input[]]");
  };

  it("is the first default tiddler, but never the unedited welcome note", () => {
    expect(homeOf(tiddlers)).toBe("Home");
    expect(homeOf(starter)).toBe("");
    expect(homeOf([{ ...welcome, text: "My garden diary" }, ...starter.slice(1)])).toBe("GettingStarted");
    expect(homeOf([...starter.slice(0, 2), opens("GettingStarted Tomatoes")])).toBe("Tomatoes");
    expect(homeOf([starter[1], { title: "$:/config/Start", text: "Tomatoes" }, opens("[{$:/config/Start}]")])).toBe(
      "Tomatoes",
    );
  });

  it("falls back to the list of pages", () => {
    const { files } = buildStaticSite(tw, starter, OPTIONS);
    expect(files["index.html"]).not.toContain("Welcome to your local TiddlyWiki");
    expect(files["index.html"]).toContain('<a href="tomatoes/">Tomatoes</a>');
    const interactive = buildInteractiveSite(tw, starter, { ...OPTIONS, mode: "interactive" }).files;
    expect(defaultsIn(interactive["index.html"])).toEqual([]);
  });

  it("is the chosen note in both formats", () => {
    const options = { ...OPTIONS, home: "Getting Started" };
    expect(buildStaticSite(tw, tiddlers, options).files["index.html"]).toMatch(/<article>\s*<h1[^>]*>Steps/);
    expect(defaultsIn(buildInteractiveSite(tw, tiddlers, options).files["index.html"])).toEqual(["Getting Started"]);
    const leftOut = buildStaticSite(tw, tiddlers, { ...OPTIONS, home: "Secret Plan" }).files;
    expect(leftOut["index.html"]).not.toContain("<article>");
  });

  it("knows every welcome text the app writes", () => {
    const rust = ["src-tauri/src/app_core/mod.rs", "src-tauri/src/web.rs"]
      .map((path) => readFileSync(path, "utf8").replace(/\\\n\s*/g, ""))
      .join("\n");
    for (const text of WELCOME_TEXTS) expect(rust).toContain(JSON.stringify(text));
    expect(rust.match(/"Welcome to (your|Tiddly)/g)).toHaveLength(WELCOME_TEXTS.length);
  });
});
