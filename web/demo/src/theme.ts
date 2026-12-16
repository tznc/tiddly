import { loadFont } from "@remotion/fonts";
import { staticFile } from "remotion";

// The site's light paper theme (design/tokens.css), which the landing page uses.
export const C = {
  bg: "#f8f3eb", // --paper-100
  surface: "#fdfaf5", // --paper-50
  fg: "#1d1c2e", // --ink-900
  mute: "#65627a", // --ink-500
  accent: "#514271", // --lav-700, the action colour
  brand: "#b9a8e6", // --lav-300
  soft: "#e5ddf2", // --lav-100
  line: "rgba(29,28,46,0.12)",
  night: "#15161f", // --night-900
};

/** Gabarito for display, Figtree for text, DM Mono for files and keys. */
export const DISPLAY = "Gabarito";
export const TEXT = "Figtree";
export const MONO = "DM Mono";

// The site's own font files, from the public dir. A render waits for them.
loadFont({ family: DISPLAY, url: staticFile("fonts/gabarito-latin-wght-normal.woff2"), weight: "400 900" });
loadFont({ family: TEXT, url: staticFile("fonts/figtree-latin-wght-normal.woff2"), weight: "300 900" });
loadFont({ family: MONO, url: staticFile("fonts/dm-mono-latin-400-normal.woff2"), weight: "400" });
loadFont({ family: MONO, url: staticFile("fonts/dm-mono-latin-500-normal.woff2"), weight: "500" });
