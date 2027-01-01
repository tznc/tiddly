import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";
import { installTagIndex } from "../src/wiki/template-src/tag-index";

type Fields = Record<string, unknown>;
type Method = "each" | "eachShadow" | "eachTiddlerPlusShadows" | "eachShadowPlusTiddlers";
type Wiki = Record<Method, { byTag(tag: string): string[] }> & {
  addTiddler(fields: unknown): void;
  deleteTiddler(title: string): void;
  renameTiddler(from: string, to: string): void;
  getTiddler(title: string): { fields: Fields } | undefined;
  getTiddlersWithTag(tag: string): string[];
  filterTiddlers(filter: string): string[];
  readPluginInfo(titles: string[]): void;
  registerPluginTiddlers(type: null, titles: string[]): void;
  unregisterPluginTiddlers(type: null, titles: string[]): void;
  unpackPluginTiddlers(): void;
  getIndexer(name: "TagIndexer"): { subIndexers: { index: unknown; rebuild(): void }[] };
  sortByList(titles: string[], tag: string): string[];
};
type Tw = {
  boot: { argv: string[]; boot(callback: () => void): void };
  Wiki: new () => Wiki;
  modules: { execute(title: string): Record<string, unknown> };
};

let tw: Tw;

beforeAll(async () => {
  tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki() as Tw;
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
});

const patched = (): Wiki => {
  const wiki = new tw.Wiki();
  installTagIndex({ modules: tw.modules, wiki } as unknown as Parameters<typeof installTagIndex>[0]);
  return wiki;
};

const countRebuilds = (wiki: Wiki) => {
  const count = { rebuilds: 0 };
  for (const sub of wiki.getIndexer("TagIndexer").subIndexers) {
    const { rebuild } = sub;
    sub.rebuild = () => {
      count.rebuilds += 1;
      rebuild.call(sub);
    };
  }
  return count;
};

const ask = (wiki: Wiki) => {
  wiki.getTiddlersWithTag("$:/tags/KeyboardShortcut");
  wiki.filterTiddlers("[all[tiddlers+shadows]tag[work]]");
};

const SOURCES: Method[] = ["each", "eachShadow", "eachTiddlerPlusShadows", "eachShadowPlusTiddlers"];
const PLUGINS = ["$:/plugins/test/a", "$:/plugins/test/b"];
const NAMES = ["work", "home", "constructor", "__proto__", "two words", " ", "$:/tags/KeyboardShortcut", "n1", "n2"];
const TITLES = [
  ...NAMES.filter((name) => name.trim()),
  "n3",
  "n4",
  "Zed",
  "alpha",
  "Alpha",
  "\u00e9",
  "e\u0301",
  "$:/s",
];
const TAGS = [...NAMES, "", "n3"];

const generator = (seed: number) => {
  let state = seed;
  const below = (n: number): number => {
    state = (state * 48271) % 2147483647;
    return state % n;
  };
  const pick = <T>(items: readonly T[]): T => items[below(items.length)];
  const some = (items: readonly string[], most: number) => Array.from({ length: below(most) }, () => pick(items));
  const note = (title: string): Fields => ({
    title,
    text: `${below(1000)}`,
    ...(below(3) ? { tags: some(TAGS, 4) } : {}),
    ...(below(6) ? {} : { list: some(TITLES, 5) }),
    ...(below(10) ? {} : { "list-before": pick([...TITLES, ""]) }),
    ...(below(10) ? {} : { "list-after": pick([...TITLES, ""]) }),
  });
  return { below, pick, note };
};

const randomChange = (random: ReturnType<typeof generator>, wiki: Wiki): ((target: Wiki) => void) => {
  const { below, pick, note } = random;
  const title = pick(TITLES);
  const kind = below(20);
  if (kind < 7) {
    const fields = wiki.getTiddler(title)?.fields;
    const next = fields ? { ...fields, text: `${below(1000)}` } : note(title);
    return (target) => target.addTiddler(next);
  }
  if (kind < 12) {
    const next = note(title);
    return (target) => target.addTiddler(next);
  }
  if (kind < 13) {
    const key = pick(["tags", "list", "list-before", "list-after"]);
    const value = key.startsWith("list-") ? pick([...TITLES, "", undefined]) : note(title)[key];
    const next = { ...wiki.getTiddler(title)?.fields, title, [key]: value };
    return (target) => target.addTiddler(next);
  }
  if (kind < 15) return (target) => target.deleteTiddler(title);
  if (kind < 16) {
    const to = pick(TITLES);
    return (target) => target.renameTiddler(title, to);
  }
  const plugin = pick(PLUGINS);
  if (kind < 17) {
    return (target) => {
      target.unregisterPluginTiddlers(null, [plugin]);
      target.unpackPluginTiddlers();
    };
  }
  const tiddlers = Object.fromEntries(
    Array.from({ length: below(6) }, () => pick(TITLES)).map((name) => {
      const fields = note(name);
      for (const key of ["tags", "list"])
        if (fields[key]) fields[key] = (fields[key] as string[]).filter((t) => t.trim());
      return [name, fields];
    }),
  );
  const pack = { title: plugin, type: "application/json", "plugin-type": "plugin", text: JSON.stringify({ tiddlers }) };
  return (target) => {
    target.addTiddler(pack);
    target.readPluginInfo([plugin]);
    target.registerPluginTiddlers(null, [plugin]);
    target.unpackPluginTiddlers();
  };
};

const everyTag = (wiki: Wiki) => SOURCES.map((source) => TAGS.map((tag) => wiki[source].byTag(tag)));

const lookups = (wiki: Wiki, tag: string, title: string) => [
  wiki.getTiddlersWithTag(tag),
  ...[
    `[tag[${tag}]]`,
    `[all[tiddlers]tag[${tag}]]`,
    `[all[shadows]tag[${tag}]]`,
    `[all[tiddlers+shadows]tag[${tag}]]`,
    `[all[shadows+tiddlers]tag[${tag}]]`,
    `[all[shadows+tiddlers]!tag[${tag}]]`,
    `[[${tag}]tagging[]]`,
    `[[${title}]tags[]]`,
    "[all[tiddlers+shadows]tags[]]",
  ].map((filter) => wiki.filterTiddlers(filter)),
];

/** @vitest-environment node (boots real TiddlyWiki) */
describe("tag index", () => {
  it("is not built again for changes that leave every tag as it was", () => {
    const wiki = patched();
    for (let i = 0; i < 50; i++) wiki.addTiddler({ title: `Note ${i}`, tags: "work", text: "" });
    wiki.addTiddler({ title: "work", list: "[[Note 3]]" });
    ask(wiki);
    const count = countRebuilds(wiki);

    for (let i = 0; i < 100; i++) {
      wiki.addTiddler({ title: "Note 7", tags: "work", text: `words ${i}` });
      wiki.addTiddler({ title: "work", list: "[[Note 3]]", text: `about ${i}` });
      wiki.addTiddler({ title: "$:/temp/x", text: `${i}` });
      wiki.addTiddler({ title: "$:/StoryList", list: `[[Note ${i % 50}]]` });
      wiki.addTiddler({ title: "Untagged", text: `${i}` });
      wiki.deleteTiddler("Untagged");
      ask(wiki);
    }

    expect(count.rebuilds).toBe(0);
  });

  it.each([
    ["a new tag", { title: "Note 1", tags: "work home" }],
    ["a new list on the tag's note", { title: "work", list: "[[Note 2]]" }],
    ["a new list-before", { title: "Other", "list-before": "" }],
    ["a new list-after", { title: "Note 1", tags: "work", "list-after": "Note 2" }],
  ])("is built again for %s", (_, change) => {
    const wiki = patched();
    for (let i = 0; i < 3; i++) wiki.addTiddler({ title: `Note ${i}`, tags: "work" });
    wiki.addTiddler({ title: "work" });
    ask(wiki);
    const count = countRebuilds(wiki);

    wiki.addTiddler(change);
    ask(wiki);

    expect(count.rebuilds).toBeGreaterThan(0);
  });

  it.each([1, 2, 3, 4])(
    "answers as core does through random changes, seed %i",
    (seed) => {
      const plain = new tw.Wiki();
      const wiki = patched();
      const random = generator(seed);
      const count = countRebuilds(wiki);
      const plainCount = countRebuilds(plain);

      for (let step = 0; step < 2500; step++) {
        const change = randomChange(random, plain);
        change(plain);
        change(wiki);
        expect(everyTag(wiki), `step ${step}`).toEqual(everyTag(plain));
        const [tag, title] = [random.pick(TAGS), random.pick(TITLES)];
        expect(lookups(wiki, tag, title), `step ${step}, tag "${tag}"`).toEqual(lookups(plain, tag, title));
      }

      expect(count.rebuilds).toBeLessThan(plainCount.rebuilds * 0.75);
    },
    60_000,
  );

  it("drops the index on each change when a plugin sorts tags its own way", () => {
    const wiki = patched();
    wiki.addTiddler({ title: "a", tags: "work", rank: "1" });
    wiki.addTiddler({ title: "b", tags: "work", rank: "2" });
    wiki.sortByList = (titles) =>
      [...titles].sort((x, y) =>
        String(wiki.getTiddler(x)?.fields.rank).localeCompare(String(wiki.getTiddler(y)?.fields.rank)),
      );
    expect(wiki.getTiddlersWithTag("work")).toEqual(["a", "b"]);

    wiki.addTiddler({ title: "a", tags: "work", rank: "3" });

    expect(wiki.getTiddlersWithTag("work")).toEqual(["b", "a"]);
  });

  it("knows each field that core sorts a tag by", () => {
    const core = tw.modules.execute("$:/core/modules/wiki.js");
    const fields = [...String(core.sortByList).matchAll(/fields\["([^"]+)"\]/g)].map((match) => match[1]);

    expect(fields).toEqual(["list-before", "list-after"]);
    expect(String(core.sortByList)).toContain("this.getTiddlerList(listTitle)");
  });
});
