// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, test } from "vitest";
import { ANCHORS, anchorTag } from "../src/wiki/plugins/anchors";
import { validatePack } from "../src/wiki/template-src/plugin-validate";
import { buildStaticSite, buildInteractiveSite, pageSlugs } from "../src/publish/site";

const read = (path: string) => readFileSync("web/" + path, "utf8");
const makeWiki = async (packs: string[]) => {
  const tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki();
  for (const slug of packs) {
    const source =
      slug === "tiddly-org"
        ? readFileSync("src/wiki/.generated/template/tiddlers/tiddly-org.plugin.tid", "utf8")
        : read("static/examples/" + slug + ".tid");
    const end = source.indexOf("\n\n");
    const fields = { ...tw.utils.parseFields(source.slice(0, end)), text: source.slice(end + 2) };
    if (slug !== "tiddly-org") {
      const warnings =
        slug === "reading-transform" ? [{ message: 'Unknown module-type "tiddly-save-transform".' }] : [];
      expect(validatePack(fields, ["link", "list", "text"])).toMatchObject({
        ok: true,
        risks: [],
        errors: [],
        warnings,
      });
    }
    tw.preloadTiddler(fields);
    if (slug !== "tiddly-org") continue;
    const react = readFileSync("src/wiki/.generated/template/tiddlers/tauri-shim-react.tid", "utf8");
    const split = react.indexOf("\n\n");
    tw.preloadTiddler({ ...tw.utils.parseFields(react.slice(0, split)), text: react.slice(split + 2) });
  }
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  return tw;
};

test("the anchor pack, macro and save hook work together without native services", async () => {
  const tw = await makeWiki(["reading-count", "reading-save", "reading-anchors"]);
  const wiki = tw.wiki;
  for (const [slug, guide] of [
    ["reading-count", "macro"],
    ["reading-save", "save-hook"],
  ]) {
    const code = wiki.getTiddlerText(`$:/plugins/user/${slug}/${slug}.js`);
    expect(code).toBeTruthy();
    expect(read("docs/authoring/" + guide + ".md")).toContain(code);
  }
  wiki.addTiddlers([
    { title: "Book A", tags: "Reading" },
    { title: "Book B", tags: "Reading" },
  ]);
  for (const { name } of ANCHORS) {
    const title = "$:/plugins/user/reading-anchors/" + name;
    expect(wiki.getTiddlersWithTag(anchorTag(name))).toContain(title);
    const output = wiki.renderTiddler("text/plain", title);
    expect(output.trim()).not.toBe("");
    if (name === "header-actions") expect(output).toContain("Books: 2");
    if (name === "calendar-views" || name === "board-columns") expect(output).toMatch(/Book A.*Book B/s);
  }
  const render = (text: string) => wiki.renderText("text/plain", "text/vnd.tiddlywiki", text);
  expect(render('<<reading-count>> / <<reading-count "Book club">>')).toBe("2 / 0");
  wiki.addTiddler({ title: "Book A", tags: "Reading [[Book club]]" });
  expect(render('<<reading-count "Book club">>')).toBe("1");
  const save = (title: string) => tw.hooks.invokeHook("th-saving-tiddler", new tw.Tiddler({ title, text: "kept" }));
  expect(save("Control").fields["demo-reviewed"]).toBeUndefined();
  expect(save("Reading demo").fields).toMatchObject({ "demo-reviewed": "yes", text: "kept" });
});

test("the publication exercise keeps the private body out of both outputs", async () => {
  const tw = await makeWiki([]);
  const notes = JSON.parse(
    read("docs/service/publication-rehearsal.md")
      .split(/\x60{3}json\n/)[1]
      .split(/\n\x60{3}/)[0],
  );
  const options = {
    username: "river-lab",
    slug: "field-notes",
    mode: "static" as const,
    excludeTags: ["private"],
    publicOrigin: "https://pub.tiddly.app",
  };
  const { files } = buildStaticSite(tw, notes, options);
  expect(files["field-guide/index.html"]).toContain("Meet at the north gate.");
  expect(files["sitemap.xml"]).toContain("https://pub.tiddly.app/river-lab/field-notes/field-guide/");
  expect(Object.values(files).join("")).not.toContain("Bring the spare map.");
  const interactive = buildInteractiveSite(tw, notes, { ...options, mode: "interactive" }).files;
  expect(interactive["index.html"]).toContain("Meet at the north gate.");
  expect(interactive["index.html"]).not.toContain("Bring the spare map.");
  expect([...pageSlugs(["!!!", "Field Notes", "Field-Notes", "Index"]).values()]).toEqual([
    "page",
    "field-notes",
    "field-notes-2",
    "index-2",
  ]);
});

test("optional task controls follow the installed module and priority edits stay on target", async () => {
  const guide = read("docs/authoring/built-in-actions.md");
  const conditional = guide.split(/\x60{3}text\n/)[3].split(/\n\x60{3}/)[0];
  const action = guide.match(/<\$action-cyclepriority .*?\/>/)![0];
  const plain = await makeWiki([]);
  expect(plain.wiki.renderText("text/plain", "text/vnd.tiddlywiki", conditional)).toContain("Org-mode unavailable");
  const { wiki } = await makeWiki(["tiddly-org"]);
  expect(wiki.renderText("text/plain", "text/vnd.tiddlywiki", conditional)).toContain("Next state");
  wiki.addTiddlers([{ title: "Book A" }, { title: "Book B" }]);
  for (const priority of ["A", "B", "C", undefined]) {
    wiki.invokeActionString(action, undefined, { currentTiddler: "Book A" }, {});
    expect(wiki.getTiddler("Book A").fields.priority).toBe(priority);
    expect(wiki.getTiddler("Book B").fields.priority).toBeUndefined();
  }
  wiki.invokeActionString(action, undefined, { currentTiddler: "Missing" }, {});
  expect(wiki.getTiddler("Missing")).toBeUndefined();
});

test("the reference covers generated packs, module titles and standalone shell widgets", () => {
  const dir = "src/wiki/.generated/template/tiddlers";
  const docs = "docs/reference/plugins/";
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".plugin.tid"))) {
    const page = read(docs + file.replace(".plugin.tid", ".md"));
    const source = readFileSync(dir + "/" + file, "utf8");
    const pack = JSON.parse(source.slice(source.indexOf("\n\n") + 2));
    expect(page).toContain(source.split("\n")[0].replace("title: ", ""));
    for (const title of Object.keys(pack.tiddlers)) {
      if (pack.tiddlers[title]["module-type"]) expect(page).toContain(title);
    }
  }
  const shell = read("docs/reference/plugin-api/shell.md") + read(docs + "tiddly-ai.md");
  const source = readFileSync("src/wiki/template-src/tiddly-shell.tsx", "utf8");
  for (const [, name] of source.matchAll(/exports\["(tiddly-[^"]+)"\]/g)) expect(shell).toContain(name);
  const collab = readFileSync(dir + "/tiddly-collab.tid", "utf8");
  expect(read(docs + "tiddly-collab.md")).toContain(collab.split("\n")[0].replace("title: ", ""));
  const template = JSON.parse(readFileSync("src/wiki/template/tiddlywiki.info", "utf8"));
  for (const slug of template.plugins) {
    expect(read(docs + slug.replace("/", "-") + ".md")).toContain("$:/plugins/" + slug);
  }
});

test("the downloadable transform only changes the named storage copy", async () => {
  const tw = await makeWiki(["reading-transform"]);
  const title = "$:/plugins/user/reading-transform/transform.js";
  const code = tw.wiki.getTiddlerText(title);
  expect(code).toBeTruthy();
  expect(read("docs/authoring/save-transform.md")).toContain(code);
  expect(read("docs/reference/plugin-api/modules.md")).toContain(code);
  const { transform } = tw.modules.execute(title);
  const note = { title: "Transform demo", tags: "[[Field notes]]", site: "north", text: "Keep" };
  expect(transform(note.title, note, tw.wiki)).toEqual({ ...note, reviewed: "yes" });
  expect(note).not.toHaveProperty("reviewed");
  expect(transform("Transform control", { ...note, title: "Transform control" }, tw.wiki)).toBeNull();
});
