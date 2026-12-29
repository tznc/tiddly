/* How notes open in the story river. TiddlyWiki's own settings hold top and bottom; focused is top
 * with one more setting that hides all but the first note. */

export const INSIDE_TITLE = "$:/config/Navigation/openLinkFromInsideRiver";
export const OUTSIDE_TITLE = "$:/config/Navigation/openLinkFromOutsideRiver";
export const FOCUSED_TITLE = "$:/config/Tiddly/FocusedNote";

/** `custom` is a choice made in TiddlyWiki's settings that is none of the three, which TiddlyWiki handles. */
export type ViewStyle = "top" | "bottom" | "focused" | "custom";

export const styleOf = (inside: string, outside: string, focused: string): ViewStyle => {
  if (inside === "top" && outside === "top") return focused === "yes" ? "focused" : "top";
  return inside === "bottom" && outside === "bottom" ? "bottom" : "custom";
};

interface TextWiki {
  getTiddlerText(title: string, defaultText?: string): string;
}

/** The app ships `top` for links inside the river, where TiddlyWiki's own default is `below`. */
export const wikiStyle = (wiki: TextWiki): ViewStyle =>
  styleOf(
    wiki.getTiddlerText(INSIDE_TITLE, "below"),
    wiki.getTiddlerText(OUTSIDE_TITLE, "top"),
    wiki.getTiddlerText(FOCUSED_TITLE, ""),
  );

/** The story after `title` is opened from a place that has no position of its own in it. */
export const placeInStory = (story: string[], title: string, style: ViewStyle): string[] => {
  const open = story.includes(title);
  if (style === "bottom") return open ? story : [...story, title];
  if (style === "custom" && open) return story;
  return [title, ...story.filter((other) => other !== title)];
};

/** The story after `title` is opened to be read later: after the note with the link, so the reader stays there. */
export const placeBehind = (story: string[], title: string, from = ""): string[] => {
  if (story.includes(title)) return story;
  const at = Math.max(story.indexOf(from), 0) + 1;
  return [...story.slice(0, at), title, ...story.slice(at)];
};

/** The note the reader is on: the first of the river, or with other placements the last one visited. */
export const currentNote = (wiki: TextWiki & { getTiddlerList(title: string): string[] }): string => {
  const story = wiki.getTiddlerList("$:/StoryList");
  const style = wikiStyle(wiki);
  if (style === "top" || style === "focused") return story[0] ?? "";
  return lastVisited(wiki, story) ?? story[0] ?? "";
};

/** The open note that the reader went to last. */
export const lastVisited = (wiki: TextWiki, story: string[]): string | undefined => {
  let visits: { title: string }[] = [];
  try {
    visits = JSON.parse(wiki.getTiddlerText("$:/HistoryList", "[]"));
  } catch {
    // A history that is not JSON names no note.
  }
  return visits.reverse().find(({ title }) => story.includes(title))?.title;
};
