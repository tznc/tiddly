import { type ActionWiki, isDashboard } from "./dashboard-actions";
import type { Tile } from "./dashboard-core";

export interface Choice {
  label: string;
  tile: Tile;
}

export interface TileChoices {
  tags: string[];
  filters: Choice[];
  notes: string[];
}

/** Lists the notes with all of these tags, or with any of them. */
export const tagTile = (tags: string[], match: "all" | "any"): Tile => {
  const steps = tags.map((tag) => `tag[${tag}]`);
  const runs = match === "all" ? [steps.join("")] : steps;
  return {
    list: runs.map((run) => `[${run}!has[draft.of]]`).join(" "),
    title: tags.join(match === "all" ? " and " : " or "),
  };
};

/** What "Add tile" offers, so that nobody has to write a filter. */
export const tileChoices = (wiki: ActionWiki): TileChoices => {
  const saved = wiki.filterTiddlers("[tag[$:/tags/Filter]has[filter]!has[draft.of]]").map((title) => {
    const fields = wiki.getTiddler(title)?.fields ?? {};
    return { label: String(fields.description || fields.caption || title), filter: String(fields.filter) };
  });
  const filters = [
    { label: "Recently changed", filter: "[!is[system]!has[draft.of]!tag[$:/tags/Dashboard]!sort[modified]]" },
    { label: "All notes, A to Z", filter: "[!is[system]!has[draft.of]!tag[$:/tags/Dashboard]sort[title]]" },
    { label: "Notes without a tag", filter: "[!is[system]!has[draft.of]!tag[$:/tags/Dashboard]untagged[]sort[title]]" },
    ...saved,
  ];
  const notes = wiki.filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]sort[title]]");
  // A filter cannot hold a tag with a square bracket in its name.
  const tags = wiki.filterTiddlers("[tags[]!prefix[$:/]sort[title]]").filter((tag) => !/[[\]]/.test(tag));
  return {
    tags,
    filters: filters.map(({ label, filter }) => ({ label, tile: { list: filter, title: label } })),
    notes: notes.filter((title) => !isDashboard(wiki, title)),
  };
};
