import {
  DASHBOARD_TAG,
  HOME_TITLE,
  HOME_VIEW_TITLE,
  HOME_WIDGET_HIDDEN_TAG,
  HOME_WIDGET_TAG,
} from "../../template-src/shell-home";
import { parseTwList, stringifyTwList } from "../shared-tags";
import { dashboardText, replaceTiles, type ParseNode, type Tile } from "./dashboard-core";

type Fields = Record<string, unknown>;

export interface ActionWiki {
  getTiddler(title: string): { fields: Fields } | undefined;
  getTiddlerText(title: string, defaultText?: string): string;
  addTiddler(fields: Fields): void;
  deleteTiddler(title: string): void;
  renameTiddler(from: string, to: string): void;
  filterTiddlers(filter: string): string[];
  parseTiddler(title: string): { tree: ParseNode[] };
  tiddlerExists(title: string): boolean;
  isShadowTiddler(title: string): boolean;
  generateNewTitle(base: string): string;
  getCreationFields(): Fields;
  getModificationFields(): Fields;
}

/** TiddlyWiki's own list of what to open at start. */
export const START_TITLE = "$:/DefaultTiddlers";

export const isDashboard = (wiki: Pick<ActionWiki, "getTiddler">, title: string): boolean =>
  title === HOME_VIEW_TITLE || parseTwList(wiki.getTiddler(title)?.fields.tags).includes(DASHBOARD_TAG);

const add = (wiki: ActionWiki, base: string, text: string): string => {
  const title = wiki.generateNewTitle(base);
  wiki.addTiddler({
    ...wiki.getCreationFields(),
    ...wiki.getModificationFields(),
    title,
    tags: DASHBOARD_TAG,
    type: "text/vnd.tiddlywiki",
    text,
  });
  return title;
};

const NEW_NAME = "New dashboard";

export const createDashboard = (wiki: ActionWiki): string => add(wiki, NEW_NAME, dashboardText([]));

/** Nobody has named this dashboard yet: it is still saved as "New dashboard" or "New dashboard 1". */
export const isUnnamed = (title: string): boolean => new RegExp(`^${NEW_NAME}( \\d+)?$`).test(title);

/** `tiles` is what Home shows. Home's own text does not list all of them. */
export const duplicateDashboard = (wiki: ActionWiki, title: string, tiles: Tile[]): string =>
  title === HOME_VIEW_TITLE
    ? add(wiki, `${HOME_TITLE} copy`, dashboardText(tiles))
    : add(wiki, `${title} copy`, wiki.getTiddlerText(title, ""));

export const isStartPage = (wiki: ActionWiki, title: string): boolean => {
  const titles = wiki.filterTiddlers(wiki.getTiddlerText(START_TITLE, ""));
  return titles.length === 1 && titles[0] === title;
};

export const setStartPage = (wiki: ActionWiki, title: string): void =>
  wiki.addTiddler({ ...wiki.getTiddler(START_TITLE)?.fields, title: START_TITLE, text: stringifyTitle(title) });

const stringifyTitle = (title: string) => `[[${title}]]`;

/** The sidebar and the breadcrumbs name these pages, which have other titles, so no dashboard can take one. */
const PAGE_NAMES =
  "home,inbox,reminders,review,journal,all,calendar,zettelkasten,workflows,workshop,web browser,graph,trees,board,archive,trash".split(
    ",",
  );

/** Returns what is wrong with the name, or null after renaming. */
export const renameDashboard = (wiki: ActionWiki, from: string, name: string): string | null => {
  const to = name.trim();
  if (to === from) return null;
  if (!to) return "Enter a name.";
  if (to.startsWith("$:/")) return "A name cannot start with $:/.";
  if (to.includes("]")) return "A name cannot contain ].";
  if (PAGE_NAMES.includes(to.toLowerCase()) || wiki.tiddlerExists(to) || wiki.isShadowTiddler(to))
    return `“${to}” already exists. Choose another name.`;
  const wasStart = isStartPage(wiki, from);
  wiki.renameTiddler(from, to);
  if (wasStart) setStartPage(wiki, to);
  return null;
};

export const saveTiles = (wiki: ActionWiki, title: string, tiles: Tile[]): void => {
  // An older version of the app knows Home only by the earlier widget name, and ignores the tiles in it.
  const widget = title === HOME_VIEW_TITLE ? "$tiddly-home-grid" : "$tiddly-dashboard";
  const isHidden = ({ show }: Tile) =>
    title === HOME_VIEW_TITLE &&
    Boolean(show) &&
    parseTwList(wiki.getTiddler(show ?? "")?.fields.tags).includes(HOME_WIDGET_HIDDEN_TAG);
  const text = replaceTiles(wiki.getTiddlerText(title, ""), wiki.parseTiddler(title).tree, tiles, widget, isHidden);
  wiki.addTiddler({ ...wiki.getTiddler(title)?.fields, ...wiki.getModificationFields(), title, text });
};

/** Returns a function that puts back only this tile, among the tiles there are by then. */
export const removeTile = (wiki: ActionWiki, title: string, tiles: Tile[], index: number) => {
  const before = wiki.getTiddlerText(title, "");
  saveTiles(wiki, title, [...tiles.slice(0, index), ...tiles.slice(index + 1)]);
  const after = wiki.getTiddlerText(title, "");
  // `current` is the dashboard's title by now, which a rename can have changed.
  return (now: Tile[], current: string): void => {
    if (wiki.getTiddlerText(current, "") === after) {
      wiki.addTiddler({
        ...wiki.getTiddler(current)?.fields,
        ...wiki.getModificationFields(),
        title: current,
        text: before,
      });
    } else saveTiles(wiki, current, [...now.slice(0, index), tiles[index], ...now.slice(index)]);
  };
};

/** Home shows every tile again. A tile that someone edited keeps its text and its priority. */
export const resetHome = (wiki: ActionWiki): void => {
  wiki.deleteTiddler(HOME_VIEW_TITLE);
  for (const title of wiki.filterTiddlers(`[tag[${HOME_WIDGET_TAG}]tag[${HOME_WIDGET_HIDDEN_TAG}]]`)) {
    const fields = wiki.getTiddler(title)?.fields ?? {};
    const tags = parseTwList(fields.tags).filter((tag) => tag !== HOME_WIDGET_HIDDEN_TAG);
    wiki.addTiddler({ ...fields, tags: stringifyTwList(tags) });
  }
};

/**
 * The page to open once the wiki folder has loaded, or null to change nothing. The app boots with its
 * own list of open tiddlers (`booted`), because the folder is not read yet at that point.
 */
export const startPage = (wiki: ActionWiki, booted: string[]): string | null => {
  const [title, ...others] = wiki.filterTiddlers(wiki.getTiddlerText(START_TITLE, ""));
  if (!title || others.length > 0 || booted.includes(title)) return null;
  if (!wiki.tiddlerExists(title) && !wiki.isShadowTiddler(title)) return HOME_VIEW_TITLE;
  return isDashboard(wiki, title) ? title : null;
};
