type Fields = Record<string, unknown>;

interface State {
  tiddler?: { fields: Fields };
  exists: boolean;
  shadow: boolean;
}

interface Change {
  old: State;
  new: State;
}

type Index = Record<string, { titles?: string[] } | undefined>;

interface SubIndexer {
  /** Tag to its titles, or null until the next lookup builds it. */
  index?: Index | null;
  iteratorMethod?: string;
  update(change: Change): void;
}

/** The two functions that order the titles of a tag. */
interface Sorting {
  sortByList?: unknown;
  getTiddlerList?: unknown;
}

interface Tw {
  modules: { execute(title: "$:/core/modules/wiki.js"): Sorting };
  wiki: Sorting & { getIndexer?(name: "TagIndexer"): { subIndexers?: SubIndexer[] } | null };
}

const same = (a: unknown, b: unknown): boolean =>
  a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => item === b[i]));

/**
 * Whether a change leaves every tag with the same titles in the same order. The index holds the
 * titles by `tags`, and core sorts them by the `list` of the tag's own tiddler and by the
 * `list-before` and `list-after` of any tiddler, tagged or not.
 */
const keepsIndex = ({ index, iteratorMethod }: SubIndexer & { index: Index }, { old, new: now }: Change): boolean => {
  const title = (now.tiddler ?? old.tiddler)?.fields.title as string | undefined;
  const a = old.tiddler?.fields ?? {};
  const b = now.tiddler?.fields ?? {};
  const tags = (b.tags ?? []) as string[];
  // Core leaves a new title out of its list when another one compares equal to it (the same
  // letters, encoded another way), and a later save can put it in.
  const listed = now.exists && (iteratorMethod !== "eachShadow" || now.shadow);
  return (
    title !== undefined &&
    same(a.tags ?? [], tags) &&
    a["list-before"] === b["list-before"] &&
    a["list-after"] === b["list-after"] &&
    (!index[title] || same(a.list ?? [], b.list ?? [])) &&
    (!listed || tags.every((tag) => index[tag]?.titles?.includes(title))) &&
    // An override moves a shadow to another place among the titles of its tags.
    (tags.length === 0 || (old.exists === now.exists && old.shadow === now.shadow))
  );
};

/**
 * TiddlyWiki drops its whole tag index on each change of any tiddler, and its own change
 * listeners ask for a tag at once, so each save of a note read every tiddler again.
 * This keeps the index through a change that cannot alter it. Anything that core does not do
 * as expected here goes to core's own update, which drops the index.
 */
export const installTagIndex = ($tw: Tw): void => {
  const core = $tw.modules.execute("$:/core/modules/wiki.js");
  const { wiki } = $tw;
  for (const sub of wiki.getIndexer?.("TagIndexer")?.subIndexers ?? []) {
    const drop = sub.update;
    sub.update = (change) => {
      // A plugin with its own sort may read other fields.
      const coreSort = wiki.sortByList === core.sortByList && wiki.getTiddlerList === core.getTiddlerList;
      if (
        !coreSort ||
        !sub.index ||
        !change?.old ||
        !change.new ||
        !keepsIndex(sub as SubIndexer & { index: Index }, change)
      ) {
        drop.call(sub, change);
      }
    };
  }
};
