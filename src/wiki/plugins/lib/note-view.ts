/* How notes open in the story river. TiddlyWiki's own settings hold top and bottom. */

export const INSIDE_TITLE = "$:/config/Navigation/openLinkFromInsideRiver";
export const OUTSIDE_TITLE = "$:/config/Navigation/openLinkFromOutsideRiver";

/** `custom` is a choice made in TiddlyWiki's settings that is neither, which TiddlyWiki handles. */
export type ViewStyle = "top" | "bottom" | "custom";

export const styleOf = (inside: string, outside: string): ViewStyle =>
  inside === outside && (inside === "top" || inside === "bottom") ? inside : "custom";

interface TextWiki {
  getTiddlerText(title: string, defaultText?: string): string;
}

/** The app ships `top` for links inside the river, where TiddlyWiki's own default is `below`. */
export const wikiStyle = (wiki: TextWiki): ViewStyle =>
  styleOf(wiki.getTiddlerText(INSIDE_TITLE, "below"), wiki.getTiddlerText(OUTSIDE_TITLE, "top"));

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
