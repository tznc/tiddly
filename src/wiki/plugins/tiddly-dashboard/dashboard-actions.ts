import { DASHBOARD_TAG, HOME_VIEW_TITLE } from "../../template-src/shell-home";
import { parseTwList } from "../shared-tags";

type Fields = Record<string, unknown>;

export interface ActionWiki {
  getTiddler(title: string): { fields: Fields } | undefined;
  addTiddler(fields: Fields): void;
  renameTiddler(from: string, to: string): void;
  tiddlerExists(title: string): boolean;
  isShadowTiddler(title: string): boolean;
  generateNewTitle(base: string): string;
  getCreationFields(): Fields;
  getModificationFields(): Fields;
}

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

export const createDashboard = (wiki: ActionWiki): string =>
  add(wiki, "New dashboard", "<$tiddly-dashboard>\n</$tiddly-dashboard>");

/** Returns what is wrong with the name, or null after renaming. */
export const renameDashboard = (wiki: ActionWiki, from: string, name: string): string | null => {
  const to = name.trim();
  if (to === from) return null;
  if (!to) return "Enter a name.";
  if (to.startsWith("$:/")) return "A name cannot start with $:/.";
  if (to.includes("]")) return "A name cannot contain ].";
  if (wiki.tiddlerExists(to) || wiki.isShadowTiddler(to)) return `“${to}” already exists. Choose another name.`;
  wiki.renameTiddler(from, to);
  return null;
};
