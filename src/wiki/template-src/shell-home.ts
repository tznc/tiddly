import { dateKey } from "../plugins/shared-utils";

export const HOME_TITLE = "Home" as const;
/**
 * The plugin is `tiddly-dashboard` now, but these names keep `home`. They are saved in wikis:
 * - HOME_VIEW_TITLE: in saved links and in `$:/StoryList`. `former_titles.rs` only adds `app-` to a
 *   former title, because two devices that replace a word in the same note merge to garbage.
 * - HOME_WIDGET_TAG, HOME_WIDGET_HIDDEN_TAG and `home-widget-priority`: on third-party tiles, and on
 *   the copy of a tile that hiding it saves. An older version only finds tiles by these names.
 * - `$:/plugins/tiddly-app-home/widgets/notes`: the Notes tile. With a new title, a saved copy of the old
 *   one would show up as a second Notes tile.
 */
export const HOME_VIEW_TITLE = "$:/plugins/tiddly-app-home/ui/HomeView" as const;
/** On every dashboard except Home, whose title the shell knows. */
export const DASHBOARD_TAG = "$:/tags/Dashboard" as const;
export const HOME_WIDGET_TAG = "$:/tags/HomeWidget" as const;
export const HOME_WIDGET_HIDDEN_TAG = "$:/tags/HomeWidgetHidden" as const;
export const HOME_WIDGET_PRIORITY_FIELD = "home-widget-priority" as const;
/** Title of the page that the tile's title links to. */
export const TILE_PAGE_FIELD = "tile-page" as const;
export const HOME_PINNED_FIELD = "pinned" as const;
export const HOME_PINNED_VALUE = "yes" as const;
export const MAX_HOME_RECENTS = 10 as const;

export interface HomeCandidate {
  title: string;
  modified?: unknown;
  created?: unknown;
  draftOf?: unknown;
  pinned?: unknown;
}

export interface HomeSections {
  pinned: string[];
  recent: string[];
}

function isExcludedHomeTitle(title: string): boolean {
  if (title === HOME_TITLE) return true;
  if (title.startsWith("$:/")) return true;
  if (title === "$:/plugins/tiddly-app-trash/ui/TrashView") return true;
  return title === "$:/TiddlyTrash";
}

/** True when a note has been pinned to the top of Home (Google-Keep style). */
export function isHomePinned(candidate: Pick<HomeCandidate, "pinned">): boolean {
  return dateKey(candidate.pinned) === HOME_PINNED_VALUE;
}

/**
 * Splits eligible notes into a pinned section (unbounded, most-recent first) and a
 * recent section (unpinned, capped to {@link MAX_HOME_RECENTS}, most-recent first).
 */
export function computeHomeSections(candidates: HomeCandidate[]): HomeSections {
  const eligible = candidates
    .filter((candidate) => !candidate.draftOf && !isExcludedHomeTitle(candidate.title))
    // Each date is turned into digits once, not on every comparison.
    .map((candidate) => ({ candidate, modified: dateKey(candidate.modified), created: dateKey(candidate.created) }))
    .sort(
      (a, b) =>
        b.modified.localeCompare(a.modified) ||
        b.created.localeCompare(a.created) ||
        a.candidate.title.localeCompare(b.candidate.title),
    )
    .map(({ candidate }) => candidate);

  const pinned = eligible.filter(isHomePinned).map((candidate) => candidate.title);
  const recent = eligible
    .filter((candidate) => !isHomePinned(candidate))
    .slice(0, MAX_HOME_RECENTS)
    .map((candidate) => candidate.title);

  return { pinned, recent };
}
