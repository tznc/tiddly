import { themeCss } from "./css";
import { FIRST_PARTY_THEMES, isFirstPartyTheme, TIDDLYWIKI_PALETTE } from "./first-party";

const STYLE_ID = "tiddly-themes";

/** Adds the CSS of every first-party theme to `doc` once; a theme applies only when selected. */
export const installThemeStyles = (doc: Document = document): void => {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = themeCss([...FIRST_PARTY_THEMES, TIDDLYWIKI_PALETTE]);
  doc.head.appendChild(style);
};

/** Selects a first-party theme by slug; anything else falls back to the default theme. */
export const applyUiTheme = (slug: string | null | undefined, doc: Document = document): void => {
  const value = slug?.trim() ?? "";
  if (value && isFirstPartyTheme(value)) doc.documentElement.dataset.tiddlyTheme = value;
  else delete doc.documentElement.dataset.tiddlyTheme;
};
